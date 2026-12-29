// Google Ads on the Campaigns page. Spend and clicks come from a script inside
// Google Ads (scripts/google-ads-spend-sync.js → POST /api/ads/spend); what
// came of them comes from our own visits, inquiries and deals, matched on
// utm_campaign.
//
// Ads run all the time, so unlike print and email there is no window after a
// send: everything counted happened inside the chosen period.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { AD_CAMPAIGNS, STALE_SYNC_HOURS, slugForCampaign, type AdCampaignRow, type AdReport } from '@/lib/adCampaigns';
import { readAll } from '@/lib/analyticsReport';
import { botSessions } from '@/lib/botFilter';

const SYNCED_KEY = 'ads_spend_synced_at';
const DAY = 86_400_000;

const realDate = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const count = z.number().int().min(0).max(1_000_000_000);

export const spendSchema = z.array(z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(realDate, 'Not a real date'),
  campaignId: z.union([z.string(), z.number().int()]).transform(String).pipe(z.string().regex(/^\d{1,20}$/)),
  campaignName: z.string().trim().min(1).max(300),
  /** Dollars. */
  cost: z.number().min(0).max(1_000_000),
  clicks: count,
  impressions: count,
  conversions: z.number().min(0).max(1_000_000),
})).max(5000);

/** Save a sync. A day already here is overwritten. Throws if it can't be saved. */
export async function saveSpend(db: SupabaseClient, rows: z.infer<typeof spendSchema>): Promise<number> {
  const now = new Date().toISOString();
  // One row per day and campaign: Postgres refuses the same key twice in an upsert.
  const byKey = new Map(rows.map((r) => [`${r.date}|${r.campaignId}`, {
    date: r.date,
    campaign_id: r.campaignId,
    campaign_name: r.campaignName,
    cost_cents: Math.round(r.cost * 100),
    clicks: r.clicks,
    impressions: r.impressions,
    conversions: r.conversions,
    synced_at: now,
  }]));
  if (byKey.size) {
    const { error } = await db.from('ad_spend_daily').upsert([...byKey.values()], { onConflict: 'date,campaign_id' });
    if (error) throw new Error(error.message);
  }
  // Stamped even with no rows: paused campaigns send none, and that's still a sync.
  // admin_config has no unique key to upsert on.
  const stamp = { value: now, updated_at: now };
  const { data: had, error } = await db.from('admin_config').update(stamp).eq('key', SYNCED_KEY).select('key');
  if (error) throw new Error(error.message);
  if (!had?.length) {
    const { error: failed } = await db.from('admin_config').insert({ key: SYNCED_KEY, ...stamp });
    if (failed) throw new Error(failed.message);
  }
  return byKey.size;
}

/** Dallas days, as everywhere in admin. */
const dallasDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (at: string | Date) => dallasDay.format(new Date(at));

interface SpendRow { date: string; campaign_id: string; campaign_name: string; cost_cents: number; clicks: number; impressions: number }
interface ViewRow {
  created_at: string; session_id: string; is_landing: boolean; city: string | null; engaged_ms: number | null; interacted: boolean | null;
  utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; click_id: string | null;
}
interface InquiryRow {
  created_at: string; session_id: string | null; source: string | null; channel: string | null; utm_campaign: string | null;
  crm_contact_id: string | null; crm_deal_id: string | null;
}

