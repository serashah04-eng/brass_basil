import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { liveMailConfigured, outboundEnabled } from '@/lib/mail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  let database = 'down';
  let lastTick: unknown = null;
  try {
    const sql = db();
    await sql`select 1`;
    database = 'ok';
    const [t] = await sql`select updated_at from system_state where key = 'last_tick'`;
    lastTick = t?.updated_at ?? null;
  } catch {}
  return NextResponse.json({
    ok: database === 'ok',
    database,
    ai: process.env.GEMINI_API_KEY ? `gemini (${process.env.GEMINI_MODEL || 'gemini-flash-latest'}) with rules fallback` : 'rules only',
    email: liveMailConfigured() ? (outboundEnabled() ? 'gmail live' : 'gmail paused (kill switch)') : 'capture only',
    lastTick,
    commit: process.env.VERCEL_GIT_COMMIT_SHA || 'local',
  });
}
