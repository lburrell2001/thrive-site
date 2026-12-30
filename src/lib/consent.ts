// What a visitor has agreed to (the banner in components/CookieConsent.tsx).
// Nothing optional loads until they say yes: `analytics` is Opinly, Vercel
// Analytics and the return-visitor ID; `ads` is Google Ads and Tag Manager.
// A browser sending Global Privacy Control counts as no to both.
// The Privacy and Cookie Policies describe this; keep them true.

import { useSyncExternalStore } from 'react';

export interface Consent { analytics: boolean; ads: boolean }

const KEY = 'thrive_consent';
const CHANGED = 'thrive:consent';
const OPEN = 'thrive:consent-open';

/**
 * Pages whose address or content is private (client links carry a key,
 * the application has a contact's ID and budget). No analytics or ad script ever runs on them.
 */
export const PRIVATE_PATH = /^\/(admin|portal|p|e|plan|intern-agreement|review|newsletter|apply|api)(\/|$)|^\/book\/./;

export function hasPrivacySignal(): boolean {
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

function raw(): string {
  try {
    if (hasPrivacySignal()) return 'gpc';
    return window.localStorage.getItem(KEY) ?? 'none';
  } catch {
    // Storage blocked: there's nowhere to keep a choice, so don't track or ask.
    return 'gpc';
  }
}

/** null = not asked yet. */
export function parseConsent(value: string): Consent | null {
  if (value === 'gpc') return { analytics: false, ads: false };
  try {
    const c = JSON.parse(value) as Partial<Consent>;
    return { analytics: c.analytics === true, ads: c.ads === true };
  } catch {
    return null;
  }
}

export function readConsent(): Consent | null {
  return parseConsent(raw());
}

function clearOptional(all: Consent) {
  const ls = window.localStorage;
  if (!all.analytics) {
    for (const k of ['thrive_vid', 'thrive_first_touch']) ls.removeItem(k);
    for (const k of Object.keys(ls)) if (/opinly/i.test(k)) ls.removeItem(k);
    for (const k of ['thrive_sid', 'thrive_sid_seen']) window.sessionStorage.removeItem(k);
  }
  if (!all.ads) {
    // Google's cookies are set on the widest domain it can; expire every level.
    const host = window.location.hostname.split('.');
    for (const pair of document.cookie.split('; ')) {
      const name = pair.split('=')[0];
      if (!/^_(gcl|ga|gid)/.test(name)) continue;
      document.cookie = `${name}=; Max-Age=0; path=/`;
      for (let i = 0; i < host.length - 1; i++) document.cookie = `${name}=; Max-Age=0; path=/; domain=.${host.slice(i).join('.')}`;
    }
  }
}

export function saveConsent(next: Consent) {
  const before = readConsent();
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...next, at: new Date().toISOString() }));
    clearOptional(next);
  } catch { /* storage blocked */ }
  // A script that's already running can't be unloaded, so taking back a yes reloads the page.
  if ((before?.analytics && !next.analytics) || (before?.ads && !next.ads)) window.location.reload();
  else window.dispatchEvent(new Event(CHANGED));
}

export const openConsent = () => window.dispatchEvent(new Event(OPEN));
export function onOpenConsent(run: () => void) {
  window.addEventListener(OPEN, run);
  return () => window.removeEventListener(OPEN, run);
}

function subscribe(run: () => void) {
  window.addEventListener(CHANGED, run);
  window.addEventListener('storage', run);
  return () => { window.removeEventListener(CHANGED, run); window.removeEventListener('storage', run); };
}

/** 'server' until the browser knows; then their choice, or null if they haven't made one. */
export function useConsent(): Consent | null | 'server' {
  const value = useSyncExternalStore(subscribe, raw, () => 'server');
  return value === 'server' ? 'server' : parseConsent(value);
}
