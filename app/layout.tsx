import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Basil & Brass RSVP',
  description: 'Upload a guest list, get a reliable headcount and dietary summary back.',
};

const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet" />
      </head>
      <body>
        <div className="shell">
          <aside className="side">
            <a href="/" className="brand">
              <span className="mark">B&amp;B</span>
              <span><b>Basil &amp; Brass</b><small>RSVP desk</small></span>
            </a>
            <div className="navgroup">
              <div className="navlabel">Events</div>
              <a href="/#upload"><Icon d="M12 5v14M5 12h14" />Start an event</a>
              <a href="/#how"><Icon d="M4 6h16M4 12h16M4 18h10" />How it works</a>
            </div>
            <div className="navgroup">
              <div className="navlabel">Guest list</div>
              <a href="/BasilBrass_Input_Template.xlsx" download><Icon d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" />Excel template</a>
            </div>
            <div className="navgroup">
              <div className="navlabel">Help</div>
              <a href="/developers"><Icon d="M8 9l-4 3 4 3M16 9l4 3-4 3" />Developers</a>
              <a href="/api/health"><Icon d="M3 12h4l3-8 4 16 3-8h4" />System status</a>
            </div>
            <div className="sidefoot">Pune · talks to guests and the host only, never the caterer</div>
          </aside>
          <div className="main">
            <main className="wrap">{children}</main>
            <footer className="wrap foot">Basil &amp; Brass Events · build {(process.env.NEXT_PUBLIC_COMMIT || 'local').slice(0, 7)}</footer>
          </div>
        </div>
      </body>
    </html>
  );
}
