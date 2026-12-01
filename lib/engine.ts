import crypto from 'node:crypto';
import { db } from './db';
import { interpretReply } from './ai';
import { allocate, buildReport, dietaryCounts, DietaryItem, FinalStatus, T } from './domain';
import { replyAddress, sendQueued } from './mail';
import { pollInbox } from './inbox';
import type { ParseResult } from './parse';

export type Run = {
  id: string; event_id: string; event_name: string; venue_capacity: number; host_email: string;
  reminder_gap_minutes: number; rsvp_window_minutes: number; sandbox: boolean; clock_offset_ms: bigint | number;
  status: string; started_at: Date; close_at: Date; closed_at: Date | null; final_report_text: string | null;
  warnings: unknown; halt_reason: string | null; created_at: Date; file_name: string | null;
};
export type Guest = {
  id: string; run_id: string; guest_id: string; name: string; email: string; email_norm: string; vip: boolean;
  row_number: number; reply_token: string; state: string; plus_ones: number; dietary: DietaryItem[];
  attending_since: Date | null; first_reply_at: Date | null; last_reply_at: Date | null; reminders_sent: number;
  clarifications_sent: number; final_status: FinalStatus | null; final_party: number | null; note: string | null;
};

export const runNow = (r: Pick<Run, 'clock_offset_ms'>) => new Date(Date.now() + Number(r.clock_offset_ms || 0));

export function fmtIST(d: Date) {
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) + ' IST';
}

type Sql = ReturnType<typeof db>;
type Tx = Sql;

async function queue(
  sql: Sql | Tx,
  e: { run_id: string | null; guest_pk: string | null; kind: string; dedupe_key: string; to: string; reply_to?: string | null; subject: string; body: string },
) {
  const q = sql as Sql;
  await q`
    insert into outbound_emails (run_id, guest_pk, kind, dedupe_key, to_email, reply_to, subject, body_text)
    values (${e.run_id}, ${e.guest_pk}, ${e.kind}, ${e.dedupe_key}, ${e.to}, ${e.reply_to ?? null}, ${e.subject}, ${e.body})
    on conflict (dedupe_key) do nothing`;
}

// ------------------------------------------------------------------ create
export async function createRun(p: ParseResult, meta: { sha256: string; fileName: string | null; sandbox: boolean }) {
  const sql = db();
  const ev = p.event as Required<ParseResult['event']>;
  // Safe retry: identical file uploaded again within 2 minutes returns the same run.
  const [dupe] = await sql<Run[]>`
    select * from runs where file_sha256 = ${meta.sha256} and sandbox = ${meta.sandbox} and created_at > now() - interval '2 minutes'
    order by created_at desc limit 1`;
  if (dupe) return { run: dupe, duplicate: true };

  const run = await sql.begin(async (tx) => {
    const t = tx as unknown as Sql;
    const [r] = await t<Run[]>`
      insert into runs (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes,
        sandbox, file_sha256, file_name, warnings, started_at, close_at)
      values (${ev.event_id}, ${ev.event_name}, ${ev.venue_capacity}, ${ev.host_email}, ${ev.reminder_gap_minutes},
        ${ev.rsvp_window_minutes}, ${meta.sandbox}, ${meta.sha256}, ${meta.fileName}, ${t.json(p.warnings as never)},
        now(), now() + make_interval(mins => ${ev.rsvp_window_minutes}))
      returning *`;
    const closeText = fmtIST(new Date(r.close_at));
    for (const g of p.guests) {
      const token = crypto.randomBytes(9).toString('hex');
      const [row] = await t<{ id: string }[]>`
        insert into guests (run_id, guest_id, name, email, email_norm, vip, row_number, reply_token)
        values (${r.id}, ${g.guest_id}, ${g.name}, ${g.email}, ${g.email.toLowerCase()}, ${g.vip}, ${g.row}, ${token})
        returning id`;
      const m = T.invite(r.event_id, r.event_name, g.name, closeText);
      await queue(t, { run_id: r.id, guest_pk: row.id, kind: 'invite', dedupe_key: `${r.id}:${row.id}:invite`, to: g.email, reply_to: replyAddress(token), subject: m.subject, body: m.body });
    }
    return r;
  });
  return { run, duplicate: false };
}

