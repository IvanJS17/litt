-- Migration date: 2026-12-09
--
-- «Cambios de ley» (law alerts), slice N1: the record of each run that asks
-- ContextLex MX for the Diario Oficial's notices with ONE person's connection.
--
-- law_alert_runs: one row per run, written once, never changed (a trigger
--   refuses update and delete):
--     org_id / user_id   the workspace and the person whose own ContextLex MX
--                        account ran it (an id, never an email);
--     started_at / finished_at
--     query_*            the query as sent (since, limit, offset, and the
--                        optional work and status), shown to the person
--                        beside the result;
--     notices_count      how many notices the answer held;
--     outcome            'ok' or 'failed';
--     failure_code       null when ok; otherwise why. Every code is shown with
--                        the «no verificado: falla de ContextLex MX» label.
--   The row holds no notice (no title, link or text) and no token. The notices
--   themselves are not stored in this slice.
--
-- The user and organization columns have no foreign key, so erasing an account
-- or a workspace is never blocked by them (as ai_call_usage). RLS is on with
-- no policy and no grant to anon or authenticated: the browser reads and
-- writes nothing, only the backend (service_role) does.
--
-- Re-runnable: the table and indexes use if not exists, the function is
-- create or replace, the trigger is dropped before it is created, grants are
-- idempotent.

create table if not exists public.law_alert_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  user_id uuid not null,
  source text not null default 'contextlex-mx' check (source ~ '^[a-z][a-z0-9-]*$' and char_length(source) <= 40),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  query_since date not null,
  query_limit integer not null check (query_limit between 1 and 100),
  query_offset integer not null default 0 check (query_offset between 0 and 10000),
  query_work text check (query_work is null or char_length(query_work) between 1 and 300),
  query_status text check (query_status is null or query_status in ('detected', 'reconciled', 'mismatch')),
  notices_count integer not null default 0 check (notices_count between 0 and 100),
  outcome text not null check (outcome in ('ok', 'failed')),
  failure_code text check (
    failure_code is null
    or failure_code in (
      'no_connection', 'revoked', 'quota', 'service_down', 'invalid_response', 'switch_off', 'not_allowed'
    )
  ),
  created_at timestamptz not null default now(),
  constraint law_alert_runs_outcome_code check (
    (outcome = 'ok' and failure_code is null)
    or (outcome = 'failed' and failure_code is not null and notices_count = 0)
  ),
  constraint law_alert_runs_finished_after_start check (finished_at >= started_at)
);
-- The latest run of a person in a workspace («sin revisar desde ...»).
create index if not exists law_alert_runs_org_user_started_idx
  on public.law_alert_runs (org_id, user_id, started_at desc);

create or replace function public.law_alert_runs_insert_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'law_alert_runs is insert-only; % is not allowed', tg_op
    using errcode = '55000';
end;
$$;
revoke all on function public.law_alert_runs_insert_only() from public, anon, authenticated;

drop trigger if exists law_alert_runs_insert_only_trigger on public.law_alert_runs;
create trigger law_alert_runs_insert_only_trigger
  before update or delete on public.law_alert_runs
  for each row execute function public.law_alert_runs_insert_only();

-- Backend only: no policy, so no browser read or write.
alter table public.law_alert_runs enable row level security;
revoke all on public.law_alert_runs from public, anon, authenticated;
grant select, insert on public.law_alert_runs to service_role;
