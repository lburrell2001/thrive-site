import type { Metadata, Viewport } from 'next';

// Lauren's content app (094): /admin/content/app, full screen with no sidebar
// (AdminWorkspace FULL_SCREEN). Its own manifest so it installs as "Thrive
// Studio" and opens straight here.
export const metadata: Metadata = {
  title: 'Thrive Studio',
  manifest: '/api/app-manifest/admin',
  appleWebApp: { capable: true, title: 'Studio', statusBarStyle: 'black-translucent' },
  icons: { apple: '/app/content-180.png', icon: '/app/content-192.png' },
};

export const viewport: Viewport = {
  themeColor: '#0a0a0a',
  viewportFit: 'cover',
};

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return children;
}
