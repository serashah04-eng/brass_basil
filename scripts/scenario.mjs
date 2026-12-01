// End-to-end demo scenario against a running deployment.
// Usage: node scripts/scenario.mjs https://your-site.vercel.app
import ExcelJS from 'exceljs';

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const wb = new ExcelJS.Workbook();
const g = wb.addWorksheet('Guests');
g.addRow(['guest_id', 'name', 'email', 'vip']);
[
  ['G001', 'Asha Rao', 'asha@example.com', 'Yes'],
  ['G002', 'Ben Dsouza', 'ben@example.com', 'No'],
  ['G003', 'Chitra Iyer', 'chitra@example.com', 'No'],
  ['G004', 'Dev Malhotra', 'dev@example.com', 'Yes'],
  ['G005', 'Esha Kapoor', 'esha@example.com', 'No'],
  ['G006', 'Farhan Ali', 'farhan@example.com', 'No'],
  ['G007', 'Gita Menon', 'gita@example.com', 'No'],
].forEach((r) => g.addRow(r));
const e = wb.addWorksheet('Event');
e.addRow(['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes']);
e.addRow(['EV-77', 'Scenario Dinner', 5, 'host@example.com', 15, 45]);
const buf = Buffer.from(await wb.xlsx.writeBuffer());

const fd = new FormData();
fd.append('file', new Blob([buf]), 'scenario.xlsx');
const up = await (await fetch(`${base}/api/upload?sandbox=1`, { method: 'POST', body: fd })).json();
console.log('upload:', up.status, up.runId);
const id = up.runId;
const post = async (p, body) => {
  const r = await fetch(`${base}/api/runs/${id}/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) console.log(p, r.status, await r.text());
};
await post('reply', { guestId: 'G002', text: 'Yes! I will bring my wife. We are both vegetarian.' });
await post('reply', { guestId: 'G003', text: 'Maybe, let me check my calendar' });
await post('reply', { guestId: 'G005', text: "Sorry, I can't make it that day." });
await post('reply', { guestId: 'G006', text: 'Please stop emailing me.' });
await post('advance', { minutes: 16 });
await post('reply', { guestId: 'G003', text: 'Yes, just me. Gluten free please.' });
await post('reply', { guestId: 'G001', text: 'Count me in, coming with my husband and son' });
await post('reply', { guestId: 'G007', text: 'haan main aaunga' });
await post('advance', { minutes: 15 });
await post('advance', { minutes: 15 });
const v = await (await fetch(`${base}/api/runs/${id}`)).json();
console.log('status:', v.run.status);
for (const x of v.guests) console.log(x.guest_id, x.state, x.final_status, x.final_party, 'rem', x.reminders_sent, 'clar', x.clarifications_sent);
console.log('\nEmails:');
for (const m of v.emails) console.log(` ${m.kind.padEnd(14)} ${m.status.padEnd(9)} ${m.to_email.padEnd(20)} ${m.subject}`);
console.log('\nReplies:');
for (const r of v.replies) console.log(` ${r.interpreted_by} ${JSON.stringify(r.interpretation)}`);
console.log('\nREPORT:\n' + (v.report?.text || '(none)'));
