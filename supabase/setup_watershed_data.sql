-- Watershed360: first watershed planning and field-observation tables.
-- Run after setup_profiles.sql in the Supabase SQL Editor.
-- All spatial coordinates use WGS 84 (EPSG:4326), which Leaflet can display.

-- Supabase projects provide the extensions schema; ensure it exists before
-- installing PostGIS there. This enables geometry columns and spatial indexes.
create schema if not exists extensions;
create extension if not exists postgis with schema extensions;

-- This helper checks only the signed-in user's own profile role. SECURITY
-- DEFINER lets policy checks read profiles safely without broadening profile
-- access for browser users. The empty search_path requires qualified names.
create or replace function public.has_watershed_role(required_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as p
    where p.user_id = (select auth.uid())
      and p.role = required_role
  );
$$;

-- Browser users must not call this helper as anonymous users. Policies invoke
-- it only for signed-in users when checking staff permissions.
revoke all on function public.has_watershed_role(text) from public, anon, authenticated;
grant execute on function public.has_watershed_role(text) to authenticated;

-- Project details in this table are safe for public display once published.
-- Keep private planner notes in a separate table, not in these public rows.
create table if not exists public.watershed_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  summary text not null default '',
  watershed_name text not null default '',
  region text not null default '',
  project_type text not null default '',
  status text not null default 'planning'
    check (status in ('planning', 'active', 'completed', 'paused')),
  -- Approval and publication are separate so drafts cannot appear publicly by accident.
  approved_for_public boolean not null default false,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  is_published boolean not null default false,
  -- Optional project boundary as a GeoJSON-friendly multipolygon.
  boundary extensions.geometry(MultiPolygon, 4326),
  created_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  constraint watershed_project_approval_audit_required
    check (not approved_for_public or (approved_by is not null and approved_at is not null)),
  constraint watershed_project_publication_requires_approval
    check (not is_published or approved_for_public)
);

create index if not exists watershed_projects_boundary_gist
  on public.watershed_projects using gist (boundary);
create index if not exists watershed_projects_published_status_idx
  on public.watershed_projects (is_published, status);

-- Also upgrade projects tables created from an earlier version of this script.
alter table public.watershed_projects
  add column if not exists approved_for_public boolean not null default false;
alter table public.watershed_projects
  add column if not exists approved_by uuid references auth.users (id) on delete set null;
alter table public.watershed_projects
  add column if not exists approved_at timestamptz;

-- Enforce the approval sequence even if a client skips the Planner UI.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'watershed_project_approval_audit_required'
      and conrelid = 'public.watershed_projects'::regclass
  ) then
    alter table public.watershed_projects
      add constraint watershed_project_approval_audit_required
      check (not approved_for_public or (approved_by is not null and approved_at is not null));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'watershed_project_publication_requires_approval'
      and conrelid = 'public.watershed_projects'::regclass
  ) then
    alter table public.watershed_projects
      add constraint watershed_project_publication_requires_approval
      check (not is_published or approved_for_public);
  end if;
end;
$$;

alter table public.watershed_projects enable row level security;
revoke all on table public.watershed_projects from anon, authenticated;
grant select on table public.watershed_projects to anon, authenticated;
grant insert, update, delete on table public.watershed_projects to authenticated;

-- Anyone can see rows that the planning team deliberately publishes.
drop policy if exists "Anyone can read published watershed projects"
  on public.watershed_projects;
create policy "Anyone can read published watershed projects"
  on public.watershed_projects
  for select
  to anon, authenticated
  using (is_published = true and approved_for_public = true);

-- Planners can create drafts, edit projects, publish them, or remove them.
drop policy if exists "Planners can manage watershed projects"
  on public.watershed_projects;
create policy "Planners can manage watershed projects"
  on public.watershed_projects
  for all
  to authenticated
  using ((select public.has_watershed_role('planner')))
  with check ((select public.has_watershed_role('planner')));

-- Field observations contain notes and photo paths, so they are not public.
-- Actual image files will be stored in a protected Storage bucket in a later step.
create table if not exists public.field_observations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.watershed_projects (id) on delete set null,
  submitted_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  observation_type text not null default 'general',
  notes text not null default '',
  landmark text not null default '',
  -- Optional observation point. Do not store a location unless the worker confirms it.
  location extensions.geometry(Point, 4326),
  photo_path text,
  status text not null default 'submitted'
    check (status in ('submitted', 'under_review', 'approved', 'rejected')),
  observed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text
);

create index if not exists field_observations_location_gist
  on public.field_observations using gist (location);
create index if not exists field_observations_project_created_idx
  on public.field_observations (project_id, created_at desc);
create index if not exists field_observations_submitter_created_idx
  on public.field_observations (submitted_by, created_at desc);

alter table public.field_observations enable row level security;
revoke all on table public.field_observations from anon, authenticated;
grant select, insert, update on table public.field_observations to authenticated;

-- A Field worker can create observations only under their own user ID.
drop policy if exists "Field workers can submit their own observations"
  on public.field_observations;
create policy "Field workers can submit their own observations"
  on public.field_observations
  for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and (select public.has_watershed_role('field_worker'))
    and status = 'submitted'
    and reviewed_by is null
    and reviewed_at is null
    and review_note is null
  );

-- Field workers can view only the observations they submitted.
drop policy if exists "Field workers can read their own observations"
  on public.field_observations;
create policy "Field workers can read their own observations"
  on public.field_observations
  for select
  to authenticated
  using (
    submitted_by = (select auth.uid())
    and (select public.has_watershed_role('field_worker'))
  );

-- Planners can review all observations. This enables review status and notes.
drop policy if exists "Planners can review field observations"
  on public.field_observations;
create policy "Planners can review field observations"
  on public.field_observations
  for all
  to authenticated
  using ((select public.has_watershed_role('planner')))
  with check ((select public.has_watershed_role('planner')));
