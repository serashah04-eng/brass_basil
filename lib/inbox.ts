import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { db } from './db';
import { cleanReply } from './domain';
import { liveMailConfigured } from './mail';

/** Polls the Gmail inbox over IMAP and stores replies addressed to per-guest reply addresses. Throttled globally. */
export async function pollInbox(force = false): Promise<{ polled: boolean; stored: number; error?: string }> {
  if (!liveMailConfigured()) return { polled: false, stored: 0, error: 'mail not configured' };
  const sql = db();
  // Global throttle: at most once every 20 s across all function instances.
  const claimed = await sql`
    insert into system_state (key, value, updated_at) values ('imap_poll', '{}'::jsonb, now())
    on conflict (key) do update set updated_at = now()
    where system_state.updated_at < now() - interval '20 seconds' ${force ? sql`or true` : sql``}
    returning key`;
  if (claimed.length === 0) return { polled: false, stored: 0 };

  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: process.env.GMAIL_USER!, pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '') },
    logger: false,
    socketTimeout: 30000,
  });
  let stored = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const st = await sql<{ value: { uidValidity?: string; lastUid?: number } }[]>`select value from system_state where key='imap_cursor'`;
      const cur = st[0]?.value || {};
      const mbox = client.mailbox as { uidValidity: bigint; uidNext: number };
      const validity = String(mbox.uidValidity);
      let range: string;
      if (cur.uidValidity === validity && cur.lastUid) range = `${cur.lastUid + 1}:*`;
      else {
        const since = new Date(Date.now() - 3 * 24 * 3600 * 1000);
        const uids = (await client.search({ since }, { uid: true })) || [];
        range = uids.length ? `${Math.min(...uids)}:*` : `${mbox.uidNext}:*`;
      }
      let maxUid = cur.uidValidity === validity ? cur.lastUid || 0 : 0;
      for await (const msg of client.fetch(range, { uid: true, envelope: true, source: true, internalDate: true }, { uid: true })) {
        if (msg.uid <= maxUid && cur.uidValidity === validity) continue;
        maxUid = Math.max(maxUid, msg.uid);
        if (!msg.source) continue;
        const parsed = await simpleParser(msg.source);
        const addrs: string[] = [];
        const collect = (a: unknown) => {
          if (!a) return;
          const list = Array.isArray(a) ? a : [a];
          for (const x of list as { value?: { address?: string }[] }[]) for (const v of x.value || []) if (v.address) addrs.push(v.address.toLowerCase());
        };
        collect(parsed.to); collect(parsed.cc);
        const dt = parsed.headers.get('delivered-to');
        if (dt) addrs.push(String(typeof dt === 'object' && dt && 'text' in (dt as object) ? (dt as { text: string }).text : dt).toLowerCase());
        const tokenMatch = addrs.join(' ').match(/\+r-([a-z0-9]{8,40})@/);
        const from = parsed.from?.value?.[0]?.address?.toLowerCase() || '';
        const subject = parsed.subject || '';
        let guest: { id: string; run_id: string } | undefined;
        if (tokenMatch) {
          [guest] = await sql<{ id: string; run_id: string }[]>`select id, run_id from guests where reply_token = ${tokenMatch[1]}`;
        }
        if (!guest && from) {
          // Fallback: sender address + [EVENT_ID] in the subject, active runs only, must be unambiguous.
          const ev = subject.match(/\[([A-Za-z0-9_\-.]{1,40})\]/)?.[1];
          if (ev) {
            const cands = await sql<{ id: string; run_id: string }[]>`
              select g.id, g.run_id from guests g join runs r on r.id = g.run_id
              where g.email_norm = ${from} and r.event_id = ${ev} and r.status = 'ACTIVE'`;
            if (cands.length === 1) guest = cands[0];
          }
        }
        if (!guest) continue;
        const body = parsed.text || (parsed.html ? String(parsed.html).replace(/<[^>]+>/g, ' ') : '');
        const key = `imap:${parsed.messageId || `${validity}:${msg.uid}`}`;
        const receivedAt = (msg.internalDate as Date) || parsed.date || new Date();
        const r = await sql`
          insert into inbound_messages (message_key, run_id, guest_pk, from_email, subject, body_text, cleaned_text, received_at, source)
          values (${key}, ${guest.run_id}, ${guest.id}, ${from}, ${subject.slice(0, 300)}, ${body.slice(0, 20000)}, ${cleanReply(body)}, ${receivedAt}, 'email')
          on conflict (message_key) do nothing returning id`;
        stored += r.length;
      }
      await sql`
        insert into system_state (key, value, updated_at) values ('imap_cursor', ${sql.json({ uidValidity: validity, lastUid: maxUid })}, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`;
    } finally {
      lock.release();
    }
    await client.logout();
    return { polled: true, stored };
  } catch (e) {
    try { client.close(); } catch {}
    return { polled: true, stored, error: String((e as Error).message || e).slice(0, 300) };
  }
}
