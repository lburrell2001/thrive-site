-- ============================================================
-- CLIENT EMAIL AUDIENCES
-- ============================================================
-- Emails (Outreach → Emails) can go to clients, subscribed or not:
--   active_clients — a portal project not archived, or a won deal still running
--   all_clients    — anyone with a portal login or a won deal
--   client_tag     — all clients with a tag (audience_tag)
-- Anyone who unsubscribed is never included. Safe to run more than once.

alter table public.newsletters drop constraint if exists newsletters_audience_check;
alter table public.newsletters add constraint newsletters_audience_check
  check (audience in ('subscribers', 'clients', 'leads', 'tag', 'prospects', 'prospect_tag', 'contacts',
                      'all_clients', 'active_clients', 'client_tag'));
