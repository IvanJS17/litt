-- Migration date: 2026-12-09
--
-- Donna, layer 5: pictures and voice notes (docs/media.md). A picture is read, and a recording is transcribed,
-- with the firm's own key; this table keeps what happened to each stored version, keyed to its exact byte
-- revision: read (the text is in document_version_texts, the index the assistant and the search read), left
-- unread with the reason (no model of the firm reads pictures, no key of the firm transcribes, too large...),
-- or failed. It holds no text and no secret. Server-only, like document_version_texts.
--
-- 'groq' becomes a key provider for personal and organization keys (a transcription service: not an AI chat model,
-- no platform key, the environment is never read), the 3-step guide of the settings page.
-- Re-runnable: if not exists, and the constraints are dropped and re-added.
create table if not exists public.document_version_media (
  version_id uuid primary key references public.document_versions(id) on delete cascade,
  source_revision uuid not null,
  kind text not null check (kind in ('image', 'audio')),
  status text not null default 'processing' check (status in ('processing', 'ready', 'unread', 'untranscribed', 'failed')),
  -- A short code of why it was not read (never a provider's words): no_donna_model, no_vision, no_firm_key, no_transcription_key...
  reason text check (reason is null or char_length(reason) <= 64),
  provider text check (provider is null or char_length(provider) <= 32),
  model text check (model is null or char_length(model) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.document_version_media enable row level security;
revoke all on public.document_version_media from public, anon, authenticated;
grant select,insert,update,delete on public.document_version_media to service_role;

alter table public.user_api_keys drop constraint if exists user_api_keys_provider_check;
alter table public.user_api_keys add constraint user_api_keys_provider_check
  check (provider in ('claude', 'gemini', 'openai', 'mistral', 'openrouter', 'vercel', 'opencode-go', 'opencode-zen', 'bedrock', 'azure', 'azure-foundry', 'vertex', 'xai', 'custom', 'brave', 'tavily', 'deepseek', 'landingai', 'groq'));
alter table public.org_api_keys drop constraint if exists org_api_keys_provider_check;
alter table public.org_api_keys add constraint org_api_keys_provider_check
  check (provider in ('claude', 'gemini', 'openai', 'mistral', 'openrouter', 'vercel', 'opencode-go', 'opencode-zen', 'bedrock', 'azure', 'azure-foundry', 'vertex', 'xai', 'custom', 'brave', 'tavily', 'deepseek', 'landingai', 'groq'));

-- Pictures and voice notes are documents of a matter (docs/media.md): the upload session accepts their types, in its
-- table check and in the manifest validation of create_upload_session. The function is replaced whole (its grants and
-- owner stay); the only change is the list of types.
alter table public.upload_session_files drop constraint if exists upload_session_files_file_type_check;
alter table public.upload_session_files add constraint upload_session_files_file_type_check
  check (file_type in ('pdf', 'docx', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'ppt', 'md', 'jpg', 'jpeg', 'png', 'webp', 'ogg', 'opus', 'm4a', 'mp3', 'wav'));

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
  -- already taken by install_missing_default_workflows, and an un-namespaced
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
    'workflow_reference_replace'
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
        or (target_purpose = 'workflow_reference_replace'
          and destination ->> 'workflow_id' = target_destination ->> 'workflow_id'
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
