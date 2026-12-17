'use client';

// "Put it on your home screen" for the content apps (094). Phones get the
// steps for their browser (iPhone Safari: Share → Add to Home Screen; Android
// Chrome: the Install prompt or ⋮ → Add to Home screen; Instagram/Facebook's
// own browsers can't do it, so: open in Safari/Chrome first). Computers get a
// QR code to open it on the phone. Skipped once it runs from the home screen.

import { useEffect, useState, useSyncExternalStore } from 'react';
import QRCode from 'qrcode';

type Platform = 'ios-safari' | 'ios-other' | 'android' | 'in-app' | 'desktop';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|Line\/|Snapchat|LinkedInApp/i.test(ua)) return 'in-app';
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) ? 'ios-other' : 'ios-safari';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

const noop = () => () => {};
/** A value only the browser knows (null while rendering on the server). */
export function useBrowser<T>(read: () => T): T | null {
  return useSyncExternalStore(noop, read, () => null);
}

// Chrome's install prompt fires once, early: keep it for the button.
let deferred: InstallEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallEvent; });
}

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-label="Share" role="img" style={{ display: 'inline-block', verticalAlign: '-5px', margin: '0 2px' }}>
    <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
  </svg>
);
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden style={{ display: 'inline-block', verticalAlign: '-5px', margin: '0 2px' }}>
    <rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8v8M8 12h8" />
  </svg>
);
const DotsIcon = () => <span aria-label="the three-dot menu" style={{ fontWeight: 800, letterSpacing: 1 }}>⋮</span>;

