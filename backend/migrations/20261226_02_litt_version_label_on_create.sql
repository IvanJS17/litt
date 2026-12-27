-- Migration date: 2026-12-26
-- create_document_version writes the label p_version carries, so a version can
-- be named in the write that creates it. A version that already exists is
-- returned as it is, with the label it has. Re-runnable.

create or replace function public.create_document_version(
  p_document_id uuid, p_version jsonb, p_activate boolean default true
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := coalesce((p_version->>'id')::uuid, gen_random_uuid());
  v_row public.document_versions%rowtype;
  v_number integer;
begin
  perform 1 from public.documents where id = p_document_id for update;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  select * into v_row from public.document_versions where id = v_id;
  if found then
    if v_row.document_id <> p_document_id or v_row.deleted_at is not null then
      raise exception 'version_identity_conflict' using errcode = '23505';
    end if;
    -- An upload retry must not overwrite metadata or reactivate an older
    -- version after somebody has already created a newer one.
    return to_jsonb(v_row);
  end if;
  -- A user edit names the version it was made on. Checked under the document
  -- lock, so two saves of the same base cannot both become current.
  if p_version ? 'base_version_id' and (
    select current_version_id from public.documents where id = p_document_id
  ) is distinct from (p_version->>'base_version_id')::uuid then
    raise exception 'document_version_conflict' using errcode = 'P0001';
  end if;
  v_number := (p_version->>'version_number')::integer;
  if v_number is null then
    -- Every version counts, deleted ones too: counting only some sources gave
    -- two versions in a row from any other source the same number.
    select coalesce(max(version_number), 1) + 1 into v_number
    from public.document_versions
    where document_id = p_document_id;
  end if;
  insert into public.document_versions(
    id, document_id, storage_path, pdf_storage_path, source, version_number,
    filename, file_type, size_bytes, page_count, textless_page_count,
    content_sha256, training_author_user_id, training_stage, created_by, via_client_id, label
  ) values (
    v_id, p_document_id, p_version->>'storage_path', p_version->>'pdf_storage_path',
    coalesce(p_version->>'source', 'upload'), v_number,
    p_version->>'filename', p_version->>'file_type',
    (p_version->>'size_bytes')::integer, (p_version->>'page_count')::integer,
    (p_version->>'textless_page_count')::integer,
    p_version->>'content_sha256',
    (p_version->>'training_author_user_id')::uuid, p_version->>'training_stage',
    (p_version->>'created_by')::uuid, p_version->>'via_client_id', p_version->>'label'
  ) returning * into v_row;
  if p_activate then
    update public.documents set current_version_id = v_id, updated_at = now()
      where id = p_document_id;
  end if;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.create_document_version(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.create_document_version(uuid, jsonb, boolean) to service_role;
