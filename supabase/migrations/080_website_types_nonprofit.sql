-- 080: website types (Built from code / Hosted platform) and the nonprofit discount.
--
-- 1. The current website packages, add-ons and care plans become "… – Built
--    from code" (prices unchanged; "Starter Website & Brand Package" keeps its
--    name). Draft estimates using the old names are renamed to match; sent,
--    accepted and invoiced estimates, and invoices, are left alone.
-- 2. price_categories.website_type ('code' | 'hosted'): the builder's "Add
--    from price list" shows one type's website services at a time.
-- 3. Three hosted-platform (Wix / Squarespace) categories with their services.
-- 4. price_items.no_discount: never taken off by a percent discount (rush fees
--    are marked; the builder also skips ad spend, printing, subscriptions,
--    domain registration and third-party costs by name).
-- 5. crm_contacts: is_nonprofit, ein, nonprofit_verified (501(c)(3)).
-- 6. estimates: nonprofit_discount (on/off), nonprofit_percent (this estimate's
--    %, null = the default in admin_config nonprofit_percent, 15), and
--    discount_choice ('partner' | 'nonprofit') when both discounts are on.
-- Safe to run more than once.

alter table public.price_categories
  add column if not exists website_type text check (website_type is null or website_type in ('code', 'hosted'));

alter table public.price_items
  add column if not exists no_discount boolean not null default false;

alter table public.crm_contacts
  add column if not exists is_nonprofit boolean not null default false,
  add column if not exists ein text,
  add column if not exists nonprofit_verified boolean not null default false;

alter table public.estimates
  add column if not exists nonprofit_discount boolean not null default false,
  add column if not exists nonprofit_percent numeric check (nonprofit_percent is null or (nonprofit_percent > 0 and nonprofit_percent <= 100)),
  add column if not exists discount_choice text check (discount_choice is null or discount_choice in ('partner', 'nonprofit'));

-- ── 1. Built from code ───────────────────────────────────────────────────────
update public.price_categories
   set website_type = 'code',
       description = 'Custom-coded site on Thrive''s stack (Next.js, Supabase, Vercel). Fastest performance, full flexibility, hosting transferred to you at launch.'
 where name in ('Website packages', 'Website add-ons', 'Website care plans');

-- Draft estimates first, while the items still have their old names: a line
-- named "Extra page (x3)" or "Starter Website (Optional)" keeps its suffix.
with renames as (
  select i.name as old_name, i.name || ' – Built from code' as new_name
    from public.price_items i
    join public.price_categories c on c.id = i.category_id
   where c.name in ('Website packages', 'Website add-ons', 'Website care plans')
     and i.name <> 'Starter Website & Brand Package'
     and i.name not like '% – Built from code'
)
update public.estimates est
   set line_items = (
         select jsonb_agg(
                  coalesce(
                    (select jsonb_set(li, '{name}', to_jsonb(m.new_name || substr(li->>'name', length(m.old_name) + 1)))
                       from renames m
                      where li->>'name' = m.old_name or li->>'name' like m.old_name || ' (%'
                      order by length(m.old_name) desc
                      limit 1),
                    li)
                  order by ord)
           from jsonb_array_elements(est.line_items) with ordinality as t(li, ord)),
       updated_at = now()
 where est.status = 'draft'
   and jsonb_typeof(est.line_items) = 'array'
   and exists (
         select 1 from jsonb_array_elements(est.line_items) li, renames m
          where li->>'name' = m.old_name or li->>'name' like m.old_name || ' (%');

update public.price_items i
   set name = i.name || ' – Built from code', updated_at = now()
  from public.price_categories c
 where c.id = i.category_id
   and c.name in ('Website packages', 'Website add-ons', 'Website care plans')
   and i.name <> 'Starter Website & Brand Package'
   and i.name not like '% – Built from code';

-- ── 3. Hosted platform (Wix / Squarespace) ──────────────────────────────────
insert into public.price_categories (name, description, sort_order, website_type)
select v.name, v.description, coalesce((select sort_order from public.price_categories where name = 'Website care plans'), 0) + v.n, 'hosted'
  from (values
    ('Website packages – Hosted platform', 'Built on Wix or Squarespace in your own account so you can make simple edits yourself. Platform subscription, domain, and premium apps are paid by you directly to the platform.', 1),
    ('Website add-ons – Hosted platform', 'Add-ons for Wix and Squarespace sites. App, plugin and platform fees are paid by you directly to the platform.', 2),
    ('Website care plans – Hosted platform', 'Monthly care for Wix and Squarespace sites.', 3)
  ) as v(name, description, n)
on conflict (name) do update set website_type = 'hosted';

