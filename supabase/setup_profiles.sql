-- Watershed360: secure user-role profiles
-- Run this once in the Supabase SQL Editor before connecting sign-in.
-- A new account starts with no role. An administrator assigns its role later.

create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text null check (role is null or role in ('citizen', 'field_worker', 'planner')),
  created_at timestamptz not null default now()
);

-- Keep the table protected even though the website uses a browser key.
alter table public.profiles enable row level security;

-- Signed-in users may only read their own role. They cannot add or change roles.
revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- Create a pending profile automatically for each new Supabase Auth account.
-- The function runs with its owner's permissions so the signup can create the
-- profile while direct user INSERT permission remains unavailable.
create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

-- Do not let browser users execute this helper function directly.
revoke all on function public.create_profile_for_new_user() from public, anon, authenticated;

-- The trigger handles accounts created after this setup is run.
drop trigger if exists on_auth_user_created_create_profile on auth.users;
create trigger on_auth_user_created_create_profile
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

-- Also create pending profiles for any accounts that already exist.
insert into public.profiles (user_id)
select id from auth.users
on conflict (user_id) do nothing;

-- ADMIN ONLY: assign a role in the SQL Editor after verifying the user's email.
-- Replace the email and choose exactly one role value from the list above.
-- Example:
-- update public.profiles as p
-- set role = 'citizen'
-- from auth.users as u
-- where p.user_id = u.id
--   and lower(u.email) = lower('person@example.com');
