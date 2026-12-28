-- 098: everyone signs an intern agreement themselves.
--
-- Under 18: the intern and the parent/guardian each get their own link.
-- 18 and over: the intern. Once they've all signed, Lauren signs in admin, and
-- only then is the agreement signed (intern_agreements.signed_* is now
-- Lauren's signature). Same vault pattern as 097. Re-runnable.

create table if not exists public.intern_agreement_signers (
  id                uuid primary key default gen_random_uuid(),
  agreement_id      uuid not null references public.intern_agreements(id) on delete cascade,
  kind              text not null check (kind in ('intern', 'guardian')),
  name              text not null,
  email             text not null,
  access_token      text not null,
  -- Null when the last email to them didn't send.
  emailed_at        timestamptz,
  signed_at         timestamptz,
  signed_name       text,
  signed_ip         text,
  signed_user_agent text,
  signature_hash    text,
  created_at        timestamptz not null default now(),
  unique (agreement_id, kind)
);

alter table public.intern_agreement_signers enable row level security;
revoke all on public.intern_agreement_signers from anon, authenticated;

-- When the last of them signed: it's waiting for Lauren.
alter table public.intern_agreements add column if not exists ready_at timestamptz;

-- Drafts still holding the old message, which was written to the parent only,
-- pick up the new one.
update public.intern_agreements set cover_message = null
where status = 'draft' and cover_message like '%it needs your signature as their parent or guardian%';
