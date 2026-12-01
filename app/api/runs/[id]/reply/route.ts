import { NextResponse } from 'next/server';
import { simulateReply } from '@/lib/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MSG: Record<string, [number, string]> = {
  RUN_NOT_FOUND: [404, 'No such run.'],
  GUEST_NOT_FOUND: [404, 'No guest with that ID in this run.'],
  SIMULATION_NOT_ALLOWED: [403, 'Simulated replies are only allowed for demo runs or guests with test (example.com) addresses. Real guests must reply by email.'],
};

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { guestId?: string; guest_id?: string; text?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: { code: 'BAD_JSON', message: 'Send JSON {"guestId":"G001","text":"..."}' } }, { status: 400 }); }
  const guestId = String(body.guestId ?? body.guest_id ?? '').trim();
  const text = String(body.text ?? '');
  if (!guestId) return NextResponse.json({ error: { code: 'GUEST_ID_REQUIRED', message: 'guestId is required.' } }, { status: 400 });
  const r = await simulateReply(id, guestId, text);
  if ('error' in r && r.error) { const [s, m] = MSG[r.error]; return NextResponse.json({ error: { code: r.error, message: m } }, { status: s }); }
  return NextResponse.json({ ok: true });
}
