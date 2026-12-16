-- ============================================================
-- PROJECT WORK LOG
-- ============================================================
-- Day-to-day work on a portal project: what was done, on which day, and how
-- long it took. Lauren logs entries on the project's Work in progress page;
-- the client sees the shared ones (with the hours) on My Projects, and
-- "Email the update" sends the ones not sent yet (sent_at).
--
-- task_id optionally ties an entry to a checklist item (project_tasks, 052).
-- shared = false keeps an entry for Lauren only (it still counts in her totals).
--
-- Admin-only (RLS on, no policies); the portal reads its own shared entries
-- through a server route. Safe to run more than once.

create table if not exists public.project_work_log (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.portal_projects(id) on delete cascade,
  client_id   uuid not null references public.portal_clients(id) on delete cascade,
  task_id     uuid references public.project_tasks(id) on delete set null,
  worked_on   date not null,
  minutes     integer not null check (minutes > 0 and minutes <= 1440),
  description text not null check (length(trim(description)) > 0),
  shared      boolean not null default true,
  sent_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists project_work_log_project_idx on public.project_work_log (project_id, worked_on desc);
create index if not exists project_work_log_client_idx on public.project_work_log (client_id, worked_on desc);

alter table public.project_work_log enable row level security;
revoke all on public.project_work_log from anon, authenticated;
