-- ============================================================
-- 104: AUTOMATIC MONTHLY PAYMENTS
-- ============================================================
-- A recurring invoice (portal_invoice_subscriptions) can be paid by itself:
-- Lauren offers it, the client agrees and saves a card with Stripe, and each
-- new invoice on that schedule is charged on its due date. See src/lib/autopayRepo.ts.
--
--   autopay          one per schedule: what they agreed to (amount, how often,
--                    the exact words, when, from where) and which saved card.
--                    Only Stripe's IDs, the brand, last four digits and expiry
--                    are kept — never a card number.
--   autopay_charges  one per invoice, so an invoice can only ever have one
--                    automatic charge; each attempt at Stripe is on it.
--
-- RLS on with no policies: only server routes read these. Nothing is charged
-- by running this. Safe to run again.

begin;

create table if not exists public.autopay (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null unique references public.portal_invoice_subscriptions(id) on delete cascade,
  client_id uuid not null references public.portal_clients(id) on delete cascade,
  status text not null default 'offered' check (status in ('offered', 'active', 'off')),
  -- What they agreed to. A higher amount or a different schedule needs a new yes.
  agreed_cents int check (agreed_cents > 0),
  agreed_interval_unit text,
  agreed_interval_count int,
  consent_text text,
  consented_at timestamptz,
  consent_ip text,
  consent_user_agent text,
  -- The saved card (Stripe's references).
  stripe_customer_id text,
  stripe_payment_method_id text,
  card_brand text,
  card_last4 text,
  card_exp_month int,
  card_exp_year int,
  setup_session_id text,
  -- The due date the "coming up" email was sent for.
  reminded_for date,
  offered_at timestamptz not null default now(),
  stopped_at timestamptz,
  stopped_by text check (stopped_by in ('client', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- On means there's a yes and a card.
  constraint autopay_active_needs_consent check (status <> 'active' or
    (agreed_cents is not null and consented_at is not null and stripe_customer_id is not null and stripe_payment_method_id is not null))
);
create index if not exists autopay_client_idx on public.autopay (client_id);

create table if not exists public.autopay_charges (
  id uuid primary key default gen_random_uuid(),
  autopay_id uuid not null references public.autopay(id) on delete cascade,
  client_id uuid not null references public.portal_clients(id) on delete cascade,
  invoice_id uuid not null unique references public.portal_invoices(id) on delete cascade,
  amount_cents int not null check (amount_cents > 0),
  -- scheduled → processing (a request is with Stripe) → paid | scheduled again | failed | cancelled
  status text not null default 'scheduled' check (status in ('scheduled', 'processing', 'paid', 'failed', 'cancelled')),
  attempts int not null default 0,
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  stripe_customer_id text,
  stripe_payment_method_id text,
  stripe_payment_intent_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists autopay_charges_due_idx on public.autopay_charges (next_attempt_at) where status in ('scheduled', 'processing');
create index if not exists autopay_charges_autopay_idx on public.autopay_charges (autopay_id);

alter table public.autopay enable row level security;
alter table public.autopay_charges enable row level security;
revoke all on public.autopay, public.autopay_charges from anon, authenticated;
grant all on public.autopay, public.autopay_charges to service_role;

-- The client agreement, for ones sent from now on (signed ones keep their text).
update public.contract_templates
   set body = replace(body, 'Invoices are paid in your client portal.',
         'Invoices are paid in your client portal. For monthly services you can turn on automatic payments there: your card is charged on each due date until you turn it off, I email you before each payment, and I ask you again before charging a higher amount.'),
       version = version + 1
 where kind = 'client'
   and position('Invoices are paid in your client portal.' in body) > 0
   and position('turn on automatic payments' in body) = 0;

commit;
