-- Watershed360: private photo storage and safe GPS-backed submissions.
-- Run once in Supabase SQL Editor after setup_watershed_data.sql.

-- Keep field images private. The browser can upload only small image files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'field-photos',
  'field-photos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- A field worker can upload only into a folder named with their own user ID.
drop policy if exists "Field workers upload own field photos" on storage.objects;
create policy "Field workers upload own field photos"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'field-photos'
  and (select public.has_watershed_role('field_worker'))
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Signed photo URLs can be created only for a worker's own files or by a Planner.
drop policy if exists "Staff read field photos" on storage.objects;
create policy "Staff read field photos"
on storage.objects for select to authenticated
using (
  bucket_id = 'field-photos'
  and (
    ((storage.foldername(name))[1] = (select auth.uid())::text
      and (select public.has_watershed_role('field_worker')))
    or (select public.has_watershed_role('planner'))
  )
);

-- The browser sends a GeoJSON point. PostGIS converts it to the table's geometry.
-- Security-invoker means the existing table grants and RLS policies still apply.
alter table public.field_observations
  add column if not exists location_accuracy_m double precision;

create or replace function public.submit_field_observation(
  p_observation_type text,
  p_notes text,
  p_location_geojson jsonb,
  p_photo_path text,
  p_location_accuracy_m double precision,
  p_observed_at timestamptz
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
  if p_photo_path is null or (storage.foldername(p_photo_path))[1] <> (select auth.uid())::text then
    raise exception 'A photo path belonging to this account is required';
  end if;
  if p_location_geojson is null then
    raise exception 'A confirmed GPS location is required';
  end if;
  if p_location_accuracy_m is null or p_location_accuracy_m < 0 then
    raise exception 'A valid GPS accuracy value is required';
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
    observation_type, notes, location, location_accuracy_m, photo_path, status, observed_at
  ) values (
    p_observation_type, trim(p_notes), point_geometry, p_location_accuracy_m,
    p_photo_path, 'submitted', coalesce(p_observed_at, now())
  ) returning id into new_observation_id;

  return new_observation_id;
end;
$$;

revoke all on function public.submit_field_observation(text, text, jsonb, text, double precision, timestamptz) from public, anon;
grant execute on function public.submit_field_observation(text, text, jsonb, text, double precision, timestamptz) to authenticated;

-- Give Planners readable coordinates without relying on browser geometry decoding.
create or replace function public.planner_field_observations()
returns table (
  id uuid,
  observation_type text,
  notes text,
  status text,
  observed_at timestamptz,
  location_accuracy_m double precision,
  photo_path text,
  longitude double precision,
  latitude double precision,
  review_note text
)
language sql
security invoker
set search_path = ''
as $$
  select o.id, o.observation_type, o.notes, o.status, o.observed_at,
         o.location_accuracy_m, o.photo_path,
         extensions.ST_X(o.location), extensions.ST_Y(o.location), o.review_note
  from public.field_observations as o
  where (select public.has_watershed_role('planner'))
  order by o.observed_at desc;
$$;

revoke all on function public.planner_field_observations() from public, anon;
grant execute on function public.planner_field_observations() to authenticated;
