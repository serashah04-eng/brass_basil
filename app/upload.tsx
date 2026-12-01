'use client';
import { useRef, useState } from 'react';

type Issue = { code: string; message: string };
type Res = {
  ok: boolean; status: string; message?: string; runId?: string; eventId?: string; guests?: number; closeAtIST?: string;
  errors?: Issue[]; warnings?: Issue[]; hostNotified?: boolean; dryRun?: boolean; duplicate?: boolean;
};

export default function Upload() {
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [dry, setDry] = useState(false);
  const [demo, setDemo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function submit() {
    if (!file) return;
    setBusy(true);
    setRes(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const q = new URLSearchParams();
      if (dry) q.set('dryRun', '1');
      if (demo) q.set('sandbox', '1');
      const r = await fetch(`/api/upload${q.toString() ? '?' + q : ''}`, { method: 'POST', body: fd });
      const j = (await r.json()) as Res;
      setRes(j);
      if (j.ok && j.runId) window.location.href = `/runs/${j.runId}`;
    } catch {
      setRes({ ok: false, status: 'ERROR', errors: [{ code: 'NETWORK', message: 'Could not reach the server. Check your connection and try again.' }] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div
        className={`drop ${drag ? 'on' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Choose the guest list Excel file"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) { setFile(f); setRes(null); } }}
      >
        {file ? <><b>{file.name}</b><div className="small muted">{(file.size / 1024).toFixed(1)} KB. Click to choose another file.</div></>
          : <><b>Drop the guest list .xlsx here</b><div className="small muted">or click to choose a file</div></>}
        <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
      </div>
      <label className="check"><input type="checkbox" checked={dry} onChange={(e) => setDry(e.target.checked)} /> Check the file only (send nothing)</label>
      <details style={{ margin: '4px 0 12px' }}>
        <summary className="small muted">Advanced</summary>
        <label className="check"><input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
          <span>Practice run: no real emails are sent. You can type guest replies yourself and skip ahead in time.</span></label>
      </details>
      <button className="btn" disabled={!file || busy} onClick={submit}>{busy ? 'Checking the file…' : dry ? 'Check file' : 'Start RSVPs'}</button>

      {res && !res.ok && (
        <div className="err" role="alert">
          <b>{res.status === 'REJECTED' ? 'This file was rejected. No guest has been emailed.' : 'The upload did not go through.'}</b>
          {res.hostNotified && <div className="small">The host has been emailed the same list of problems.</div>}
          <ul className="clean">{res.errors?.map((e, i) => <li key={i}>{e.message} <span className="muted small">({e.code})</span></li>)}</ul>
        </div>
      )}
      {res && res.ok && res.dryRun && (
        <div className="okbox"><b>The file looks good.</b> {res.guests} guests. Nothing was sent.
          {!!res.warnings?.length && <ul className="clean">{res.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>}
        </div>
      )}
      {res && res.ok && res.runId && <div className="okbox">Started. Opening the event dashboard…</div>}
    </div>
  );
}
