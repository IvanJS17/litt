-- Migration date: 2026-12-09
--
-- «Cambios de ley» (law alerts), slice N3: the per-iguala switch, the daily
-- sweep's record, the notices it stored and the alert of each notice for each
-- iguala.
--
-- matter_law_alert_settings: one row per iguala, changed in place (the history
--   is the audit trail: audit_events, law_alerts.enabled / law_alerts.disabled).
--   `titular_user_id` is the person who turned the radar on, and the ONLY
--   person whose ContextLex MX account reviews this iguala; `enabled_at` says
--   when; `since_date` is the first day it looks at (the day it was turned
--   on: nothing before it is ever fetched back). A different person turning it
--   on again becomes the new titular; the since_date stays.
--
-- law_alert_sweeps: insert-only, one row per titular per sweep (the plan's
--   «corrida por titular y día»): since when it asked, how many notices came,
--   how many igualas it served, ok or failed and why. The latest ok row is the
--   «revisado hasta»; a later failed one is the «sin revisar desde». No
--   notice, no token.
--
-- law_alert_notices: insert-only, one row per notice per firm
--   (unique org_id + event_key): what ContextLex MX handed over (title up to
--   500 characters, dates, the law it names, the official link) and nothing
--   else. No text of any law or decree.
--
-- law_alerts: the notice for an iguala (unique notice + matter): the
--   materia tag, whether it is outside the client's materias, Jev's closed
--   answer (probablemente, tal_vez, no, or unclassified), and the lawyer's
--   decision. Only the decision moves, and only forward: pending to accepted
--   or to dismissed (a dismissal needs a reason of 1 to 500 characters); the
--   classification is written once and never changed. Never deleted. Rows
--   the filter classed «no» or put outside the materias are KEPT.
--
-- User and organization columns have no foreign key to an account or a firm,
-- so erasing either is never blocked by them. RLS: read by the iguala's team
-- (settings and alerts) as the deadline radar; notices and sweeps are the
-- backend's only (service_role); every write is service_role's.
--
-- Re-runnable: tables and indexes use if not exists; triggers and policies are
-- dropped before they are created; functions use create or replace; grants are
-- idempotent.

-- ---------------------------------------------------------------------------
-- The switch of an iguala
-- ---------------------------------------------------------------------------
create table if not exists public.matter_law_alert_settings (
  matter_id uuid primary key references public.matters(id) on delete restrict,
  org_id uuid not null,
  enabled boolean not null default false,
  titular_user_id uuid,
  enabled_at timestamptz,
  since_date date,
  updated_at timestamptz not null default now(),
  constraint matter_law_alert_settings_enabled_has_titular check (
    not enabled or (titular_user_id is not null and enabled_at is not null and since_date is not null)
  )
);
create index if not exists matter_law_alert_settings_org_idx
  on public.matter_law_alert_settings (org_id, titular_user_id) where enabled;

create or replace function public.matter_law_alert_settings_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'matter_law_alert_settings is changed in place, never deleted' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and (new.matter_id is distinct from old.matter_id or new.org_id is distinct from old.org_id) then
    raise exception 'the matter and firm of a law-alert setting do not change' using errcode = '55000';
  end if;
  if not exists (
    select 1
    from public.matters m
    join public.workspaces w on w.id = m.workspace_id
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
      and w.organization_id = new.org_id
  ) then
    raise exception 'a law-alert setting belongs to a private retainer matter of its firm' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.matter_law_alert_settings_guard() from public, anon, authenticated;

drop trigger if exists matter_law_alert_settings_guard_trigger on public.matter_law_alert_settings;
create trigger matter_law_alert_settings_guard_trigger
  before insert or update or delete on public.matter_law_alert_settings
  for each row execute function public.matter_law_alert_settings_guard();

alter table public.matter_law_alert_settings enable row level security;
revoke all on public.matter_law_alert_settings from public, anon, authenticated;
grant select on public.matter_law_alert_settings to authenticated;
grant select, insert, update on public.matter_law_alert_settings to service_role;

drop policy if exists matter_law_alert_settings_select_member on public.matter_law_alert_settings;
create policy matter_law_alert_settings_select_member on public.matter_law_alert_settings
  for select to authenticated using (public.matter_role(matter_id) is not null);

-- ---------------------------------------------------------------------------
-- The record of each titular's sweep
-- ---------------------------------------------------------------------------
create table if not exists public.law_alert_sweeps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  user_id uuid not null,
  sweep_day date not null,
  started_at timestamptz not null,
  finished_at timestamptz not null,
  query_since date not null,
  pages integer not null default 0 check (pages between 0 and 100),
  notices_count integer not null default 0 check (notices_count >= 0),
  matters_count integer not null default 0 check (matters_count >= 0),
  outcome text not null check (outcome in ('ok', 'failed')),
  failure_code text check (
    failure_code is null
    or failure_code in (
      'no_connection', 'revoked', 'quota', 'service_down', 'invalid_response', 'switch_off', 'not_allowed',
      'too_many_notices', 'not_recorded'
    )
  ),
  created_at timestamptz not null default now(),
  constraint law_alert_sweeps_outcome_code check (
    (outcome = 'ok' and failure_code is null) or (outcome = 'failed' and failure_code is not null)
  ),
  constraint law_alert_sweeps_finished_after_start check (finished_at >= started_at)
);
create index if not exists law_alert_sweeps_org_user_idx
  on public.law_alert_sweeps (org_id, user_id, started_at desc);

