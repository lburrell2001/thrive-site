-- 097: interns, what they're paid, and their agreements.
--
-- Holds minors' and parents' contact details, so all three tables follow the
-- vault pattern: RLS on, no policies, and no grants to the browser's roles.
-- Only server routes behind the admin sign-in read them (plus the agreement
-- signing page, which checks the link's key first). Files live in the private
-- client-documents bucket under interns/<intern>/<agreement>/.
-- Needs 078 (contract_templates). Re-runnable.

create table if not exists public.interns (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(name) between 1 and 160),
  email          text check (email is null or char_length(email) <= 254),
  phone          text check (phone is null or char_length(phone) <= 40),
  role           text check (role is null or char_length(role) <= 160),
  start_date     date,
  status         text not null default 'active' check (status in ('active', 'inactive', 'completed')),
  is_minor       boolean not null default false,
  guardian_name  text check (guardian_name is null or char_length(guardian_name) <= 160),
  guardian_email text check (guardian_email is null or char_length(guardian_email) <= 254),
  guardian_phone text check (guardian_phone is null or char_length(guardian_phone) <= 40),
  notes          text check (notes is null or char_length(notes) <= 8000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.intern_payments (
  id           uuid primary key default gen_random_uuid(),
  intern_id    uuid not null references public.interns(id) on delete cascade,
  paid_on      date not null,
  amount_cents integer not null check (amount_cents > 0),
  project      text check (project is null or char_length(project) <= 300),
  method       text check (method is null or char_length(method) <= 60),
  status       text not null default 'pending' check (status in ('pending', 'paid')),
  reference    text check (reference is null or char_length(reference) <= 300),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists intern_payments_intern_idx on public.intern_payments (intern_id, paid_on desc);

create table if not exists public.intern_agreements (
  id                uuid primary key default gen_random_uuid(),
  intern_id         uuid not null references public.interns(id) on delete cascade,
  agreement_type    text not null check (char_length(agreement_type) between 1 and 160),
  status            text not null default 'sent' check (status in ('draft', 'sent', 'signed', 'cancelled')),
  date_sent         date,
  date_signed       date,
  guardian_consent  boolean not null default false,
  -- The signed copy: uploaded, or made when it's signed online.
  file_path         text,
  file_name         text,
  file_size         integer,
  file_type         text,

  -- Written here from the template (false = one that was only filed).
  generated         boolean not null default false,
  scope             text check (scope is null or char_length(scope) <= 6000),
  fee_cents         integer check (fee_cents is null or fee_cents >= 0),
  start_date        date,
  due_date          date,
  cover_message     text check (cover_message is null or char_length(cover_message) <= 3000),
  -- Frozen when it's sent.
  body              text,
  intern_name       text,
  for_minor         boolean not null default false,
  recipient_kind    text check (recipient_kind in ('intern', 'guardian')),
  recipient_name    text,
  recipient_email   text,
  pdf_path          text,
  access_token      text,
  link_expires_at   timestamptz,
  -- Online signature.
  signed_at         timestamptz,
  signed_name       text,
  signed_ip         text,
  signed_user_agent text,
  signature_hash    text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists intern_agreements_intern_idx on public.intern_agreements (intern_id, created_at desc);

alter table public.interns enable row level security;
alter table public.intern_payments enable row level security;
alter table public.intern_agreements enable row level security;
revoke all on public.interns, public.intern_payments, public.intern_agreements from anon, authenticated;

-- Two more templates, edited in admin (Contracts → Templates).
alter table public.contract_templates drop constraint if exists contract_templates_kind_check;
alter table public.contract_templates add constraint contract_templates_kind_check
  check (kind in ('client', 'subcontract', 'intern', 'intern_consent'));

insert into public.contract_templates (kind, title, body) values
('intern', 'Intern Project Agreement', $intern$
This agreement is between **Thrive Creative Studio** ("Thrive", "I") and **{{intern}}** ("you"), from {{date}}. It covers the project described below.

### 1. The people

{{contacts}}

### 2. The work

{{scope}}

### 3. Dates

The work starts {{start_date}} and is due {{due_date}}. If something comes up and you need more time, tell me before the due date and we'll agree a new one in writing.

### 4. Payment

Fee for this project: **{{fee}}**. If there is a fee, I pay it once the finished work is turned in and approved. Any extra work is agreed in writing, with its own fee, before it starts.

### 5. Who owns the work

Once the project is complete and any fee is paid, the finished work belongs to Thrive and its clients. You can show it in your own portfolio after it's public, unless I tell you a client has asked for it to stay private.

### 6. Keeping things private

You may see client information, files, logins or plans that aren't public. Don't share them, post them or use them for anything other than this project, during it or after it.

### 7. Working together

I'll give you clear feedback and the files you need. You'll do your own original work, tell me about any stock, fonts or AI tools you use, and ask when you're stuck.

### 8. Ending early

Either of us can end this agreement in writing at any time. If that happens, I pay for the approved work finished up to that day.

### 9. The rest

This is the whole agreement for this project, and changes are made in writing. Texas law applies.
$intern$),
('intern_consent', 'Parent or Guardian Consent', $consent$
{{intern}} is under 18, so a parent or legal guardian needs to agree too.

I, **{{guardian}}**, am the parent or legal guardian of {{intern}}. By signing, I confirm that:

- I have read this agreement and I agree to it on behalf of {{intern}}.
- I give permission for {{intern}} to work on the project described above with Thrive Creative Studio.
- Thrive can contact {{intern}} about the project, and I can ask to be copied on messages at any time.
- I can withdraw this permission at any time by writing to hello@thrivecreativestudios.org.

Parent or guardian contact: {{guardian_contact}}
$consent$)
on conflict (kind) do nothing;
