-- Migration date: 2026-12-15
-- LiTT: restores LiTT's guards in the functions that upstream's
-- 20261210_02_rename_workflows_to_skills.sql recreates with its own text, and
-- carries the skill names into the one LiTT function it does not recreate.
--
-- Upstream's migration re-creates 34 functions from upstream's definitions,
-- which do not have the LiTT changes made to the same functions. This file
-- runs right after it (same ledger, LiTT stem) and creates them again as
-- backend/schema.sql defines them: LiTT's last definition with the skill
-- names. Re-runnable: create or replace, drop if exists.
--
-- Guards restored (each has a negative test that fails without it, see
-- backend/src/__tests__/integration/skillsGuards.postgres.test.ts and
-- backend/src/__tests__/sql/performance.skills-guards.sql):
--   handle_user_email_updated: A changed email address cancels the pending firm and platform invitations sent to the old and the new address, and its playbook shares follow the address (20261125_01). Upstream's version of this function keeps only the rename of the skill shares.
--   ownerless_org_item_ids: A private matter (a project with a matters row) is never ownerless, so departure never hands it to someone who was not on the matter (20261107_51).
--   replace_mike_skills: Each catalog entry keeps the source commit, the source and the approval provenance it was imported with; an entry without a 40-hex commit is refused (20261023_08).
--   assign_org_departure_item: A person in training cannot be handed an asunto when someone leaves (LT004, 20261209_04).
--   purge_expired_organizations: No organization is ever deleted: the purge is a stub that returns 0 (20261023_12, TD-008).
--   document_text_access: A document in the papelera (trashed_at is not null) has no readable text (20261206_10).
--   org_members_departure_items: Private matters are not listed as items a departing member owns (20261101_51).
--   find_document_text: Text search skips documents in the papelera and reads each text in bounded pieces within a time budget (20261126_70, 20261206_10).
--   create_upload_session: the 7-argument signature upstream re-creates has no storage quota and no media types; LiTT dropped it in
--     20261126_80. It is dropped again, and the 12-argument function gets the skill names (purposes 'skill_reference_*', destination 'skill_id').

drop function if exists public.create_upload_session(uuid, uuid, text, jsonb, timestamptz, jsonb, integer);