export default function InstallGuide({ appName, path, who, onSkip }: {
  appName: string;
  /** The page to open on the phone, e.g. /send */
  path: string;
  who: 'client' | 'admin';
  onSkip: () => void;
}) {
  const platform = useBrowser(detectPlatform);
  const [canPrompt, setCanPrompt] = useState(() => Boolean(deferred));
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const url = typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;

  useEffect(() => {
    const p = detectPlatform();
    const onPrompt = () => setCanPrompt(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    if (p === 'desktop') QRCode.toDataURL(`${window.location.origin}${path}`, { margin: 1, width: 360, color: { dark: '#0a0a0a', light: '#ffffff' } }).then(setQr).catch(() => undefined);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, [path]);

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => null);
    deferred = null;
    setCanPrompt(false);
    if (choice?.outcome === 'accepted') onSkip();
  }

  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  }

  const steps: React.ReactNode[] =
    platform === 'ios-safari' ? [
      <>Tap <strong>Share</strong> <ShareIcon /> at the bottom of the screen{typeof navigator !== 'undefined' && /iPad/.test(navigator.userAgent) ? ' (top right on iPad)' : ''}.</>,
      <>Scroll down and tap <strong>Add to Home Screen</strong> <PlusIcon />.</>,
      <>Tap <strong>Add</strong>. Then open <strong>{appName}</strong> from your home screen{who === 'client' ? ' and sign in with your email' : ''}.</>,
    ]
    : platform === 'ios-other' ? [
      <>Tap <strong>Share</strong> <ShareIcon /> next to the address bar.</>,
      <>Tap <strong>Add to Home Screen</strong> <PlusIcon />. Don’t see it? Open this page in <strong>Safari</strong> and do it there.</>,
      <>Tap <strong>Add</strong>, then open <strong>{appName}</strong> from your home screen.</>,
    ]
    : platform === 'android' ? [
      <>Tap the menu <DotsIcon /> at the top right of Chrome.</>,
      <>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</>,
      <>Tap <strong>Install</strong>, then open <strong>{appName}</strong> from your home screen.</>,
    ]
    : platform === 'in-app' ? [
      <>This opened inside another app, which can’t add it to your home screen.</>,
      <>Tap the menu (<strong>•••</strong> or <DotsIcon />) and choose <strong>Open in Safari</strong> or <strong>Open in browser</strong>.</>,
      <>Then follow the steps there to add <strong>{appName}</strong> to your home screen.</>,
    ]
    : [];

  return (
    <div style={{ minHeight: '100dvh', background: '#0a0a0a', color: '#fff', display: 'grid', alignContent: 'start', justifyItems: 'center', padding: 'calc(28px + env(safe-area-inset-top)) 22px calc(28px + env(safe-area-inset-bottom))' }}>
      <div style={{ width: '100%', maxWidth: 440, display: 'grid', gap: 22 }}>
        <img src="/new-thrive/logo-white.svg" alt="Thrive Creative Studios" style={{ height: 30, justifySelf: 'start' }} />
        <div style={{ display: 'grid', gap: 8 }}>
          <img src={who === 'admin' ? '/app/studio-180.png' : '/app/content-180.png'} alt="" width={72} height={72} style={{ borderRadius: 18, boxShadow: '0 0 0 1px #262626' }} />
          <h1 style={{ margin: '8px 0 0', fontSize: 32, fontWeight: 700, letterSpacing: '-0.07em', wordSpacing: '0.1em', lineHeight: 1.05 }}>
            {platform === 'desktop' ? `${appName} Works Best On Your Phone` : `Add ${appName} To Your Home Screen`}
          </h1>
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5, color: '#cfcfcf' }}>
            {who === 'client'
              ? 'Then sending me videos and photos from your camera roll is one tap away, like any other app.'
              : 'Watch what clients send and get posts approved from your phone, like any other app.'}
          </p>
        </div>

        {platform === 'android' && canPrompt && (
          <button type="button" onClick={install} style={btn(true)}>Install {appName}</button>
        )}

        {platform && platform !== 'desktop' && (
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
            {steps.map((st, i) => (
              <li key={i} style={{ display: 'grid', gridTemplateColumns: '36px 1fr', gap: 12, alignItems: 'center', padding: 14, borderRadius: 20, background: '#161616' }}>
                <span style={{ display: 'grid', placeItems: 'center', width: 36, height: 36, borderRadius: '50%', background: '#e50586', fontWeight: 700 }}>{i + 1}</span>
                <span style={{ display: 'block', fontSize: 16, lineHeight: 1.45 }}>{st}</span>
              </li>
            ))}
          </ol>
        )}

        {platform === 'desktop' && (
          <div style={{ display: 'grid', gap: 14, justifyItems: 'center', padding: 22, borderRadius: 24, background: '#161616', textAlign: 'center' }}>
            {qr ? <img src={qr} alt={`QR code for ${url}`} width={200} height={200} style={{ borderRadius: 14 }} /> : <div style={{ width: 200, height: 200 }} />}
            <span style={{ fontSize: 15, color: '#cfcfcf' }}>Point your phone’s camera here, or open</span>
            <strong style={{ fontSize: 17, wordBreak: 'break-all' }}>{url.replace(/^https?:\/\//, '')}</strong>
            <button type="button" onClick={copy} style={btn(false)}>{copied ? 'Copied' : 'Copy The Link'}</button>
          </div>
        )}

        {platform === 'ios-safari' && (
          <p style={{ margin: 0, fontSize: 13, color: '#9a9a9a' }}>The Share button is the square with an arrow. If you don’t see the bottom bar, scroll up a little or tap the bottom of the screen.</p>
        )}

        <button type="button" onClick={onSkip} style={btn(false)}>
          {platform === 'desktop' ? 'Use It Here Instead' : 'Skip, Use It In The Browser'}
        </button>
      </div>
    </div>
  );
}

function btn(primary: boolean): React.CSSProperties {
  return {
    all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
    minHeight: 52, padding: '0 22px', borderRadius: 999, fontWeight: 700, fontSize: 16, width: '100%',
    background: primary ? '#e50586' : 'transparent', color: '#fff', border: primary ? '1.5px solid #e50586' : '1.5px solid #3a3a3a',
  };
}
