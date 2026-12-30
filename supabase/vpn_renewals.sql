-- VPN renewals: a member picks a package and waits; an admin approves or rejects.
-- Nothing is paid on the site. The member pays over WhatsApp, and the admin approves once the money is in.
-- Run after points.sql, member_id.sql, admin.sql and vpn_links.sql. Safe to run again.
-- Nobody reads these tables directly: members and admins go through the functions below, and the
-- xui edge function (service role) does the approving, because only it can change the panel.

-- what is on sale. The owner adds these in the admin page; none are made up here.
create table if not exists public.vpn_packages (
  id         bigint generated always as identity primary key,
  name       text not null check (length(trim(name)) between 1 and 60),
  days       integer not null check (days between 1 and 3650),
  price_lkr  numeric(12,2) not null check (price_lkr > 0),
  data_gb    integer check (data_gb between 1 and 100000),   -- empty = no data limit
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.vpn_packages enable row level security;
revoke all on public.vpn_packages from anon, authenticated;

-- the WhatsApp number members write to (one row), digits only with the country code
create table if not exists public.vpn_contact (
  id         boolean primary key default true check (id),
  whatsapp   text not null default '' check (whatsapp ~ '^([1-9][0-9]{7,14})?$'),
  updated_at timestamptz not null default now()
);
alter table public.vpn_contact enable row level security;
revoke all on public.vpn_contact from anon, authenticated;

-- one row per request. Package name, days, price and data are copied, so later edits don't change it.
create table if not exists public.vpn_renewals (
  id              uuid primary key default gen_random_uuid(),
  client_email    text not null,             -- the client's name in the 3x-ui panel
  member_id       text not null,
  user_id         uuid not null,
  email           text not null,             -- who gets the points
  package_name    text not null,
  days            integer not null,
  price_lkr       numeric(12,2) not null,
  data_gb         integer,
  status          text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected')),
  reason          text,
  -- saved before the panel is touched, so a second try writes the same values and never adds days twice
  before_expiry   bigint,
  before_total    bigint,
  target_expiry   bigint,
  target_total    bigint,
  approved_expiry bigint,                    -- what the panel said after the change
  warning         text,
  purchase_id     bigint unique,
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by      uuid
);
create unique index if not exists vpn_renewals_one_open on public.vpn_renewals (client_email) where status = 'waiting';
create index if not exists vpn_renewals_user_idx on public.vpn_renewals (user_id, created_at desc);
alter table public.vpn_renewals enable row level security;
revoke all on public.vpn_renewals from anon, authenticated;

-- ---------- member ----------
-- packages, the WhatsApp number, the member's ID, and the latest request for each of their clients
create or replace function public.my_vpn_renewals()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.vpn_links l join public.members m on m.member_id = l.member_id
    where m.user_id = auth.uid()
  ) then
    return json_build_object('packages', '[]'::json, 'whatsapp', '', 'member', '', 'requests', '[]'::json);
  end if;
  return json_build_object(
    'packages', coalesce((
      select json_agg(json_build_object('id', p.id, 'name', p.name, 'days', p.days, 'price', p.price_lkr, 'data_gb', p.data_gb)
                      order by p.price_lkr, p.id)
      from public.vpn_packages p where p.active), '[]'::json),
    'whatsapp', coalesce((select whatsapp from public.vpn_contact), ''),
    'member', (select member_id from public.members where user_id = auth.uid()),
    'requests', coalesce((
      select json_agg(json_build_object('client', r.client_email, 'package', r.package_name, 'price', r.price_lkr,
                                        'status', r.status, 'reason', r.reason, 'at', r.created_at, 'decided', r.decided_at))
      from (
        select distinct on (v.client_email) v.*
        from public.vpn_renewals v
        join public.vpn_links l on l.client_email = v.client_email
        join public.members m on m.member_id = l.member_id and m.user_id = auth.uid()
        where v.user_id = auth.uid()
        order by v.client_email, v.created_at desc
      ) r), '[]'::json)
  );
end;
$$;
revoke all on function public.my_vpn_renewals() from public, anon;
grant execute on function public.my_vpn_renewals() to authenticated;

-- ask for a renewal. The browser only names the client and the package; the rest comes from here.
create or replace function public.my_vpn_renew(p_client text, p_package bigint)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_member text;
  v_email  text;
  p        public.vpn_packages;
