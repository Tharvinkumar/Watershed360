-- Allow field workers to submit a location and notes without a photo.
-- Run once after field_observation_planning_details.sql in Supabase SQL Editor.
-- Existing submissions and the current Planner RPC are preserved.

-- A photo label read by the browser can provide the selected point too.
alter table public.field_observations
  drop constraint if exists field_observations_location_source_valid;
alter table public.field_observations
  add constraint field_observations_location_source_valid
  check (location_source in ('device_gps', 'photo_exif', 'map_pin', 'photo_overlay'));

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
  if p_observation_type is null or p_observation_type not in ('water_quality', 'erosion', 'flooding', 'vegetation', 'waste', 'general') then
    raise exception 'Choose a valid observation type';
  end if;
  if p_notes is null or length(trim(p_notes)) = 0 or length(p_notes) > 3000 then
    raise exception 'Field notes are required and must be 3000 characters or fewer';
  end if;
  if p_landmark is null or length(trim(p_landmark)) = 0 or length(trim(p_landmark)) > 160 then
    raise exception 'A village or landmark is required and must be 160 characters or fewer';
  end if;
  if p_severity is null or p_severity not in ('not_assessed', 'low', 'medium', 'high') then
    raise exception 'Choose a valid severity';
  end if;
  if p_change_since_previous_visit is null or p_change_since_previous_visit not in ('first_visit', 'improving', 'unchanged', 'worsening', 'unknown') then
    raise exception 'Choose a valid change-since-last-visit option';
  end if;
  if p_photo_path is not null and coalesce((storage.foldername(p_photo_path))[1] <> (select auth.uid())::text, true) then
    raise exception 'A photo must belong to this account';
  end if;
  if p_location_geojson is null then
    raise exception 'A selected current GPS point, photo GPS point, or map point is required';
  end if;
  if p_location_source is null or p_location_source not in ('device_gps', 'photo_exif', 'map_pin', 'photo_overlay') then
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
    raise exception 'The submitted location point is invalid';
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
