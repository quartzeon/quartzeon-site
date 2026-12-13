-- Quartz Eon card check code: run this once in Supabase → SQL Editor (after member_id.sql).
-- Every member gets a secret 6-letter check code, e.g. 7KQ2XA. The card's QR code links to
-- quartzeon.com/v/#M9364-7KQ2XA, and that page asks verify_member() whether the pair is real.
-- A copied or edited card fails: nobody can work out a member's code from their ID.

create extension if not exists pgcrypto with schema extensions;

-- 6 random characters from 32 (no I, O, 0 or 1, so they can't be mixed up)
create or replace function public.new_check_code()
returns text
language sql
volatile
set search_path = public, extensions
as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + get_byte(b, i) % 32, 1), '' order by i)
  from (select extensions.gen_random_bytes(6) as b) s, generate_series(0, 5) as i
$$;

revoke all on function public.new_check_code() from public, anon, authenticated;

-- existing members get a code now, new members get one when their row is made
alter table public.members
  add column if not exists check_code text not null default public.new_check_code()
  check (check_code ~ '^[A-HJ-NP-Z2-9]{6}$');

-- the signed-in member's own code (only their own row)
create or replace function public.my_check_code()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select check_code from public.members where user_id = auth.uid()
$$;

revoke all on function public.my_check_code() from public, anon;
grant execute on function public.my_check_code() to authenticated;

-- anyone (also not signed in) can ask: is this ID + code a real card? Only true / false comes back.
create or replace function public.verify_member(p_id text, p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members
    where member_id = upper(p_id) and check_code = upper(p_code)
  )
$$;

revoke all on function public.verify_member(text, text) from public;
grant execute on function public.verify_member(text, text) to anon, authenticated;
