-- 101: interns can be project-based.
--
-- interns.engagement says whether someone is ongoing or works per project.
-- intern_projects is each piece of work: what, fee, dates, status, and
-- optionally which client project it's for. Agreements and payments can point
-- at one; deleting a project keeps them (the link just clears).
-- Same lock as 097: RLS on, no policies, no grants to the browser's roles.
-- Needs 097. Re-runnable.

alter table public.interns add column if not exists engagement text not null default 'ongoing';
alter table public.interns drop constraint if exists interns_engagement_check;
alter table public.interns add constraint interns_engagement_check check (engagement in ('ongoing', 'project'));

create table if not exists public.intern_projects (
  id                uuid primary key default gen_random_uuid(),
  intern_id         uuid not null references public.interns(id) on delete cascade,
  name              text not null check (char_length(name) between 1 and 160),
  scope             text check (scope is null or char_length(scope) <= 6000),
  fee_cents         integer check (fee_cents is null or fee_cents >= 0),
  start_date        date,
  due_date          date,
  status            text not null default 'planned' check (status in ('planned', 'in_progress', 'done')),
  portal_project_id uuid references public.portal_projects(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists intern_projects_intern_idx on public.intern_projects (intern_id);
alter table public.intern_projects enable row level security;
revoke all on public.intern_projects from anon, authenticated;

alter table public.intern_payments add column if not exists project_id uuid references public.intern_projects(id) on delete set null;
alter table public.intern_agreements add column if not exists project_id uuid references public.intern_projects(id) on delete set null;
