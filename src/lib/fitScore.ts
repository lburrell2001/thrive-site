// The fit score: six signals out of 10, and where the total sends someone.
// Scored from the application people fill out at /apply (src/lib/application.ts)
// and stored on crm_contacts.fit (085). Pure. Scores made by hand before
// Dec 2026 have the same signals, plus guesses, automatic nos and an offer.
// Lauren can also score someone who hasn't applied (manualFit); if they apply,
// their score replaces it and hers is kept as `estimate`.

import type { Application } from './application';

export const FIT_SIGNALS = [
  { key: 'founder', label: 'Founder-Led', max: 2 },
  { key: 'story', label: 'Real Story', max: 2 },
  { key: 'visual', label: 'Visual', max: 2 },
  { key: 'budget', label: 'Budget', max: 2 },
  { key: 'bold', label: 'Wants Bold', max: 1 },
  { key: 'local', label: 'Local', max: 1 },
] as const;
export type FitSignal = (typeof FIT_SIGNALS)[number]['key'];

export const AUTO_NOS = [
  { key: 'price', label: 'Wants a full brand or site below my starter price' },
  { key: 'safe', label: 'Wants safe, minimal, “look like the big brands”' },
  { key: 'committee', label: 'No owner in the room (a committee or corporate brand team)' },
  { key: 'spec', label: 'Asks for free spec work before any agreement' },
] as const;

export const FIT_OFFERS = [
  { key: 'true_color', label: 'True Color' },
  { key: 'brand_refresh', label: 'Brand Refresh' },
  { key: 'website', label: 'Website Only' },
] as const;

export interface Fit {
  scores: Record<FitSignal, number>;
  /** Investment under $800, or disqualified by Lauren: the total never passes 3. */
  capped?: boolean;
  /** Set when they scored themselves by applying. */
  application?: Application;
  fit_source?: 'manual' | 'application';
  /** Lauren's own score, from before they applied. */
  estimate?: Omit<Fit, 'application' | 'estimate'>;
  /** Manual scores: ruled out, and why. */
  disqualified?: string;
  // Only on scores made by hand:
  guesses: FitSignal[];
  auto_no: (typeof AUTO_NOS)[number]['key'][];
  offer: (typeof FIT_OFFERS)[number]['key'] | null;
  note: string;
}

export function fitTotal(fit: Pick<Fit, 'scores' | 'capped'>): number {
  const n = FIT_SIGNALS.reduce((sum, x) => sum + (fit.scores[x.key] ?? 0), 0);
  return fit.capped ? Math.min(n, 3) : n;
}

/** The six checkboxes of a manual score. Who owns the business is never scored (Section 1981). */
export const MANUAL_LABEL: Record<FitSignal, string> = {
  founder: 'Owner runs it',
  story: 'Has a real story',
  visual: 'Visual product (health, beauty, food, retail, hospitality)',
  budget: 'Likely has budget',
  bold: 'Wants bold, colorful work',
  local: 'In DFW or Amarillo',
};

export function manualFit(yes: FitSignal[], disqualified: boolean, reason: string): Fit {
  return {
    fit_source: 'manual',
    scores: Object.fromEntries(FIT_SIGNALS.map((x) => [x.key, yes.includes(x.key) ? x.max : 0])) as Fit['scores'],
    ...(disqualified ? { capped: true, disqualified: reason } : {}),
    guesses: [], auto_no: [], offer: null, note: '',
  };
}

/** What Lauren scored by hand: the score itself, or the estimate under an application's. */
export function ownScore(fit: Fit | null | undefined): Fit['estimate'] | null {
  if (!fit) return null;
  if (fit.application) return fit.estimate ?? null;
  return fit;
}

export type FitRoute = 'warm' | 'nurture' | 'pass';
export const ROUTE_LABEL: Record<FitRoute, string> = { warm: 'Warm List', nurture: 'Nurture', pass: 'Pass' };

/** 7+ warm, 4–6 nurture, 3 or below pass; any automatic no is a pass whatever the score. */
export function fitRoute(fit: Pick<Fit, 'scores' | 'capped' | 'auto_no'>): FitRoute {
  if (fit.auto_no.length) return 'pass';
  const n = fitTotal(fit);
  return n >= 7 ? 'warm' : n >= 4 ? 'nurture' : 'pass';
}
