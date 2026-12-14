-- Quartz Eon: where the 3x-ui panel is, saved from the admin page (VPN tab → Panel connection).
-- Run this once in Supabase → SQL Editor (after admin.sql).
-- Only the "xui" edge function reads or writes it, with the service role key.
-- No policies and no grants: the site, members and even signed-in admins cannot read the token.

create table if not exists public.xui_config (
  id         int primary key default 1 check (id = 1),  -- one row only
  url        text not null,
  token      text not null,
  updated_at timestamptz not null default now()
);
alter table public.xui_config enable row level security;
revoke all on public.xui_config from anon, authenticated;
