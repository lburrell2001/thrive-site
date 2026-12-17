'use client';

// The client content app (094): only the content tool, nothing else of the
// portal. First visit on a phone (not opened from the home screen): how to add
// it to the home screen. Then sign in with an email code, right here (a
// home-screen app on iPhone keeps its own sign-in, separate from Safari's).

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { Session } from '@supabase/supabase-js';
import { supabasePortal } from '@/lib/supabasePortal';
import { portalTrack } from '@/lib/portalTrack';
import ContentTool from '@/components/content/ContentTool';
import InstallGuide, { isStandalone, useBrowser } from '@/components/content/InstallGuide';
import s from '@/components/content/content.module.css';

const SKIP_KEY = 'thrive-content-install-skipped';
const SIGNIN_KEY = 'thrive-content-signin';

export default function Page() {
  return <Suspense fallback={null}><ContentApp /></Suspense>;
}

type Me = { name: string; company: string };

function ContentApp() {
  const focus = useSearchParams().get('post');
  const [ready, setReady] = useState(false);
  const [choice, setGuide] = useState<boolean | null>(null);
  // Opened from a link (a text, an email), not the home screen: show how to install, once.
  const firstGuide = useBrowser(() => !isStandalone() && localStorage.getItem(SKIP_KEY) !== '1');
  const guide = choice ?? firstGuide ?? false;
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    supabasePortal.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data: sub } = supabasePortal.auth.onAuthStateChange((_e, sess) => setSession(sess));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    fetch('/api/portal/me', { headers: { Authorization: `Bearer ${session.access_token}` } })
      .then(async (res) => {
        if (res.status === 403) {
          await supabasePortal.auth.signOut();
          setError('That email doesn’t have a Thrive client account. Use the email Lauren has for you.');
          return;
        }
        const j = (await res.json()) as { profile?: { full_name: string; company_name: string } };
        setMe({ name: j.profile?.full_name || session.user.email?.split('@')[0] || '', company: j.profile?.company_name || '' });
      })
      .catch(() => setMe({ name: '', company: '' }));
  }, [session]);

  if (!ready) return <div style={{ minHeight: '100dvh', background: '#0a0a0a' }} />;

  if (guide) {
    return <InstallGuide appName="Thrive Content" path="/send" who="client" onSkip={() => { localStorage.setItem(SKIP_KEY, '1'); setGuide(false); }} />;
  }

  if (!session) return <SignIn error={error} onShowGuide={() => setGuide(true)} />;

  const first = (me?.name || '').split(' ')[0];
  return (
    <div style={{ minHeight: '100dvh', background: '#fff' }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 10, background: '#0a0a0a', color: '#fff', padding: 'calc(12px + env(safe-area-inset-top)) 18px 12px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <img src="/new-thrive/logo-white.svg" alt="Thrive" style={{ height: 22 }} />
        <span style={{ flex: 1, fontSize: 14, color: '#cfcfcf', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{first ? `Hi, ${first}` : ''}</span>
        <AppMenu onInstall={() => setGuide(true)} />
      </header>
      <main style={{ padding: '20px 18px calc(110px + env(safe-area-inset-bottom))', maxWidth: 760, margin: '0 auto' }}>
        <ContentTool mode="app" focusPost={focus} />
      </main>
    </div>
  );
}

function AppMenu({ onInstall }: { onInstall: () => void }) {
  const [open, setOpen] = useState(false);
  const standalone = typeof window !== 'undefined' && isStandalone();
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}
        style={{ all: 'unset', cursor: 'pointer', width: 36, height: 36, display: 'grid', placeItems: 'center', borderRadius: '50%', border: '1px solid #333', fontSize: 18 }}>⋯</button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: 44, background: '#fff', color: '#0a0a0a', borderRadius: 18, boxShadow: '0 12px 40px rgba(0,0,0,.25)', padding: 6, minWidth: 220, display: 'grid' }}>
          {!standalone && <button type="button" style={menuItem} onClick={() => { setOpen(false); onInstall(); }}>Add To Home Screen</button>}
          <a href="/portal/dashboard" style={menuItem}>Open My Full Portal</a>
          <button type="button" style={menuItem} onClick={() => supabasePortal.auth.signOut()}>Sign Out</button>
        </div>
      )}
    </div>
  );
}

const menuItem: React.CSSProperties = { all: 'unset', cursor: 'pointer', padding: '12px 14px', borderRadius: 12, fontWeight: 600, fontSize: 15 };

