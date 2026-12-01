-- Migration date: 2026-12-01
--
-- A monthly limit, per member, on the jobs a member runs with the firm's
-- model key. A job is an assistant answer, a workflow run, a playbook review
-- run or a tabular run. The firm's owner or administrators set the limit; none
-- by default.
--
-- 1. org_members.firm_key_monthly_limit: the member's limit (null: none; 0:
--    none of the four kinds of job starts on the firm's key; other work a
--    person starts on that key is neither counted nor refused by this limit). It lives on the membership row, so a
--    member who is removed and added again starts without a limit.
-- 2. firm_key_job_reservations: one insert-only row per job that starts on the
--    firm's key, written when the job starts. Ids and a time, no text. Rows are
--    never deleted, so the month's count survives a removal and a re-add.
--    Unique per (firm, person, kind, job reference): a retry or continuation
--    of one job is the same row.
-- 3. public.reserve_firm_key_job: under a per-(firm, person) advisory lock,
--    returns 'ok' without a new row when the job is already reserved, 'limit'
--    when the month's count has reached the member's limit, and otherwise
--    inserts the row and returns 'ok'. It reads the limit itself.
-- 4. public.firm_key_job_counts: the month's count per person, for the
--    administrators' view.

alter table public.org_members
  add column if not exists firm_key_monthly_limit integer;
alter table public.org_members
  drop constraint if exists org_members_firm_key_monthly_limit_check;
alter table public.org_members
  add constraint org_members_firm_key_monthly_limit_check
  check (firm_key_monthly_limit is null or firm_key_monthly_limit >= 0);

create table if not exists public.firm_key_job_reservations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  user_id uuid not null,
  kind text not null
    check (kind in ('chat', 'workflow', 'playbook_review', 'tabular_run')),
  job_ref uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, user_id, kind, job_ref)
);
create index if not exists firm_key_job_reservations_org_user_time_idx
  on public.firm_key_job_reservations (org_id, user_id, created_at);

create or replace function public.firm_key_job_reservations_insert_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is insert-only; % is not allowed', tg_table_name, tg_op
    using errcode = '55000';
end;
$$;
revoke all on function public.firm_key_job_reservations_insert_only() from public, anon, authenticated;

drop trigger if exists firm_key_job_reservations_insert_only_trigger on public.firm_key_job_reservations;
create trigger firm_key_job_reservations_insert_only_trigger
  before update or delete on public.firm_key_job_reservations
  for each row execute function public.firm_key_job_reservations_insert_only();
drop trigger if exists firm_key_job_reservations_no_truncate_trigger on public.firm_key_job_reservations;
create trigger firm_key_job_reservations_no_truncate_trigger
  before truncate on public.firm_key_job_reservations
  for each statement execute function public.firm_key_job_reservations_insert_only();

-- Only the backend reads and writes it: no policy for end users.
alter table public.firm_key_job_reservations enable row level security;
revoke all on public.firm_key_job_reservations from public, anon, authenticated;
grant select, insert on public.firm_key_job_reservations to service_role;

create or replace function public.reserve_firm_key_job(
  p_org_id uuid,
  p_user_id uuid,
  p_kind text,
  p_job_ref uuid,
  p_month_start timestamptz,
  p_month_end timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_found boolean;
  v_limit integer;
begin
  -- The count must see what earlier jobs committed while this one waited for
  -- the lock. That holds at READ COMMITTED (how the backend's client runs a
  -- function), not under a snapshot taken before the wait.
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'reserve_firm_key_job must run at read committed';
  end if;
  -- The window is a month the function can count.
  if p_month_end <= p_month_start then
    raise exception 'reserve_firm_key_job needs a window that ends after it starts';
  end if;
  -- One person of one firm at a time: the count and the insert cannot
  -- interleave with another job of the same member. Released at transaction end.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'firm_key_job_reservation:' || p_org_id::text || ':' || p_user_id::text, 0)
  );
  -- A job already reserved (a retry, a continuation) is never refused or counted twice.
  if exists (select 1
               from public.firm_key_job_reservations r
              where r.org_id = p_org_id
                and r.user_id = p_user_id
                and r.kind = p_kind
                and r.job_ref = p_job_ref) then
    return 'ok';
  end if;
  select true, m.firm_key_monthly_limit
    into v_found, v_limit
    from public.org_members m
   where m.org_id = p_org_id
     and m.user_id = p_user_id;
  if v_found is not true then
    raise exception 'not a member of this firm' using errcode = '42501';
  end if;
  if v_limit is not null
     and (select pg_catalog.count(*)
            from public.firm_key_job_reservations r
           where r.org_id = p_org_id
             and r.user_id = p_user_id
             and r.created_at >= p_month_start
             and r.created_at < p_month_end) >= v_limit then
    return 'limit';
  end if;
  insert into public.firm_key_job_reservations (org_id, user_id, kind, job_ref)
  values (p_org_id, p_user_id, p_kind, p_job_ref);
  return 'ok';
end;
$$;
revoke all on function public.reserve_firm_key_job(uuid, uuid, text, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.reserve_firm_key_job(uuid, uuid, text, uuid, timestamptz, timestamptz)
  to service_role;

create or replace function public.firm_key_job_counts(
  p_org_id uuid,
  p_month_start timestamptz,
  p_month_end timestamptz
)
returns table (user_id uuid, jobs bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select r.user_id, pg_catalog.count(*)
    from public.firm_key_job_reservations r
   where r.org_id = p_org_id
     and r.created_at >= p_month_start
     and r.created_at < p_month_end
   group by r.user_id;
$$;
revoke all on function public.firm_key_job_counts(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.firm_key_job_counts(uuid, timestamptz, timestamptz)
  to service_role;
