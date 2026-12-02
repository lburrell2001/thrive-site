-- 081: hosted-platform ecommerce (Wix / Squarespace): donations, payments,
-- tickets, memberships, downloads, fundraising pages. Added to the live price
-- list on 2026-12-02; this file records them and is safe to run again (it
-- skips anything already there). Processor (Stripe, PayPal, Square) and
-- platform fees are always paid by the client. Online store – Hosted and
-- Additional products – Hosted stay in Website add-ons – Hosted platform.

insert into public.price_categories (name, description, sort_order, website_type)
select 'Ecommerce – Hosted platform',
       'Taking money on a Wix or Squarespace site: donations, payments, tickets, memberships and downloads. Payment processing (Stripe, PayPal, Square) and platform fees are paid by you directly.',
       coalesce((select sort_order from public.price_categories where name = 'Website add-ons – Hosted platform'), 0) + 1,
       'hosted'
where not exists (select 1 from public.price_categories where name = 'Ecommerce – Hosted platform');

with seed (name, description, price, sort_order) as (values
  ('Donations setup – Hosted', 'Donate page or button with suggested amounts, one-time and monthly giving, and a thank-you/receipt email', 150, 10),
  ('Payment processor setup – Hosted', 'Stripe, PayPal or Square connected to the platform, with a test payment', 75, 20),
  ('Event tickets & registration – Hosted', 'Paid or free sign-ups with Wix Events or Squarespace, with confirmation emails', 150, 30),
  ('Paid memberships & subscriptions – Hosted', 'Recurring plans, gated content and member checkout', 200, 40),
  ('Digital downloads – Hosted', 'Sell files (PDFs, music, templates) with automatic delivery', 90, 50),
  ('Fundraising campaign page – Hosted', 'Goal and progress, the story, a donate button and sharing', 150, 60)
)
insert into public.price_items (category_id, name, description, price, price_type, sort_order)
select c.id, s.name, s.description, s.price, 'flat', s.sort_order
  from seed s, public.price_categories c
 where c.name = 'Ecommerce – Hosted platform'
   and not exists (select 1 from public.price_items p where p.name = s.name);

-- Taking money needs a processor: suggested with each; a fundraising page suggests donations.
with pairs (item, related) as (values
  ('Donations setup – Hosted', 'Payment processor setup – Hosted'),
  ('Event tickets & registration – Hosted', 'Payment processor setup – Hosted'),
  ('Paid memberships & subscriptions – Hosted', 'Payment processor setup – Hosted'),
  ('Digital downloads – Hosted', 'Payment processor setup – Hosted'),
  ('Fundraising campaign page – Hosted', 'Donations setup – Hosted')
)
insert into public.price_item_rules (item_id, rule_type, related_item_id)
select a.id, 'suggests', b.id
  from pairs p
  join public.price_items a on a.name = p.item
  join public.price_items b on b.name = p.related
on conflict (item_id, rule_type, related_item_id) do nothing;
