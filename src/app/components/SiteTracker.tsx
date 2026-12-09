'use client';

// Records page views for the admin analytics dashboard and the CRM's
// Visitors page. No cookies: the session id lives in sessionStorage (gone
// when the tab closes); a random visitor id and the first visit's source are
// kept in localStorage, with consent (src/lib/consent.ts), so return visits are recognised and an inquiry can
// say how this person first found the site.
//
// Admin, portal and proposal pages are never tracked, and neither is any
// browser that has signed in to /admin (see markThisBrowserAsAdmin).
//
// The first scroll, tap, click or key press on a page is reported too, so
// the admin reports can leave out bots that load pages like a browser but
// never touch them (src/lib/botFilter.ts).

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { PRIVATE_PATH, readConsent } from '@/lib/consent';

const SESSION_KEY = 'thrive_sid';
const VISITOR_KEY = 'thrive_vid';
const SESSION_SEEN_KEY = 'thrive_sid_seen';
const FIRST_TOUCH_KEY = 'thrive_first_touch';
const NO_TRACK_KEY = 'thrive_no_track';
const SESSION_IDLE_MS = 30 * 60_000;

export interface FirstTouch {
  ref: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  click: string | null;
  landing: string;
  at: string;
}

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function randomId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Stop counting this browser's visits. Called when admin signs in. */
export function markThisBrowserAsAdmin(excluded = true) {
  const ls = storage('local');
  if (!ls) return;
  if (excluded) ls.setItem(NO_TRACK_KEY, '1');
  else ls.removeItem(NO_TRACK_KEY);
}

export function isBrowserExcluded() {
  return storage('local')?.getItem(NO_TRACK_KEY) === '1';
}

/** What the contact form sends so an inquiry can be traced to its visit. */
export function readAttribution(): { sessionId: string | null; firstTouch: FirstTouch | null } {
  const ss = storage('session');
  const ls = storage('local');
  let firstTouch: FirstTouch | null = null;
  try {
    firstTouch = JSON.parse(ls?.getItem(FIRST_TOUCH_KEY) ?? 'null');
  } catch {
    firstTouch = null;
  }
  return { sessionId: ss?.getItem(SESSION_KEY) ?? null, firstTouch };
}

function send(body: object, beacon = false): Promise<{ id?: string } | null> {
  const json = JSON.stringify(body);
  if (beacon && navigator.sendBeacon) {
    navigator.sendBeacon('/api/track', new Blob([json], { type: 'text/plain' }));
    return Promise.resolve(null);
  }
  return fetch('/api/track', { method: 'POST', body: json, keepalive: true, headers: { 'Content-Type': 'text/plain' } })
    .then((r) => (r.status === 200 ? r.json() : null))
    .catch(() => null);
}

export function SiteTracker() {
  const pathname = usePathname();
  // The current page's row and how long it has been visible.
  const current = useRef<{ id: string | null; sid: string; visibleSince: number | null; ms: number } | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!pathname || PRIVATE_PATH.test(pathname) || isBrowserExcluded() || navigator.webdriver) return;

    // Declined (or Global Privacy Control): nothing at all. Not asked yet: the
    // visit is counted but nothing is kept to recognise them by next time.
    const consent = readConsent();
    if (consent && !consent.analytics) return;
    const remember = Boolean(consent?.analytics);

    const ss = storage('session');
    const now = Date.now();
    let sid = ss?.getItem(SESSION_KEY) ?? null;
    const lastSeen = Number(ss?.getItem(SESSION_SEEN_KEY) ?? 0);
    const landing = !sid || now - lastSeen > SESSION_IDLE_MS;
    if (landing) {
      sid = randomId();
      ss?.setItem(SESSION_KEY, sid);
    }
    ss?.setItem(SESSION_SEEN_KEY, String(now));

    const params = new URLSearchParams(window.location.search);
    const click = ['gclid', 'fbclid', 'msclkid'].find((k) => params.has(k)) ?? null;
    // document.referrer is only meaningful for the page the visitor arrived on.
    const ref = landing && document.referrer ? document.referrer : null;

    const ls = storage('local');
    let vid = ls?.getItem(VISITOR_KEY) ?? null;
    if (remember && (!vid || !/^[a-f0-9]{32}$/.test(vid))) {
      vid = randomId();
      ls?.setItem(VISITOR_KEY, vid);
    }

    if (landing) {
      if (remember && ls && !ls.getItem(FIRST_TOUCH_KEY)) {
        const first: FirstTouch = {
          ref,
          utm_source: params.get('utm_source'),
          utm_medium: params.get('utm_medium'),
          utm_campaign: params.get('utm_campaign'),
          click,
          landing: pathname,
          at: new Date().toISOString(),
        };
        ls.setItem(FIRST_TOUCH_KEY, JSON.stringify(first));
      }
    }

    const page = { id: null as string | null, sid: sid!, visibleSince: document.visibilityState === 'visible' ? now : null, ms: 0, interacted: false };
    current.current = page;

    void send({
      t: 'pv',
      sid,
      vid: remember && ls ? vid : null,
      path: pathname,
      landing,
      ref,
      utm_source: landing ? params.get('utm_source') : null,
      utm_medium: landing ? params.get('utm_medium') : null,
      utm_campaign: landing ? params.get('utm_campaign') : null,
      utm_content: landing ? params.get('utm_content') : null,
      utm_term: landing ? params.get('utm_term') : null,
      click: landing ? click : null,
    }).then((res) => {
      if (res?.id) page.id = res.id;
      if (page.interacted) report();
    });

    const visibleMs = () => page.ms + (page.visibleSince != null ? Date.now() - page.visibleSince : 0);
    const report = () => {
      if (page.id) void send({ t: 'engage', id: page.id, sid: page.sid, ms: Math.round(visibleMs()), i: page.interacted }, true);
    };
    const flush = () => {
      page.ms = visibleMs();
      page.visibleSince = null;
      report();
    };
    // Not 'scroll': the page scrolls itself on navigation. Wheel, touch and
    // keys cover a person scrolling.
    const INTERACTIONS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    const onInteract = (e: Event) => {
      if (!e.isTrusted || page.interacted) return;
      page.interacted = true;
      for (const type of INTERACTIONS) window.removeEventListener(type, onInteract, true);
      report();
    };
    for (const type of INTERACTIONS) window.addEventListener(type, onInteract, { capture: true, passive: true });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
      else page.visibleSince = Date.now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);

    return () => {
      // Navigating to another page in the app: report this one's time.
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      for (const type of INTERACTIONS) window.removeEventListener(type, onInteract, true);
      flush();
    };
  }, [pathname]);

  return null;
}
