'use client';

// Send Content (migration 094) inside the portal: the shared content tool
// (src/components/content/ContentTool.tsx), plus a pointer to the phone app
// (/send → /portal/app), which is the same tool on its own.

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import ContentTool from '@/components/content/ContentTool';
import s from '@/components/content/content.module.css';
import { useBrowser } from '@/components/content/InstallGuide';

export default function Page() {
  return <Suspense fallback={null}><ContentPage /></Suspense>;
}

function ContentPage() {
  const focus = useSearchParams().get('post');
  const [hidden, setHideApp] = useState(false);
  const stored = useBrowser(() => localStorage.getItem('thrive-content-app-tip') === 'hidden');
  const hideApp = hidden || stored !== false;

  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 980 }}>
      {!hideApp && (
        <div className={s.card} style={{ background: '#0a0a0a', color: '#fff', borderColor: '#0a0a0a', gridTemplateColumns: 'auto 1fr', alignItems: 'center' }}>
          <img src="/app/content-180.png" alt="" width={56} height={56} style={{ borderRadius: 14 }} />
          <div style={{ display: 'grid', gap: 4 }}>
            <strong style={{ fontSize: 16 }}>Put This On Your Phone’s Home Screen</strong>
            <span style={{ fontSize: 14, color: '#cfcfcf' }}>
              Open <a href="/send" style={{ color: '#fff', fontWeight: 700 }}>thrivecreativestudios.org/send</a> on your phone for an app that sends me videos right from your camera roll.
            </span>
            <button type="button" onClick={() => { localStorage.setItem('thrive-content-app-tip', 'hidden'); setHideApp(true); }}
              style={{ all: 'unset', cursor: 'pointer', fontSize: 13, color: '#9a9a9a', marginTop: 2 }}>Hide This</button>
          </div>
        </div>
      )}
      <ContentTool mode="portal" focusPost={focus} />
    </div>
  );
}