// ------------------------------------------------------------------ lease lock
async function lease(runId: string) {
  const sql = db();
  const [r] = await sql<Run[]>`
    update runs set lock_until = now() + interval '100 seconds'
    where id = ${runId} and status = 'ACTIVE' and (lock_until is null or lock_until < now())
    returning *`;
  return r;
}
const release = (runId: string) => db()`update runs set lock_until = null where id = ${runId}`;

// ------------------------------------------------------------------ reconcile one run
export async function reconcileRun(runId: string) {
  const run = await lease(runId);
  if (!run) return { skipped: true };
  try {
    const sql = db();
    const now = runNow(run);
    await processInbound(run);
    // Reminders: n-th reminder due at start + n*gap, only if before close, max 2, only for guests with no reply.
    const start = new Date(run.started_at).getTime();
    const closeAt = new Date(run.close_at).getTime();
    const guests = await sql<Guest[]>`select * from guests where run_id = ${run.id} and state = 'AWAITING_REPLY' and reminders_sent < 2`;
    for (const g of guests) {
      const n = g.reminders_sent + 1;
      const due = start + n * run.reminder_gap_minutes * 60000;
      if (due >= closeAt || now.getTime() < due) continue;
      const m = T.reminder(run.event_id, run.event_name, g.name, n, fmtIST(new Date(closeAt)));
      await sql.begin(async (tx) => {
        const t = tx as unknown as Sql;
        const upd = await t`update guests set reminders_sent = ${n} where id = ${g.id} and reminders_sent = ${n - 1} and state = 'AWAITING_REPLY' returning id`;
        if (upd.length) await queue(t, { run_id: run.id, guest_pk: g.id, kind: `reminder_${n}`, dedupe_key: `${run.id}:${g.id}:reminder_${n}`, to: g.email, reply_to: replyAddress(g.reply_token), subject: m.subject, body: m.body });
      });
    }
    if (now.getTime() >= closeAt) {
      // Catch replies that arrived just before the deadline but are not stored yet.
      if (!run.sandbox) { await pollInbox(true).catch(() => null); await processInbound(run); }
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from inbound_messages where run_id=${run.id} and status='pending'`;
      if (n === 0) await closeRun(run);
    }
    return { skipped: false };
  } finally {
    await release(run.id);
  }
}

// ------------------------------------------------------------------ replies
async function processInbound(run: Run) {
  const t0 = Date.now();
  while (Date.now() - t0 < 50000) {
    const n = await processInboundBatch(run);
    if (n < 25) break;
  }
}

async function processInboundBatch(run: Run): Promise<number> {
  const sql = db();
  const msgs = await sql<{ id: string; guest_pk: string; cleaned_text: string; body_text: string; received_at: Date }[]>`
    select id, guest_pk, cleaned_text, body_text, received_at from inbound_messages
    where run_id = ${run.id} and status = 'pending' order by received_at limit 25`;
  for (const m of msgs) {
    const closeAt = new Date(run.close_at).getTime();
    if (new Date(m.received_at).getTime() > closeAt) {
      await sql`update inbound_messages set status='ignored', ignore_reason='received after RSVPs closed' where id=${m.id}`;
      continue;
    }
    const [g] = await sql<Guest[]>`select * from guests where id = ${m.guest_pk}`;
    if (!g) { await sql`update inbound_messages set status='ignored', ignore_reason='unknown guest' where id=${m.id}`; continue; }
    if (['DECLINED_INTENT', 'OPTED_OUT', 'UNRESOLVED'].includes(g.state)) {
      await sql`update inbound_messages set status='ignored', ignore_reason=${'guest already ' + g.state + '; no further emails'} where id=${m.id}`;
      await sql`update guests set note = ${'Later reply ignored: "' + (m.cleaned_text || '').slice(0, 120) + '"'}, last_reply_at = ${m.received_at} where id = ${g.id}`;
      continue;
    }
    const previous = g.state === 'ATTENDING_INTENT' ? `attending with ${g.plus_ones} plus-ones, dietary ${JSON.stringify(g.dietary)}` : null;
    const { extraction: x, by, error } = await interpretReply({
      eventName: run.event_name, text: m.cleaned_text || m.body_text || '', isClarification: g.state === 'CLARIFICATION_SENT', previous,
    });
    const at = new Date(m.received_at);
    await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      await t`update inbound_messages set status='processed', interpretation=${t.json({ ...x, error: error ?? null } as never)}, interpreted_by=${by}, attempts = attempts + 1 where id=${m.id}`;
      const base = t`first_reply_at = coalesce(first_reply_at, ${at}), last_reply_at = ${at}`;
      if (x.intent === 'opt_out') {
        await t`update guests set state='OPTED_OUT', attending_since=null, ${base}, note='Asked not to be contacted' where id=${g.id}`;
      } else if (x.intent === 'declined') {
        await t`update guests set state='DECLINED_INTENT', attending_since=null, plus_ones=0, dietary='[]', ${base} where id=${g.id}`;
      } else if (x.intent === 'attending') {
        const plus = x.plus_ones ?? 0;
        await t`update guests set state='ATTENDING_INTENT', plus_ones=${plus}, dietary=${t.json(x.dietary as never)},
          attending_since = coalesce(attending_since, ${at}), ${base} where id=${g.id}`;
        const diet = x.dietary.map((d) => (d.who === 'guest' ? d.requirement : `${d.requirement} (${d.who.replace('_', ' ')})`)).join(', ');
        const a = T.ack(run.event_id, run.event_name, g.name, 1 + plus, diet);
        await queue(t, { run_id: run.id, guest_pk: g.id, kind: 'ack', dedupe_key: `${run.id}:${g.id}:ack:${m.id}`, to: g.email, reply_to: replyAddress(g.reply_token), subject: a.subject, body: a.body });
      } else {
        // unclear
        if (g.state === 'AWAITING_REPLY' && g.clarifications_sent === 0) {
          await t`update guests set state='CLARIFICATION_SENT', clarifications_sent=1, ${base} where id=${g.id}`;
          const c = T.clarification(run.event_id, run.event_name, g.name);
          await queue(t, { run_id: run.id, guest_pk: g.id, kind: 'clarification', dedupe_key: `${run.id}:${g.id}:clarification`, to: g.email, reply_to: replyAddress(g.reply_token), subject: c.subject, body: c.body });
        } else if (g.state === 'CLARIFICATION_SENT') {
          await t`update guests set state='UNRESOLVED', ${base}, note='Still unclear after clarification: counted as not attending' where id=${g.id}`;
        } else {
          await t`update guests set ${base}, note='Unclear follow-up ignored; earlier answer kept' where id=${g.id}`;
        }
      }
    });
  }
  return msgs.length;
}

// ------------------------------------------------------------------ close
async function closeRun(run: Run) {
  const sql = db();
  const guests = await sql<Guest[]>`select * from guests where run_id = ${run.id} order by row_number`;
  const cands = guests
    .filter((g) => g.state === 'ATTENDING_INTENT')
    .map((g) => ({ key: g.id, vip: g.vip, party: 1 + g.plus_ones, since: new Date(g.attending_since || g.first_reply_at || run.close_at).getTime(), row: g.row_number }));
  const { seated, waitlisted, used } = allocate(cands, run.venue_capacity);
  if (used > run.venue_capacity) {
    await sql`update runs set status='HALTED', halt_reason='capacity assertion failed' where id=${run.id}`;
    return;
  }
  const final = guests.map((g) => {
    let status: FinalStatus;
    if (g.state === 'ATTENDING_INTENT') status = seated.has(g.id) ? 'ATTENDING' : 'WAITLISTED';
    else if (g.state === 'AWAITING_REPLY') status = 'NO_REPLY';
    else status = 'DECLINED';
    return { g, status, party: status === 'ATTENDING' ? 1 + g.plus_ones : 0 };
  });
  const diet = dietaryCounts(final.filter((f) => f.status === 'ATTENDING').map((f) => ({ party: f.party, dietary: f.g.dietary || [] })));
  const vipsNoReply = final.filter((f) => f.status === 'NO_REPLY' && f.g.vip);
  const extra = [
    `Event: ${run.event_name}`,
    `Seats used: ${used} of ${run.venue_capacity}`,
    `Attending ${final.filter((f) => f.status === 'ATTENDING').length}, declined ${final.filter((f) => f.status === 'DECLINED').length}, waitlisted ${waitlisted.size}, no reply ${final.filter((f) => f.status === 'NO_REPLY').length}`,
    ...(vipsNoReply.length ? [`VIPs with no reply (not counted, see escalation emails): ${vipsNoReply.map((f) => f.g.guest_id).join(', ')}`] : []),
    'Please review and forward this headcount to the caterer.',
  ];
  const report = buildReport(final.map((f) => ({ guest_id: f.g.guest_id, status: f.status, party: f.party })), diet, extra);
  const recount = final.reduce((s, f) => s + f.party, 0);
  if (recount !== report.total || report.total > run.venue_capacity) {
    await sql`update runs set status='HALTED', halt_reason='headcount cross-check failed' where id=${run.id}`;
    return;
  }
  await sql.begin(async (tx) => {
    const t = tx as unknown as Sql;
    const [ok] = await t`update runs set status='CLOSED', closed_at=now(), final_report_text=${report.text},
      final_report_json=${t.json({ lines: final.map((f) => ({ guest_id: f.g.guest_id, status: f.status, party: f.party })), totalHeadcount: report.total, dietary: diet, seatsUsed: used, capacity: run.venue_capacity } as never)}
      where id=${run.id} and status='ACTIVE' returning id`;
    if (!ok) return;
    for (const f of final) await t`update guests set final_status=${f.status}, final_party=${f.party} where id=${f.g.id}`;
    // 1. VIP escalations to the host, one per VIP
    for (const f of vipsNoReply) {
      const e = T.escalation(run.event_id, run.event_name, f.g);
      await queue(t, { run_id: run.id, guest_pk: null, kind: 'escalation', dedupe_key: `${run.id}:escalation:${f.g.guest_id}`, to: run.host_email, subject: e.subject, body: e.body });
    }
    // 2. Waitlist notices and 3. seat confirmations
    for (const f of final) {
      if (f.status === 'WAITLISTED') {
        const w = T.waitlist(run.event_id, run.event_name, f.g.name);
        await queue(t, { run_id: run.id, guest_pk: f.g.id, kind: 'waitlist', dedupe_key: `${run.id}:${f.g.id}:waitlist`, to: f.g.email, reply_to: replyAddress(f.g.reply_token), subject: w.subject, body: w.body });
      } else if (f.status === 'ATTENDING') {
        const c = T.confirmation(run.event_id, run.event_name, f.g.name, f.party);
        await queue(t, { run_id: run.id, guest_pk: f.g.id, kind: 'confirmation', dedupe_key: `${run.id}:${f.g.id}:confirmation`, to: f.g.email, reply_to: replyAddress(f.g.reply_token), subject: c.subject, body: c.body });
      }
    }
    // 4. Exactly one final report
    const fr = T.finalReport(run.event_id, report.text);
    await queue(t, { run_id: run.id, guest_pk: null, kind: 'final_report', dedupe_key: `${run.id}:final_report`, to: run.host_email, subject: fr.subject, body: fr.body });
  });
}

// ------------------------------------------------------------------ ticks
export async function tickRun(runId: string) {
  await pollInbox().catch(() => null);
  const r = await reconcileRun(runId);
  const s = await sendQueued({ runId, deadlineMs: 25000 });
  return { ...r, ...s };
}

export async function tickAll() {
  const sql = db();
  const inbox = await pollInbox().catch((e) => ({ polled: false, stored: 0, error: String(e) }));
  const active = await sql<{ id: string }[]>`select id from runs where status = 'ACTIVE' order by close_at limit 50`;
  const results: Record<string, unknown> = {};
  for (const r of active) {
    try { results[r.id] = await reconcileRun(r.id); } catch (e) { results[r.id] = { error: String((e as Error).message) }; }
  }
  const sent = await sendQueued({ deadlineMs: 40000, limit: 25 });
  await sql`insert into system_state (key, value, updated_at) values ('last_tick', ${sql.json({ at: new Date().toISOString() })}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return { inbox, runs: active.length, results, sent };
}

export async function simulateReply(runId: string, guestId: string, text: string) {
  const sql = db();
  const [run] = await sql<Run[]>`select * from runs where id = ${runId}`;
  if (!run) return { error: 'RUN_NOT_FOUND' as const };
  const [g] = await sql<Guest[]>`select * from guests where run_id = ${runId} and lower(guest_id) = ${guestId.toLowerCase()}`;
  if (!g) return { error: 'GUEST_NOT_FOUND' as const };
  const { isReservedEmail, cleanReply } = await import('./domain');
  if (!run.sandbox && !isReservedEmail(g.email)) return { error: 'SIMULATION_NOT_ALLOWED' as const };
  const at = runNow(run);
  await sql`insert into inbound_messages (message_key, run_id, guest_pk, from_email, subject, body_text, cleaned_text, received_at, source)
    values (${'sim:' + crypto.randomUUID()}, ${run.id}, ${g.id}, ${g.email_norm}, ${'Re: [' + run.event_id + ']'}, ${text.slice(0, 5000)}, ${cleanReply(text)}, ${at}, 'simulated')`;
  await reconcileRun(run.id);
  await sendQueued({ runId: run.id, deadlineMs: 15000 });
  return { ok: true as const };
}

export async function advanceClock(runId: string, minutes: number) {
  const sql = db();
  const ms = Math.round(minutes * 60000);
  const r = await sql`update runs set clock_offset_ms = clock_offset_ms + ${ms} where id = ${runId} and sandbox = true and status = 'ACTIVE' returning id`;
  if (!r.length) return { error: 'ADVANCE_NOT_ALLOWED' as const };
  await reconcileRun(runId);
  await sendQueued({ runId, deadlineMs: 15000 });
  return { ok: true as const };
}

export async function getRunView(runId: string) {
  const sql = db();
  const [run] = await sql<Run[]>`select * from runs where id = ${runId}`;
  if (!run) return null;
  const guests = await sql<Guest[]>`select * from guests where run_id = ${runId} order by row_number`;
  const emails = await sql`select id, kind, to_email, subject, body_text, status, last_error, created_at, sent_at, guest_pk from outbound_emails where run_id = ${runId} order by created_at, kind`;
  const replies = await sql`select id, guest_pk, from_email, cleaned_text, received_at, source, status, ignore_reason, interpretation, interpreted_by from inbound_messages where run_id = ${runId} order by received_at`;
  const now = runNow(run);
  const committed = guests.filter((g) => g.state === 'ATTENDING_INTENT').reduce((s, g) => s + 1 + g.plus_ones, 0);
  return {
    run: {
      id: run.id, event_id: run.event_id, event_name: run.event_name, venue_capacity: run.venue_capacity, host_email: run.host_email,
      reminder_gap_minutes: run.reminder_gap_minutes, rsvp_window_minutes: run.rsvp_window_minutes, sandbox: run.sandbox,
      status: run.status, started_at: run.started_at, close_at: run.close_at, closed_at: run.closed_at, now,
      clock_offset_minutes: Number(run.clock_offset_ms) / 60000, warnings: run.warnings, halt_reason: run.halt_reason,
      seats_requested: committed, file_name: run.file_name,
    },
    report: run.final_report_text ? { text: run.final_report_text } : null,
    guests: guests.map((g) => ({
      guest_id: g.guest_id, name: g.name, email: g.email, vip: g.vip, state: g.state, plus_ones: g.plus_ones, dietary: g.dietary,
      reminders_sent: g.reminders_sent, clarifications_sent: g.clarifications_sent, first_reply_at: g.first_reply_at,
      attending_since: g.attending_since, final_status: g.final_status, final_party: g.final_party, note: g.note, pk: g.id,
    })),
    emails,
    replies,
  };
}
