-- 083: the client's Wix / Squarespace plan as a pass-through line (monthly or
-- yearly), in Website add-ons – Hosted platform. Added to the live price list
-- on 2026-12-02; this file records them and is safe to run again. The prices
-- are placeholders: type the client’s actual plan price on the row in the builder.
-- Never discounted (no_discount).

with seed (name, description, price, price_type, sort_order) as (values
  ('Platform plan – Monthly', 'Your Wix or Squarespace plan, billed monthly at the platform’s price (no markup), paid through Thrive', 36, 'monthly', 12),
  ('Platform plan – Yearly', 'Your Wix or Squarespace plan for one year, at the platform’s yearly price (no markup), paid through Thrive', 348, 'flat', 13)
)
insert into public.price_items (category_id, name, description, price, price_type, sort_order, notes, no_discount)
select c.id, s.name, s.description, s.price, s.price_type, s.sort_order,
       'Pass-through: type the client’s actual Wix/Squarespace plan price on the row. Never discounted.', true
  from seed s, public.price_categories c
 where c.name = 'Website add-ons – Hosted platform'
   and not exists (select 1 from public.price_items p where p.name = s.name);