create or replace function public.create_upload_session(
  target_session_id uuid,
  target_user_id uuid,
  target_purpose text,
  target_destination jsonb,
  target_expires_at timestamptz,
  target_files jsonb,
  target_hourly_session_limit integer default 50,
  target_quota_org_id uuid default null,
  target_quota_user_id uuid default null,
  target_quota_bytes_per_member bigint default null,
  target_quota_personal_bytes bigint default null,
  target_quota_version_margin_percent integer default 0
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  manifest_file_count integer;
  manifest_total_bytes bigint;
  recent_session_count integer;
  space_used_bytes bigint;
  space_limit_bytes bigint;
  holding_cap bigint;
  own_promised_bytes bigint;
begin
  if jsonb_typeof(target_files) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_upload_manifest';
  end if;
  -- The API issues a 30-minute expiry. Permit one minute of clock skew between
  -- the application host and Postgres while keeping the issued TTL unchanged.
  if target_expires_at <= now()
     or target_expires_at > now() + interval '31 minutes' then
    raise exception using errcode = '22023', message = 'invalid_upload_session_expiry';
  end if;
  if target_hourly_session_limit not between 1 and 1000000 then
    raise exception using errcode = '22023', message = 'invalid_upload_session_rate_limit';
  end if;

  select count(*), coalesce(sum(file_row.expected_size_bytes), 0)
    into manifest_file_count, manifest_total_bytes
  from jsonb_to_recordset(target_files) as file_row(
    id uuid,
    resource_id uuid,
    client_id text,
    filename text,
    target_folder_id uuid,
    file_type text,
    content_type text,
    expected_size_bytes bigint,
    staging_storage_path text,
    sealed_storage_path text
  );

  if manifest_file_count < 1 or manifest_file_count > 50 then
    raise exception using errcode = '22023', message = 'upload_file_count_limit_exceeded';
  end if;
  if manifest_total_bytes < 1 or manifest_total_bytes > 2147483648 then
    raise exception using errcode = '22023', message = 'upload_total_size_limit_exceeded';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(target_files) as file_row(
      id uuid,
      resource_id uuid,
      client_id text,
      filename text,
      target_folder_id uuid,
      file_type text,
      content_type text,
      expected_size_bytes bigint,
      staging_storage_path text,
      sealed_storage_path text
    )
    where file_row.id is null
       or file_row.resource_id is null
       or length(file_row.client_id) not between 1 and 128
       or length(file_row.filename) not between 1 and 255
       or file_row.file_type not in ('pdf', 'docx', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'ppt', 'md', 'jpg', 'jpeg', 'png', 'webp', 'ogg', 'opus', 'm4a', 'mp3', 'wav')
       or length(file_row.content_type) not between 1 and 255
       or file_row.expected_size_bytes not between 1 and 104857600
       or length(file_row.staging_storage_path) < 1
       or length(file_row.sealed_storage_path) < 1
  ) then
    raise exception using errcode = '22023', message = 'invalid_upload_manifest';
  end if;

  -- The ids of a file are new: one that already names a stored version is
  -- refused, so that a stored version of another document can never be taken
  -- for the version this session will write (see the counting of promised bytes).
  if exists (
    select 1
    from jsonb_to_recordset(target_files) as file_row(id uuid, resource_id uuid)
    join public.document_versions existing_version
      on existing_version.id in (file_row.id, file_row.resource_id)
  ) then
    raise exception using errcode = '22023', message = 'invalid_upload_manifest';
  end if;

  -- Namespace the advisory key: hashtextextended(user_id, 0) with no prefix is
  -- already taken by install_missing_default_skills, and an un-namespaced
  -- key silently serializes unrelated features against each other (see the
  -- advisory-lock registry comment at the top of schema.sql).
  perform pg_advisory_xact_lock(
    hashtextextended('upload-session:' || target_user_id::text, 0)
  );

  -- Housekeeping runs FIRST, under the user lock: expire stale pending
  -- sessions and error out stale verifying ones before the busy check below.
  -- In the earlier draft these updates sat after the busy check, so the one
  -- branch where a stale session was exactly what blocked the caller
  -- (upload_target_busy) rolled them back and the 409 persisted until the
  -- 60-second background sweep happened to run.
  update public.upload_sessions
  set status = 'expired', updated_at = now()
  where user_id = target_user_id
    and status = 'pending_upload'
    and expires_at <= now();

  update public.upload_sessions
  set status = 'error', updated_at = now()
  where user_id = target_user_id
    and status = 'verifying'
    and updated_at <= now() - interval '5 minutes';

  if target_purpose in (
    'document_version_create',
    'document_version_replace',
    'skill_reference_replace'
  ) and exists (
    select 1
    from public.upload_sessions
    where user_id = target_user_id
      and purpose = target_purpose
      and (
        (target_purpose = 'document_version_create'
          and destination ->> 'document_id' = target_destination ->> 'document_id')
        or (target_purpose = 'document_version_replace'
          and destination ->> 'document_id' = target_destination ->> 'document_id'
          and destination ->> 'version_id' = target_destination ->> 'version_id')
        or (target_purpose = 'skill_reference_replace'
          and destination ->> 'skill_id' = target_destination ->> 'skill_id'
          and destination ->> 'reference_id' = target_destination ->> 'reference_id')
      )
      and status in ('pending_upload', 'verifying', 'uploaded', 'processing')
  ) then
    raise exception using errcode = 'P0001', message = 'upload_target_busy';
  end if;

  select count(*)
    into recent_session_count
  from public.upload_sessions
  where user_id = target_user_id
    and created_at > now() - interval '1 hour';

  if recent_session_count >= target_hourly_session_limit then
    raise exception using errcode = 'P0001', message = 'upload_session_rate_limit_exceeded';
  end if;

  -- Storage quota: a space (a firm, or one person's personal space) may not go
  -- over its limit by opening a session. The check and the insert below run
  -- under one lock per space, so two sessions opened at the same moment cannot
  -- both pass when together they exceed the limit. Bytes promised by sessions
  -- that are still open count as used (see storage_space_usage). The caller
  -- names the space; it passes neither id when no limit applies.
  if target_quota_org_id is not null or target_quota_user_id is not null then
    -- A missing value is a refusal, never "no limit": every limit and the
    -- margin must be given, whichever space is named.
    if target_quota_bytes_per_member is null
       or target_quota_personal_bytes is null
       or target_quota_version_margin_percent is null
       or target_quota_version_margin_percent not between 0 and 100 then
      raise exception using errcode = '22023', message = 'invalid_storage_quota_limits';
    end if;
    -- What one uploader may hold promised-but-not-stored in a space is bounded,
    -- so nobody can reserve a space for everybody else without uploading: in a
    -- firm's space, one session's cap; in somebody else's personal space, a
    -- quarter of its limit; in one's own personal space, only the space's limit.
    -- The caller's own sessions are serialized by the user lock taken above.
    if target_quota_org_id is not null then
      holding_cap := 2147483648;
    elsif target_quota_user_id is distinct from target_user_id then
      holding_cap := target_quota_personal_bytes / 4;
    end if;
    if holding_cap is not null then
      select coalesce(sum(f.expected_size_bytes), 0)::bigint
        into own_promised_bytes
      from public.upload_sessions s
      join public.upload_session_files f on f.session_id = s.id
      where s.user_id = target_user_id
        and s.quota_org_id is not distinct from target_quota_org_id
        and s.quota_user_id is not distinct from target_quota_user_id
        and s.status in ('pending_upload', 'verifying', 'uploaded', 'processing')
        and (s.status <> 'pending_upload' or s.expires_at > now())
        and (s.status <> 'verifying' or s.updated_at > now() - interval '5 minutes')
        and f.status in ('pending_upload', 'verifying', 'uploaded', 'processing')
      -- the version is written (and counted as stored) before the file is
      -- marked completed: do not count its bytes twice
      and not exists (
        select 1 from public.document_versions sv
        where sv.id in (f.id, f.resource_id) and sv.storage_path is not null
      );
      if own_promised_bytes + manifest_total_bytes > holding_cap then
        raise exception using errcode = 'P0001', message = 'uploads_in_progress_limit';
      end if;
    end if;
    perform pg_advisory_xact_lock(
      hashtextextended(
        'storage-space:' || coalesce(target_quota_org_id::text, 'user:' || target_quota_user_id::text),
        0
      )
    );
    select usage.used_bytes, usage.limit_bytes
      into space_used_bytes, space_limit_bytes
    from public.storage_space_usage(
      target_quota_org_id,
      target_quota_user_id,
      target_quota_bytes_per_member,
      target_quota_personal_bytes
    ) as usage;
    -- A session that adds a new version to an EXISTING document (its purpose
    -- names the document; it can create none) may go over the limit by the
    -- margin, so saving an edit keeps working when the space is full. A session
    -- that creates documents is checked against the limit itself.
    if target_purpose in ('document_version_create', 'document_version_replace') then
      space_limit_bytes := space_limit_bytes
        + space_limit_bytes * target_quota_version_margin_percent / 100;
    end if;
    -- Exactly at the limit is accepted; one byte over is refused.
    if space_used_bytes + manifest_total_bytes > space_limit_bytes then
      raise exception using errcode = 'P0001', message = 'storage_quota_exceeded';
    end if;
  end if;

  insert into public.upload_sessions (
    id,
    user_id,
    purpose,
    destination,
    expected_file_count,
    expected_total_bytes,
    expires_at,
    quota_org_id,
    quota_user_id
  ) values (
    target_session_id,
    target_user_id,
    target_purpose,
    target_destination,
    manifest_file_count,
    manifest_total_bytes,
    target_expires_at,
    target_quota_org_id,
    target_quota_user_id
  );

  insert into public.upload_session_files (
    id,
    session_id,
    resource_id,
    client_id,
    filename,
    target_folder_id,
    file_type,
    content_type,
    expected_size_bytes,
    staging_storage_path,
    sealed_storage_path
  )
  select
    file_row.id,
    target_session_id,
    file_row.resource_id,
    file_row.client_id,
    file_row.filename,
    file_row.target_folder_id,
    file_row.file_type,
    file_row.content_type,
    file_row.expected_size_bytes,
    file_row.staging_storage_path,
    file_row.sealed_storage_path
  from jsonb_to_recordset(target_files) as file_row(
    id uuid,
    resource_id uuid,
    client_id text,
    filename text,
    target_folder_id uuid,
    file_type text,
    content_type text,
    expected_size_bytes bigint,
    staging_storage_path text,
    sealed_storage_path text
  );
end;
$$;

-- handle_user_email_updated: A changed email address cancels the pending firm and platform invitations sent to the old and the new address, and its playbook shares follow the address (20261125_01). Upstream's version of this function keeps only the rename of the skill shares.
create or replace function public.handle_user_email_updated()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_email text := lower(btrim(coalesce(old.email, '')));
  new_email text := lower(btrim(coalesce(new.email, '')));
begin
  update public.user_profiles
  set email = lower(new.email),
      updated_at = now()
  where user_id = new.id;

  if old_email = new_email then
    return new;
  end if;

  -- An invitation is an offer to whoever held the address when it was made.
  -- An existing account that takes an address does not answer the invitations
  -- still pending for it: they are withdrawn (the firm can invite again).
  -- Every pending invitation goes, one past its date included: sending it
  -- again gives it a new date. Answered invitations are left as they are.
  if new_email <> '' then
    update public.org_invitations
       set status = 'cancelled', cancelled_at = now()
     where email = new_email
       and status = 'pending';
    delete from public.platform_invitations
     where email = new_email
       and status = 'pending';
  end if;

  if old_email = '' then
    return new;
  end if;

  -- Pending invitations addressed to the address this account gives up are
  -- withdrawn the way account erasure withdraws them, so whoever later
  -- registers that address inherits no offer made to its previous holder.
  update public.org_invitations
     set status = 'cancelled', cancelled_at = now()
   where email = old_email
     and status = 'pending';
  delete from public.platform_invitations
   where email = old_email
     and status = 'pending';

  -- Direct grants are keyed by normalized email, so they belong to whoever
  -- holds that address. When this account's address changes, its grants
  -- follow it: left behind, the person silently loses their shares and
  -- whoever later registers the old address (a reassigned mailbox) inherits
  -- them, Owner grants included. A grant already held by the new address is
  -- kept at the stronger of the two roles.
  if new_email = '' then
    delete from public.project_access_grants where email = old_email;
    delete from public.chat_access_grants where email = old_email;
    delete from public.tabular_review_access_grants where email = old_email;
    delete from public.skill_shares where shared_with_email = old_email;
    delete from public.playbook_shares where shared_with_email = old_email;
    return new;
  end if;

  update public.project_access_grants as kept
     set role = moved.role, updated_at = now()
    from public.project_access_grants as moved
   where moved.email = old_email
     and kept.email = new_email
     and kept.project_id = moved.project_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.project_access_grants as moved
   where moved.email = old_email
     and exists (
       select 1 from public.project_access_grants as kept
        where kept.project_id = moved.project_id
          and kept.email = new_email
     );
  update public.project_access_grants
     set email = new_email, updated_at = now()
   where email = old_email;

  update public.chat_access_grants as kept
     set role = moved.role, updated_at = now()
    from public.chat_access_grants as moved
   where moved.email = old_email
     and kept.email = new_email
     and kept.chat_id = moved.chat_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.chat_access_grants as moved
   where moved.email = old_email
     and exists (
       select 1 from public.chat_access_grants as kept
        where kept.chat_id = moved.chat_id
          and kept.email = new_email
     );
  update public.chat_access_grants
     set email = new_email, updated_at = now()
   where email = old_email;

  update public.tabular_review_access_grants as kept
     set role = moved.role, updated_at = now()
    from public.tabular_review_access_grants as moved
   where moved.email = old_email
     and kept.email = new_email
     and kept.tabular_review_id = moved.tabular_review_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.tabular_review_access_grants as moved
   where moved.email = old_email
     and exists (
       select 1 from public.tabular_review_access_grants as kept
        where kept.tabular_review_id = moved.tabular_review_id
          and kept.email = new_email
     );
  update public.tabular_review_access_grants
     set email = new_email, updated_at = now()
   where email = old_email;

  update public.skill_shares as kept
     set role = moved.role
    from public.skill_shares as moved
   where moved.shared_with_email = old_email
     and kept.shared_with_email = new_email
     and kept.skill_id = moved.skill_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.skill_shares as moved
   where moved.shared_with_email = old_email
     and exists (
       select 1 from public.skill_shares as kept
        where kept.skill_id = moved.skill_id
          and kept.shared_with_email = new_email
     );
  update public.skill_shares
     set shared_with_email = new_email
   where shared_with_email = old_email;

  update public.playbook_shares as kept
     set role = moved.role
    from public.playbook_shares as moved
   where moved.shared_with_email = old_email
     and kept.shared_with_email = new_email
     and kept.playbook_id = moved.playbook_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.playbook_shares as moved
   where moved.shared_with_email = old_email
     and exists (
       select 1 from public.playbook_shares as kept
        where kept.playbook_id = moved.playbook_id
          and kept.shared_with_email = new_email
     );
  update public.playbook_shares
     set shared_with_email = new_email
   where shared_with_email = old_email;

  return new;
end;
$$;

-- ownerless_org_item_ids: A private matter (a project with a matters row) is never ownerless, so departure never hands it to someone who was not on the matter (20261107_51).
create or replace function public.ownerless_org_item_ids(p_org_ids uuid[])
returns table (kind text, item_id uuid)
language sql
stable
set search_path = public
as $$
  -- project_is_ownerless / skill_is_ownerless, written as anti-joins so
  -- the planner evaluates them for the whole set at once instead of calling
  -- a function (three subqueries) per private item. Keep the conditions in
  -- step with those functions: not archived, creator no longer a member of
  -- the item's organization, and no 'owner' override (and, for projects,
  -- LiTT's matter exclusion).
  select 'project'::text, p.id
  from public.projects p
  where p.org_id = any(p_org_ids)
    and p.visibility <> 'organization'
    and p.archived_at is null
    -- LiTT C2, as in project_is_ownerless: a matter's project belongs to the
    -- matter team, never to the organization's owners, whoever created it.
    and not exists (select 1 from public.matters mt where mt.project_id = p.id)
    and not exists (
      select 1 from public.org_members creator
      where creator.org_id = p.org_id and creator.user_id = p.user_id
    )
    and not exists (
      select 1 from public.project_org_access_overrides o
      where o.project_id = p.id and o.role = 'owner'
    )
  union all
  select 'skill'::text, w.id
  from public.skills w
  where w.org_id = any(p_org_ids)
    and w.visibility <> 'organization'
    and w.archived_at is null
    and not exists (
      select 1 from public.org_members creator
      where creator.org_id = w.org_id and creator.user_id = w.user_id
    )
    and not exists (
      select 1 from public.skill_org_access_overrides o
      where o.skill_id = w.id and o.role = 'owner'
    );
$$;

-- replace_mike_skills: Each catalog entry keeps the source commit, the source and the approval provenance it was imported with; an entry without a 40-hex commit is refused (20261023_08).
create or replace function public.replace_mike_skills(
  p_source_commit text,
  p_skills jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  asset_item jsonb;
  asset_items jsonb;
  jurisdiction_values text[];
  skill_uuid uuid;
  entry_source_commit text;
begin
  if p_source_commit is null or p_source_commit !~ '^[0-9a-f]{40}$' then
    raise exception 'invalid skill catalog source commit';
  end if;
  if jsonb_typeof(p_skills) <> 'array' then
    raise exception 'skill catalog payload must be an array';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('mike_skills', 0));
  update public.mike_skills set active = false where active;

  for item in select value from jsonb_array_elements(p_skills)
  loop
    -- LiTT: owned catalog content can declare a different immutable source
    -- from the imported batch. A malformed explicit declaration never
    -- inherits the batch.
    entry_source_commit := case when item ? 'source_commit'
      then item->>'source_commit' else p_source_commit end;
    if entry_source_commit is null or entry_source_commit !~ '^[0-9a-f]{40}$' then
      raise exception 'invalid skill entry source commit';
    end if;
    jurisdiction_values := null;
    if jsonb_typeof(item->'jurisdictions') = 'array' then
      select array_agg(value)
        into jurisdiction_values
      from jsonb_array_elements_text(item->'jurisdictions');
    end if;

    insert into public.mike_skills (
      skill_key, distribution, version, title, description, type,
      prompt_md, columns_config, contributors, language, practice,
      jurisdictions, pack_key, pack_title, pack_description, pack_version,
      default_sort_order, quick_action_name, quick_action_prompt,
      document_upload, word_quick_action, word_quick_action_prompt,
      source_commit, source, approval_provenance, content_hash, active, updated_at
    ) values (
      item->>'skill_key',
      item->>'distribution',
      nullif(item->>'version', ''),
      item->>'title',
      nullif(item->>'description', ''),
      item->>'type',
      nullif(item->>'prompt_md', ''),
      case when jsonb_typeof(item->'columns_config') = 'array'
        then item->'columns_config' else null end,
      case when jsonb_typeof(item->'contributors') = 'array'
        then item->'contributors' else '[]'::jsonb end,
      nullif(item->>'language', ''),
      nullif(item->>'practice', ''),
      jurisdiction_values,
      nullif(item->>'pack_key', ''),
      nullif(item->>'pack_title', ''),
      nullif(item->>'pack_description', ''),
      nullif(item->>'pack_version', ''),
      nullif(item->>'default_sort_order', '')::integer,
      nullif(item->>'quick_action_name', ''),
      nullif(item->>'quick_action_prompt', ''),
      coalesce((item->>'document_upload')::boolean, false),
      coalesce((item->>'word_quick_action')::boolean, false),
      nullif(item->>'word_quick_action_prompt', ''),
      entry_source_commit,
      item->>'source',
      item->>'approval_provenance',
      item->>'content_hash',
      true,
      now()
    )
    on conflict (skill_key, content_hash) do update set
      distribution = excluded.distribution,
      version = excluded.version,
      title = excluded.title,
      description = excluded.description,
      type = excluded.type,
      prompt_md = excluded.prompt_md,
      columns_config = excluded.columns_config,
      contributors = excluded.contributors,
      language = excluded.language,
      practice = excluded.practice,
      jurisdictions = excluded.jurisdictions,
      pack_key = excluded.pack_key,
      pack_title = excluded.pack_title,
      pack_description = excluded.pack_description,
      pack_version = excluded.pack_version,
      default_sort_order = excluded.default_sort_order,
      quick_action_name = excluded.quick_action_name,
      quick_action_prompt = excluded.quick_action_prompt,
      document_upload = excluded.document_upload,
      word_quick_action = excluded.word_quick_action,
      word_quick_action_prompt = excluded.word_quick_action_prompt,
      source_commit = excluded.source_commit,
      source = excluded.source,
      approval_provenance = excluded.approval_provenance,
      active = true,
      updated_at = now()
    returning id into skill_uuid;

    delete from public.mike_skill_assets
    where mike_skill_id = skill_uuid;

    -- reference_files remains a rollout-only alias for catalog payloads
    -- produced immediately before skill assets were renamed.
    asset_items := coalesce(item->'assets', item->'reference_files');
    if asset_items is not null then
      if jsonb_typeof(asset_items) <> 'array' then
        raise exception 'skill assets must be an array';
      end if;
      for asset_item in
        select value from jsonb_array_elements(asset_items)
      loop
        insert into public.mike_skill_assets (
          mike_skill_id, filename, file_type, storage_path,
          size_bytes, content_hash
        ) values (
          skill_uuid,
          asset_item->>'filename',
          asset_item->>'file_type',
          asset_item->>'storage_path',
          nullif(asset_item->>'size_bytes', '')::integer,
          asset_item->>'content_hash'
        );
      end loop;
    end if;
  end loop;
end;
$$;

-- assign_org_departure_item: A person in training cannot be handed an asunto when someone leaves (LT004, 20261209_04).
create or replace function public.assign_org_departure_item(p_org_id uuid,p_kind text,p_item_id uuid,p_to_user_id uuid,p_actor_id uuid)
returns void language plpgsql set search_path = public as $$
declare target_email text; target_role text; visibility text;
begin
  select m.role,p.email into target_role,target_email from public.org_members m
    join public.user_profiles p on p.user_id=m.user_id where m.org_id=p_org_id and m.user_id=p_to_user_id;
  if not found then raise exception 'Choose a current organization member' using errcode='23514'; end if;
  if p_kind='project' then
    -- A person in training never ends up carrying an asunto (SQLSTATE LT004).
    if public.matter_member_in_training(p_org_id,p_to_user_id) then
      raise exception 'A person in training cannot carry an asunto' using errcode='LT004'; end if;
    select p.visibility into visibility from public.projects p where p.id=p_item_id and p.org_id=p_org_id;
    if target_role<>'owner' or visibility<>'organization' then
      insert into public.project_org_access_overrides(project_id,org_id,user_id,role,assigned_by)
      values(p_item_id,p_org_id,p_to_user_id,'owner',p_actor_id)
      on conflict(project_id,user_id) do update set role='owner',assigned_by=excluded.assigned_by,updated_at=now();
    end if;
  elsif p_kind='skill' then
    select w.visibility into visibility from public.skills w where w.id=p_item_id and w.org_id=p_org_id;
    if target_role<>'owner' or visibility<>'organization' then
      insert into public.skill_org_access_overrides(skill_id,org_id,user_id,role,assigned_by)
      values(p_item_id,p_org_id,p_to_user_id,'owner',p_actor_id)
      on conflict(skill_id,user_id) do update set role='owner',assigned_by=excluded.assigned_by,updated_at=now();
    end if;
  elsif p_kind='chat' then
    insert into public.chat_access_grants(chat_id,email,role,created_by) values(p_item_id,lower(target_email),'owner',p_actor_id)
    on conflict(chat_id,email) do update set role='owner',updated_at=now();
  elsif p_kind='tabular_review' then
    insert into public.tabular_review_access_grants(tabular_review_id,email,role,created_by) values(p_item_id,lower(target_email),'owner',p_actor_id)
    on conflict(tabular_review_id,email) do update set role='owner',updated_at=now();
  elsif p_kind='document' then
    update public.documents set user_id=p_to_user_id,library_folder_id=null where id=p_item_id and org_id=p_org_id;
  else raise exception 'Unknown item kind' using errcode='23514'; end if;
end;
$$;

-- purge_expired_organizations: No organization is ever deleted: the purge is a stub that returns 0 (20261023_12, TD-008).
create or replace function public.purge_expired_organizations(p_limit integer default 10)
returns integer language plpgsql set search_path = public, pg_temp as $$
begin
  return 0;
end;
$$;

-- document_text_access: A document in the papelera (trashed_at is not null) has no readable text (20261206_10).
create or replace function public.document_text_access(p_document_id uuid,p_user_id text,p_user_email text)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from public.documents d
    left join public.projects p on p.id=d.project_id
    left join public.skills w on w.id=d.skill_id
    where d.id=p_document_id and d.archived_at is null and d.trashed_at is null and public.org_is_active(d.org_id)
      and case
        when d.project_id is not null then public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
        when d.skill_id is not null then public.skill_access_role(w.id,w.user_id,w.org_id,p_user_id,p_user_email) is not null
        else (d.user_id::text=p_user_id and (d.org_id is null or exists(
          select 1 from public.org_members m where m.org_id=d.org_id and m.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end))))
          or public.org_private_document_access(d.org_id,d.id,p_user_id)
      end);
