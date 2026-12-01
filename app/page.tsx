import Upload from './upload';

export default function Home() {
  return (
    <>
      <div className="eyebrow">RSVP desk · Basil &amp; Brass Events</div>
      <h1>Get the headcount right, without chasing a single guest</h1>
      <p className="lede">
        Upload your event&apos;s guest list. We invite every guest, chase anyone who hasn&apos;t replied, and email you one
        <b> Final headcount</b> with a dietary summary when RSVPs close.
      </p>

      <div className="grid3">
        <div className="tile"><b>2 reminders, max</b><span>Polite follow-ups, then we stop. Declines and opt-outs are never emailed again.</span></div>
        <div className="tile"><b>VIPs seated first</b><span>Then guests in the order they replied. Plus-ones take seats too.</span></div>
        <div className="tile"><b>Never over capacity</b><span>Anyone who doesn&apos;t fit is told clearly they&apos;re on the waitlist.</span></div>
      </div>

      <section id="upload" className="card">
        <div className="row">
          <h2 style={{ margin: 0 }}>Start an event</h2>
          <a className="btn sm ghost" href="/BasilBrass_Input_Template.xlsx" download>Download the Excel template</a>
        </div>
        <p className="small muted" style={{ margin: '8px 0 14px' }}>
          Two sheets: <b>Guests</b> (guest_id, name, email, vip) and <b>Event</b> (event_id, event_name, venue_capacity, host_email,
          reminder_gap_minutes, rsvp_window_minutes).
        </p>
        <Upload />
      </section>

      <section id="how" className="card">
        <h2>What happens after you upload</h2>
        <ol className="steps">
          <li><b>We check the file.</b> If something is missing, you&apos;re told what to fix and no guest is emailed.</li>
          <li><b>Every guest is invited</b> and asked: coming? bringing anyone? any dietary needs?</li>
          <li><b>No reply?</b> Up to two reminders. Unclear replies get one short follow-up question.</li>
          <li><b>When RSVPs close,</b> VIPs are seated first, then guests in the order they replied, never over capacity.</li>
          <li><b>You get the Final headcount</b> by email to review and forward to your caterer, plus an alert for any VIP who never replied.</li>
        </ol>
      </section>
    </>
  );
}
