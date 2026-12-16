-- ============================================================
-- WORK LOG: PICTURES, LINKS AND PROGRESS
-- ============================================================
-- Each work log entry (089) can carry pictures/files and links, and record
-- where it moved the project's progress bar (portal_projects.progress, the
-- same bar the client sees and the Client tab edits).
--
-- attachments: [{ type: 'link', url, label } | { type: 'file', path, name, size, mime }]
-- Files live in the private client-documents bucket at
-- work-log/<client>/<project>/…; the admin and portal routes hand out
-- one-hour signed links. Safe to run more than once.

alter table public.project_work_log
  add column if not exists attachments jsonb not null default '[]'::jsonb,
  add column if not exists progress    integer check (progress between 0 and 100);
