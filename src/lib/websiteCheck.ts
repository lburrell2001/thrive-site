// Website Check's choices and what's stored on the inquiry (site_audit, 086). Pure.

export const WEBSITE_CHECK = 'Website Check';
export const COLOR_CHECK = 'Brand Color Check';

export const GOALS = {
  get_bookings: 'Get bookings',
  sell_products: 'Sell products',
  get_calls_or_quotes: 'Get calls or quote requests',
  look_legit: 'Look legit',
  other: 'Something else',
} as const;
export type Goal = keyof typeof GOALS;

/** null = couldn't tell. */
export type Check = { ok: boolean | null; detail?: string };

export interface SiteAudit {
  form: { no_site: boolean; sells: string; goal: Goal; heard: string };
  url: string | null;
  /** none: no site to look at. */
  status: 'none' | 'running' | 'done';
  at: string;
  pagespeed?: { performance: number | null; accessibility: number | null; seo: number | null; best_practices: number | null; lcp_ms: number | null; cls: number | null } | null;
  pagespeed_error?: string | null;
  page?: { title: Check; description: Check; viewport: Check; contact: Check; https: Check; og_image: Check } | null;
  page_error?: string | null;
}
