import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { tickRun } from '@/lib/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: { code: 'RUN_NOT_FOUND', message: 'No such run.' } }, { status: 404 });
  const q = () => db()`select event_id, status, close_at, clock_offset_ms, final_report_text, final_report_json from runs where id = ${id}`;
  let [r] = await q();
  if (r && r.status === 'ACTIVE' && Date.now() + Number(r.clock_offset_ms) >= new Date(r.close_at).getTime()) {
    try { await tickRun(id); } catch {}
    [r] = await q();
  }
  if (!r) return NextResponse.json({ error: { code: 'RUN_NOT_FOUND', message: 'No such run.' } }, { status: 404 });
  if (!r.final_report_text) {
    return NextResponse.json({ error: { code: 'NOT_CLOSED_YET', message: `RSVPs are still open until ${new Date(r.close_at).toISOString()}.` }, status: r.status }, { status: 409 });
  }
  if (new URL(req.url).searchParams.get('format') === 'text') {
    return new Response(r.final_report_text, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  return NextResponse.json({ eventId: r.event_id, subject: `[${r.event_id}] Final headcount`, text: r.final_report_text, ...r.final_report_json });
}
