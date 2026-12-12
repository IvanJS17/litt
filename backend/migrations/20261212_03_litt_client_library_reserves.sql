-- Migration date: 2026-12-12
--
-- LiTT: two corrections to the client library of a retainer matter
-- (20261212_02_litt_client_library.sql).
--
-- 1. A mark names the BYTES it was given for, not only the version id. A
--    version's file can be replaced in place (the version keeps its id), so
--    the id alone cannot tell that the document changed. client_library_events
--    gets `version_revision`: the version's `text_revision` when the mark was
--    made. The database already changes `text_revision` whenever a version's
--    stored file, content hash, file type or deletion changes
--    (document_text_revision_changed), whichever code path did it, and no
--    metadata-only write can forge it. A mark whose recorded revision is not
--    the version's current one stops counting. Marks made before this column
--    existed have no revision: they cannot be proven to match, so they do not
--    count until a lawyer marks the version again (nothing is backfilled: a
--    backfill would bless whatever the bytes are today).
--
-- 2. The select policy of client_library_events let a person in training read
--    the table although the API refuses them. It now asks the same question
--    as the API: an active member of the matter who is not in training
--    (matter_member_in_training is the SQL mirror of the API's definition).
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

alter table public.client_library_events
  add column if not exists version_revision uuid;

-- True for an active member of the matter who is not in training. The helper
-- the policy needs is not callable by the browser role, so this wrapper runs
-- as its owner, with a fixed search_path, and answers only a boolean about the
-- caller.
create or replace function public.client_library_reader(p_matter uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.matter_role(p_matter) is not null
    and not exists (
      select 1
      from public.matters mt
      join public.workspaces w on w.id = mt.workspace_id
      where mt.id = p_matter
        and public.matter_member_in_training(w.organization_id, auth.uid())
    );
$$;

revoke all on function public.client_library_reader(uuid) from public, anon, authenticated;
grant execute on function public.client_library_reader(uuid) to authenticated;

drop policy if exists client_library_events_select_member on public.client_library_events;
create policy client_library_events_select_member on public.client_library_events
  for select to authenticated using (public.client_library_reader(matter_id));
