-- Migration date: 2026-12-21
--
-- Use of AI keys (docs/ai-key-usage.md): the tokens of every model call, kept
-- as daily totals so a person sees their own use of their keys, and a firm's
-- owners and administrators see the use of the firm's keys, member by member.
-- Ported from open-legal-products/mike (AGPL-3.0), adapted to LiTT.
--
--   api_key_usage_daily      one row per person, workspace, UTC day, model,
--                            provider, key source and feature, with additive
--                            request and token counts. No text, no name, no
--                            key, no matter, no document: only who, where and
--                            how much.
--   api_key_usage_batches    the ids of the batches already added, so a batch
--                            the backend sends again is added once.
--   record_api_key_usage()   adds one batch into those rows.
--
-- Only the backend reads or writes the rows (service role, no policy for the
-- browser). What each person may see is decided there (modules/usage).
--
-- Differences from upstream's tables:
--   * user_id has no foreign key and nothing cascades: an erased account is
--     never blocked by its totals, and the totals stay as AI evidence shown
--     for a deleted user (AGENTS.md, Retention). They are numbers only.
--   * org_id is a plain reference: a firm is never deleted.
--
-- Re-runnable: create ... if not exists, drop ... if exists, create or
-- replace, and grants that are restated.

create table if not exists public.api_key_usage_daily (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  -- The team organization the work was in; null for the Personal workspace.
  org_id uuid references public.organizations(id),
  day date not null,
  model text not null check (length(model) between 1 and 200),
  provider text not null check (length(provider) between 1 and 60),
  -- Whose key the call ran on: the person's own, their organization's, or
  -- the deployment's (its environment).
  key_source text not null check (key_source in ('user', 'org', 'env')),
  -- Where in the app the call was made: chat, tabular review, titles, ...
  surface text not null check (length(surface) between 1 and 60),
  requests bigint not null default 0 check (requests >= 0),
  -- Input excludes the prompt read from or written to a provider's cache,
  -- which the two cache columns count.
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cache_read_tokens bigint not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens bigint not null default 0 check (cache_write_tokens >= 0),
  updated_at timestamptz not null default now()
);

-- The row's identity; also serves a person's own reads (user, workspace, day).
create unique index if not exists api_key_usage_daily_key
  on public.api_key_usage_daily (
    user_id,
    (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
    day, model, provider, key_source, surface
  );

-- A firm's reads: every member's rows over a range of days.
create index if not exists api_key_usage_daily_org_day
  on public.api_key_usage_daily (org_id, day)
  where org_id is not null;

alter table public.api_key_usage_daily enable row level security;
revoke all on public.api_key_usage_daily from public, anon, authenticated;
grant select on public.api_key_usage_daily to service_role;

create table if not exists public.api_key_usage_batches (
  batch_id uuid primary key,
  recorded_at timestamptz not null default now()
);

-- Serves the clearing of old ids.
create index if not exists api_key_usage_batches_recorded_at
  on public.api_key_usage_batches (recorded_at);

alter table public.api_key_usage_batches enable row level security;
revoke all on public.api_key_usage_batches from public, anon, authenticated;
grant select on public.api_key_usage_batches to service_role;

-- Adds a batch of daily totals, once: `p_batch_id` names the batch (a batch
-- sent again adds nothing; the id and the totals commit together), and
-- `p_rows` is a JSON array of objects with the columns of
-- api_key_usage_daily (user_id, org_id, day, model, provider, key_source,
-- surface, requests and the four token counts). A personal organization's id
-- is stored as the Personal workspace (null). Rows whose account or
-- organization has gone since the call are skipped.
create or replace function public.record_api_key_usage(p_batch_id uuid, p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_batch_id is null then
    raise exception 'record_api_key_usage expects a batch id'
      using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'record_api_key_usage expects a JSON array'
      using errcode = '22023';
  end if;

  -- A batch sent again after a write that had committed finds its id here
  -- and adds nothing. One sent again while its first write is still running
  -- waits on this insert until that write commits or rolls back.
  insert into public.api_key_usage_batches (batch_id)
  values (p_batch_id)
  on conflict (batch_id) do nothing;
  if not found then
    return;
  end if;

  -- Ids are needed only while their batch may be sent again, which is
  -- seconds. Old ones are cleared a few at a time, leaving any that another
  -- writer is clearing.
  delete from public.api_key_usage_batches
  where batch_id in (
    select b.batch_id
    from public.api_key_usage_batches b
    where b.recorded_at < now() - interval '1 day'
    order by b.recorded_at
    limit 200
    for update skip locked
  );

  insert into public.api_key_usage_daily as u (
    user_id, org_id, day, model, provider, key_source, surface, requests,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
  )
  select
    r.user_id,
    case when o.kind = 'team' then o.id end,
    r.day, r.model, r.provider, r.key_source, r.surface,
    sum(greatest(coalesce(r.requests, 0), 0)),
    sum(greatest(coalesce(r.input_tokens, 0), 0)),
    sum(greatest(coalesce(r.output_tokens, 0), 0)),
    sum(greatest(coalesce(r.cache_read_tokens, 0), 0)),
    sum(greatest(coalesce(r.cache_write_tokens, 0), 0))
  from jsonb_to_recordset(p_rows) as r(
    user_id uuid,
    org_id uuid,
    day date,
    model text,
    provider text,
    key_source text,
    surface text,
    requests bigint,
    input_tokens bigint,
    output_tokens bigint,
    cache_read_tokens bigint,
    cache_write_tokens bigint
  )
  join auth.users a on a.id = r.user_id
  left join public.organizations o on o.id = r.org_id
  -- A named organization that no longer exists drops its rows rather than
  -- filing them under Personal.
  where (r.org_id is null or o.id is not null)
    and r.day is not null
  group by
    r.user_id, case when o.kind = 'team' then o.id end,
    r.day, r.model, r.provider, r.key_source, r.surface
  -- One order for every writer, so concurrent batches cannot deadlock.
  order by 1, 2, 3, 4, 5, 6, 7
  on conflict (
    user_id,
    (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
    day, model, provider, key_source, surface
  )
  do update set
    requests = u.requests + excluded.requests,
    input_tokens = u.input_tokens + excluded.input_tokens,
    output_tokens = u.output_tokens + excluded.output_tokens,
    cache_read_tokens = u.cache_read_tokens + excluded.cache_read_tokens,
    cache_write_tokens = u.cache_write_tokens + excluded.cache_write_tokens,
    updated_at = now();
end;
$$;

revoke all on function public.record_api_key_usage(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_api_key_usage(uuid, jsonb) to service_role;
