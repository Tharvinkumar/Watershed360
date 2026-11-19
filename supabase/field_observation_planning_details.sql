-- Add severity and change-since-last-visit details for Planner review.
-- Run once in Supabase SQL Editor after upgrade_photo_location_sources.sql.
-- Existing observations are retained and receive neutral defaults.

alter table public.field_observations
  add column if not exists severity text not null default 'not_assessed';
alter table public.field_observations
  add column if not exists change_since_previous_visit text not null default 'unknown';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'field_observations_severity_valid'
      and conrelid = 'public.field_observations'::regclass
  ) then
    alter table public.field_observations
      add constraint field_observations_severity_valid
      check (severity in ('not_assessed', 'low', 'medium', 'high'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'field_observations_change_valid'
      and conrelid = 'public.field_observations'::regclass
  ) then
    alter table public.field_observations
      add constraint field_observations_change_valid
      check (change_since_previous_visit in ('first_visit', 'improving', 'unchanged', 'worsening', 'unknown'));
  end if;
end;
$$;

-- Keep the current secure submission RPC intact; this version accepts two extra answers.
create or replace function public.submit_field_observation_v2(
  p_observation_type text,
  p_notes text,
  p_location_geojson jsonb,
  p_photo_path text,
  p_location_accuracy_m double precision,
  p_observed_at timestamptz,
  p_location_source text,
  p_landmark text,
  p_severity text,
  p_change_since_previous_visit text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  new_observation_id uuid;
  point_geometry extensions.geometry(Point, 4326);
begin
  if not (select public.has_watershed_role('field_worker')) then
    raise exception 'Only an assigned Field worker can submit an observation';
  end if;
  if p_observation_type not in ('water_quality', 'erosion', 'flooding', 'vegetation', 'waste', 'general') then
    raise exception 'Choose a valid observation type';
  end if;
  if p_notes is null or length(trim(p_notes)) = 0 or length(p_notes) > 3000 then
    raise exception 'Field notes are required and must be 3000 characters or fewer';
  end if;
  if p_landmark is null or length(trim(p_landmark)) = 0 or length(p_landmark) > 160 then
    raise exception 'A village or landmark is required and must be 160 characters or fewer';
  end if;
  if p_severity is null or p_severity not in ('not_assessed', 'low', 'medium', 'high') then
    raise exception 'Choose a valid severity';
  end if;
  if p_change_since_previous_visit is null or p_change_since_previous_visit not in ('first_visit', 'improving', 'unchanged', 'worsening', 'unknown') then
    raise exception 'Choose a valid change-since-last-visit option';
  end if;
  if p_photo_path is null or (storage.foldername(p_photo_path))[1] <> (select auth.uid())::text then
    raise exception 'A photo path belonging to this account is required';
  end if;
  if p_location_geojson is null then
    raise exception 'A confirmed photo GPS, device GPS, or map pin is required';
  end if;
  if p_location_source not in ('device_gps', 'photo_exif', 'map_pin') then
    raise exception 'Choose a valid location source';
  end if;
  if p_location_source = 'device_gps' and (p_location_accuracy_m is null or p_location_accuracy_m < 0) then
    raise exception 'Device GPS accuracy is required';
  end if;
  if p_location_accuracy_m is not null and p_location_accuracy_m < 0 then
    raise exception 'GPS accuracy cannot be negative';
  end if;

  point_geometry := extensions.ST_SetSRID(
    extensions.ST_GeomFromGeoJSON(p_location_geojson::text), 4326
  );
  if extensions.ST_GeometryType(point_geometry) <> 'ST_Point'
    or extensions.ST_IsEmpty(point_geometry)
    or not extensions.ST_IsValid(point_geometry)
    or extensions.ST_X(point_geometry) < -180 or extensions.ST_X(point_geometry) > 180
    or extensions.ST_Y(point_geometry) < -90 or extensions.ST_Y(point_geometry) > 90 then
    raise exception 'The submitted GPS point is invalid';
  end if;

  insert into public.field_observations (
    observation_type, notes, landmark, severity, change_since_previous_visit,
    location, location_accuracy_m, location_source, photo_path, status, observed_at
  ) values (
    p_observation_type, trim(p_notes), trim(p_landmark), p_severity,
    p_change_since_previous_visit, point_geometry, p_location_accuracy_m,
    p_location_source, p_photo_path, 'submitted', coalesce(p_observed_at, now())
  ) returning id into new_observation_id;
  return new_observation_id;
end;
$$;

revoke all on function public.submit_field_observation_v2(
  text, text, jsonb, text, double precision, timestamptz, text, text, text, text
) from public, anon;
grant execute on function public.submit_field_observation_v2(
  text, text, jsonb, text, double precision, timestamptz, text, text, text, text
) to authenticated;

-- Planner-only reader returns these details with existing private evidence.
create or replace function public.planner_field_observations_v2()
returns table (
  id uuid,
  observation_type text,
  notes text,
  landmark text,
  status text,
  observed_at timestamptz,
  location_accuracy_m double precision,
  location_source text,
  photo_path text,
  longitude double precision,
  latitude double precision,
  review_note text,
  severity text,
  change_since_previous_visit text
)
language sql
security invoker
set search_path = ''
as $$
  select o.id, o.observation_type, o.notes, o.landmark, o.status, o.observed_at,
         o.location_accuracy_m, o.location_source, o.photo_path,
         extensions.ST_X(o.location), extensions.ST_Y(o.location), o.review_note,
         o.severity, o.change_since_previous_visit
  from public.field_observations as o
  where (select public.has_watershed_role('planner'))
  order by o.observed_at desc;
$$;

revoke all on function public.planner_field_observations_v2() from public, anon;
grant execute on function public.planner_field_observations_v2() to authenticated;
