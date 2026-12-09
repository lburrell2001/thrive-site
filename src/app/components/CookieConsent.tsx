'use client';

// The cookie banner. Saying no is as easy as saying yes, nothing is ticked
// for them, and "Cookie settings" in the footer brings it back. Not a pop-up:
// the page stays usable while it's open.

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { hasPrivacySignal, onOpenConsent, openConsent, PRIVATE_PATH, readConsent, saveConsent, useConsent, type Consent } from '@/lib/consent';
import s from './CookieConsent.module.css';

const NONE: Consent = { analytics: false, ads: false };

export function CookieSettingsButton({ className }: { className?: string }) {
  return <button type="button" className={className} onClick={openConsent}>Cookie settings</button>;
}

export function CookieConsent() {
  const pathname = usePathname() ?? '';
  const consent = useConsent();
  const [reopened, setReopened] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [pick, setPick] = useState<Consent>(NONE);
  const box = useRef<HTMLElement>(null);

  useEffect(() => onOpenConsent(() => {
    setPick(readConsent() ?? NONE);
    setChoosing(true);
    setReopened(true);
  }), []);

  useEffect(() => { if (reopened) box.current?.focus(); }, [reopened]);

  if (consent === 'server' || PRIVATE_PATH.test(pathname) || (consent && !reopened)) return null;

  const signal = reopened && hasPrivacySignal();
  const done = (next: Consent) => { setReopened(false); setChoosing(false); saveConsent(next); };

  return (
    <section ref={box} tabIndex={-1} className={s.banner} aria-label="Cookie choices">
      {signal ? (
        <>
          <p>Your browser asks sites not to track you, so optional cookies and analytics are off here. Read our <Link href="/cookies">Cookie Policy</Link>.</p>
          <div className={s.actions}><button type="button" className={s.btn} onClick={() => setReopened(false)}>Close</button></div>
        </>
      ) : (
        <>
          <p>We’d like to use analytics and ad cookies to see what’s working. They stay off unless you say yes. Read our <Link href="/cookies">Cookie Policy</Link>.</p>
          {choosing && (
            <fieldset className={s.choices}>
              <legend>Choose what’s okay</legend>
              <label><input type="checkbox" checked disabled /><span><strong>Necessary.</strong> Sign-in, payments and this choice. Always on.</span></label>
              <label><input type="checkbox" checked={pick.analytics} onChange={(e) => setPick({ ...pick, analytics: e.target.checked })} /><span><strong>Analytics.</strong> Which pages and articles people find useful.</span></label>
              <label><input type="checkbox" checked={pick.ads} onChange={(e) => setPick({ ...pick, ads: e.target.checked })} /><span><strong>Advertising.</strong> Whether our Google ads work, and showing you our ads elsewhere.</span></label>
            </fieldset>
          )}
          <div className={s.actions}>
            <button type="button" className={s.btn} onClick={() => done({ analytics: true, ads: true })}>Accept all</button>
            <button type="button" className={s.btn} onClick={() => done(NONE)}>Necessary only</button>
            {choosing
              ? <button type="button" className={s.btnLine} onClick={() => done(pick)}>Save my choices</button>
              : <button type="button" className={s.btnLine} onClick={() => setChoosing(true)}>Choose</button>}
          </div>
        </>
      )}
    </section>
  );
}
