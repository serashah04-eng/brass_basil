import { after, NextResponse } from 'next/server';
import { getRunView, tickRun } from '@/lib/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: { code: 'RUN_NOT_FOUND', message: 'No such run.' } }, { status: 404 });
  let view = await getRunView(id);
  if (!view) return NextResponse.json({ error: { code: 'RUN_NOT_FOUND', message: 'No such run.' } }, { status: 404 });
  if (view.run.status === 'ACTIVE') {
    // Past the deadline: finish the close now so the caller sees the final state. Otherwise do due work after responding.
    if (new Date(view.run.now).getTime() >= new Date(view.run.close_at).getTime()) {
      try { await tickRun(id); } catch (e) { console.error('tick failed', e); }
      view = (await getRunView(id)) ?? view;
    } else {
      after(() => tickRun(id).catch((e) => console.error('tick failed', e)));
    }
  } else {
    after(() => tickRun(id).catch(() => null)); // flush any queued emails (waitlist, report)
  }
  return NextResponse.json(view);
}
