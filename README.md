# Basil & Brass RSVP

Upload one event's guest list (Excel). The system emails every guest, chases non-repliers (max 2 reminders), reads free-text replies with Gemini, asks one clarifying question when a reply is unclear, seats VIPs first and then by reply order within venue capacity, tells overflow guests they are waitlisted, escalates silent VIPs to the host, and emails the host one `[EVENT_ID] Final headcount`.

It talks to guests and the host only. It never contacts the caterer: the host reviews the report and forwards it.

## How it works

| Step | Where |
|---|---|
| Parse and validate the .xlsx (all rows checked before anything is written; invalid file = host told, no guest emailed) | `lib/parse.ts` |
| Business rules: subjects, allocation, report, dietary counts, opt-out, reply cleaning | `lib/domain.ts` (pure, unit-tested) |
| Reply reading: Gemini (`gemini-flash-latest`) with a JSON schema, checked with zod, keyword rules as fallback; opt-out is always detected by rules first | `lib/ai.ts` |
| State machine, reminders, close, seat allocation, outbox | `lib/engine.ts` |
| Sending (Gmail SMTP) via an outbox table; test domains (example.com, .test) and demo runs are captured, never delivered | `lib/mail.ts` |
| Inbound replies: each guest gets a unique reply address (`user+r-<token>@gmail.com`), read over IMAP | `lib/inbox.ts` |
| Safety in the database: trigger allows only the run's host and guests as recipients, blocks email to declined/opted-out guests, enforces the `[EVENT_ID]` subject prefix; unique keys make invites, reminders, clarification and the final report exactly-once | `db/schema.sql` |

Timing: every call to `/api/tick` (GitHub Actions every 5 minutes, the Vercel daily cron, and every dashboard/API read) does whatever is due. It is idempotent, so extra calls are harmless and missed calls are caught up.

## Rules chosen where the brief is open

- The number in `G001 | ATTENDING | 2` is the party size (guest + plus-ones); 0 for every other status.
- Still unclear after the one clarification, or opted out: `DECLINED`.
- Seats are allocated once, when the window closes: VIPs first, then by the time the guest first said yes, then sheet order. A party that does not fit is waitlisted; smaller parties behind it can still take the remaining seats. Parties are never split.
- Declines and opt-outs are final; later replies are logged but never answered.
- Replies received after the window closes are ignored.
- More than 10 plus-ones is treated as unclear (also blunts prompt injection).

## API (for scripts)

```
POST /api/upload            multipart field "file" (or raw body). ?dryRun=1 validate only, ?sandbox=1 demo run
GET  /api/runs/{id}         status, guests, every email, every reply and how it was read
GET  /api/runs/{id}/report  final headcount (JSON, or ?format=text); 409 while open
POST /api/runs/{id}/reply   {"guestId":"G001","text":"..."}  demo runs / test-domain guests only
POST /api/runs/{id}/advance {"minutes":15}  demo runs only
GET  /api/tick              scheduler
GET  /api/health
```

Rejected uploads return 422 with machine-readable `errors[]` (`SHEET_MISSING`, `GUEST_LIST_EMPTY`, `GUEST_EMAIL_MISSING`, `HOST_EMAIL_MISSING`, `CAPACITY_INVALID`, ...).

## Run locally

```
npm install
cp .env.example .env.local   # fill in
node scripts/migrate.mjs     # create tables
npm run dev
npm test
node scripts/scenario.mjs http://localhost:3000   # full demo scenario
```
