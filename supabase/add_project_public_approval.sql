-- Upgrade watershed projects so approval is required before publication.
-- Run this once after the original setup_watershed_data.sql script.

alter table public.watershed_projects
  add column if not exists approved_for_public boolean not null default false;
alter table public.watershed_projects
  add column if not exists approved_by uuid references auth.users (id) on delete set null;
alter table public.watershed_projects
  add column if not exists approved_at timestamptz;

-- These constraints enforce approval and audit details at the database level.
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

-- A published project is visible to Citizens only after planner approval.
drop policy if exists "Anyone can read published watershed projects"
  on public.watershed_projects;
create policy "Anyone can read published watershed projects"
  on public.watershed_projects
  for select
  to anon, authenticated
  using (is_published = true and approved_for_public = true);