$$;

-- org_members_departure_items: Private matters are not listed as items a departing member owns (20261101_51).
create or replace function public.org_members_departure_items(p_org_id uuid,p_user_ids uuid[])
returns table(kind text,item_id uuid,title text,disposition text)
language sql stable set search_path = public as $$
  with roots as (
select 'project'::text kind,item.id item_id,
    case when item.visibility='organization' then item.name else null::text end title,
    case when (item.visibility='organization' or exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.projects item where item.id in (
      -- Only items a departing member created or co-owns can be roots; the
      -- conditions below are evaluated for those, not every org project.
      -- Per departing member, a lookup by creator (user_id index); the
      -- organization is checked on the few rows found, never scanned.
      select p.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.projects own where own.user_id=leaver.id offset 0) p
        where p.org_id=p_org_id
      union select g.project_id from unnest(p_user_ids) leaver(id) join public.project_org_access_overrides g on g.user_id=leaver.id
        join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id
        where g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null
    -- LiTT C2: a matter's project stays with the matter team when a member
    -- leaves; it is neither archived nor handed to a successor.
    and not exists (select 1 from public.matters mt where mt.project_id=item.id)

    and (item.user_id=any(p_user_ids) or exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'skill'::text kind,item.id item_id,
    case when item.visibility='organization' then item.title else null::text end title,
    case when (item.visibility='organization' or exists (select 1 from public.skill_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.skill_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.skills item where item.id in (
      select w.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.skills own where own.user_id=leaver.id offset 0) w
        where w.org_id=p_org_id
      union select g.skill_id from unnest(p_user_ids) leaver(id) join public.skill_org_access_overrides g on g.user_id=leaver.id
        join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id
        where g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null

    and (item.user_id=any(p_user_ids) or exists (select 1 from public.skill_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.skill_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.skill_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.skill_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'chat'::text kind,item.id item_id,
    null::text title,
    case when (exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.chats item where item.id in (
      select c.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.chats own where own.user_id=leaver.id offset 0) c
        where c.org_id=p_org_id
      union select g.chat_id from unnest(p_user_ids) leaver(id) join public.user_profiles profile on profile.user_id=leaver.id
        join public.chat_access_grants g on g.email=lower(profile.email)
        join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id
        where profile.email is not null and btrim(profile.email)<>'' and g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null
    and item.project_id is null
    and (item.user_id=any(p_user_ids) or exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'tabular_review'::text kind,item.id item_id,
    null::text title,
    case when (exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.tabular_reviews item where item.id in (
      select r.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.tabular_reviews own where own.user_id=leaver.id offset 0) r
        where r.org_id=p_org_id
      union select g.tabular_review_id from unnest(p_user_ids) leaver(id) join public.user_profiles profile on profile.user_id=leaver.id
        join public.tabular_review_access_grants g on g.email=lower(profile.email)
        join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id
        where profile.email is not null and btrim(profile.email)<>'' and g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null
    and item.project_id is null
    and (item.user_id=any(p_user_ids) or exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
  ), retained_documents as materialized (
    -- Start from the departing members' standalone documents (few) and look
    -- up who references each one, instead of expanding every chat message
    -- and review row in the organization. A reference counts when its chat
    -- or review is retained: live in this org, its project not archived, and
    -- neither it nor its project archived by this departure.
    select distinct d.id document_id
    from public.documents d
    cross join lateral public.document_referencing_items(d.id) ref
    left join public.chats c on ref.kind='chat' and c.id=ref.item_id
    left join public.tabular_reviews tr on ref.kind='tabular_review' and tr.id=ref.item_id
    where d.org_id=p_org_id and d.user_id=any(p_user_ids)
      and d.project_id is null and d.skill_id is null and d.archived_at is null
      and case ref.kind when 'chat' then c.org_id=p_org_id and c.archived_at is null
        else tr.org_id=p_org_id and tr.archived_at is null end
      and not exists(select 1 from public.projects p where p.id=ref.project_id and p.archived_at is not null)
      and not exists(select 1 from roots r where r.kind=ref.kind and r.item_id=ref.item_id and r.disposition='archive')
      and (ref.project_id is null or not exists(select 1 from roots r where r.kind='project' and r.item_id=ref.project_id and r.disposition='archive'))
  ), documents as (
    select 'document'::text kind,d.id item_id,null::text title,
      case when d.id in (select document_id from retained_documents) then 'transfer' else 'archive' end disposition
    from public.documents d where d.org_id=p_org_id and d.user_id=any(p_user_ids)
      and d.project_id is null and d.skill_id is null and d.archived_at is null
  ) select * from roots union all select * from documents;
$$;

-- find_document_text: Text search skips documents in the papelera and reads each text in bounded pieces within a time budget (20261126_70, 20261206_10).
create or replace function public.find_document_text(
  p_user_id text,p_user_email text,p_workspace text,p_scope text,p_query text,
  p_project_id uuid default null,p_document_id uuid default null,p_version_id uuid default null,
  p_limit integer default 10,p_offset integer default 0
) returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb; project_allowed boolean; page_limit integer:=least(greatest(coalesce(p_limit,10),1),20);
  cov jsonb; elig jsonb; el jsonb; hits jsonb:='[]'::jsonb; found_n integer:=0; seen integer:=0; stopped boolean:=false;
  blob bytea; nbytes integer; b0 integer; b1 integer; w1 integer; chars_before integer; hit_at integer;
  needle text:=lower(p_query); needle_len integer:=char_length(lower(p_query));
  piece constant integer:=65536;
  budget_ms integer:=least(greatest(coalesce(nullif(current_setting('litt.text_search_budget_ms',true),'')::integer,3000),0),3000);
  deadline timestamptz;
begin
  if p_scope is null or p_scope not in ('project','library','templates','document') or p_query is null
    or char_length(trim(p_query))<2 or char_length(p_query)>500
    or p_offset is null or p_offset<0 or p_offset>100000
    or (p_scope='project' and p_project_id is null)
    or (p_scope='document' and p_document_id is null)
    or (p_version_id is not null and p_scope<>'document') then
    raise exception 'Invalid document search' using errcode='22023';
  end if;
  deadline:=clock_timestamp()+make_interval(secs=>budget_ms/1000.0);
  if p_scope='project' then
    select public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
      into project_allowed from public.projects p where p.id=p_project_id;
  end if;
  with eligible as materialized (
    select d.id document_id,d.library_kind,v.id version_id,v.version_number,v.filename,v.file_type,
      v.storage_path,v.text_revision
    from public.documents d join public.document_versions v on v.document_id=d.id
    where d.archived_at is null and d.trashed_at is null and v.deleted_at is null
      and (case when p_version_id is null then v.id=d.current_version_id else v.id=p_version_id end)
      and (case when coalesce(p_workspace,'personal')='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
      and case p_scope
        when 'project' then d.project_id=p_project_id
        when 'library' then d.project_id is null and d.skill_id is null and d.library_kind='file' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'templates' then d.project_id is null and d.skill_id is null and d.library_kind='template' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'document' then d.id=p_document_id
        else false end
      and case when p_scope='project' then coalesce(project_allowed,false) and public.org_is_active(d.org_id)
        else public.document_text_access(d.id,p_user_id,p_user_email) end
  ), coverage as (
    select count(*) total_versions,
      count(*) filter(where t.status='ready') indexed_versions,
      count(*) filter(where t.status='failed') failed_versions,
      count(*) filter(where t.status is null or t.status in ('pending','processing')) pending_versions,
      count(*) filter(where t.status='ready' and t.textless_page_count>0) versions_needing_ocr
    -- Each eligible version's text is one primary-key probe (OFFSET 0 keeps
    -- the subquery from being flattened). Joined freely, a reused generic
    -- plan scanned the text table, or its trigram index, across all tenants.
    from eligible e left join lateral (
      select item.status,item.textless_page_count from public.document_version_texts item
      where item.version_id=e.version_id and item.source_revision=e.text_revision and item.extractor_version=1
      offset 0
    ) t on true
  )
  select (select to_jsonb(coverage) from coverage),
    (select coalesce(jsonb_agg(to_jsonb(e) order by e.document_id,e.version_id),'[]'::jsonb) from eligible e)
    into cov, elig;

  -- The text of each eligible version is scanned in pieces of 64 KiB, each
  -- extended by the phrase's length so a match across two pieces is found, and
  -- the clock is checked between pieces: the cost of a search is bounded
  -- whatever the stored text and the phrase.
  for el in select value from jsonb_array_elements(elig) loop
    exit when stopped or found_n>page_limit;
    if clock_timestamp()>deadline then stopped:=true; exit; end if;
    select convert_to(item.text_content,'UTF8') into blob from public.document_version_texts item
      where item.version_id=(el->>'version_id')::uuid and item.source_revision=(el->>'text_revision')::uuid
        and item.status='ready' and item.extractor_version=1;
    if not found or blob is null then continue; end if;
    nbytes:=octet_length(blob); b0:=0; chars_before:=0; hit_at:=null;
    while b0<nbytes loop
      if clock_timestamp()>deadline then stopped:=true; exit; end if;
      b1:=least(b0+piece,nbytes);
      while b1<nbytes and (get_byte(blob,b1)&192)=128 loop b1:=b1+1; end loop;
      w1:=least(b1+4*needle_len,nbytes);
      while w1<nbytes and (get_byte(blob,w1)&192)=128 loop w1:=w1+1; end loop;
      hit_at:=strpos(lower(convert_from(substring(blob from b0+1 for w1-b0),'UTF8') collate "default"),needle);
      if hit_at>0 then hit_at:=chars_before+hit_at; exit; end if;
      hit_at:=null;
      chars_before:=chars_before+char_length(lower(convert_from(substring(blob from b0+1 for b1-b0),'UTF8') collate "default"));
      b0:=b1;
    end loop;
    if hit_at is not null then
      seen:=seen+1;
      if seen>p_offset then
        hits:=hits||jsonb_build_array(el||jsonb_build_object('pos',hit_at));
        found_n:=found_n+1;
      end if;
    end if;
  end loop;

  select jsonb_build_object('coverage',cov||jsonb_build_object('search_incomplete',stopped),
    'next_offset',case when found_n>page_limit then p_offset+page_limit else null end,
    'matches',coalesce((select jsonb_agg(jsonb_build_object(
      'document_id',m.value->>'document_id','version_id',m.value->>'version_id',
      'version_number',m.value->'version_number','revision',m.value->>'text_revision',
      'filename',m.value->>'filename','file_type',m.value->>'file_type','storage_path',m.value->>'storage_path',
      'library_kind',m.value->>'library_kind','start_char',(m.value->>'pos')::integer-1,
      'end_char',(m.value->>'pos')::integer-1+char_length(p_query),
      'excerpt_start_char',greatest((m.value->>'pos')::integer-161,0),
      'excerpt',(select substring(item.text_content from greatest((m.value->>'pos')::integer-160,1) for char_length(p_query)+320)
        from public.document_version_texts item where item.version_id=(m.value->>'version_id')::uuid
          and item.source_revision=(m.value->>'text_revision')::uuid)
    ) order by m.ordinality) from jsonb_array_elements(hits) with ordinality m where m.ordinality<=page_limit),'[]'::jsonb)) into result;
  return result;
end;
$$;

notify pgrst, 'reload schema';
