-- 082: pay over time on request.
--
-- An estimate or proposal can offer "Pay over time" without a plan set up
-- front. When the client accepts (/e) or approves (/p) they choose Pay now (the
-- estimate's own terms) or Pay over time. Pay over time records the request,
-- sends the agreement as usual, and makes no invoice: Lauren is told, sets up
-- the plan on the estimate (payment_plan, 069) and sends the invoice from there.
--
--   estimates.offer_pay_over_time      the switch (a proposal's estimate copies the proposal's)
--   estimates.pay_over_time_requested_at  when the client asked; with no invoice yet = waiting on Lauren
--   proposals.offer_pay_over_time      the switch in the proposal builder
-- Safe to run more than once.

alter table public.estimates
  add column if not exists offer_pay_over_time boolean not null default false,
  add column if not exists pay_over_time_requested_at timestamptz;

alter table public.proposals
  add column if not exists offer_pay_over_time boolean not null default false;

create index if not exists estimates_pay_over_time_waiting
  on public.estimates (pay_over_time_requested_at)
  where pay_over_time_requested_at is not null and invoice_id is null;
