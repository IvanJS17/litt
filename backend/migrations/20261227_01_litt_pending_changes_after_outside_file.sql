-- Migration date: 2026-12-27
-- When a file LiTT's change engine did not write becomes a document's current
-- one, each change LiTT proposed that is still to decide is looked for in it
-- (lib/docxRefind.ts). What was found is written in the transaction that makes
-- the file current. Re-runnable.
--
--   document_edits.status = 'gone'  the change was not found in the file that
--                                   became current. Nobody decided it:
--                                   resolved_by and resolved_via stay empty.
--
--   create_document_version_over_pending_changes   a new version, with or
--                                                  without an upload job
--   replace_document_version_over_pending_changes  the current version's file
--                                                  replaced for an upload job
--   delete_document_version_over_pending_changes   the current version deleted
--
-- Each locks the document (after the job row, where there is one), requires
-- that what the changes were looked for against still holds and writes the
-- version through the function that already does. p_changes is
--   { current_version_id, current_storage_path, pending_ids: [uuid],
--     found: [{ id, del_w_id, ins_w_id }], gone: [uuid],
--     next_version_id, next_storage_path (deletion only) }
-- Refused whole with pending_changes_moved when another version or file is
-- current or the pending changes are others, and with invalid_pending_changes
-- for a shape or a key that is not this one.

alter table public.document_edits
  drop constraint if exists document_edits_status_check;
alter table public.document_edits
  add constraint document_edits_status_check
  check (status in ('pending', 'accepted', 'rejected', 'gone'));

-- Internal to the three functions below. Takes the rows it compares: the
-- caller holds the document, and no decision moves them until it ends.
create or replace function public.require_pending_changes_as_read(
  p_document_id uuid, p_changes jsonb, p_keys text[]
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c_found_keys constant text[] := array['id', 'del_w_id', 'ins_w_id'];
  v_current uuid;
  v_listed uuid[];
  v_answered uuid[];
  v_pending uuid[];
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'invalid_pending_changes' using errcode = '22023';
  end if;
  -- A key this function does not write is refused, never silently dropped.
  if not (p_changes ?& p_keys)
    or exists (select 1 from jsonb_object_keys(p_changes) as k where k <> all (p_keys))
    or jsonb_typeof(p_changes->'pending_ids') <> 'array'
    or jsonb_typeof(p_changes->'found') <> 'array'
    or jsonb_typeof(p_changes->'gone') <> 'array' then
    raise exception 'invalid_pending_changes' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_changes->'found') as f(value)
    where case when jsonb_typeof(f.value) <> 'object' then true else
      not (f.value ?& c_found_keys)
      or exists (select 1 from jsonb_object_keys(f.value) as k where k <> all (c_found_keys))
    end
  ) then
    raise exception 'invalid_pending_changes' using errcode = '22023';
  end if;
  -- Every change that was read is answered once: found or gone.
  select coalesce(array_agg(x::uuid order by x::uuid), '{}') into v_listed
    from jsonb_array_elements_text(p_changes->'pending_ids') as x;
  select coalesce(array_agg(a.id order by a.id), '{}') into v_answered from (
    select (f.value->>'id')::uuid as id from jsonb_array_elements(p_changes->'found') as f(value)
    union all
    select g::uuid from jsonb_array_elements_text(p_changes->'gone') as g
  ) as a;
  if v_listed is distinct from v_answered then
    raise exception 'invalid_pending_changes' using errcode = '22023';
  end if;

  select current_version_id into v_current from public.documents where id = p_document_id;
  if v_current is distinct from (p_changes->>'current_version_id')::uuid then
    raise exception 'pending_changes_moved' using errcode = 'P0001';
  end if;
  -- A version's file can be replaced under the same id.
  perform 1 from public.document_versions
    where id = v_current and document_id = p_document_id and deleted_at is null
      and storage_path is not distinct from p_changes->>'current_storage_path'
    for update;
  if not found then raise exception 'pending_changes_moved' using errcode = 'P0001'; end if;
  perform 1 from public.document_edits
    where document_id = p_document_id and status = 'pending'
    order by id for update;
  select coalesce(array_agg(id order by id), '{}') into v_pending
    from public.document_edits where document_id = p_document_id and status = 'pending';
  if v_pending is distinct from v_listed then
    raise exception 'pending_changes_moved' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public.require_pending_changes_as_read(uuid, jsonb, text[])
  from public, anon, authenticated, service_role;

