-- Migration date: 2026-12-25
-- A connection takes back a whole batch of edits it proposed, while nobody has
-- decided any of it: every document or none. Re-runnable.
--
--   withdraw_document_edit_batch  in one transaction, for 1 to 20 documents:
--                                 the new version row, its changes closed as
--                                 'rejected' / 'mcp_withdrawal' and its
--                                 activation. Each item names the current
--                                 version and the object it was built from, the
--                                 batch's changes it takes back (edit_ids) and
--                                 the connection's own changes that leave the
--                                 file with them (closed_edit_ids). Refused
--                                 whole: batch_partly_decided (a person decided
--                                 a change of the batch), batch_changed (a
--                                 pending change of the batch is not listed),
--                                 changes_changed (a listed one is not pending
--                                 or is not this connection's),
--                                 document_version_conflict. The refusal's
--                                 DETAIL is the document's id.

create or replace function public.withdraw_document_edit_batch(
  p_batch_id uuid, p_grant_id uuid, p_user_id uuid, p_items jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c_item_keys constant text[] := array['document_id', 'base_version_id', 'base_storage_path', 'version',
    'edit_ids', 'closed_edit_ids'];
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  item jsonb;
  v_doc uuid;
  v_base uuid;
  v_id uuid;
  v_current uuid;
  v_path text;
  v_version jsonb;
  v_listed uuid[];
  v_edit_ids uuid[];
  v_closed_ids uuid[];
  v_rows integer;
  v_state text;
  v_message text;
  result jsonb := '[]'::jsonb;
begin
  if p_batch_id is null or p_grant_id is null or p_user_id is null
    or p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_edit_batch' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'invalid_edit_batch' using errcode = '22023';
  end if;
  -- A key this function does not write is refused, never silently dropped.
  if exists (
    select 1 from jsonb_array_elements(p_items) as i(value)
    where case when jsonb_typeof(i.value) <> 'object' then true else
      not (i.value ?& c_item_keys)
      or i.value->>'document_id' is null or i.value->>'base_version_id' is null
      or jsonb_typeof(i.value->'version') <> 'object'
      or jsonb_typeof(i.value->'edit_ids') <> 'array'
      or jsonb_typeof(i.value->'closed_edit_ids') <> 'array'
      or exists (select 1 from jsonb_object_keys(i.value) as k where k <> all (c_item_keys))
    end
  ) then
    raise exception 'invalid_edit_batch' using errcode = '22023';
  end if;
  -- A document is here to take changes back, and both lists hold ids.
  if exists (
    select 1 from jsonb_array_elements(p_items) as i(value)
    where jsonb_array_length(i.value->'edit_ids') = 0
      or exists (
        select 1 from jsonb_array_elements((i.value->'edit_ids') || (i.value->'closed_edit_ids')) as x(value)
        where jsonb_typeof(x.value) <> 'string' or (x.value #>> '{}') !~* c_uuid
      )
  ) then
    raise exception 'invalid_edit_batch' using errcode = '22023';
  end if;
  if (select count(*) <> count(distinct (i.value->>'document_id')::uuid)
      from jsonb_array_elements(p_items) as i(value)) then
    raise exception 'duplicate_document' using errcode = '22023';
  end if;
  -- One lock order, as commit_document_edit_batch: overlapping batches cannot deadlock.
  perform 1 from public.documents
    where id in (select (i.value->>'document_id')::uuid from jsonb_array_elements(p_items) as i(value))
    order by id for update;

  -- A batch is taken back while nobody has decided any of it, in any document.
  -- What this connection already withdrew is not a decision.
  select e.document_id into v_doc from public.document_edits e
    where e.batch_id = p_batch_id and e.origin_grant_id = p_grant_id
      and (e.status = 'accepted' or (e.status = 'rejected' and e.resolved_via is distinct from 'mcp_withdrawal'))
    order by e.document_id limit 1;
  if found then
    raise exception 'batch_partly_decided' using errcode = 'P0001', detail = v_doc::text;
  end if;
  -- Whole: nothing of the batch stays pending, whatever the caller listed.
  select array_agg(x.value::uuid) into v_listed
    from jsonb_array_elements(p_items) as i(value),
      jsonb_array_elements_text(i.value->'edit_ids') as x(value);
  select e.document_id into v_doc from public.document_edits e
    where e.batch_id = p_batch_id and e.origin_grant_id = p_grant_id
      and e.status = 'pending' and e.id <> all (v_listed)
    order by e.document_id limit 1;
  if found then
    raise exception 'batch_changed' using errcode = 'P0001', detail = v_doc::text;
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    v_doc := (item->>'document_id')::uuid;
    begin
      v_base := (item->>'base_version_id')::uuid;
      v_id := (item->'version'->>'id')::uuid;
      v_edit_ids := array(select x::uuid from jsonb_array_elements_text(item->'edit_ids') as x);
      v_closed_ids := array(select x::uuid from jsonb_array_elements_text(item->'closed_edit_ids') as x);
      select current_version_id into v_current from public.documents
        where id = v_doc and trashed_at is null;
      if not found or v_current is distinct from v_base then
        raise exception 'document_version_conflict' using errcode = 'P0001';
      end if;
      -- A version's object can be replaced under the same id, so the id alone
      -- does not say these are the bytes the result was built from.
      select storage_path into v_path from public.document_versions
        where id = v_base and document_id = v_doc and deleted_at is null
        for share;
      if not found or v_path is distinct from item->>'base_storage_path' then
        raise exception 'document_version_conflict' using errcode = 'P0001';
      end if;
      -- A new row each time: create_document_version answers an existing id
      -- without writing, and the change rows would then point at it.
      if v_id is null or exists (select 1 from public.document_versions where id = v_id) then
        raise exception 'version_identity_conflict' using errcode = '23505';
      end if;
      v_version := public.create_document_version(v_doc, item->'version', false);
      update public.document_edits
        set status = 'rejected', resolved_at = now(), resolved_by = p_user_id,
          resolved_via = 'mcp_withdrawal', resolved_version_id = v_id
        where id = any (v_edit_ids) and document_id = v_doc and batch_id = p_batch_id
          and origin_grant_id = p_grant_id and status = 'pending';
      get diagnostics v_rows = row_count;
      if v_rows <> cardinality(v_edit_ids) then
        raise exception 'changes_changed' using errcode = 'P0001';
      end if;
      update public.document_edits
        set status = 'rejected', resolved_at = now(), resolved_by = p_user_id,
          resolved_via = 'mcp_withdrawal', resolved_version_id = v_id
        where id = any (v_closed_ids) and document_id = v_doc
          and origin_grant_id = p_grant_id and status = 'pending';
      get diagnostics v_rows = row_count;
      if v_rows <> cardinality(v_closed_ids) then
        raise exception 'changes_changed' using errcode = 'P0001';
      end if;
      if not public.activate_document_version(v_doc, v_id, v_base) then
        raise exception 'version_activation_failed' using errcode = 'P0002';
      end if;
    exception when others then
      -- The same refusal, naming the document it was about.
      get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
      raise exception using errcode = v_state, message = v_message, detail = v_doc::text;
    end;
    result := result || jsonb_build_array(jsonb_build_object(
      'document_id', v_doc, 'version_id', v_id, 'version_number', v_version->'version_number'));
  end loop;
  return result;
end;
$$;
revoke all on function public.withdraw_document_edit_batch(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.withdraw_document_edit_batch(uuid, uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