/** Ad campaigns over the last `days` days, today included. */
export async function loadAdReport(db: SupabaseClient, days: number, now = new Date()): Promise<AdReport> {
  const today = dayOf(now);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * DAY).toISOString().slice(0, 10);
  const inPeriod = (at: string) => dayOf(at) >= from;
  // Midnight UTC is earlier than midnight in Dallas, so nothing is missed.
  const since = `${from}T00:00:00Z`;

  let ready = true;
  const [spend, views, inquiries, synced] = await Promise.all([
    readAll<SpendRow>((a, b) => db.from('ad_spend_daily')
      .select('date, campaign_id, campaign_name, cost_cents, clicks, impressions')
      .order('date').order('campaign_id').range(a, b))
      .catch((error: Error) => {
        if (!/ad_spend_daily/.test(error.message)) throw error;
        ready = false; // migration 099 not run yet
        return [] as SpendRow[];
      }),
    readAll<ViewRow>((a, b) => db.from('site_pageviews')
      .select('created_at, session_id, is_landing, city, engaged_ms, interacted, utm_source, utm_medium, utm_campaign, click_id')
      .gte('created_at', since).order('created_at').order('id').range(a, b)),
    // Every inquiry, not just the period's: a deal won now may have come in earlier.
    readAll<InquiryRow>((a, b) => db.from('contact_inquiries')
      .select('created_at, session_id, source, channel, utm_campaign, crm_contact_id, crm_deal_id')
      .order('created_at').order('id').range(a, b)),
    db.from('admin_config').select('value').eq('key', SYNCED_KEY).maybeSingle(),
  ]);

  const rows = new Map<string, AdCampaignRow>();
  const rowFor = (slug: string, name: string) => {
    let r = rows.get(slug);
    if (!r) { r = { slug, name, clicks: 0, impressions: 0, visits: 0, cost_cents: 0, responded: 0, leads: 0, won: 0, won_cents: 0 }; rows.set(slug, r); }
    return r;
  };
  for (const c of AD_CAMPAIGNS) rowFor(c.slug, c.name);

  // Rows come oldest first, so this ends on each campaign's latest name.
  const names = new Map(spend.map((s) => [s.campaign_id, s.campaign_name]));
  for (const s of spend) {
    const name = names.get(s.campaign_id)!;
    const r = rowFor(slugForCampaign(name) || s.campaign_id, name);
    r.name = name;
    if (s.date < from) continue;
    r.clicks += s.clicks; r.impressions += s.impressions; r.cost_cents += s.cost_cents;
  }
  const tagged = (tag: string | null) => (tag ? rows.get(tag.trim().toLowerCase()) : undefined);
  const unmatched = { visits: 0, inquiries: 0 };

  // Visits, one per session, by the tags it arrived with.
  const bots = botSessions(views, new Set(inquiries.map((i) => i.session_id).filter((s): s is string => Boolean(s))));
  const seen = new Set<string>();
  for (const v of views) {
    if (!v.is_landing || seen.has(v.session_id) || bots.has(v.session_id) || !inPeriod(v.created_at)) continue;
    seen.add(v.session_id);
    const r = tagged(v.utm_campaign);
    if (r) r.visits += 1;
    else if (v.click_id === 'gclid' || (v.utm_source?.toLowerCase() === 'google' && v.utm_medium?.toLowerCase() === 'cpc')) unmatched.visits += 1;
  }

  const people = new Map<AdCampaignRow, Set<string>>();
  /** Each deal belongs to the first campaign that brought it an inquiry. */
  const deals = new Map<string, AdCampaignRow>();
  for (const i of inquiries) {
    const r = tagged(i.utm_campaign);
    if (r && i.crm_deal_id && !deals.has(i.crm_deal_id)) deals.set(i.crm_deal_id, r);
    if (!inPeriod(i.created_at)) continue;
    if (!r) {
      if (i.channel === 'paid' && i.source === 'Google') unmatched.inquiries += 1;
      continue;
    }
    r.responded += 1;
    if (i.crm_contact_id) people.set(r, (people.get(r) ?? new Set()).add(i.crm_contact_id));
  }
  for (const [r, who] of people) r.leads = who.size;

  // Won inside the period, whenever the inquiry came in.
  const ids = [...deals.keys()];
  for (let n = 0; n < ids.length; n += 100) {
    const { data, error } = await db.from('crm_deals').select('id, value_cents, stage_changed_at').in('id', ids.slice(n, n + 100)).eq('stage', 'won');
    if (error) throw new Error(error.message);
    for (const d of data ?? []) {
      if (!inPeriod(d.stage_changed_at)) continue;
      const r = deals.get(d.id)!;
      r.won += 1;
      r.won_cents += d.value_cents ?? 0;
    }
  }

  const always = new Set(AD_CAMPAIGNS.map((c) => c.slug));
  const last_synced = typeof synced.data?.value === 'string' ? synced.data.value : null;
  return {
    days,
    campaigns: [...rows.values()]
      // Old campaigns drop off once nothing happened in the period.
      .filter((r) => always.has(r.slug) || r.clicks || r.impressions || r.cost_cents || r.visits || r.responded || r.won)
      .sort((a, b) => b.cost_cents - a.cost_cents || a.name.localeCompare(b.name)),
    unmatched,
    last_synced,
    stale: last_synced ? now.getTime() - Date.parse(last_synced) > STALE_SYNC_HOURS * 3_600_000 : false,
    ready,
  };
}
