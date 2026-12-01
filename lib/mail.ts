import nodemailer from 'nodemailer';
import { db } from './db';
import { isReservedEmail } from './domain';

const DAILY_CAP = Number(process.env.DAILY_SEND_CAP || 450);

let transporter: nodemailer.Transporter | null = null;
function tx() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      pool: true,
      maxConnections: 3,
      auth: { user: process.env.GMAIL_USER, pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '') },
    });
  }
  return transporter;
}

export const liveMailConfigured = () => Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
export const outboundEnabled = () => process.env.OUTBOUND_ENABLED !== 'false';

/** Per-guest reply address using Gmail plus-addressing, so replies route to the right guest and run. */
export function replyAddress(token: string) {
  const u = process.env.GMAIL_USER || 'rsvp@example.com';
  const [local, domain] = u.split('@');
  return `${local}+r-${token}@${domain}`;
}

type Row = {
  id: string; run_id: string | null; guest_pk: string | null; kind: string; to_email: string; reply_to: string | null;
  subject: string; body_text: string; attempts: number; sandbox: boolean | null; run_status: string | null; guest_state: string | null;
};

const TERMINAL = ['DECLINED_INTENT', 'OPTED_OUT', 'UNRESOLVED'];
const NEEDS_OPEN_RUN = ['invite', 'reminder_1', 'reminder_2', 'clarification'];

/** Sends queued emails (outbox pattern). Safe to call concurrently: rows are claimed with SKIP LOCKED. */
export async function sendQueued(opts: { runId?: string; limit?: number; deadlineMs?: number } = {}) {
  const sql = db();
  const started = Date.now();
  const deadline = opts.deadlineMs ?? 45000;
  // Release rows stuck in "sending" (crashed function).
  await sql`update outbound_emails set status='queued' where status='sending' and claimed_at < now() - interval '3 minutes' and attempts < 5`;
  let sent = 0;
  while (Date.now() - started < deadline) {
    const rows = await sql<Row[]>`
      with c as (
        select id from outbound_emails
        where status = 'queued' ${opts.runId ? sql`and run_id = ${opts.runId}` : sql``}
        order by created_at limit ${opts.limit ?? 20}
        for update skip locked
      )
      update outbound_emails o set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
      from c where o.id = c.id
      returning o.id, o.run_id, o.guest_pk, o.kind, o.to_email, o.reply_to, o.subject, o.body_text, o.attempts,
        (select sandbox from runs r where r.id = o.run_id) as sandbox,
        (select status from runs r where r.id = o.run_id) as run_status,
        (select state from guests g where g.id = o.guest_pk) as guest_state`;
    if (rows.length === 0) break;
    for (const r of rows) {
      // Re-check the rules at send time.
      if (r.guest_pk && r.guest_state && TERMINAL.includes(r.guest_state)) {
        await sql`update outbound_emails set status='blocked', last_error=${'guest is ' + r.guest_state} where id=${r.id}`;
        continue;
      }
      if (NEEDS_OPEN_RUN.includes(r.kind) && r.run_status !== 'ACTIVE') {
        await sql`update outbound_emails set status='blocked', last_error='run already closed' where id=${r.id}`;
        continue;
      }
      if (r.sandbox || isReservedEmail(r.to_email) || !liveMailConfigured()) {
        const why = r.sandbox ? 'demo run: captured, not delivered' : isReservedEmail(r.to_email) ? 'reserved test domain: captured, not delivered' : 'no mail account configured';
        await sql`update outbound_emails set status='captured', sent_at=now(), last_error=${why} where id=${r.id}`;
        continue;
      }
      if (!outboundEnabled()) {
        await sql`update outbound_emails set status='queued' where id=${r.id}`;
        return { sent, paused: true };
      }
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from outbound_emails where status='sent' and sent_at > now() - interval '24 hours'`;
      if (n >= DAILY_CAP) {
        await sql`update outbound_emails set status='queued', last_error='daily send cap reached' where id=${r.id}`;
        return { sent, capped: true };
      }
      try {
        const info = await tx().sendMail({
          from: { name: 'Basil & Brass RSVPs', address: process.env.GMAIL_USER! },
          to: r.to_email,
          replyTo: r.reply_to || undefined,
          subject: r.subject,
          text: r.body_text,
          headers: { 'X-BB-Email-Id': r.id },
        });
        await sql`update outbound_emails set status='sent', sent_at=now(), provider_message_id=${info.messageId || null}, last_error=null where id=${r.id}`;
        sent++;
      } catch (e) {
        const msg = String((e as Error).message || e).slice(0, 300);
        await sql`update outbound_emails set status=${r.attempts >= 5 ? 'failed' : 'queued'}, last_error=${msg} where id=${r.id}`;
      }
    }
  }
  return { sent };
}
