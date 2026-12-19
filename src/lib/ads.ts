// Google Ads conversions. Browser only. The tag itself loads in
// components/GoogleTags.tsx, and only after a yes to advertising, so without
// consent (or with an ad blocker) there is no gtag and nothing is sent.

import { readConsent } from './consent';

export const GOOGLE_ADS_ID = 'AW-18142291257';

const SEND_TO = {
  /** Contact form inquiry (primary). */
  contact: `${GOOGLE_ADS_ID}/r5qHCKyzgNAdELnK9cpD`,
  /** Brand Color Check (secondary). */
  colorCheck: `${GOOGLE_ADS_ID}/wFtBCK-zgNAdELnK9cpD`,
  /** Booked call (primary). */
  booking: `${GOOGLE_ADS_ID}/DiOcCKq0gNAdELnK9cpD`,
} as const;

export type ConversionKind = keyof typeof SEND_TO;

/** Call once, after the server confirms the submission. Never throws. */
export function trackConversion(kind: ConversionKind): void {
  try {
    // Consent may have been taken back in another tab since the tag loaded.
    if (!readConsent()?.ads) return;
    const { gtag } = window as unknown as { gtag?: (...args: unknown[]) => void };
    gtag?.('event', 'conversion', { send_to: SEND_TO[kind] });
  } catch { /* an ad tag must never break a form */ }
}
