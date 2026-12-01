import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Basil & Brass RSVP',
  description: 'Upload a guest list, get a reliable headcount and dietary summary back.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <div className="wrap row">
            <a href="/" className="brand">Basil &amp; Brass <span>RSVP</span></a>
            <nav>
              <a href="/#upload">Upload</a>
              <a href="/#how">How it works</a>
              <a href="/#api">For scripts</a>
              <a href="/api/health">Status</a>
            </nav>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer className="wrap foot">
          Basil &amp; Brass Events, Pune. Talks to guests and the host only, never the caterer. Build {(process.env.NEXT_PUBLIC_COMMIT || 'local').slice(0, 7)}
        </footer>
      </body>
    </html>
  );
}
