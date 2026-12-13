-- Quartz Eon admin: run this once in Supabase → SQL Editor (after points.sql, member_id.sql, member_check.sql).
-- Lets the admin page list members, add and remove purchases (points) without the Table Editor.
-- Only accounts listed in public.admins can use these functions; everyone else gets an error.

-- who is an admin (by Supabase user id, so no email is stored here)
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;  -- no policies: nobody reads or writes it from the site

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- stops the caller unless they are an admin
create or replace function public.require_admin()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.require_admin() from public, anon, authenticated;

-- members with their email, name, points and money spent (VPN only counts for points: Rs 10 = 1 point)
create or replace function public.admin_members()
returns table (
  member_id  text,
  email      text,
  name       text,
  check_code text,
  points     integer,
  spent_lkr  numeric,
  purchases  integer,
  joined     timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  return query
    select m.member_id,
           u.email::text,
           coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')::text,
           m.check_code,
           coalesce(floor(sum(p.amount_lkr) filter (where p.product = 'vpn') / 10), 0)::integer,
           coalesce(sum(p.amount_lkr), 0),
           count(p.id)::integer,
           m.created_at
    from public.members m
    join auth.users u on u.id = m.user_id
    left join public.purchases p on lower(p.email) = lower(u.email)
    group by m.member_id, u.email, u.raw_user_meta_data, m.check_code, m.created_at
    order by m.created_at desc;
end;
$$;
revoke all on function public.admin_members() from public, anon;
grant execute on function public.admin_members() to authenticated;

-- one customer's purchases, newest first
create or replace function public.admin_purchases(p_email text)
returns setof public.purchases
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  return query
    select * from public.purchases
    where lower(email) = lower(trim(p_email))
    order by created_at desc, id desc;
end;
$$;
revoke all on function public.admin_purchases(text) from public, anon;
grant execute on function public.admin_purchases(text) to authenticated;

-- add a purchase; returns the new row
create or replace function public.admin_add_purchase(p_email text, p_product text, p_amount numeric, p_note text default null)
returns public.purchases
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  r public.purchases;
begin
  perform public.require_admin();
  if coalesce(trim(p_email), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Email does not look right';
  end if;
  if p_product not in ('vpn', 'vps', 'accounts') then
    raise exception 'Unknown product';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 then
    raise exception 'Amount must be more than 0';
  end if;
  insert into public.purchases (email, product, amount_lkr, note)
  values (lower(trim(p_email)), p_product, round(p_amount, 2), nullif(trim(coalesce(p_note, '')), ''))
  returning * into r;
  return r;
end;
$$;
revoke all on function public.admin_add_purchase(text, text, numeric, text) from public, anon;
grant execute on function public.admin_add_purchase(text, text, numeric, text) to authenticated;

-- remove a purchase added by mistake
create or replace function public.admin_delete_purchase(p_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  delete from public.purchases where id = p_id;
end;
$$;
revoke all on function public.admin_delete_purchase(bigint) from public, anon;
grant execute on function public.admin_delete_purchase(bigint) to authenticated;

-- Make the owner an admin, by their member ID (change M9364 if needed):
insert into public.admins (user_id)
select user_id from public.members where member_id = 'M9364'
on conflict do nothing;
