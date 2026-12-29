-- 100: a call Lauren asks for can be a phone call instead of a Teams meeting.
--
-- call_phone is the number she'll call (+15551234567). Null = Teams, as every
-- call before this. It can differ from the contact's saved number, which it
-- never changes. A new time suggested by either side keeps it.
-- Re-runnable.

alter table public.bookings add column if not exists call_phone text;
