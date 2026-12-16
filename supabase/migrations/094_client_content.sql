-- 094: Social media content clients send from their phones, and the finished
-- posts Lauren sends back for approval.
--
-- The files themselves live in Lauren's OneDrive (Thrive Content/<client>/…),
-- uploaded straight from the client's browser through a Microsoft Graph upload
-- session, so nothing big passes through the site and she edits from the
-- synced folder in CapCut / Edits without downloading anything by hand.
-- These tables only hold the OneDrive item ids, notes and status.
-- RLS on, no policies: every read and write goes through server routes.

-- One OneDrive folder per client (ids, so renaming it in OneDrive is fine).
create table if not exists content_folders (
  client_id uuid primary key references portal_clients(id) on delete cascade,
  root_id text not null,           -- Thrive Content/<client>
  root_path text not null,
  edited_id text,                  -- Thrive Content/<client>/Edited
  web_url text,
  created_at timestamptz not null default now()
);
alter table content_folders enable row level security;

-- What the client sends: one row per file.
create table if not exists content_uploads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references portal_clients(id) on delete cascade,
  project_id uuid references portal_projects(id) on delete set null,
  batch_id uuid not null,          -- files picked and sent together, with one note
  note text,                       -- the client's: what it is, caption ideas, when to post
  file_name text not null,
  size_bytes bigint not null default 0,
  mime text,
  kind text not null default 'video' check (kind in ('video', 'photo', 'other')),
  folder_id text,                  -- the OneDrive folder it was uploaded into
  item_id text,                    -- the OneDrive item, once the upload finished
  web_url text,
  upload_url text,                 -- the Graph upload session while uploading (pre-authenticated; never sent to admin lists)
  status text not null default 'uploading'
    check (status in ('uploading', 'new', 'using', 'used', 'skipped', 'failed')),
  favorite boolean not null default false,
  admin_note text,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz
);
alter table content_uploads enable row level security;
create index if not exists content_uploads_client_idx on content_uploads (client_id, created_at desc);
create index if not exists content_uploads_new_idx on content_uploads (status) where status in ('new', 'uploading');

-- A finished post Lauren made, sent to the client to approve.
create table if not exists content_posts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references portal_clients(id) on delete cascade,
  project_id uuid references portal_projects(id) on delete set null,
  title text not null,
  caption text,
  platforms text[] not null default '{}',
  post_on date,
  files jsonb not null default '[]',      -- [{ item_id, name, mime, size }] in OneDrive
  source_ids uuid[] not null default '{}', -- content_uploads it was made from
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'approved', 'changes', 'posted')),
  client_note text,                        -- their last "change this" note
  history jsonb not null default '[]',     -- [{ at, by: 'admin' | 'client', action, note }]
  sent_at timestamptz,
  approved_at timestamptz,
  posted_at timestamptz,
  post_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table content_posts enable row level security;
create index if not exists content_posts_client_idx on content_posts (client_id, created_at desc);
create index if not exists content_posts_open_idx on content_posts (status) where status in ('sent', 'approved', 'changes');