begin
  select m.member_id, lower(u.email) into v_member, v_email
  from public.vpn_links l
  join public.members m on m.member_id = l.member_id
  join auth.users u on u.id = m.user_id
  where l.client_email = p_client and m.user_id = auth.uid();
  if v_member is null then
    raise exception 'That plan is not linked to your account' using errcode = '42501';
  end if;

  select * into p from public.vpn_packages where id = p_package and active;
  if p.id is null then
    raise exception 'That package is no longer on sale. Choose another one.';
  end if;

  if (select count(*) from public.vpn_renewals where user_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Too many requests today. Try again tomorrow, or write to us on WhatsApp.';
  end if;

  begin
    insert into public.vpn_renewals (client_email, member_id, user_id, email, package_name, days, price_lkr, data_gb)
    values (p_client, v_member, auth.uid(), v_email, p.name, p.days, p.price_lkr, p.data_gb);
  exception when unique_violation then
    raise exception 'A renewal for this plan is already waiting';
  end;
end;
$$;
revoke all on function public.my_vpn_renew(text, bigint) from public, anon;
grant execute on function public.my_vpn_renew(text, bigint) to authenticated;

-- ---------- admin ----------
create or replace function public.admin_vpn_renewals()
returns table (
  id uuid, client text, member_id text, email text, package_name text, days integer, price_lkr numeric, data_gb integer,
  status text, reason text, started boolean, approved_expiry bigint, warning text,
  created_at timestamptz, decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  return query
    select r.id, r.client_email, r.member_id, r.email, r.package_name, r.days, r.price_lkr, r.data_gb,
           r.status, r.reason, r.target_expiry is not null, r.approved_expiry, r.warning,
           r.created_at, r.decided_at
    from public.vpn_renewals r
    order by (r.status = 'waiting') desc, r.created_at desc
    limit 100;
end;
$$;
revoke all on function public.admin_vpn_renewals() from public, anon;
grant execute on function public.admin_vpn_renewals() to authenticated;

create or replace function public.admin_vpn_shop()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  return json_build_object(
    'packages', coalesce((select json_agg(p order by p.price_lkr, p.id) from public.vpn_packages p), '[]'::json),
    'whatsapp', coalesce((select whatsapp from public.vpn_contact), ''));
end;
$$;
revoke all on function public.admin_vpn_shop() from public, anon;
grant execute on function public.admin_vpn_shop() to authenticated;

-- add a package (p_id empty) or change one
create or replace function public.admin_save_package(
  p_id bigint, p_name text, p_days integer, p_price numeric, p_data_gb integer, p_active boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  if coalesce(trim(p_name), '') = '' or length(trim(p_name)) > 60 then raise exception 'Give the package a name (60 letters at most)'; end if;
  if p_days is null or p_days not between 1 and 3650 then raise exception 'Days must be between 1 and 3650'; end if;
  if p_price is null or p_price <= 0 or p_price > 10000000 then raise exception 'Price must be more than 0'; end if;
  if p_data_gb is not null and p_data_gb not between 1 and 100000 then raise exception 'Data must be 1 GB or more, or empty for unlimited'; end if;
  if p_id is null then
    insert into public.vpn_packages (name, days, price_lkr, data_gb, active)
    values (trim(p_name), p_days, round(p_price, 2), p_data_gb, coalesce(p_active, true));
  else
    update public.vpn_packages
      set name = trim(p_name), days = p_days, price_lkr = round(p_price, 2), data_gb = p_data_gb, active = coalesce(p_active, true)
      where id = p_id;
    if not found then raise exception 'That package is gone. Reload the page.'; end if;
  end if;
end;
$$;
revoke all on function public.admin_save_package(bigint, text, integer, numeric, integer, boolean) from public, anon;
grant execute on function public.admin_save_package(bigint, text, integer, numeric, integer, boolean) to authenticated;

create or replace function public.admin_delete_package(p_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  delete from public.vpn_packages where id = p_id;
end;
$$;
revoke all on function public.admin_delete_package(bigint) from public, anon;
grant execute on function public.admin_delete_package(bigint) to authenticated;

-- 0771234567, +94 77 123 4567 and 94771234567 are all saved as 94771234567; empty turns renewing off
create or replace function public.admin_save_whatsapp(p_number text)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v text := regexp_replace(regexp_replace(coalesce(p_number, ''), '[^0-9]', '', 'g'), '^00', '');
begin
  perform public.require_admin();
  if v ~ '^0[0-9]{9}$' then v := '94' || substr(v, 2); end if;
  if (v = '' and trim(coalesce(p_number, '')) <> '') or v !~ '^([1-9][0-9]{7,14})?$' then
    raise exception 'That does not look like a phone number. Write it like 0771234567 or +94771234567.';
  end if;
  insert into public.vpn_contact (id, whatsapp, updated_at) values (true, v, now())
  on conflict (id) do update set whatsapp = excluded.whatsapp, updated_at = now();
  return v;
end;
$$;
revoke all on function public.admin_save_whatsapp(text) from public, anon;
grant execute on function public.admin_save_whatsapp(text) to authenticated;

-- Reject. If an approval was already started the panel may hold the new date, so that needs p_force.
create or replace function public.admin_reject_renewal(p_id uuid, p_reason text, p_force boolean default false)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  r public.vpn_renewals;
begin
  perform public.require_admin();
  if coalesce(trim(p_reason), '') = '' or length(p_reason) > 300 then
    raise exception 'Write a short reason for the member';
  end if;
  select * into r from public.vpn_renewals where id = p_id for update;
  if r.id is null then raise exception 'That request is gone. Reload the page.'; end if;
  if r.status <> 'waiting' then raise exception 'This request is already %', r.status; end if;
  if r.target_expiry is not null and not coalesce(p_force, false) then
    raise exception 'An approval was started for this request. Check the client in the panel first.';
  end if;
  update public.vpn_renewals
    set status = 'rejected', reason = trim(p_reason), decided_at = now(), decided_by = auth.uid()
    where id = p_id;
end;
$$;
revoke all on function public.admin_reject_renewal(uuid, text, boolean) from public, anon;
grant execute on function public.admin_reject_renewal(uuid, text, boolean) to authenticated;

-- ---------- only the xui edge function (service role) ----------
-- Step 1, before the panel is changed: save what the client had and what it will get.
-- The first call wins; later calls get the saved values back.
create or replace function public.vpn_renewal_start(
  p_id uuid, p_before_expiry bigint, p_before_total bigint, p_expiry bigint, p_total bigint)
returns public.vpn_renewals
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  r public.vpn_renewals;
begin
  select * into r from public.vpn_renewals where id = p_id for update;
  if r.id is null then raise exception 'That request is gone. Reload the page.'; end if;
  if r.status <> 'waiting' then return r; end if;
  if not exists (select 1 from public.vpn_links l where l.client_email = r.client_email and l.member_id = r.member_id) then
    raise exception 'This client is no longer linked to %', r.member_id;
  end if;
  if r.target_expiry is null then
    update public.vpn_renewals
      set before_expiry = p_before_expiry, before_total = p_before_total, target_expiry = p_expiry, target_total = p_total
      where id = p_id
      returning * into r;
  end if;
  return r;
end;
$$;
revoke all on function public.vpn_renewal_start(uuid, bigint, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.vpn_renewal_start(uuid, bigint, bigint, bigint, bigint) to service_role;

-- Step 2, after the panel confirmed the change: add the purchase (points) and mark approved, together.
create or replace function public.vpn_renewal_finish(p_id uuid, p_expiry bigint, p_warning text, p_admin uuid)
returns public.vpn_renewals
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  r public.vpn_renewals;
  v_purchase bigint;
begin
  select * into r from public.vpn_renewals where id = p_id for update;
  if r.id is null then raise exception 'That request is gone. Reload the page.'; end if;
  if r.status = 'approved' then return r; end if;
  if r.status <> 'waiting' or r.target_expiry is null then raise exception 'This request cannot be approved'; end if;
  insert into public.purchases (email, product, amount_lkr, note)
  values (r.email, 'vpn', r.price_lkr, 'Renewal: ' || r.package_name || ' (' || r.client_email || ')')
  returning id into v_purchase;
  update public.vpn_renewals
    set status = 'approved', approved_expiry = p_expiry, warning = p_warning, purchase_id = v_purchase,
        decided_at = now(), decided_by = p_admin
    where id = p_id
    returning * into r;
  return r;
end;
$$;
revoke all on function public.vpn_renewal_finish(uuid, bigint, text, uuid) from public, anon, authenticated;
grant execute on function public.vpn_renewal_finish(uuid, bigint, text, uuid) to service_role;
