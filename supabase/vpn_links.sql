-- Links 3x-ui panel clients to site members, so a member sees their own VPN on their card.
-- Run in the Supabase SQL editor after member_id.sql and admin.sql.

-- client_email: the client's name (email field) in the 3x-ui panel, unique across the panel.
create table if not exists public.vpn_links (
  client_email text primary key,
  member_id    text not null references public.members (member_id) on delete cascade,
  created_at   timestamptz not null default now()
);
alter table public.vpn_links enable row level security;
-- no policies: nobody reads or writes it directly, only through the functions below
revoke all on public.vpn_links from anon, authenticated;

-- admin: every link
create or replace function public.admin_vpn_links()
returns table (client_email text, member_id text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  return query select l.client_email, l.member_id from public.vpn_links l order by l.client_email;
end;
$$;
revoke all on function public.admin_vpn_links() from public, anon;
grant execute on function public.admin_vpn_links() to authenticated;

-- admin: link a client to a member, or remove the link when p_member is empty
create or replace function public.admin_link_vpn(p_client text, p_member text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c text := btrim(coalesce(p_client, ''));
  m text := upper(btrim(coalesce(p_member, '')));
begin
  perform public.require_admin();
  if c = '' then
    raise exception 'The client name is missing.';
  end if;
  if m = '' then
    delete from public.vpn_links where client_email = c;
    return null;
  end if;
  if not exists (select 1 from public.members where member_id = m) then
    raise exception 'No member with ID %.', m;
  end if;
  insert into public.vpn_links (client_email, member_id) values (c, m)
  on conflict (client_email) do update set member_id = excluded.member_id, created_at = now();
  return m;
end;
$$;
revoke all on function public.admin_link_vpn(text, text) from public, anon;
grant execute on function public.admin_link_vpn(text, text) to authenticated;

-- member: the panel client names linked to the signed-in member
create or replace function public.my_vpn_clients()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select l.client_email
  from public.vpn_links l
  join public.members m on m.member_id = l.member_id
  where m.user_id = auth.uid()
  order by l.client_email
$$;
revoke all on function public.my_vpn_clients() from public, anon;
grant execute on function public.my_vpn_clients() to authenticated;
