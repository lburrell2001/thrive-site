// Which Google Ads campaign goes with which utm_campaign tag.
//
// A campaign's tag is its name, lowercased with dashes ("True Color – DFW" →
// true-color-dfw), so a new campaign needs nothing here as long as its URL
// suffix follows that. Add one to the list only when its tag doesn't match its
// name, or it was renamed in Google Ads after its links went out.

export interface AdCampaign {
  /** utm_campaign in the campaign's URL suffix. */
  slug: string;
  /** Shown until Google sends its own name. */
  name: string;
  /** Names in Google Ads that don't turn into the slug by themselves. */
  googleNames?: string[];
}

/** These always have a row, even before the first sync. */
export const AD_CAMPAIGNS: AdCampaign[] = [
  { slug: 'true-color-dfw', name: 'True Color – DFW' },
  { slug: 'true-color-amarillo', name: 'True Color – Amarillo' },
];

export function slugForCampaign(googleName: string): string {
  const listed = AD_CAMPAIGNS.find((c) => c.googleNames?.includes(googleName));
  if (listed) return listed.slug;
  return googleName.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export const AD_RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
] as const;

/** Warn once Google hasn't sent anything for this long. */
export const STALE_SYNC_HOURS = 48;

export interface AdCampaignRow {
  slug: string;
  name: string;
  clicks: number;
  impressions: number;
  /** Visits we recorded with this tag, bots left out. */
  visits: number;
  cost_cents: number;
  /** Inquiries, booked calls included. */
  responded: number;
  /** Different people among them who are in the CRM. */
  leads: number;
  won: number;
  won_cents: number;
}

export interface AdReport {
  days: number;
  campaigns: AdCampaignRow[];
  /** Google ad visits and inquiries whose tag matches no campaign. */
  unmatched: { visits: number; inquiries: number };
  last_synced: string | null;
  /** Last sync is more than STALE_SYNC_HOURS ago. */
  stale: boolean;
  /** False until migration 099 is run. */
  ready: boolean;
}