create or replace function public.law_alert_insert_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% is insert-only; % is not allowed', tg_table_name, tg_op using errcode = '55000';
end;
$$;
revoke all on function public.law_alert_insert_only() from public, anon, authenticated;

drop trigger if exists law_alert_sweeps_insert_only_trigger on public.law_alert_sweeps;
create trigger law_alert_sweeps_insert_only_trigger
  before update or delete on public.law_alert_sweeps
  for each row execute function public.law_alert_insert_only();

alter table public.law_alert_sweeps enable row level security;
revoke all on public.law_alert_sweeps from public, anon, authenticated;
grant select, insert on public.law_alert_sweeps to service_role;

-- ---------------------------------------------------------------------------
-- The notices a firm received (no law text)
-- ---------------------------------------------------------------------------
create table if not exists public.law_alert_notices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  event_key text not null check (char_length(event_key) between 1 and 200),
  title text not null check (char_length(title) between 1 and 500),
  published_at date not null,
  effective_from date,
  effective_rule text check (effective_rule is null or char_length(effective_rule) <= 500),
  work text check (work is null or char_length(work) between 1 and 300),
  official_title text check (official_title is null or char_length(official_title) <= 500),
  notice_url text check (notice_url is null or char_length(notice_url) <= 2048),
  official boolean not null default false,
  status text not null check (status in ('detected', 'reconciled', 'mismatch')),
  created_at timestamptz not null default now(),
  constraint law_alert_notices_org_event unique (org_id, event_key),
  constraint law_alert_notices_official_is_https check (
    official = (notice_url is not null and notice_url like 'https://%')
  )
);
create index if not exists law_alert_notices_org_published_idx
  on public.law_alert_notices (org_id, published_at desc);

drop trigger if exists law_alert_notices_insert_only_trigger on public.law_alert_notices;
create trigger law_alert_notices_insert_only_trigger
  before update or delete on public.law_alert_notices
  for each row execute function public.law_alert_insert_only();

alter table public.law_alert_notices enable row level security;
revoke all on public.law_alert_notices from public, anon, authenticated;
grant select, insert on public.law_alert_notices to service_role;

-- ---------------------------------------------------------------------------
-- The alert of a notice for an iguala
-- ---------------------------------------------------------------------------
create table if not exists public.law_alerts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  notice_id uuid not null references public.law_alert_notices(id) on delete restrict,
  matter_id uuid not null references public.matters(id) on delete restrict,
  materia text check (
    materia is null or materia in (
      'penal', 'civil', 'mercantil', 'fiscal', 'laboral', 'administrativo',
      'electoral', 'constitucional', 'ambiental', 'salud', 'educacion'
    )
  ),
  outside_materias boolean not null default false,
  classification text not null check (classification in ('probablemente', 'tal_vez', 'no', 'unclassified')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed')),
  decision_reason text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint law_alerts_notice_matter unique (notice_id, matter_id),
  constraint law_alerts_decision_shape check (
    (status = 'pending' and decided_by is null and decided_at is null and decision_reason is null)
    or (status = 'accepted' and decided_by is not null and decided_at is not null
        and (decision_reason is null or char_length(btrim(decision_reason)) between 1 and 500))
    or (status = 'dismissed' and decided_by is not null and decided_at is not null
        and char_length(btrim(coalesce(decision_reason, ''))) between 1 and 500
        and char_length(decision_reason) <= 500)
  )
);
create index if not exists law_alerts_matter_idx on public.law_alerts (matter_id, status, created_at desc);
create index if not exists law_alerts_org_idx on public.law_alerts (org_id, created_at desc);

create or replace function public.law_alerts_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'law_alerts are never deleted' using errcode = '55000';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then
      raise exception 'a law alert starts pending' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from public.law_alert_notices n, public.matters m
      join public.workspaces w on w.id = m.workspace_id
      where n.id = new.notice_id and n.org_id = new.org_id
        and m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
        and w.organization_id = new.org_id
    ) then
      raise exception 'a law alert joins a notice and a private retainer matter of the same firm' using errcode = '23514';
    end if;
    return new;
  end if;
  -- Update: only the decision moves, once, forward.
  if new.id is distinct from old.id
     or new.org_id is distinct from old.org_id
     or new.notice_id is distinct from old.notice_id
     or new.matter_id is distinct from old.matter_id
     or new.materia is distinct from old.materia
     or new.outside_materias is distinct from old.outside_materias
     or new.classification is distinct from old.classification
     or new.created_at is distinct from old.created_at then
    raise exception 'only the decision of a law alert changes' using errcode = '55000';
  end if;
  if not (old.status = 'pending' and new.status in ('accepted', 'dismissed')) then
    raise exception 'a law alert goes from pending to accepted or dismissed, once' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.law_alerts_guard() from public, anon, authenticated;

drop trigger if exists law_alerts_guard_trigger on public.law_alerts;
create trigger law_alerts_guard_trigger
  before insert or update or delete on public.law_alerts
  for each row execute function public.law_alerts_guard();

alter table public.law_alerts enable row level security;
revoke all on public.law_alerts from public, anon, authenticated;
grant select on public.law_alerts to authenticated;
grant select, insert, update on public.law_alerts to service_role;

drop policy if exists law_alerts_select_member on public.law_alerts;
create policy law_alerts_select_member on public.law_alerts
  for select to authenticated using (public.matter_role(matter_id) is not null);
