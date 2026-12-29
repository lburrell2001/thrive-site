-- 099: Google Ads spend on the Campaigns page, and ad keywords in analytics.
--
-- ad_spend_daily is filled by POST /api/ads/spend, which a script inside
-- Google Ads calls once a day (scripts/google-ads-spend-sync.js). One row per
-- campaign per day; re-sending a day overwrites it, because Google revises
-- recent days. When it last synced is in admin_config (ads_spend_synced_at).
-- Same posture as the CRM: RLS on, no policies; server routes only.
-- Re-runnable.

create table if not exists public.ad_spend_daily (
  -- A day in the Google Ads account's time zone.
  date           date not null,
  campaign_id    text not null,
  campaign_name  text not null,
  cost_cents     integer not null default 0 check (cost_cents >= 0),
  clicks         integer not null default 0 check (clicks >= 0),
  impressions    integer not null default 0 check (impressions >= 0),
  -- Google can credit part of a conversion to a campaign.
  conversions    numeric(12, 2) not null default 0 check (conversions >= 0),
  synced_at      timestamptz not null default now(),
  primary key (date, campaign_id)
);

alter table public.ad_spend_daily enable row level security;
revoke all on public.ad_spend_daily from anon, authenticated;

-- The keyword behind an ad click (utm_term), on landings only.
alter table public.site_pageviews add column if not exists utm_term text;

-- An ad click with no referrer was named "Direct"; new ones are named Google.
update public.site_pageviews set source = 'Google'
where click_id = 'gclid' and source = 'Direct' and utm_source is null;
