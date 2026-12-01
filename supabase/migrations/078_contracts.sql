-- 078: client and subcontractor contracts.
--
-- Two templates Lauren edits in admin (Sales → Contracts): 'client' and
-- 'subcontract' (work for a prime, on deals marked as subcontract jobs, 076).
-- When an estimate is accepted, the client gets the contract in its own email
-- and signs it on the estimate page. It's a master agreement: signed once per
-- client and kind, each accepted estimate is that project's scope.
-- An invoice made while the contract is unsigned waits on it
-- (portal_invoices.contract_hold_id): no Pay until it's signed.
-- RLS on, no policies: only server routes read or write them. Re-runnable.

create table if not exists public.contract_templates (
  kind        text primary key check (kind in ('client', 'subcontract')),
  title       text not null,
  body        text not null,
  version     int  not null default 1,
  updated_at  timestamptz not null default now()
);
alter table public.contract_templates enable row level security;

create table if not exists public.contracts (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('client', 'subcontract')),
  crm_contact_id   uuid references public.crm_contacts(id) on delete set null,
  portal_client_id uuid,
  -- The estimate whose acceptance sent it; its /e page is where it's signed.
  estimate_id      uuid references public.estimates(id) on delete set null,
  crm_deal_id      uuid references public.crm_deals(id) on delete set null,
  client_name      text,
  email            text,
  title            text not null,
  -- The wording as sent, placeholders filled. Never changes once sent.
  body             text not null,
  template_version int  not null default 1,
  status           text not null default 'sent' check (status in ('sent', 'signed', 'void')),
  sent_at          timestamptz not null default now(),
  signed_at        timestamptz,
  signed_name      text,
  signed_ip        text,
  signed_user_agent text,
  -- sha256 of the body, name and time signed: shows the text wasn't changed after.
  signature_hash   text,
  created_at       timestamptz not null default now()
);
alter table public.contracts enable row level security;
create index if not exists contracts_contact_idx on public.contracts (crm_contact_id, kind, status);
create index if not exists contracts_email_idx on public.contracts (lower(email), kind, status);
create index if not exists contracts_estimate_idx on public.contracts (estimate_id);

alter table public.portal_invoices add column if not exists contract_hold_id uuid references public.contracts(id) on delete set null;

-- Starting wording (Lauren edits it in admin). Only inserted when missing.
insert into public.contract_templates (kind, title, body) values
('client', 'Client Services Agreement', $client$
This agreement is between **Thrive Creative Studios** ("Thrive", "I") and **{{client}}** ("you"), from {{date}}. It covers every project Thrive does for you. Each estimate you accept is that project's scope, price and payment terms, starting with estimate {{estimate_number}} ({{project}}).

### 1. Scope

The accepted estimate is the scope. Anything not on it (new pages, extra deliverables, a change of direction) is new work: I'll send a change order or a new estimate first, and nothing extra is billed without your OK.

### 2. Payment

Payment follows the estimate's terms. Where there's a deposit, work starts once it's paid; the rest is due as the estimate says. Invoices are paid in your client portal. If a payment is more than 30 days late, work pauses until it's paid and 1.5% a month may be added to the overdue amount.

### 3. Your part

You'll send what the project needs (logos, photos, copy, logins and feedback) when asked, and name one person who approves the work. Delays on your side move the timeline; if a project sits waiting on you for 60 days, I may close it and invoice the work done so far.

### 4. Revisions

The revision rounds on the estimate are included. Extra rounds, or changes after you've approved something, are billed as new work.

### 5. Ownership

When you've paid in full, you own the final deliverables made for you. Until then, the work stays mine. Drafts, unused concepts, and my own tools, templates, code and methods stay mine; you get a lasting licence to use whatever of them is in your deliverables. Fonts, stock photos, plugins and other third-party items keep their own licences.

### 6. What you supply

You confirm you have the rights to everything you give me to use, and you're responsible for it (text, images, logos, claims). You're responsible for the final content of your site and materials once you approve them.

### 7. Portfolio

I may show the finished work in my portfolio and on social media after launch, unless you ask me not to in writing.

### 8. Confidentiality

We both keep the other's private business information private, during the project and after it.

### 9. Liability

I'll do the work with care and skill, but I can't promise particular results (sales, rankings, followers). My total liability for a project is limited to the fees you paid for it. Neither of us is liable for indirect or lost-profit losses.

### 10. Ending it

Either of us can end a project with 14 days' notice in writing. You pay for the work done up to then; deposits cover work already started and aren't refunded. Sections 5 to 9 still apply after a project ends.

### 11. General

Thrive is an independent business, not your employee. This agreement and your accepted estimates are the whole agreement between us; changes must be in writing. Texas law applies.
$client$),
('subcontract', 'Subcontractor Agreement', $sub$
This agreement is between **Thrive Creative Studios** ("Thrive", "I") and **{{client}}** ("you", the prime contractor), from {{date}}. It covers work Thrive does for you for your clients ("end clients"). Each estimate you accept is that job's scope, price and payment terms, starting with estimate {{estimate_number}} ({{project}}{{end_client_for}}).

### 1. Scope

The accepted estimate is the scope. Changes need a new estimate or a change order before the work is done. Everything runs through you: scope, approvals, changes and payment. Name one person at your company who approves the work.

### 2. Payment

Payment follows the estimate's terms. Work starts once the deposit is paid; the balance is due Net 15 from delivery. Payment is due whether or not the end client has paid you. If a payment is more than 30 days late, work pauses and 1.5% a month may be added to the overdue amount.

### 3. Ownership

When you've paid in full, the rights in the final deliverables pass to you (to pass on to the end client). Until then, the work stays mine. My own tools, templates, code and methods stay mine; you and the end client get a lasting licence to use whatever of them is in the deliverables.

### 4. White label

I won't contact the end client directly or put my name on the work unless you agree. If the end client contacts me, I'll send them back to you.

### 5. Non-solicitation

For 12 months after the last job, I won't take work directly from end clients I met through you, and you won't hire away or bypass me for work I've been doing for you.

### 6. Confidentiality

We both keep the other's and the end client's private information private, during the work and after it.

### 7. Portfolio

I may show the work in my portfolio after launch, without naming the end client if you ask.

### 8. Revisions

The revision rounds on the estimate are included. Extra rounds are billed as new work.

### 9. Liability

My total liability for a job is limited to the fees paid for that job. I'm not responsible for content, claims or materials supplied by you or the end client.

### 10. Ending it

Either of us can end this agreement or a job with 14 days' notice in writing. Work done up to then is paid. Sections 3 to 7 and 9 still apply after it ends.

### 11. Independent contractor

Thrive is an independent contractor: my own tools, hours, insurance and taxes. I'll send a W-9 for your records. This agreement and your accepted estimates are the whole agreement between us; changes must be in writing. Texas law applies.
$sub$)
on conflict (kind) do nothing;
