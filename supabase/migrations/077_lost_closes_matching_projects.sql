-- 077: a Lost deal also closes its client's project with the same name.
--
-- 066 archived only the projects filed under the deal (crm_deal_id). A project
-- with the deal's name that was never filed under any deal (made by hand on the
-- Client tab, say) stayed open. Now, when a deal moves to Lost, the contact's
-- portal projects named like the deal (case and spacing ignored) with no deal of
-- their own are filed under it first, then archived as 'lost' with the rest —
-- so moving the deal off Lost brings them back too. Projects filed under a
-- different deal are never touched. Re-runnable.

create or replace function public.crm_deal_lost_projects()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pr record;
begin
  if new.stage = 'lost' and old.stage is distinct from 'lost' then
    -- File same-name projects that have no deal under this one.
    update public.portal_projects pp
       set crm_deal_id = new.id
      from public.crm_contacts c
     where c.id = new.contact_id
       and c.portal_client_id is not null
       and pp.client_id = c.portal_client_id
       and pp.crm_deal_id is null
       and lower(btrim(pp.name)) = lower(btrim(new.title));

    for pr in
      update public.portal_projects
         set archived = true, status = 'lost'
       where crm_deal_id = new.id and status not in ('completed', 'lost')
      returning client_id, name
    loop
      update public.portal_invoice_subscriptions
         set status = 'cancelled'
       where client_id = pr.client_id and project_name = pr.name and status in ('active', 'paused');
    end loop;
  elsif old.stage = 'lost' and new.stage <> 'lost' then
    update public.portal_projects
       set archived = false, status = 'kickoff'
     where crm_deal_id = new.id and status = 'lost';
  end if;
  return null;
end $$;

revoke all on function public.crm_deal_lost_projects() from public, anon, authenticated;

-- Backfill: deals already Lost.
update public.portal_projects pp
   set crm_deal_id = d.id
  from public.crm_deals d
  join public.crm_contacts c on c.id = d.contact_id
 where d.stage = 'lost'
   and c.portal_client_id is not null
   and pp.client_id = c.portal_client_id
   and pp.crm_deal_id is null
   and lower(btrim(pp.name)) = lower(btrim(d.title));

update public.portal_projects pp
   set archived = true, status = 'lost'
  from public.crm_deals d
 where d.id = pp.crm_deal_id and d.stage = 'lost' and pp.status not in ('completed', 'lost');

update public.portal_invoice_subscriptions s
   set status = 'cancelled'
  from public.portal_projects pp
  join public.crm_deals d on d.id = pp.crm_deal_id
 where d.stage = 'lost' and pp.status = 'lost'
   and s.client_id = pp.client_id and s.project_name = pp.name
   and s.status in ('active', 'paused');
