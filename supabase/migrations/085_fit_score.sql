-- 085: the fit score. Every prospect, lead and client is scored against
-- Thrive's fit filter (src/lib/fitScore.ts) and the score lives on the contact.
-- fit_required: everyone added from now on must be scored before they move
-- forward; people already here are asked for, never blocked. Safe to re-run.

alter table public.crm_contacts add column if not exists fit jsonb;
alter table public.crm_contacts add column if not exists fit_scored_at timestamptz;

-- Existing rows get false; the default for new rows is then true.
alter table public.crm_contacts add column if not exists fit_required boolean not null default false;
alter table public.crm_contacts alter column fit_required set default true;

notify pgrst, 'reload schema';