with seed (category, name, description, price, price_type, unit, is_optional, sort_order) as (values
  ('Website packages – Hosted platform', 'Landing Page – Hosted', 'Single scrolling page on a customized template, mobile-friendly, contact info, launch', 500, 'flat', null, false, 10),
  ('Website packages – Hosted platform', 'Starter Website – Hosted', '3–5 pages on a customized template, mobile-friendly, buttons and links, contact info, launch', 950, 'flat', null, false, 20),
  ('Website packages – Hosted platform', 'Medium Website – Hosted', '6–15 pages on a customized template, mobile-friendly', 1250, 'flat', null, false, 30),
  ('Website packages – Hosted platform', 'Large Website – Hosted', '16–25 pages, mobile-friendly, member or admin features set up through the platform', 1600, 'flat', null, false, 40),
  ('Website packages – Hosted platform', 'Custom design – Hosted', 'Original layout designed in Figma first, instead of a customized template', 300, 'flat', null, true, 50),
  ('Website packages – Hosted platform', 'Copywriting', 'Written copy for every page', 0, 'included', null, false, 60),
  ('Website packages – Hosted platform', 'Site handoff', 'Ownership transferred to your account at launch', 0, 'included', null, false, 70),

  ('Website add-ons – Hosted platform', 'Platform setup', 'Account and plan setup, domain connection, SSL, basic settings', 100, 'flat', null, false, 10),
  ('Website add-ons – Hosted platform', 'Extra page – Hosted', 'Additional page beyond package', 75, 'flat', 'page', false, 20),
  ('Website add-ons – Hosted platform', 'Contact form – Hosted', 'Platform form that sends to your inbox', 0, 'included', null, false, 30),
  ('Website add-ons – Hosted platform', 'Booking/scheduling – Hosted', 'Wix Bookings or Squarespace Scheduling (Acuity) setup with services and availability', 90, 'flat', null, false, 40),
  ('Website add-ons – Hosted platform', 'Online store – Hosted', 'Wix Stores or Squarespace Commerce setup with up to 20 products, payments, shipping, and tax settings', 500, 'flat', null, false, 50),
  ('Website add-ons – Hosted platform', 'Additional products – Hosted', 'Per 10 products beyond 20', 45, 'flat', '10 products', false, 60),
  ('Website add-ons – Hosted platform', 'Member area – Hosted', 'Member login and gated pages through the platform', 300, 'flat', null, false, 70),
  ('Website add-ons – Hosted platform', 'Blog setup – Hosted', 'Blog page, categories, and first post formatted', 150, 'flat', null, false, 80),
  ('Website add-ons – Hosted platform', 'Email marketing setup – Hosted', 'Wix Email Marketing or Squarespace Email Campaigns, signup form and first template', 90, 'flat', null, false, 90),
  ('Website add-ons – Hosted platform', 'Platform app/extension – Hosted', 'Install and set up one app or extension, each (app fees paid by client)', 70, 'flat', 'app', false, 100),
  ('Website add-ons – Hosted platform', 'Custom code embed – Hosted', 'Custom CSS or code injection for something the platform can''t do natively', 90, 'flat', null, false, 110),
  ('Website add-ons – Hosted platform', 'Motion – Hosted', 'Platform animations and scroll effects across the site', 90, 'flat', null, false, 120),
  ('Website add-ons – Hosted platform', 'SEO setup – Hosted', 'Page titles, descriptions, URL slugs, image alt text, sitemap, Google Search Console', 150, 'flat', null, false, 130),
  ('Website add-ons – Hosted platform', 'Analytics – Hosted', 'Google Analytics and platform analytics connected', 100, 'flat', null, false, 140),
  ('Website add-ons – Hosted platform', 'Content migration – Hosted', 'Move content from your old site', 135, 'flat', null, false, 150),
  ('Website add-ons – Hosted platform', 'Editing training', '1-hour recorded walkthrough so you can update your own site', 45, 'flat', null, false, 160),
  ('Website add-ons – Hosted platform', 'Copywriting revisions', 'Per page', 35, 'flat', 'page', false, 170),
  ('Website add-ons – Hosted platform', 'Domain + email setup', 'Domain connection and Google Workspace or platform email', 100, 'flat', null, false, 180),

  ('Website care plans – Hosted platform', 'Care Plan – Basic – Hosted', 'Monthly check for broken links and forms, platform updates applied, small text edits', 75, 'monthly', null, false, 10),
  ('Website care plans – Hosted platform', 'Care Plan – Standard – Hosted', 'Basic plus 1 hour of edits and a monthly report', 125, 'monthly', null, false, 20),
  ('Website care plans – Hosted platform', 'Care Plan – Premium – Hosted', 'Standard plus 3 hours of edits and an SEO check-in', 200, 'monthly', null, false, 30)
)
insert into public.price_items (category_id, name, description, price, price_type, unit, is_optional, sort_order)
select c.id, s.name, s.description, s.price, s.price_type, s.unit, s.is_optional, s.sort_order
  from seed s
  join public.price_categories c on c.name = s.category
 where not exists (select 1 from public.price_items p where p.name = s.name and p.category_id = c.id);

-- ── 4. Never discounted: rush fees ───────────────────────────────────────────
update public.price_items i
   set no_discount = true
  from public.price_categories c
 where c.id = i.category_id and c.name = 'Rush fees' and not i.no_discount;
