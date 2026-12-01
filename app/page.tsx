import Upload from './upload';
import RecentRuns from './recent';

export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <>
      <h1>Get the headcount right, without chasing a single guest</h1>
      <p className="lede">
        Upload one event&apos;s guest list. We email every guest, chase people who haven&apos;t replied, read their replies in their own words,
        seat VIPs first within venue capacity, and email the host one <b>Final headcount</b> with a dietary summary.
      </p>

      <section id="upload" className="card">
        <h2>Start an event</h2>
        <Upload />
      </section>

      <div className="grid2">
        <section id="how" className="card">
          <h2>How it works</h2>
          <ol className="steps">
            <li><b>Check the file.</b> If anything is missing or wrong, the host is told what to fix and no guest is emailed.</li>
            <li><b>Invite.</b> Every guest gets one email asking: coming? bringing anyone? dietary needs?</li>
            <li><b>Chase.</b> No reply? A reminder after the event&apos;s gap, at most two reminders.</li>
            <li><b>Read replies.</b> Gemini reads free text (&quot;will bring my wife&quot;). Unclear replies get one clarifying email; still unclear means not attending. Declines and &quot;stop emailing me&quot; are never emailed again.</li>
            <li><b>Seat.</b> When the window closes: VIPs first, then in reply order, never over capacity. Anyone who doesn&apos;t fit is told they are waitlisted.</li>
            <li><b>Report.</b> The host gets <code>[EV-01] Final headcount</code>, plus a separate <code>[EV-01] ESCALATION [G004]</code> for each VIP who never replied. The host reviews it and forwards it to the caterer.</li>
          </ol>
        </section>

        <section id="file" className="card">
          <h2>The file</h2>
          <p className="small muted">One Excel workbook per event. <a href="/BasilBrass_Input_Template.xlsx">Download the template</a>.</p>
          <h3>Sheet &quot;Guests&quot;</h3>
          <pre>guest_id | name | email | vip (Yes/No)</pre>
          <h3>Sheet &quot;Event&quot; (one row)</h3>
          <pre>event_id | event_name | venue_capacity | host_email | reminder_gap_minutes | rsvp_window_minutes</pre>
          <p className="small muted">Addresses at example.com and other test domains are recorded on the dashboard but never really emailed.</p>
        </section>
      </div>

      <section id="api" className="card">
        <h2>For scripts</h2>
        <p className="small">Upload the unmodified .xlsx as multipart field <code>file</code> (a raw request body also works).</p>
        <pre>{`curl -F "file=@BasilBrass_Input_Template.xlsx" https://<this-site>/api/upload

201 {"ok":true,"status":"STARTED","runId":"…","eventId":"EV-01","closeAt":"…","links":{…}}
422 {"ok":false,"status":"REJECTED","errors":[{"code":"GUEST_EMAIL_MISSING","sheet":"Guests","row":3,"message":"…"}]}`}</pre>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Call</th><th>What it does</th></tr></thead>
            <tbody>
              <tr><td><code>POST /api/upload</code></td><td>Validate and start. <code>?dryRun=1</code> checks only. <code>?sandbox=1</code> is a demo run: nothing is delivered and the clock can be moved.</td></tr>
              <tr><td><code>GET /api/runs/&#123;runId&#125;</code></td><td>Status, every guest&apos;s state, every email (sent or captured), every reply and how it was read.</td></tr>
              <tr><td><code>GET /api/runs/&#123;runId&#125;/report</code></td><td>The final headcount (JSON, or <code>?format=text</code>). 409 while RSVPs are open.</td></tr>
              <tr><td><code>POST /api/runs/&#123;runId&#125;/reply</code></td><td><code>{`{"guestId":"G001","text":"Yes, bringing my wife"}`}</code>. Demo runs and test-domain guests only.</td></tr>
              <tr><td><code>POST /api/runs/&#123;runId&#125;/advance</code></td><td><code>{`{"minutes":15}`}</code> moves a demo run&apos;s clock forward.</td></tr>
              <tr><td><code>GET /api/tick</code></td><td>Scheduler: sends due reminders, reads new replies, closes windows. Safe to call any time.</td></tr>
              <tr><td><code>GET /api/health</code></td><td>Database, AI and email status.</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Recent events</h2>
        <RecentRuns />
      </section>
    </>
  );
}
