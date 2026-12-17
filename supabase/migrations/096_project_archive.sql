-- 096: archiving a project archives it everywhere, and Restore undoes it.
-- archived_state remembers what archiving changed (the deal it closed, the
-- recurring invoices it paused, the OneDrive items it moved into
-- Thrive Content/<client>/<project>/Archive) so Restore can put them back.

alter table portal_projects add column if not exists archived_at timestamptz;
alter table portal_projects add column if not exists archived_state jsonb;
