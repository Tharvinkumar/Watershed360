-- Save selected boundaries and compact processed IMD rainfall summaries for Planner.
-- Run after setup_profiles.sql and setup_watershed_data.sql.
-- Raw annual NetCDF files stay in the local cache and are not uploaded to Postgres.

create table if not exists public.planner_rainfall_areas (
  boundary_hash text primary key check (boundary_hash ~ '^[0-9a-f]{64}$'),
  area_name text not null,
  area_type text not null default 'area',
  boundary_geojson jsonb not null,
  boundary_source text not null default '',
  radius_km numeric,
  created_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.planner_rainfall_years (
  id uuid primary key default gen_random_uuid(),
  boundary_hash text not null
    references public.planner_rainfall_areas (boundary_hash) on delete cascade,
  data_year smallint not null check (data_year between 1901 and 2200),
  record_type text not null check (record_type in ('historical_year', 'latest_daily')),
  observation_date date,
  source text not null default 'India Meteorological Department (IMD)',
  grid_resolution text not null default '',
  cell_count integer not null default 0 check (cell_count >= 0),
  summary jsonb not null,
  cached_file_name text not null default '',
  cached_file_mb numeric,
  created_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint planner_rainfall_years_boundary_year_type_unique
    unique (boundary_hash, data_year, record_type)
);

create index if not exists planner_rainfall_years_boundary_year_idx
  on public.planner_rainfall_years (boundary_hash, data_year);

create or replace function public.set_planner_rainfall_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists planner_rainfall_areas_updated_at on public.planner_rainfall_areas;
create trigger planner_rainfall_areas_updated_at
  before update on public.planner_rainfall_areas
  for each row execute function public.set_planner_rainfall_updated_at();

drop trigger if exists planner_rainfall_years_updated_at on public.planner_rainfall_years;
create trigger planner_rainfall_years_updated_at
  before update on public.planner_rainfall_years
  for each row execute function public.set_planner_rainfall_updated_at();

alter table public.planner_rainfall_areas enable row level security;
alter table public.planner_rainfall_years enable row level security;
revoke all on table public.planner_rainfall_areas from anon, authenticated;
revoke all on table public.planner_rainfall_years from anon, authenticated;
grant select, insert, update, delete on table public.planner_rainfall_areas to authenticated;
grant select, insert, update, delete on table public.planner_rainfall_years to authenticated;

drop policy if exists "Planners can manage rainfall areas" on public.planner_rainfall_areas;
create policy "Planners can manage rainfall areas"
  on public.planner_rainfall_areas
  for all to authenticated
  using ((select public.has_watershed_role('planner')))
  with check ((select public.has_watershed_role('planner')));

drop policy if exists "Planners can manage rainfall summaries" on public.planner_rainfall_years;
create policy "Planners can manage rainfall summaries"
  on public.planner_rainfall_years
  for all to authenticated
  using ((select public.has_watershed_role('planner')))
  with check ((select public.has_watershed_role('planner')));
