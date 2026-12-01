import { NextResponse } from 'next/server';
import { advanceClock } from '@/lib/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let minutes = 0;
  try { minutes = Number((await req.json()).minutes); } catch {}
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) return NextResponse.json({ error: { code: 'BAD_MINUTES', message: 'minutes must be between 0 and 1440.' } }, { status: 400 });
  const r = await advanceClock(id, minutes);
  if ('error' in r) return NextResponse.json({ error: { code: r.error, message: 'The clock can only be moved on an open demo run.' } }, { status: 403 });
  return NextResponse.json({ ok: true });
}
