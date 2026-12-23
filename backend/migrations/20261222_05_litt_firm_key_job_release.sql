-- Migration date: 2026-12-22
--
-- The member's monthly limit on jobs run with the firm's key: a job that fails
-- before any model is called gives its place back, so trying again is not
-- counted twice. The reservations stay insert-only; a place given back is a
-- row here, beside the reservation, and it is neither counted nor free to
-- reuse: the same job reference takes a place again, within the limit.
--
--   firm_key_job_releases      the reservations given back
--   release_firm_key_job()     gives back one person's reservations of one job
--   reserve_firm_key_job()     does not count a place given back
--   firm_key_job_counts()      does not count a place given back
--
-- Re-runnable: create ... if not exists, create or replace, grants restated.

create table if not exists public.firm_key_job_releases (
  -- No foreign key: reservations are never deleted.
  reservation_id uuid primary key,
  created_at timestamptz not null default now()
);

create index if not exists firm_key_job_reservations_job_ref_idx
  on public.firm_key_job_reservations (job_ref);

-- Only the two functions below write it.
alter table public.firm_key_job_releases enable row level security;
revoke all on public.firm_key_job_releases from public, anon, authenticated, service_role;
grant select on public.firm_key_job_releases to service_role;

create or replace function public.release_firm_key_job(p_user_id uuid, p_job_ref uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.firm_key_job_releases (reservation_id)
  select r.id
    from public.firm_key_job_reservations r
   where r.job_ref = p_job_ref
     and r.user_id = p_user_id
  on conflict (reservation_id) do nothing;
$$;
revoke all on function public.release_firm_key_job(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_firm_key_job(uuid, uuid) to service_role;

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
  v_id uuid;
  v_released boolean;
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
  -- A job already reserved (a retry, a continuation) is never refused or
  -- counted twice. One whose place was given back takes it again below.
  select r.id,
         exists (select 1 from public.firm_key_job_releases x where x.reservation_id = r.id)
    into v_id, v_released
    from public.firm_key_job_reservations r
   where r.org_id = p_org_id
     and r.user_id = p_user_id
     and r.kind = p_kind
     and r.job_ref = p_job_ref;
  if v_id is not null and not v_released then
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
             and r.created_at < p_month_end
             and not exists (select 1 from public.firm_key_job_releases x where x.reservation_id = r.id)) >= v_limit then
    return 'limit';
  end if;
  if v_id is null then
    insert into public.firm_key_job_reservations (org_id, user_id, kind, job_ref)
    values (p_org_id, p_user_id, p_kind, p_job_ref);
  else
    delete from public.firm_key_job_releases where reservation_id = v_id;
  end if;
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
     and not exists (select 1 from public.firm_key_job_releases x where x.reservation_id = r.id)
   group by r.user_id;
$$;
revoke all on function public.firm_key_job_counts(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.firm_key_job_counts(uuid, timestamptz, timestamptz)
  to service_role;
