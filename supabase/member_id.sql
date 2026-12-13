-- Quartz Eon member ID: run this once in Supabase → SQL Editor.
-- Every signed-in customer gets their own ID: one English letter and 4 digits, e.g. K4821.
-- I and O are left out so they can't be mixed up with 1 and 0.

create table if not exists public.members (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  member_id  text not null unique check (member_id ~ '^[A-Z][0-9]{4}$'),
  created_at timestamptz not null default now()
);

alter table public.members enable row level security;

-- customers: see only their own row (nobody can write it directly; my_member_id() does that)
drop policy if exists "own member row" on public.members;
create policy "own member row" on public.members
  for select to authenticated
  using (user_id = auth.uid());

-- Gives the signed-in user their ID, making one the first time.
-- security definer so it can write the row; it only ever touches auth.uid()'s own row.
create or replace function public.my_member_id()
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  uid uuid := auth.uid();
  v text;
begin
  if uid is null then
    return null;
  end if;

  select member_id into v from public.members where user_id = uid;
  if found then
    return v;
  end if;

  for i in 1..100 loop
    v := substr(letters, 1 + floor(random() * length(letters))::int, 1)
         || lpad(floor(random() * 10000)::int::text, 4, '0');
    begin
      insert into public.members (user_id, member_id) values (uid, v);
      return v;
    exception when unique_violation then
      -- that ID is taken, or this user's row was just made by another tab
      select member_id into v from public.members where user_id = uid;
      if found then
        return v;
      end if;
    end;
  end loop;

  raise exception 'could not make a member ID';
end;
$$;

revoke all on function public.my_member_id() from public, anon;
grant execute on function public.my_member_id() to authenticated;
