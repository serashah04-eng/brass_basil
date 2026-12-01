import { db } from '@/lib/db';

export default async function RecentRuns() {
  let runs: { id: string; event_id: string; event_name: string; status: string; sandbox: boolean; created_at: Date; guests: number }[] = [];
  try {
    runs = (await db()`
      select r.id, r.event_id, r.event_name, r.status, r.sandbox, r.created_at,
        (select count(*)::int from guests g where g.run_id = r.id) as guests
      from runs r order by r.created_at desc limit 10`) as unknown as typeof runs;
  } catch {
    return <p className="muted small">Recent events are unavailable right now.</p>;
  }
  if (!runs.length) return <p className="muted small">No events yet. Upload a guest list above to start one.</p>;
  return (
    <div className="tablewrap">
      <table>
        <thead><tr><th>Event</th><th>Guests</th><th>Status</th><th>Started</th></tr></thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td><a href={`/runs/${r.id}`}>[{r.event_id}] {r.event_name}</a> {r.sandbox && <span className="chip">demo</span>}</td>
              <td>{r.guests}</td>
              <td><span className={`chip ${r.status}`}>{r.status}</span></td>
              <td className="small muted">{new Date(r.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
