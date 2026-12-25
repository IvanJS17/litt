-- Migration date: 2026-12-25
-- A batch of tracked changes over several documents is written whole or not at
-- all. Re-runnable.
--
--   document_edits.batch_id     the batch a change was proposed in; null for
--                               every other writer. No foreign key: there is
--                               no batch table.
--   commit_document_edit_batch  in one transaction, for 1 to 20 documents: the
--                               new version row, its change rows and its
--                               activation. Each item names the current version
--                               and the object it was built from; a document in
--                               the Papelera, or whose current version or object
--                               is another one, refuses the whole batch. The
--                               refusal's DETAIL is that document's id.

alter table public.document_edits
  add column if not exists batch_id uuid;

create index if not exists document_edits_batch_id_idx
  on public.document_edits(batch_id)
  where batch_id is not null;

create or replace function public.commit_document_edit_batch(p_batch_id uuid, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c_item_keys constant text[] := array['document_id', 'base_version_id', 'base_storage_path', 'version', 'edits'];
  c_edit_keys constant text[] := array['id', 'change_id', 'del_w_id', 'ins_w_id', 'deleted_text',
    'inserted_text', 'context_before', 'context_after', 'reason', 'origin_grant_id'];
  item jsonb;
  v_doc uuid;
  v_base uuid;
  v_id uuid;
  v_current uuid;
  v_path text;
  v_version jsonb;
  v_state text;
  v_message text;
  result jsonb := '[]'::jsonb;
begin
  if p_batch_id is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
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
      or jsonb_typeof(i.value->'edits') <> 'array'
      or exists (select 1 from jsonb_object_keys(i.value) as k where k <> all (c_item_keys))
    end
  ) then
    raise exception 'invalid_edit_batch' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as i(value),
      jsonb_array_elements(i.value->'edits') as e(value)
    where case when jsonb_typeof(e.value) <> 'object' then true else
      exists (select 1 from jsonb_object_keys(e.value) as k where k <> all (c_edit_keys))
    end
  ) then
    raise exception 'invalid_edit_batch' using errcode = '22023';
  end if;
  if (select count(*) <> count(distinct (i.value->>'document_id')::uuid)
      from jsonb_array_elements(p_items) as i(value)) then
    raise exception 'duplicate_document' using errcode = '22023';
  end if;
  -- One lock order, as create_document_versions: overlapping batches cannot deadlock.
  perform 1 from public.documents
    where id in (select (i.value->>'document_id')::uuid from jsonb_array_elements(p_items) as i(value))
    order by id for update;

  for item in select value from jsonb_array_elements(p_items) loop
    v_doc := (item->>'document_id')::uuid;
    begin
      v_base := (item->>'base_version_id')::uuid;
      v_id := (item->'version'->>'id')::uuid;
      select current_version_id into v_current from public.documents
        where id = v_doc and trashed_at is null;
      if not found or v_current is distinct from v_base then
        raise exception 'document_version_conflict' using errcode = 'P0001';
      end if;
      -- A version's object can be replaced under the same id, so the id alone
      -- does not say these are the bytes the changes were built from.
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
      insert into public.document_edits(
        id, document_id, version_id, change_id, del_w_id, ins_w_id,
        deleted_text, inserted_text, context_before, context_after, reason,
        status, origin_grant_id, batch_id
      )
      select coalesce((x->>'id')::uuid, gen_random_uuid()), v_doc, v_id, x->>'change_id',
        x->>'del_w_id', x->>'ins_w_id',
        coalesce(x->>'deleted_text', ''), coalesce(x->>'inserted_text', ''),
        coalesce(x->>'context_before', ''), coalesce(x->>'context_after', ''), x->>'reason',
        'pending', (x->>'origin_grant_id')::uuid, p_batch_id
      from jsonb_array_elements(item->'edits') as x;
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
revoke all on function public.commit_document_edit_batch(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_document_edit_batch(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
