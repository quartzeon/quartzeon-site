-- Quartz Points: run this once in Supabase → SQL Editor.

-- One row per purchase. The admin adds rows; customers only read their own.
create table if not exists public.purchases (
  id          bigint generated always as identity primary key,
  email       text        not null,             -- customer's Google email
  product     text        not null default 'vpn',
  amount_lkr  numeric(12,2) not null check (amount_lkr >= 0),
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists purchases_email_idx on public.purchases (lower(email));

alter table public.purchases enable row level security;

-- customers: see only their own purchases
drop policy if exists "own purchases" on public.purchases;
create policy "own purchases" on public.purchases
  for select to authenticated
  using (lower(email) = lower(auth.jwt() ->> 'email'));

-- Admin adds purchases in Supabase → Table Editor (that bypasses RLS), so no write policy is needed.

-- Points for the signed-in user. Rule: Rs 100 = 10 points (1 point per Rs 10), VPN purchases only.
-- Runs as the caller, so the policy above limits it to their own rows.
create or replace function public.my_points()
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(floor(sum(amount_lkr) / 10), 0)::integer
  from public.purchases
  where product = 'vpn'
    and lower(email) = lower(auth.jwt() ->> 'email');
$$;

revoke all on function public.my_points() from public, anon;
grant execute on function public.my_points() to authenticated;
