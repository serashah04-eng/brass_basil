import { NextResponse } from 'next/server';
import { getRunView, tickRun } from '@/lib/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: { code: 'RUN_NOT_FOUND', message: 'No such run.' } }, { status: 404 });
  try { await tickRun(id); } catch (e) { console.error('tick failed', e); }
  const view = await getRunView(id);
  if (!view) return NextResponse.json({ error: { code: 'RUN_NOT_FOUND', message: 'No such run.' } }, { status: 404 });
  return NextResponse.json(view);
}
