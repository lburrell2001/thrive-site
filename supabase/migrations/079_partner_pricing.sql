-- 079: subcontractor (agency partner) pricing.
--
-- price_items.partner_price: what an agency partner pays (null = standard);
-- price_items.partner_only: offered only when an estimate has subcontractor
-- pricing on. Lines added from the price list carry both prices
-- ("| Standard $650 | Partner $450"), so the estimate's toggle can switch them.
--
-- estimates.partner_pricing: the toggle (on by default for clients tagged
-- "Subcontract partner"); partner_show_standard: print "Standard $650 ·
-- Partner $450" on partner lines; partner_social: the "Partner – Social media
-- management" settings (months, posts per month, mix, platforms, community).
-- The social rates live in admin_config (key partner_rates), not here.
--
-- Seeds a "Partner services" category and adds partner prices to the
-- matching services already in the price list. Safe to run more than once.

alter table public.price_items
  add column if not exists partner_price numeric(12, 2) check (partner_price is null or partner_price >= 0),
  add column if not exists partner_only boolean not null default false;

alter table public.estimates
  add column if not exists partner_pricing boolean not null default false,
  add column if not exists partner_show_standard boolean not null default true,
  add column if not exists partner_social jsonb;

-- Partner prices on services that already exist.
update public.price_items set partner_price = 150 where name = 'Event flyer set' and partner_price is null;
update public.price_items set partner_price = 115 where name = 'Email campaign design' and partner_price is null;
update public.price_items set partner_price = 40  where name = 'Hourly design/development' and partner_price is null;
update public.price_items set partner_price = 125 where name = 'Signage/banner design' and partner_price is null;

-- The partner services.
insert into public.price_categories (name, description, sort_order)
values ('Partner services', 'For agency partners (subcontract work). Partner-only items show when an estimate has subcontractor pricing on.',
        coalesce((select max(sort_order) from public.price_categories), 0) + 10)
on conflict (name) do nothing;

with cat as (select id from public.price_categories where name = 'Partner services'),
seed (name, description, price, price_type, unit, partner_price, partner_only, sort_order) as (values
  ('Campaign branding', 'A shared campaign identity: logo/wordmark, color palette, type system and a social template kit.', 650, 'flat', null, 450, false, 10),
  ('Social page setup', 'Profile and cover graphics, bio, contact info, links and settings for one social account.', 135, 'flat', 'account', 90, false, 20),
  ('Promotional graphic', 'One promotional graphic sized for feed, story and event cover, with 1 print-ready PDF in one standard size.', 70, 'flat', 'graphic', 65, false, 30),
  ('Additional print size', 'The same graphic as a print-ready PDF in another standard size.', 50, 'flat', 'size', null, true, 40),
  ('Reel/short video edit', 'One short vertical video edited from supplied footage, with captions and music.', 70, 'flat', 'video', 60, false, 50),
  ('Meta ad setup', 'Business Manager and ad account setup, audience targeting and building the campaign.', 90, 'flat', null, null, true, 60),
  ('Meta ad management – Basic', 'Ad spend under $500 a month: launching, monitoring and adjusting ads.', 50, 'flat', 'month', null, true, 70),
  ('Meta ad management – Standard', 'Ad spend $500–$1,000 a month: launching, monitoring and adjusting ads.', 75, 'flat', 'month', null, true, 80),
  ('Meta ad management – Plus', 'Ad spend over $1,000 a month: launching, monitoring and adjusting ads.', 125, 'flat', 'month', null, true, 90),
  ('Final performance report', 'A wrap-up report: reach, engagement, follower growth, ad results and recommendations.', 90, 'flat', null, null, true, 100),
  ('Campaign landing page', 'One-page campaign site with event details, host links and RSVP/ticket buttons.', 1250, 'flat', null, 940, false, 110),
  ('White-label delivery', 'Delivered under your name: no Thrive branding on the work or the files.', 0, 'included', null, null, true, 120)
)
insert into public.price_items (category_id, name, description, price, price_type, unit, partner_price, partner_only, sort_order)
select cat.id, s.name, s.description, s.price, s.price_type, s.unit, s.partner_price, s.partner_only, s.sort_order
from seed s, cat
where not exists (select 1 from public.price_items p where p.name = s.name);
