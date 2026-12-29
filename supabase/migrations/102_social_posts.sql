-- 102: posts for Thrive's own Instagram and Facebook (/admin/social).
--
-- Written, scheduled and published from admin. `results` keeps each platform's
-- progress ({ instagram: { state, container, id, url, error }, facebook: … }),
-- saved at every step so a run that's cut off carries on without posting twice.
-- `claimed_at` is the run working on it now. RLS on, no policies: server only.
-- Re-runnable.

create table if not exists public.social_posts (
  id           uuid primary key default gen_random_uuid(),
  caption      text not null default '' check (char_length(caption) <= 5000),
  platforms    text[] not null default '{instagram,facebook}' check (platforms <@ array['instagram', 'facebook']),
  shape        text not null default 'portrait' check (shape in ('original', 'portrait', 'square', 'landscape')),
  media        jsonb not null default '[]',
  status       text not null default 'draft' check (status in ('draft', 'scheduled', 'publishing', 'posted', 'partial', 'failed')),
  scheduled_at timestamptz,
  posted_at    timestamptz,
  claimed_at   timestamptz,
  rendered     jsonb,
  results      jsonb not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (status <> 'scheduled' or scheduled_at is not null)
);
create index if not exists social_posts_due_idx on public.social_posts (status, scheduled_at);
alter table public.social_posts enable row level security;
revoke all on public.social_posts from anon, authenticated;
