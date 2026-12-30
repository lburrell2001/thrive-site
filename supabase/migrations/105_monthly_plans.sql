-- ============================================================
-- 105: MONTHLY PLANS (from a finished website to care or a retainer)
-- ============================================================
-- "Move to monthly": a care plan or website retainer offered to a client (they
-- approve it on a private page, /plan/<id>?t=<access_token>) or started because
-- they already agreed. Starting one makes a monthly deal, a "Website care" (or
-- "Website retainer") project and a recurring invoice. See src/lib/monthlyPlans.ts.
--
--   status  offered → approved → active; or declined / cancelled (never started);
--           ended (it ran and was stopped). approved = they said yes and the set-up
--           is being made; it can be run again if it's cut off.
--   The deal and the recurring invoice use the plan's own id, so starting a plan
--   twice can't make two of either.
--
-- RLS on with no policies: only server routes read it. Running this emails and
-- charges nobody. Safe to run again.

begin;

create table if not exists public.monthly_plans (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.crm_contacts(id) on delete cascade,
  -- The website project it follows, if any.
  source_project_id uuid references public.portal_projects(id) on delete set null,
  finish_source boolean not null default true,
  status text not null default 'offered' check (status in ('offered', 'approved', 'active', 'declined', 'cancelled', 'ended')),
  kind text not null check (kind in ('care', 'retainer')),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null default '',
  -- What the new project, deal and invoices are called.
  project_name text not null check (length(btrim(project_name)) between 1 and 200),
  monthly_cents int not null check (monthly_cents >= 50),
  -- With a nonprofit discount: the price before it, and the percent.
  regular_cents int check (regular_cents > 0),
  discount_percent numeric check (discount_percent > 0 and discount_percent <= 100),
  hours_per_month numeric check (hours_per_month > 0),
  starts_on date not null,
  minimum_months int check (minimum_months between 1 and 60),
  note text,
  -- Their link.
  access_token text not null default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  sent_to text,
  sent_at timestamptz,
  viewed_at timestamptz,
  -- Their yes (or Lauren's word that they agreed), or their no.
  approved_at timestamptz,
  approved_by text,
  approved_via text check (approved_via in ('client', 'admin')),
  approved_ip text,
  approved_user_agent text,
  terms_text text,
  pay_by text check (pay_by in ('card', 'invoice')),
  declined_at timestamptz,
  decline_reason text,
  -- What starting it made.
  client_id uuid references public.portal_clients(id) on delete set null,
  deal_id uuid references public.crm_deals(id) on delete set null,
  project_id uuid references public.portal_projects(id) on delete set null,
  subscription_id uuid references public.portal_invoice_subscriptions(id) on delete set null,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists monthly_plans_contact_idx on public.monthly_plans (contact_id, created_at desc);
create index if not exists monthly_plans_project_idx on public.monthly_plans (project_id);
-- One offer waiting per client at a time.
create unique index if not exists monthly_plans_one_open on public.monthly_plans (contact_id) where status in ('offered', 'approved');

alter table public.monthly_plans enable row level security;
revoke all on public.monthly_plans from anon, authenticated;
grant all on public.monthly_plans to service_role;

commit;
