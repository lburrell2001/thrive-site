-- 087: the lead pipeline board (/admin/crm/pipeline).
--
-- A deal keeps its stage (lead, contacted, proposal, won, lost), which payments,
-- proposals and portal projects depend on, and gains a finer lead_stage: the
-- board's column. The two stay in step: a change to stage moves lead_stage (the
-- trigger here); a drag on the board sets both (src/lib/leadStages.ts).
-- Re-runnable.

alter table public.crm_deals
  add column if not exists lead_stage text,
  add column if not exists lead_stage_log jsonb not null default '[]'::jsonb,
  add column if not exists check_sent_at timestamptz;
alter table public.crm_contacts
  add column if not exists notes text,
  add column if not exists last_contacted_at timestamptz;

alter table public.crm_deals drop constraint if exists crm_deals_lead_stage_check;
alter table public.crm_deals add constraint crm_deals_lead_stage_check
  check (lead_stage in ('new', 'checked', 'applied', 'call', 'proposal', 'signed', 'nurture', 'no'));

-- Where today's deals stand. Signed = won, or agreed and waiting on payment.
alter table public.crm_deals disable trigger crm_deals_touch;
update public.crm_deals d
   set lead_stage = x.to_stage,
       lead_stage_log = jsonb_build_array(jsonb_build_object('to', x.to_stage, 'at', x.at))
  from (
    select cd.id,
           case when cd.stage = 'won' or (cd.stage = 'proposal' and a.at is not null) then 'signed'
                when cd.stage = 'proposal' then 'proposal'
                when cd.stage = 'lost' then 'no'
                else 'new' end as to_stage,
           case when cd.stage = 'proposal' and a.at is not null then a.at else cd.stage_changed_at end as at
      from public.crm_deals cd
      left join lateral (
        select max(t.at) as at from (
          select p.signed_at as at from public.proposals p where p.crm_deal_id = cd.id and p.status = 'signed'
          union all
          select coalesce(e.accepted_at, e.updated_at) from public.estimates e where e.crm_deal_id = cd.id and e.status in ('accepted', 'invoiced')
        ) t
      ) a on true
  ) x
 where x.id = d.id and d.lead_stage is null;
alter table public.crm_deals enable trigger crm_deals_touch;

-- Keeps lead_stage in step with stage, and logs every move with its time.
create or replace function public.crm_deal_lead_stage()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.lead_stage := coalesce(new.lead_stage, case new.stage when 'proposal' then 'proposal' when 'won' then 'signed' when 'lost' then 'no' else 'new' end);
    new.lead_stage_log := jsonb_build_array(jsonb_build_object('to', new.lead_stage, 'at', now()));
    return new;
  end if;

  if new.stage is distinct from old.stage and new.lead_stage is not distinct from old.lead_stage then
    new.lead_stage := case new.stage
      when 'won' then 'signed'
      when 'lost' then 'no'
      when 'lead' then 'new'
      when 'proposal' then case when old.lead_stage = 'signed' and old.stage <> 'won' then 'signed' else 'proposal' end
      else case when old.lead_stage in ('proposal', 'signed', 'no') then 'new' else coalesce(old.lead_stage, 'new') end
    end;
  end if;
  if new.lead_stage is distinct from old.lead_stage then
    new.lead_stage_log := coalesce(old.lead_stage_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('to', new.lead_stage, 'at', now()));
  end if;
  return new;
end $$;

drop trigger if exists crm_deals_lead_stage on public.crm_deals;
create trigger crm_deals_lead_stage
  before insert or update on public.crm_deals
  for each row execute function public.crm_deal_lead_stage();

-- A signed proposal or accepted estimate moves its card to Signed. The deal is
-- still won only once they pay (065).
create or replace function public.crm_lead_signed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.crm_deal_id is not null and new.status is distinct from old.status and new.status in ('signed', 'accepted') then
    update public.crm_deals set lead_stage = 'signed'
     where id = new.crm_deal_id and stage in ('lead', 'contacted', 'proposal') and lead_stage is distinct from 'signed';
  end if;
  return null;
end $$;
revoke all on function public.crm_lead_signed() from public, anon, authenticated;

drop trigger if exists proposals_lead_signed on public.proposals;
create trigger proposals_lead_signed after update of status on public.proposals
  for each row execute function public.crm_lead_signed();
drop trigger if exists estimates_lead_signed on public.estimates;
create trigger estimates_lead_signed after update of status on public.estimates
  for each row execute function public.crm_lead_signed();

notify pgrst, 'reload schema';
