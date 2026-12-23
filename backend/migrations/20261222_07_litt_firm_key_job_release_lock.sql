-- Migration date: 2026-12-22
--
-- A job that calls the model is never left given back (20261222_05):
-- release_firm_key_job() takes the lock of reserve_firm_key_job(), and a place
-- a second start of the same job took (the worker of a queued job whose
-- enqueue answer was lost, a retry) is kept, so the release of the first start
-- leaves it counted. If the release came first, the second start takes the
-- place again, within the limit, as before.
--
--   firm_key_job_kept          the reservations that are never given back
--   release_firm_key_job()     same lock as the take; leaves kept places
--   reserve_firm_key_job()     keeps a place taken a second time
--
-- Re-runnable: create ... if not exists, create or replace, grants restated.

create table if not exists public.firm_key_job_kept (
  -- No foreign key: reservations are never deleted.
  reservation_id uuid primary key,
  created_at timestamptz not null default now()
);

-- Only reserve_firm_key_job writes it.
alter table public.firm_key_job_kept enable row level security;
revoke all on public.firm_key_job_kept from public, anon, authenticated, service_role;
grant select on public.firm_key_job_kept to service_role;

create or replace function public.release_firm_key_job(p_user_id uuid, p_job_ref uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
begin
  -- As in reserve_firm_key_job: what a take committed while this waited for
  -- the lock must be seen.
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'release_firm_key_job must run at read committed';
  end if;
  -- The lock of reserve_firm_key_job, so a release and a take of the same
  -- member never interleave. In firm order, so two releases cannot deadlock.
  for v_org_id in
    select distinct r.org_id
      from public.firm_key_job_reservations r
     where r.job_ref = p_job_ref
       and r.user_id = p_user_id
     order by r.org_id
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'firm_key_job_reservation:' || v_org_id::text || ':' || p_user_id::text, 0)
    );
  end loop;
  insert into public.firm_key_job_releases (reservation_id)
  select r.id
    from public.firm_key_job_reservations r
   where r.job_ref = p_job_ref
     and r.user_id = p_user_id
     and not exists (select 1 from public.firm_key_job_kept k where k.reservation_id = r.id)
  on conflict (reservation_id) do nothing;
end;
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
    -- A second start of a job that holds its place (its worker, a retry): it
    -- may be the one that calls the model, so the place is never given back.
    insert into public.firm_key_job_kept (reservation_id)
    values (v_id) on conflict (reservation_id) do nothing;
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
    values (p_org_id, p_user_id, p_kind, p_job_ref)
    returning id into v_id;
    -- The same job held a place under another firm or kind (its review moved
    -- between the request and the worker): none of them is given back.
    insert into public.firm_key_job_kept (reservation_id)
    select r.id
      from public.firm_key_job_reservations r
     where r.user_id = p_user_id
       and r.job_ref = p_job_ref
       and exists (select 1 from public.firm_key_job_reservations o
                    where o.user_id = p_user_id and o.job_ref = p_job_ref and o.id <> v_id)
    on conflict (reservation_id) do nothing;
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
