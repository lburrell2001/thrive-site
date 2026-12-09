// Thrive's fit filter: six signals out of 10, four automatic nos, and where
// the total sends someone. Pure, shared by the admin forms and the routes
// that require it (src/lib/fitGate.ts). Stored on crm_contacts.fit (085).

import { z } from 'zod';

export const FIT_SIGNALS = [
  { key: 'founder', label: 'Founder-Led', ask: 'Does the owner run it and answer their own DMs?', max: 2 },
  { key: 'story', label: 'Real Story', ask: 'Is there heritage, a mission, or a reason they started?', max: 2 },
  { key: 'visual', label: 'Visual', ask: 'Is it a visual product or space (health, beauty, food, retail, hospitality)?', max: 2 },
  { key: 'budget', label: 'Budget', ask: 'Are they already selling, with budget for a project or monthly retainer?', max: 2 },
  { key: 'bold', label: 'Wants Bold', ask: 'Do they want bold, warm, colorful work, not “clean it up like everyone else”?', max: 1 },
  { key: 'local', label: 'Owned + Local', ask: 'Black-owned or woman-owned, in DFW or Amarillo?', max: 1 },
] as const;
export type FitSignal = (typeof FIT_SIGNALS)[number]['key'];

export const AUTO_NOS = [
  { key: 'price', label: 'Wants a full brand or site below my starter price' },
  { key: 'safe', label: 'Wants safe, minimal, “look like the big brands”' },
  { key: 'committee', label: 'No owner in the room (a committee or corporate brand team)' },
  { key: 'spec', label: 'Asks for free spec work before any agreement' },
] as const;
export type AutoNo = (typeof AUTO_NOS)[number]['key'];

export const FIT_OFFERS = [
  { key: 'true_color', label: 'True Color' },
  { key: 'brand_refresh', label: 'Brand Refresh' },
  { key: 'website', label: 'Website Only' },
] as const;
export type FitOffer = (typeof FIT_OFFERS)[number]['key'];

const points = (max: number) => z.number().int().min(0).max(max);
const signalKeys = FIT_SIGNALS.map((x) => x.key) as [FitSignal, ...FitSignal[]];
const noKeys = AUTO_NOS.map((x) => x.key) as [AutoNo, ...AutoNo[]];
const offerKeys = FIT_OFFERS.map((x) => x.key) as [FitOffer, ...FitOffer[]];

/** All six signals must be answered. */
export const fitSchema = z.object({
  scores: z.object({
    founder: points(2), story: points(2), visual: points(2), budget: points(2), bold: points(1), local: points(1),
  }),
  /** Signals that are a guess, to confirm. */
  guesses: z.array(z.enum(signalKeys)).max(6).default([]),
  auto_no: z.array(z.enum(noKeys)).max(4).default([]),
  offer: z.enum(offerKeys).nullish().transform((v) => v ?? null),
  note: z.string().trim().max(1000).default(''),
});
export type Fit = z.infer<typeof fitSchema>;

/** A score being filled in: signals not answered yet are missing. */
export type FitDraft = Omit<Fit, 'scores'> & { scores: Partial<Record<FitSignal, number>> };
export const emptyFit = (): FitDraft => ({ scores: {}, guesses: [], auto_no: [], offer: null, note: '' });

export const fitTotal = (fit: { scores: Partial<Record<FitSignal, number>> }) => FIT_SIGNALS.reduce((n, x) => n + (fit.scores[x.key] ?? 0), 0);
export const fitComplete = (d: FitDraft): d is Fit => FIT_SIGNALS.every((x) => typeof d.scores[x.key] === 'number');

export type FitRoute = 'warm' | 'nurture' | 'pass';
export const ROUTE_LABEL: Record<FitRoute, string> = { warm: 'Warm List', nurture: 'Nurture', pass: 'Pass' };

/** 7+ warm, 4–6 nurture, 3 or below pass; any automatic no is a pass whatever the score. */
export function fitRoute(fit: Pick<FitDraft, 'scores' | 'auto_no'>): FitRoute {
  if (fit.auto_no.length) return 'pass';
  const n = fitTotal(fit);
  return n >= 7 ? 'warm' : n >= 4 ? 'nurture' : 'pass';
}