// ------------------------------------------------------------ sign in

function SignIn({ error: outer, onShowGuide }: { error: string; onShowGuide: () => void }) {
  // Kept across a reload: on iPhone the app may restart while they fetch the code.
  const [fresh] = useState(() => {
    const saved = JSON.parse(localStorage.getItem(SIGNIN_KEY) ?? 'null') as { email: string; at: number } | null;
    return saved && Date.now() - saved.at < 15 * 60_000 ? saved : null;
  });
  const [email, setEmail] = useState(fresh?.email ?? '');
  const [step, setStep] = useState<'email' | 'code'>(fresh ? 'code' : 'email');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(outer);
  const [texted, setTexted] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/portal/auth/send-otp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim() }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string; texted?: boolean };
      if (!res.ok) throw new Error(j.error ?? 'Could not send a code. Try again.');
      setTexted(Boolean(j.texted));
      localStorage.setItem(SIGNIN_KEY, JSON.stringify({ email: email.trim(), at: Date.now() }));
      setStep('code');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send a code.');
    }
    setBusy(false);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const { error: err } = await supabasePortal.auth.verifyOtp({ email: email.trim(), token: code.replace(/\D/g, ''), type: 'email' });
    if (err) {
      setError('That code didn’t work. Check it, or send a new one.');
      setBusy(false);
      return;
    }
    localStorage.removeItem(SIGNIN_KEY);
    portalTrack('sign_in', { label: 'Signed in to the content app' });
  }

  const input: React.CSSProperties = { boxSizing: 'border-box', width: '100%', minHeight: 54, padding: '0 18px', borderRadius: 18, border: '1.5px solid #333', background: '#161616', color: '#fff', font: 'inherit', fontSize: 17 };

  return (
    <div style={{ minHeight: '100dvh', background: '#0a0a0a', color: '#fff', display: 'grid', alignContent: 'center', justifyItems: 'center', padding: 'calc(24px + env(safe-area-inset-top)) 22px calc(24px + env(safe-area-inset-bottom))' }}>
      <div style={{ width: '100%', maxWidth: 400, display: 'grid', gap: 20 }}>
        <img src="/app/content-180.png" alt="" width={64} height={64} style={{ borderRadius: 16 }} />
        <div>
          <h1 style={{ margin: 0, fontSize: 30, fontWeight: 700, letterSpacing: '-0.07em', wordSpacing: '0.1em' }}>{step === 'email' ? 'Sign In To Send Content' : 'Check Your Email'}</h1>
          <p style={{ margin: '8px 0 0', color: '#cfcfcf', fontSize: 15, lineHeight: 1.5 }}>
            {step === 'email'
              ? 'Use the email I have for you. I’ll send you a code. No password needed.'
              : `I sent a code to ${email}${texted ? ' and to your phone' : ''}. Type it here.`}
          </p>
        </div>
        {step === 'email' ? (
          <form onSubmit={send} style={{ display: 'grid', gap: 12 }}>
            <input type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" style={input} aria-label="Email" />
            <button type="submit" className={`${s.btn} ${s.full}`} style={{ background: '#e50586', borderColor: '#e50586', color: '#fff' }} disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Send Me A Code'}</button>
          </form>
        ) : (
          <form onSubmit={verify} style={{ display: 'grid', gap: 12 }}>
            <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder="Code" style={{ ...input, fontSize: 24, letterSpacing: '0.3em', textAlign: 'center' }} aria-label="Code" autoFocus />
            <button type="submit" className={`${s.btn} ${s.full}`} style={{ background: '#e50586', borderColor: '#e50586', color: '#fff' }} disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Sign In'}</button>
            <button type="button" onClick={() => { localStorage.removeItem(SIGNIN_KEY); setStep('email'); setCode(''); }} style={{ all: 'unset', cursor: 'pointer', textAlign: 'center', color: '#9a9a9a', fontSize: 14, padding: 8 }}>Use a different email or send a new code</button>
          </form>
        )}
        {error && <p style={{ margin: 0, color: '#ff6bb5', fontWeight: 600 }}>{error}</p>}
        {typeof window !== 'undefined' && !isStandalone() && (
          <button type="button" onClick={onShowGuide} style={{ all: 'unset', cursor: 'pointer', color: '#9a9a9a', fontSize: 14, textAlign: 'center' }}>How to add this to your home screen</button>
        )}
      </div>
    </div>
  );
}
