import crypto from 'node:crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { parseWorkbook, isEmail, MAX_FILE_BYTES } from '@/lib/parse';
import { createRun, fmtIST } from '@/lib/engine';
import { sendQueued } from '@/lib/mail';
import { T } from '@/lib/domain';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const flag = (v: string | null) => v !== null && ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());

async function readFile(req: NextRequest): Promise<{ buf: Buffer | null; name: string | null; tooLarge?: boolean }> {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_FILE_BYTES + 100_000) return { buf: null, name: null, tooLarge: true };
  const ct = req.headers.get('content-type') || '';
  if (ct.includes('multipart/form-data')) {
    const form = await req.formData();
    let f = form.get('file');
    if (!f || typeof f === 'string') f = [...form.values()].find((v) => typeof v !== 'string') ?? null;
    if (!f || typeof f === 'string') return { buf: null, name: null };
    const file = f as File;
    return { buf: Buffer.from(await file.arrayBuffer()), name: file.name || null };
  }
  const ab = await req.arrayBuffer();
  return { buf: ab.byteLength ? Buffer.from(ab) : null, name: req.headers.get('x-filename') };
}

async function rateLimited(ip: string) {
  const sql = db();
  const bucket = 'upload:' + crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
  const [r] = await sql<{ count: number }[]>`
    insert into rate_limits (bucket, window_start, count) values (${bucket}, date_trunc('hour', now()), 1)
    on conflict (bucket, window_start) do update set count = rate_limits.count + 1 returning count`;
  return r.count > Number(process.env.UPLOADS_PER_HOUR || 60);
}

export async function POST(req: NextRequest) {
  const url = new URL(req.url);
  const dryRun = flag(url.searchParams.get('dryRun')) || flag(url.searchParams.get('dry_run'));
  const sandbox = flag(url.searchParams.get('sandbox')) || flag(url.searchParams.get('demo'));
  try {
    const { buf, name, tooLarge } = await readFile(req);
    if (tooLarge) return NextResponse.json({ ok: false, status: 'REJECTED', errors: [{ code: 'FILE_TOO_LARGE', message: 'The file is larger than 2 MB.' }] }, { status: 413 });
    if (!buf) return NextResponse.json({ ok: false, status: 'REJECTED', errors: [{ code: 'NO_FILE', message: 'No file was uploaded. Send the .xlsx as multipart field "file".' }] }, { status: 400 });

    const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
    if (!dryRun && (await rateLimited(ip))) {
      return NextResponse.json({ ok: false, status: 'RATE_LIMITED', errors: [{ code: 'RATE_LIMITED', message: 'Too many uploads from this address in the last hour.' }] }, { status: 429 });
    }

    const parsed = await parseWorkbook(buf);
    if (!parsed.ok) {
      const sql = db();
      const host = parsed.event.host_email;
      let hostNotified = false;
      if (!dryRun) {
        await sql`insert into upload_rejections (file_name, event_id, host_email, errors) values (${name}, ${parsed.event.event_id ?? null}, ${host ?? null}, ${sql.json(parsed.errors as never)})`;
        if (host && isEmail(host)) {
          const m = T.rejected(parsed.event.event_id, parsed.errors);
          await sql`insert into outbound_emails (run_id, guest_pk, kind, dedupe_key, to_email, subject, body_text)
            values (null, null, 'upload_rejected', ${'rej:' + crypto.randomUUID()}, ${host}, ${m.subject}, ${m.body})`;
          hostNotified = true;
          after(() => sendQueued({ deadlineMs: 20000 }).catch(() => null));
        }
      }
      return NextResponse.json(
        { ok: false, status: 'REJECTED', message: 'The file was rejected. No emails were sent to guests.', hostNotified, eventId: parsed.event.event_id ?? null, errors: parsed.errors, warnings: parsed.warnings },
        { status: 422 },
      );
    }
    const ev = parsed.event;
    if (dryRun) {
      return NextResponse.json({ ok: true, status: 'VALID', dryRun: true, event: ev, guests: parsed.guests.length, warnings: parsed.warnings });
    }
    const sha = crypto.createHash('sha256').update(buf).update(sandbox ? 's' : 'l').digest('hex');
    const { run, duplicate } = await createRun(parsed, { sha256: sha, fileName: name, sandbox });
    after(() => sendQueued({ runId: run.id, deadlineMs: 55000, limit: 25 }).catch(() => null));
    const origin = url.origin;
    return NextResponse.json(
      {
        ok: true,
        status: 'STARTED',
        duplicate,
        runId: run.id,
        eventId: run.event_id,
        eventName: run.event_name,
        sandbox: run.sandbox,
        guests: parsed.guests.length,
        venueCapacity: run.venue_capacity,
        startedAt: run.started_at,
        closeAt: run.close_at,
        closeAtIST: fmtIST(new Date(run.close_at)),
        warnings: parsed.warnings,
        links: {
          dashboard: `${origin}/runs/${run.id}`,
          status: `${origin}/api/runs/${run.id}`,
          report: `${origin}/api/runs/${run.id}/report`,
        },
      },
      { status: duplicate ? 200 : 201 },
    );
  } catch (e) {
    console.error('upload failed', e);
    return NextResponse.json({ ok: false, status: 'ERROR', errors: [{ code: 'INTERNAL', message: 'Something went wrong while processing the file. Nothing was sent to guests. Please try again.' }] }, { status: 500 });
  }
}
