import type { Metadata, Viewport } from 'next';
import { portalFonts } from '../portalFonts';
import pt from '../portal.module.css';

// The client content app (094): /portal/app, texted to clients as /send.
// Its own manifest and home-screen icon so it installs as "Thrive Content"
// and opens straight here, full screen.
export const metadata: Metadata = {
  title: 'Thrive Content',
  manifest: '/api/app-manifest/client',
  appleWebApp: { capable: true, title: 'Thrive', statusBarStyle: 'black-translucent' },
  icons: { apple: '/app/content-180.png', icon: '/app/content-192.png' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0a0a0a',
  viewportFit: 'cover',
};

export default function ContentAppLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${portalFonts} ${pt.root}`}>{children}</div>;
}
