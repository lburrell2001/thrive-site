-- ============================================================
-- PICKED CLIENTS EMAIL AUDIENCE
-- ============================================================
-- Emails can go to clients ticked one by one in the editor
-- (audience 'picked_clients', the ids in audience_contact_ids; still only
-- clients, never anyone unsubscribed). Safe to run more than once.

alter table public.newsletters drop constraint if exists newsletters_audience_check;
alter table public.newsletters add constraint newsletters_audience_check
  check (audience in ('subscribers', 'clients', 'leads', 'tag', 'prospects', 'prospect_tag', 'contacts',
                      'all_clients', 'active_clients', 'client_tag', 'picked_clients'));
