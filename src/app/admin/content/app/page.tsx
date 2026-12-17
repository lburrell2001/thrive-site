'use client';

// Lauren's content app (094): Client content on its own, for her phone's home
// screen — the client list, then a client's clips, Edited folder and posts.
// Signed in like the rest of admin (AdminShell); no sidebar.

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import ContentClient from '../ContentClient';
import ContentOverview from '../ContentOverview';
import InstallGuide, { isStandalone, useBrowser } from '@/components/content/InstallGuide';

const SKIP_KEY = 'thrive-studio-install-skipped';

export default function Page() {
  return <Suspense fallback={null}><Studio /></Suspense>;
}

function Studio() {
  const client = useSearchParams().get('client');
  const [choice, setGuide] = useState<boolean | null>(null);
  const [menu, setMenu] = useState(false);
  const firstGuide = useBrowser(() => !isStandalone() && localStorage.getItem(SKIP_KEY) !== '1');
  const guide = firstGuide === null ? null : choice ?? firstGuide;

  if (guide === null) return <div style={{ minHeight: '100dvh', background: '#0a0a0a' }} />;
  if (guide) return <InstallGuide appName="Thrive Studio" path="/admin/content/app" who="admin" onSkip={() => { localStorage.setItem(SKIP_KEY, '1'); setGuide(false); }} />;

  const standalone = isStandalone();
  return (
    <div style={{ minHeight: '100dvh', background: '#fff' }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 30, background: '#0a0a0a', color: '#fff', padding: 'calc(12px + env(safe-area-inset-top)) 18px 12px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <a href="/admin/content/app" aria-label="All clients"><img src="/new-thrive/logo-white.svg" alt="Thrive" style={{ height: 22, display: 'block' }} /></a>
        <span style={{ flex: 1, fontSize: 14, color: '#cfcfcf' }}>Client content</span>
        <div style={{ position: 'relative' }}>
          <button type="button" aria-expanded={menu} aria-label="Menu" onClick={() => setMenu(!menu)}
            style={{ all: 'unset', cursor: 'pointer', width: 36, height: 36, display: 'grid', placeItems: 'center', borderRadius: '50%', border: '1px solid #333', fontSize: 18 }}>⋯</button>
          {menu && (
            <div style={{ position: 'absolute', right: 0, top: 44, background: '#fff', color: '#0a0a0a', borderRadius: 18, boxShadow: '0 12px 40px rgba(0,0,0,.25)', padding: 6, minWidth: 220, display: 'grid' }}>
              {!standalone && <button type="button" style={item} onClick={() => { setMenu(false); setGuide(true); }}>Add to home screen</button>}
              <a href="/admin" style={item}>Open full admin</a>
            </div>
          )}
        </div>
      </header>
      {client
        ? <ContentClient key={client} clientId={client} base="/admin/content/app" app />
        : <ContentOverview base="/admin/content/app" app />}
    </div>
  );
}

const item: React.CSSProperties = { all: 'unset', cursor: 'pointer', padding: '12px 14px', borderRadius: 12, fontWeight: 600, fontSize: 15 };
