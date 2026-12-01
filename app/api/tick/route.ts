import { NextResponse } from 'next/server';
import { tickAll } from '@/lib/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Idempotent scheduler entry point: safe to call any number of times.
async function handle() {
  try { return NextResponse.json({ ok: true, ...(await tickAll()) }); }
  catch (e) { return NextResponse.json({ ok: false, error: String((e as Error).message) }, { status: 500 }); }
}
export const GET = handle;
export const POST = handle;