-- Internal to the three functions below, after require_pending_changes_as_read.
-- The changes found take the numbers of their marks in the file that is now
-- current (their version_id stays); the others are closed, decided by nobody.
create or replace function public.write_pending_changes_outcome(
  p_document_id uuid, p_version_id uuid, p_changes jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  update public.document_edits as e
    set del_w_id = f.value->>'del_w_id', ins_w_id = f.value->>'ins_w_id'
    from jsonb_array_elements(p_changes->'found') as f(value)
    where e.id = (f.value->>'id')::uuid and e.document_id = p_document_id and e.status = 'pending';
  update public.document_edits
    set status = 'gone', resolved_at = now(), resolved_by = null, resolved_via = null,
      resolved_version_id = p_version_id
    where id in (select g::uuid from jsonb_array_elements_text(p_changes->'gone') as g)
      and document_id = p_document_id and status = 'pending';
  return jsonb_build_object(
    'changes_found', jsonb_array_length(p_changes->'found'),
    'changes_gone', jsonb_array_length(p_changes->'gone'));
end;
$$;
revoke all on function public.write_pending_changes_outcome(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- Answers {version, changes_found, changes_gone}; only {version} when that
-- version was already written (a retry), whose changes are left as they are.
create or replace function public.create_document_version_over_pending_changes(
  p_document_id uuid, p_version jsonb, p_changes jsonb,
  p_job_id uuid default null, p_worker_id text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_version jsonb;
begin
  if p_job_id is not null or p_worker_id is not null then
    perform 1 from public.upload_processing_jobs
      where id = p_job_id and status = 'running' and locked_by = p_worker_id
      for update;
    if not found then raise exception 'upload_job_not_held' using errcode = '55000'; end if;
  end if;
  perform 1 from public.documents where id = p_document_id for update;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.document_versions where id = (p_version->>'id')::uuid) then
    return jsonb_build_object('version', public.create_document_version(p_document_id, p_version, true));
  end if;
  perform public.require_pending_changes_as_read(p_document_id, p_changes,
    array['current_version_id', 'current_storage_path', 'pending_ids', 'found', 'gone']);
  v_version := public.create_document_version(p_document_id, p_version, true);
  return jsonb_build_object('version', v_version)
    || public.write_pending_changes_outcome(p_document_id, (v_version->>'id')::uuid, p_changes);
end;
$$;
revoke all on function public.create_document_version_over_pending_changes(uuid, jsonb, jsonb, uuid, text)
  from public, anon, authenticated;
grant execute on function public.create_document_version_over_pending_changes(uuid, jsonb, jsonb, uuid, text)
  to service_role;

-- Only the current version. Answers {version: null}, with nothing written, when
-- replace_document_version_for_upload_job replaces nothing.
create or replace function public.replace_document_version_over_pending_changes(
  p_job_id uuid, p_worker_id text,
  p_document_id uuid, p_version_id uuid, p_patch jsonb, p_expect jsonb, p_changes jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_version jsonb;
begin
  perform 1 from public.upload_processing_jobs
    where id = p_job_id and status = 'running' and locked_by = p_worker_id
    for update;
  if not found then raise exception 'upload_job_not_held' using errcode = '55000'; end if;
  perform 1 from public.documents where id = p_document_id for update;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  if p_version_id is distinct from (p_changes->>'current_version_id')::uuid then
    raise exception 'invalid_pending_changes' using errcode = '22023';
  end if;
  perform public.require_pending_changes_as_read(p_document_id, p_changes,
    array['current_version_id', 'current_storage_path', 'pending_ids', 'found', 'gone']);
  v_version := public.replace_document_version_for_upload_job(
    p_job_id, p_worker_id, p_document_id, p_version_id, p_patch, p_expect);
  if v_version is null then return jsonb_build_object('version', null); end if;
  return jsonb_build_object('version', v_version)
    || public.write_pending_changes_outcome(p_document_id, p_version_id, p_changes);
end;
$$;
revoke all on function public.replace_document_version_over_pending_changes(uuid, text, uuid, uuid, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.replace_document_version_over_pending_changes(uuid, text, uuid, uuid, jsonb, jsonb, jsonb)
  to service_role;

-- Only the current version. Answers what delete_document_version answers, plus
-- the two counts when it deleted.
create or replace function public.delete_document_version_over_pending_changes(
  p_document_id uuid, p_version_id uuid, p_actor_id uuid, p_changes jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb;
  v_next uuid;
begin
  perform 1 from public.documents where id = p_document_id for update;
  if not found then return jsonb_build_object('kind', 'doc_not_found'); end if;
  if p_version_id is distinct from (p_changes->>'current_version_id')::uuid then
    raise exception 'invalid_pending_changes' using errcode = '22023';
  end if;
  perform public.require_pending_changes_as_read(p_document_id, p_changes,
    array['current_version_id', 'current_storage_path', 'pending_ids', 'found', 'gone',
      'next_version_id', 'next_storage_path']);
  v_result := public.delete_document_version(p_document_id, p_version_id, p_actor_id);
  if v_result->>'deleted_version_id' is null then return v_result; end if;
  -- Which version becomes current is delete_document_version's choice; one that
  -- is not the file the changes were looked for in undoes the whole call.
  v_next := (v_result->>'current_version_id')::uuid;
  if v_next is distinct from (p_changes->>'next_version_id')::uuid then
    raise exception 'pending_changes_moved' using errcode = 'P0001';
  end if;
  perform 1 from public.document_versions
    where id = v_next and storage_path is not distinct from p_changes->>'next_storage_path'
    for update;
  if not found then raise exception 'pending_changes_moved' using errcode = 'P0001'; end if;
  return v_result || public.write_pending_changes_outcome(p_document_id, v_next, p_changes);
end;
$$;
revoke all on function public.delete_document_version_over_pending_changes(uuid, uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.delete_document_version_over_pending_changes(uuid, uuid, uuid, jsonb)
  to service_role;

notify pgrst, 'reload schema';
