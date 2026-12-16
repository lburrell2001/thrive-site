-- 093: calls booked between Lauren and a client are requests until the other
-- side says yes (2026-12-16).
--
-- bookings.status gains 'pending' (asked, waiting on the other side) and
-- 'declined' (that time didn't work: the one who declined suggested another,
-- which is a new pending booking with counter_of = this one).
-- requested_by: who asked — 'visitor' (/book on the website, confirmed at
-- once as before), 'admin' (Lauren, from admin) or 'client' (from their
-- portal). Approving puts the call on Lauren's Outlook calendar as a Teams
-- meeting with them invited; teams_join_url is its link.
--
-- A pending request holds its time like a confirmed one.
-- Safe to run more than once.

alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('pending', 'confirmed', 'declined', 'cancelled'));

alter table public.bookings
  add column if not exists requested_by   text not null default 'visitor',
  add column if not exists responded_at   timestamptz,
  add column if not exists decline_note   text,
  add column if not exists counter_of     uuid references public.bookings(id) on delete set null,
  add column if not exists teams_join_url text;

alter table public.bookings drop constraint if exists bookings_requested_by_check;
alter table public.bookings add constraint bookings_requested_by_check
  check (requested_by in ('visitor', 'admin', 'client'));

drop index if exists public.bookings_one_per_slot;
create unique index if not exists bookings_one_per_slot
  on public.bookings (starts_at) where status in ('confirmed', 'pending');

create index if not exists bookings_pending_idx
  on public.bookings (starts_at) where status = 'pending';
