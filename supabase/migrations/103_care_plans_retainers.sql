-- ============================================================
-- 103: HOSTED CARE PLANS, WEBSITE RETAINERS
-- ============================================================
-- 1. "Website care plans – Hosted platform" gets its new name, note and
--    prices: Basic $75 → $100, Standard $125 → $150, Premium $200 → $250.
-- 2. New category "Website Retainers" (Grow $325, Build $550 a month), for
--    either website type (website_type null).
-- 3. The Journal article on Amarillo website costs stops quoting care plan
--    prices: the public site no longer shows them.
--
-- No other price changes. Saved estimates and invoices keep what they have
-- (prices are copied in; none had a care plan on it when this was written).
-- Safe to run again.

begin;

-- ── 1. Hosted care plans ─────────────────────────────────────────────────────
update public.price_categories
   set name = 'Website Care Plans – Hosted Platforms (Wix, Squarespace, Shopify and others)',
       description = 'For a finished site that just needs updates from time to time. Month to month, cancel with 30 days'' notice. Unused edit hours don''t roll over. New pages, features and redesigns are added through a retainer or a separate project.'
 where name = 'Website care plans – Hosted platform';

update public.price_items i
   set description = v.description, price = v.price, updated_at = now()
  from (values
    ('Care Plan – Basic – Hosted', 'Monthly check of links, forms, checkout or donation forms; platform and app updates applied; small text edits', 100::numeric),
    ('Care Plan – Standard – Hosted', 'Basic plus 1 hour of edits and a monthly site report', 150::numeric),
    ('Care Plan – Premium – Hosted', 'Standard plus 3 hours of edits and an SEO check-in', 250::numeric)
  ) as v(name, description, price)
 where i.name = v.name;

-- ── 2. Website retainers ─────────────────────────────────────────────────────
insert into public.price_categories (name, description, sort_order, website_type)
select 'Website Retainers',
       'For a site that''s still growing. We plan each month''s work with you at the start of the month. Unused hours don''t roll over. Switch between retainer and care plan with 30 days'' notice.',
       coalesce((select sort_order from public.price_categories where name like 'Website Care Plans – Hosted Platforms%'), 53),
       null
 where not exists (select 1 from public.price_categories where name = 'Website Retainers');

insert into public.price_items (category_id, name, description, price, price_type, sort_order)
select c.id, v.name, v.description, v.price, 'monthly', v.sort_order
  from public.price_categories c,
       (values
         ('Website Retainer – Grow', '5 hours of new work each month (new pages, campaigns, forms, features), Basic care plan included, priority scheduling', 325::numeric, 10),
         ('Website Retainer – Build', '10 hours of new work each month, Basic care plan included, priority scheduling', 550::numeric, 20)
       ) as v(name, description, price, sort_order)
 where c.name = 'Website Retainers'
   and not exists (select 1 from public.price_items p where p.name = v.name);

-- ── 3. The Journal article ───────────────────────────────────────────────────
update public.journal_posts
   set body = replace(body,
         'we offer care plans. Basic care is $100 a month for Starter and Medium sites. It covers security updates, monthly backups, and up to an hour of small edits a month. Plus care is $125 a month for Large sites and adds database backups and up to two hours of edits. Care plans are optional.',
         'we offer care plans for updates from time to time, and retainers if you want time set aside each month to keep building. Both are optional. Ask us and we''ll go over which one fits your site.'),
       updated_at = now()
 where slug = 'what-a-small-business-website-costs-in-amarillo'
   and position('Basic care is $100 a month' in body) > 0;

commit;
