-- 084: email setup services. Applied to the live price list on 2026-12-02; this
-- file records them and is safe to run again.
--   * "Domain + email setup – Built from code" ($100, unchanged): new description.
--   * The hosted "Domain + email setup" ($100) becomes "Domain + email setup – Hosted" at $75.
--   * New category "Email setup" (both website types): Nonprofit email setup $150,
--     Additional mailbox setup $15/mailbox, Email forwarding/aliases $25, Email migration $45/mailbox.
-- Builder rules (src/lib/emailSetup.ts): Nonprofit email setup shows only for a
-- nonprofit client or with the nonprofit discount on, and rules out the two
-- domain + email items (and they it). Mailbox subscriptions are never Thrive's price.

update public.price_items
   set description = 'Connect your domain to your site on Vercel and set up Google Workspace business email: domain verification, MX, SPF, DKIM, and DMARC records, first mailbox created, and a test send and receive. Mailbox subscription is paid by you directly to Google'
 where name = 'Domain + email setup – Built from code';

update public.price_items
   set name = 'Domain + email setup – Hosted',
       price = 75,
       description = 'Connect your domain on Wix or Squarespace and set up business email through the platform (Google Workspace): first mailbox created, DNS records checked, and a test send and receive. Mailbox subscription is paid by you directly to the platform'
 where name = 'Domain + email setup'
   and category_id = (select id from public.price_categories where name = 'Website add-ons – Hosted platform')
   and not exists (select 1 from public.price_items where name = 'Domain + email setup – Hosted');

insert into public.price_categories (name, description, sort_order, website_type)
select 'Email setup',
       'Business email for any website. Mailbox subscriptions are paid by you directly to the provider (Google Workspace or your website platform), never through Thrive.',
       54, null
where not exists (select 1 from public.price_categories where name = 'Email setup');

with seed (name, description, price, unit, sort_order) as (values
  ('Nonprofit email setup', 'Free Google Workspace for Nonprofits email for verified 501(c)(3) organizations: Google for Nonprofits application support, Goodstack verification guidance, Workspace activation, domain verification, MX, SPF, DKIM, and DMARC records, first mailbox, and a test send and receive. Works with coded or hosted sites. Requires a live, functional website, so it''s set up after launch', 150, null, 10),
  ('Additional mailbox setup', 'Create and configure one more mailbox (for example info@ or a staff address), each', 15, 'mailbox', 20),
  ('Email forwarding/aliases', 'Set up forwarding or alias addresses (for example donate@ forwarding to info@)', 25, null, 30),
  ('Email migration', 'Move existing email from Gmail, Outlook, or another provider into the new mailbox, per mailbox', 45, 'mailbox', 40)
)
insert into public.price_items (category_id, name, description, price, price_type, unit, sort_order)
select c.id, s.name, s.description, s.price, 'flat', s.unit, s.sort_order
  from seed s, public.price_categories c
 where c.name = 'Email setup'
   and not exists (select 1 from public.price_items p where p.name = s.name);
