export const metadata = { title: 'Developers · Basil & Brass RSVP' };

export default function Developers() {
  return (
    <>
      <h1>For developers and test scripts</h1>
      <p className="lede">Everything the upload page does is available over HTTP. Upload the unmodified .xlsx as multipart field <code>file</code> (a raw request body also works).</p>
      <section className="card">
        <pre>{`curl -F "file=@BasilBrass_Input_Template.xlsx" https://brass-basil-rust.vercel.app/api/upload

201 {"ok":true,"status":"STARTED","runId":"…","eventId":"EV-01","closeAt":"…","links":{…}}
422 {"ok":false,"status":"REJECTED","errors":[{"code":"GUEST_EMAIL_MISSING","sheet":"Guests","row":3,"message":"…"}]}`}</pre>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Call</th><th>What it does</th></tr></thead>
            <tbody>
              <tr><td><code>POST /api/upload</code></td><td>Validate and start. <code>?dryRun=1</code> checks only. <code>?sandbox=1</code> is a practice run: nothing is delivered and the clock can be moved.</td></tr>
              <tr><td><code>GET /api/runs/&#123;runId&#125;</code></td><td>Status, every guest&apos;s state, every email (sent or captured), every reply and how it was read.</td></tr>
              <tr><td><code>GET /api/runs/&#123;runId&#125;/report</code></td><td>The final headcount (JSON, or <code>?format=text</code>). 409 while RSVPs are open.</td></tr>
              <tr><td><code>POST /api/runs/&#123;runId&#125;/reply</code></td><td><code>{`{"guestId":"G001","text":"Yes, bringing my wife"}`}</code>. Practice runs and test-domain guests only.</td></tr>
              <tr><td><code>POST /api/runs/&#123;runId&#125;/advance</code></td><td><code>{`{"minutes":15}`}</code> moves a practice run&apos;s clock forward.</td></tr>
              <tr><td><code>GET /api/tick</code></td><td>Scheduler: sends due reminders, reads new replies, closes windows. Safe to call any time.</td></tr>
              <tr><td><code>GET /api/health</code></td><td>Database, AI and email status.</td></tr>
            </tbody>
          </table>
        </div>
        <p className="small muted">Addresses at example.com and other reserved test domains are recorded but never delivered.</p>
      </section>
    </>
  );
}
