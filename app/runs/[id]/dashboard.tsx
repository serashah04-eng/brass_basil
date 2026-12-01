'use client';
import { useCallback, useEffect, useState } from 'react';

type Guest = {
  pk: string; guest_id: string; name: string; email: string; vip: boolean; state: string; plus_ones: number;
  dietary: { who: string; requirement: string }[]; reminders_sent: number; clarifications_sent: number;
  final_status: string | null; final_party: number | null; note: string | null;
};
type Email = { id: string; kind: string; to_email: string; subject: string; body_text: string; status: string; last_error: string | null; created_at: string; sent_at: string | null };
type Reply = { id: string; guest_pk: string; cleaned_text: string; received_at: string; source: string; status: string; ignore_reason: string | null; interpretation: { intent: string; plus_ones: number | null; reason: string } | null; interpreted_by: string | null };
type View = {
  run: {
    id: string; event_id: string; event_name: string; venue_capacity: number; host_email: string; reminder_gap_minutes: number;
    rsvp_window_minutes: number; sandbox: boolean; status: string; started_at: string; close_at: string; now: string;
    clock_offset_minutes: number; warnings: { message: string }[]; halt_reason: string | null; seats_requested: number;
  };
  report: { text: string } | null;
  guests: Guest[];
  emails: Email[];
  replies: Reply[];
};

const STATE_LABEL: Record<string, string> = {
  AWAITING_REPLY: 'Waiting for reply',
  CLARIFICATION_SENT: 'Asked to clarify',
  ATTENDING_INTENT: 'Coming',
  DECLINED_INTENT: 'Declined',
  OPTED_OUT: 'Asked not to be contacted',
  UNRESOLVED: 'Still unclear',
};
const ist = (s: string) => new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, day: 'numeric', month: 'short' });
const isTest = (e: string) => /@([a-z0-9-]+\.)*(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid|localhost))$/i.test(e);

