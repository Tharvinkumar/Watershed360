-- Add persistent area scope and requested data-layer checklist to Planner projects.
-- The existing boundary column already stores a WGS84 MultiPolygon.
alter table public.watershed_projects
  add column if not exists planning_area_type text not null default '',
  add column if not exists planning_area_accuracy text not null default '',
  add column if not exists planning_data_sources text[] not null default '{}'::text[];
