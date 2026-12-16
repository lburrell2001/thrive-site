-- Color palettes (088).
--
-- 1. A new questionnaire question type, 'color_palette': the client picks
--    colors with a color picker; the answer is [{ hex, name }]. One is added
--    to every questionnaire that doesn't have one yet — right after its
--    existing color question if it has one, else at the end of its first
--    look/brand/design section, else its first section. Not required.
--
-- 2. color_palettes: Lauren asks a client for a palette (kind 'request') or
--    sends hers for approval (kind 'proposal'). The client approves, declines
--    with a reason, or sends their own version (started from hers or from
--    scratch). status: open → approved | declined | submitted; submitted →
--    accepted (Lauren takes theirs); a new version from Lauren → open again.
--    history keeps every round. RLS on, no policies (server routes only).

alter table questionnaire_questions drop constraint if exists questionnaire_questions_type_check;
alter table questionnaire_questions add constraint questionnaire_questions_type_check
  check (type in ('short_text', 'long_text', 'single_choice', 'multi_choice', 'checkbox_list', 'yes_no', 'url', 'date', 'file_upload', 'color_palette'));

do $$
declare
  q record;
  sid uuid;
  after_order int;
begin
  for q in select id, slug from questionnaires where not is_archived loop
    if exists (
      select 1 from questionnaire_questions qq join questionnaire_sections s on s.id = qq.section_id
      where s.questionnaire_id = q.id and qq.type = 'color_palette' and not qq.is_archived
    ) then
      continue;
    end if;

    sid := null;
    after_order := null;

    -- Right after an existing question about colors.
    select qq.section_id, qq.sort_order into sid, after_order
      from questionnaire_questions qq join questionnaire_sections s on s.id = qq.section_id
      where s.questionnaire_id = q.id and not s.is_archived and not qq.is_archived
        and (qq.prompt ilike '%color%' or qq.prompt ilike '%colour%')
      order by s.sort_order, qq.sort_order limit 1;

    -- Else the first look / brand / design section, else the first section.
    if sid is null then
      select s.id into sid from questionnaire_sections s
        where s.questionnaire_id = q.id and not s.is_archived and not s.is_optional
        order by (s.title ilike any (array['%look%', '%feel%', '%brand%', '%design%', '%style%', '%visual%'])) desc, s.sort_order
        limit 1;
    end if;
    if sid is null then
      continue;
    end if;

    if after_order is null then
      select coalesce(max(sort_order), 0) into after_order from questionnaire_questions where section_id = sid;
    else
      update questionnaire_questions set sort_order = sort_order + 1 where section_id = sid and sort_order > after_order;
    end if;

    insert into questionnaire_questions (section_id, prompt, help_text, type, options, is_required, sort_order)
    values (
      sid,
      case when q.slug = 'about-you' then 'Do you have brand colors? Add them here, or pick a few you love.'
           else 'Pick the colors you’d love to see.' end,
      'Tap “Add a color”, then pick it or type a hex code if you have one. Name them if you like. Not sure yet? Leave it blank and we’ll build a palette together.',
      'color_palette', '[]'::jsonb, false, after_order + 1
    );
  end loop;
end $$;

create table if not exists color_palettes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references portal_clients(id) on delete cascade,
  project_id uuid references portal_projects(id) on delete set null,
  kind text not null check (kind in ('request', 'proposal')),
  title text not null check (char_length(title) between 1 and 160),
  note text check (note is null or char_length(note) <= 2000),
  -- Lauren's palette: [{ hex, name }]
  colors jsonb not null default '[]'::jsonb,
  -- The client's own palette, once they send one
  client_colors jsonb not null default '[]'::jsonb,
  client_note text check (client_note is null or char_length(client_note) <= 2000),
  decline_reason text check (decline_reason is null or char_length(decline_reason) <= 2000),
  status text not null default 'open' check (status in ('open', 'approved', 'declined', 'submitted', 'accepted')),
  -- [{ at, by: admin|client, action, colors, note }]
  history jsonb not null default '[]'::jsonb,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists color_palettes_client on color_palettes (client_id, created_at desc);
create index if not exists color_palettes_waiting on color_palettes (status) where status not in ('approved', 'accepted');

alter table color_palettes enable row level security;