export default function Dashboard({ id }: { id: string }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [guestId, setGuestId] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/runs/${id}`, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) { setErr(j?.error?.message || 'Could not load this event.'); return; }
      setV(j);
      setErr(null);
    } catch {
      setErr('Could not reach the server. Retrying…');
    }
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  async function post(path: string, body: unknown) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(`/api/runs/${id}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) setMsg(j?.error?.message || 'That did not work.');
      await load();
      return r.ok;
    } finally {
      setBusy(false);
    }
  }

  if (err && !v) return <div className="err" style={{ marginTop: 32 }}>{err} <a href="/">Back to upload</a></div>;
  if (!v) return <p className="muted" style={{ marginTop: 32 }}>Loading the event…</p>;

  const { run } = v;
  const now = new Date(run.now).getTime();
  const close = new Date(run.close_at).getTime();
  const minsLeft = Math.max(0, Math.ceil((close - now) / 60000));
  const byPk = Object.fromEntries(v.guests.map((g) => [g.pk, g]));
  const canSimulate = run.status === 'ACTIVE' && (run.sandbox || v.guests.some((g) => isTest(g.email)));
  const simGuests = v.guests.filter((g) => run.sandbox || isTest(g.email));
  const counts = {
    coming: v.guests.filter((g) => g.state === 'ATTENDING_INTENT').length,
    waiting: v.guests.filter((g) => g.state === 'AWAITING_REPLY' || g.state === 'CLARIFICATION_SENT').length,
  };
  const seats = run.status === 'CLOSED' ? v.guests.reduce((s, g) => s + (g.final_status === 'ATTENDING' ? g.final_party || 0 : 0), 0) : run.seats_requested;

  return (
    <>
      <div className="eyebrow">Event dashboard{run.sandbox ? ' · practice run' : ''}</div>
      <div className="pagehead">
        <div>
          <h1>{run.event_name}</h1>
          <div className="muted small">Host {run.host_email} · reminders every {run.reminder_gap_minutes} min (max 2) · RSVP window {run.rsvp_window_minutes} min
            {run.sandbox && <> · no real emails{run.clock_offset_minutes > 0 && `, clock moved +${Math.round(run.clock_offset_minutes)} min`}</>}</div>
        </div>
        <div className="inline" style={{ flex: '0 0 auto' }}>
          <span className="pill">[{run.event_id}]</span>
          <span className="pill">Closes {ist(run.close_at)}</span>
          <span className={`chip ${run.status}`}>{run.status === 'ACTIVE' ? 'RSVPs open' : run.status === 'CLOSED' ? 'Closed · report sent' : run.status}</span>
        </div>
      </div>
      {run.halt_reason && <div className="err">Halted: {run.halt_reason}. Nothing was sent.</div>}
      {Array.isArray(run.warnings) && run.warnings.length > 0 && (
        <div className="warnbox">{run.warnings.map((w) => w.message).join(' ')}</div>
      )}

      <div className="stats">
        <div className="stat"><div className="k">Seats</div><b>{seats} / {run.venue_capacity}</b><span>{run.status === 'CLOSED' ? 'filled, plus-ones included' : 'requested so far'}</span>
          <div className="bar"><i style={{ width: `${Math.min(100, (seats / run.venue_capacity) * 100)}%`, background: seats > run.venue_capacity ? 'var(--gold)' : undefined }} /></div></div>
        <div className="stat"><div className="k">{run.status === 'ACTIVE' ? 'Time left' : 'RSVPs'}</div><b>{run.status === 'ACTIVE' ? `${minsLeft} min` : 'Closed'}</b><span>{run.status === 'ACTIVE' ? 'until RSVPs close' : `at ${ist(run.close_at)}`}</span></div>
        {run.status === 'CLOSED' ? <>
          <div className="stat"><div className="k">Attending</div><b>{v.guests.filter((g) => g.final_status === 'ATTENDING').length}</b><span>guests seated</span></div>
          <div className="stat"><div className="k">Waitlisted</div><b>{v.guests.filter((g) => g.final_status === 'WAITLISTED').length}</b><span>told clearly by email</span></div>
        </> : <>
          <div className="stat"><div className="k">Coming</div><b>{counts.coming}</b><span>guests said yes</span></div>
          <div className="stat"><div className="k">Waiting</div><b>{counts.waiting}</b><span>still to answer</span></div>
        </>}
      </div>

      <div className="grid2">
        <section className="card chartcard">
          <h2>Replies in</h2>
          <p className="small muted" style={{ marginTop: -6 }}>Share of guests who have answered</p>
          <div className="chartrow"><Gauge value={v.guests.length ? (v.guests.length - counts.waiting) / v.guests.length : 0} label={`${v.guests.length - counts.waiting} of ${v.guests.length}`} /></div>
        </section>
        <section className="card chartcard">
          <h2>Guest status</h2>
          <p className="small muted" style={{ marginTop: -6 }}>{run.status === 'CLOSED' ? 'Final outcome' : 'So far'}</p>
          <div className="chartrow"><Donut parts={statusParts(v)} total={v.guests.length} /></div>
        </section>
      </div>

      {v.report && (
        <section className="card">
          <div className="row"><h2 style={{ margin: 0 }}>[{run.event_id}] Final headcount</h2>
            <span className="inline" style={{ flex: '0 0 auto' }}>
              <button className="btn sm ghost" onClick={() => { navigator.clipboard.writeText(v.report!.text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy report'}</button>
              <a className="btn sm ghost" href={`/api/runs/${run.id}/report?format=text`} download={`${run.event_id}-final-headcount.txt`}>Download</a>
            </span>
          </div>
          <p className="small muted">Emailed to {run.host_email}. The host checks it and forwards it to the caterer.</p>
          <pre>{v.report.text}</pre>
        </section>
      )}

      {canSimulate && (
        <section className="card">
          <h2>Practice: reply as a guest</h2>
          <p className="small muted">Test addresses can&apos;t really reply, so type what a guest would write. It goes through the same AI reading as a real email.</p>
          <div className="inline">
            <div style={{ flex: '0 1 220px' }}>
              <label htmlFor="g">Guest</label>
              <select id="g" value={guestId} onChange={(e) => setGuestId(e.target.value)}>
                <option value="">Choose a guest</option>
                {simGuests.map((g) => <option key={g.pk} value={g.guest_id}>{g.guest_id} · {g.name}{g.vip ? ' (VIP)' : ''}</option>)}
              </select>
            </div>
            <div style={{ flex: '1 1 300px' }}>
              <label htmlFor="t">Their reply</label>
              <input id="t" type="text" value={text} placeholder='e.g. "Yes! Bringing my wife, she is vegetarian"' onChange={(e) => setText(e.target.value)} />
            </div>
            <button className="btn" disabled={busy || !guestId || !text.trim()} onClick={async () => { if (await post('reply', { guestId, text })) setText(''); }}>Send reply</button>
          </div>
          {run.sandbox && (
            <div className="inline" style={{ marginTop: 12 }}>
              <span className="small muted" style={{ flex: '1 1 auto' }}>Fast-forward the clock to trigger reminders and the close:</span>
              <button className="btn sm ghost" disabled={busy} onClick={() => post('advance', { minutes: run.reminder_gap_minutes })}>+{run.reminder_gap_minutes} min</button>
              <button className="btn sm" disabled={busy} onClick={() => post('advance', { minutes: Math.max(1, (close - now) / 60000 + 0.1) })}>Close RSVPs now</button>
            </div>
          )}
          {msg && <div className="err small">{msg}</div>}
        </section>
      )}

      <section className="card">
        <h2 id="guests">Guests</h2>
        <div className="tablewrap">
          <table>
            <thead><tr><th>ID</th><th>Guest</th><th>Status</th><th>Party</th><th>Dietary</th><th>Chasing</th></tr></thead>
            <tbody>
              {v.guests.map((g) => (
                <tr key={g.pk}>
                  <td><b>{g.guest_id}</b></td>
                  <td>{g.name} {g.vip && <span className="chip vip">VIP</span>}<div className="small muted">{g.email}</div>{g.note && <div className="small muted">{g.note}</div>}</td>
                  <td>{g.final_status ? <span className={`chip ${g.final_status}`}>{g.final_status}</span> : <span className="chip">{STATE_LABEL[g.state] || g.state}</span>}</td>
                  <td>{g.final_status ? g.final_party : g.state === 'ATTENDING_INTENT' ? 1 + g.plus_ones : '–'}</td>
                  <td className="small">{g.dietary?.length ? g.dietary.map((d) => `${d.requirement}${d.who !== 'guest' ? ` (${d.who.replace('_', ' ')})` : ''}`).join(', ') : '–'}</td>
                  <td className="small muted">{g.reminders_sent} reminder{g.reminders_sent === 1 ? '' : 's'}{g.clarifications_sent ? ', 1 clarification' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Replies and how they were read</h2>
        {v.replies.length === 0 ? <p className="small muted">No replies yet.</p> : (
          <div className="tablewrap">
            <table>
              <thead><tr><th>When</th><th>Guest</th><th>Reply</th><th>Read as</th></tr></thead>
              <tbody>
                {v.replies.map((r) => (
                  <tr key={r.id}>
                    <td className="small muted">{ist(r.received_at)}{r.source === 'simulated' && <div>typed here</div>}</td>
                    <td>{byPk[r.guest_pk]?.guest_id}</td>
                    <td className="small">{r.cleaned_text || <i className="muted">(empty)</i>}</td>
                    <td className="small">
                      {r.status === 'ignored' ? <span className="muted">Ignored: {r.ignore_reason}</span>
                        : r.interpretation ? <><b>{r.interpretation.intent}</b>{r.interpretation.intent === 'attending' && `, +${r.interpretation.plus_ones ?? 0}`}<div className="muted">{r.interpreted_by}</div></>
                        : <span className="muted">{r.status}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <details className="card">
        <summary><b>Email log ({v.emails.length})</b> <span className="small muted">every email sent for this event</span></summary>
        <p className="small muted">&quot;captured&quot; means recorded here but not delivered (practice run or test address).</p>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Type</th><th>To</th><th>Subject</th><th>Status</th></tr></thead>
            <tbody>
              {v.emails.map((e) => (
                <tr key={e.id}>
                  <td className="small">{e.kind.replace('_', ' ')}</td>
                  <td className="small">{e.to_email}</td>
                  <td className="small"><details><summary>{e.subject}</summary><pre>{e.body_text}</pre></details></td>
                  <td><span className={`chip ${e.status}`}>{e.status}</span>{e.status !== 'sent' && e.last_error && <div className="small muted">{e.last_error}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

const PALETTE = { attending: '#2e4a40', waitlisted: '#c9a46a', declined: '#c98b84', waiting: '#9fb8c0' };

function statusParts(v: View) {
  const closed = v.run.status === 'CLOSED';
  const n = (f: (g: Guest) => boolean) => v.guests.filter(f).length;
  if (closed) return [
    { label: 'Attending', value: n((g) => g.final_status === 'ATTENDING'), color: PALETTE.attending },
    { label: 'Waitlisted', value: n((g) => g.final_status === 'WAITLISTED'), color: PALETTE.waitlisted },
    { label: 'Declined', value: n((g) => g.final_status === 'DECLINED'), color: PALETTE.declined },
    { label: 'No reply', value: n((g) => g.final_status === 'NO_REPLY'), color: PALETTE.waiting },
  ];
  return [
    { label: 'Coming', value: n((g) => g.state === 'ATTENDING_INTENT'), color: PALETTE.attending },
    { label: 'Declined / opted out', value: n((g) => ['DECLINED_INTENT', 'OPTED_OUT', 'UNRESOLVED'].includes(g.state)), color: PALETTE.declined },
    { label: 'Asked to clarify', value: n((g) => g.state === 'CLARIFICATION_SENT'), color: PALETTE.waitlisted },
    { label: 'Waiting', value: n((g) => g.state === 'AWAITING_REPLY'), color: PALETTE.waiting },
  ];
}

function Gauge({ value, label }: { value: number; label: string }) {
  const r = 70, c = Math.PI * r, v = Math.max(0, Math.min(1, value));
  return (
    <svg width="200" height="120" viewBox="0 0 200 120" role="img" aria-label={`${Math.round(v * 100)}% of guests replied`}>
      <path d="M 30 100 A 70 70 0 0 1 170 100" fill="none" stroke="#e4ddd1" strokeWidth="16" strokeLinecap="round" />
      <path d="M 30 100 A 70 70 0 0 1 170 100" fill="none" stroke="#2e4a40" strokeWidth="16" strokeLinecap="round" strokeDasharray={`${c * v} ${c}`} />
      <text x="100" y="92" textAnchor="middle" style={{ font: '600 34px var(--serif)', fill: '#1f2a26' }}>{Math.round(v * 100)}%</text>
      <text x="100" y="114" textAnchor="middle" style={{ font: '12px var(--sans)', fill: '#6b716c' }}>{label}</text>
    </svg>
  );
}

function Donut({ parts, total }: { parts: { label: string; value: number; color: string }[]; total: number }) {
  const r = 52, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <>
      <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Guest status breakdown">
        <circle cx="70" cy="70" r={r} fill="none" stroke="#e4ddd1" strokeWidth="18" />
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => {
          const len = (p.value / total) * c;
          const el = <circle key={p.label} cx="70" cy="70" r={r} fill="none" stroke={p.color} strokeWidth="18" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />;
          acc += len;
          return el;
        })}
        <text x="70" y="72" textAnchor="middle" style={{ font: '600 26px var(--serif)', fill: '#1f2a26' }}>{total}</text>
        <text x="70" y="90" textAnchor="middle" style={{ font: '11px var(--sans)', fill: '#6b716c' }}>guests</text>
      </svg>
      <ul className="legend">{parts.map((p) => <li key={p.label}><i style={{ background: p.color }} />{p.label}: <b>{p.value}</b></li>)}</ul>
    </>
  );
}
