-- ============================================================
-- ONE PROJECT WHEN A PROJECT IS ADDED
-- ============================================================
-- Adding a project for a client with no open deal (or one still at New lead or
-- Contacted) opens or moves up its deal (036) before the project's row exists.
-- The rule that gives every deal a project (056) then saw a deal without one and
-- made a second project. While a project is being added, that rule now waits: the
-- project being added is the deal's project.
--
-- Safe to run more than once.

create or replace function public.crm_portal_project_deal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  before text := coalesce(current_setting('thrive.adding_project', true), '');
begin
  perform set_config('thrive.adding_project', 'on', true);
  new.crm_deal_id := public.crm_deal_for_portal_work(new.client_id, new.crm_deal_id, new.name);
  perform set_config('thrive.adding_project', before, true);
  return new;
end $$;

create or replace function public.crm_ensure_deal_project(p_deal uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  d record;
  client uuid;
  pid uuid;
begin
  -- A project is being added right now, and it is this deal's.
  if coalesce(current_setting('thrive.adding_project', true), '') = 'on' then return null; end if;

  select id, contact_id, title, stage, closed_at into d from public.crm_deals where id = p_deal;
  if d.id is null or d.stage not in ('proposal', 'won') or d.closed_at is not null then return null; end if;
  select portal_client_id into client from public.crm_contacts where id = d.contact_id;
  if client is null then return null; end if;

  select id into pid from public.portal_projects where crm_deal_id = d.id limit 1;
  if pid is not null then return pid; end if;

  -- A project already made for this work under the same name: file it under the deal.
  select id into pid from public.portal_projects
   where client_id = client and crm_deal_id is null and lower(btrim(name)) = lower(btrim(coalesce(d.title, '')))
   limit 1;
  if pid is not null then
    update public.portal_projects set crm_deal_id = d.id where id = pid;
    return pid;
  end if;

  perform set_config('thrive.keep_stage', 'on', true);
  insert into public.portal_projects (client_id, name, status, progress, crm_deal_id)
  values (client, coalesce(nullif(btrim(d.title), ''), 'Client work'), 'kickoff', 0, d.id)
  returning id into pid;
  perform set_config('thrive.keep_stage', 'off', true);
  return pid;
end $$;

revoke all on function public.crm_ensure_deal_project(uuid) from public, anon, authenticated;
