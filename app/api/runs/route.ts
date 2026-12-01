import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
export { POST } from '../upload/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const sql = db();
  const runs = await sql`
    select r.id, r.event_id, r.event_name, r.status, r.sandbox, r.venue_capacity, r.created_at, r.close_at,
      (select count(*)::int from guests g where g.run_id = r.id) as guests
    from runs r order by r.created_at desc limit 30`;
  return NextResponse.json({ runs });
}
