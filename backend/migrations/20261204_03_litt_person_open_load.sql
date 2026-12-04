-- Migration date: 2026-12-04
--
-- Donna, layer 3, slice 2 (docs/person-capacity.md, "Load"): how many open
-- requests each person of a firm carries, counted in the database so that the
-- number can be read without reading the requests.
--
-- `person_open_load` returns, per person: a count, whether the count is hidden
-- ("fewer than 3"), their capacity and a status (`within` or `near`). It
-- returns no title, no text, no matter name or id and no request id: a count
-- of requests assigned to a person (open = not closed and not cancelled) in
-- the firm's matters, and nothing about which matter holds them. Requests live
-- in private retainer matters, so every number touches private matters; a
-- count of 1 or 2 is therefore hidden from whoever reads the whole firm, so a
-- matter cannot be told apart by exclusion.
--
-- Three scopes, each checked here as well as in the service:
--   self    the caller's own row, exact. Any member of the team firm.
--   status  only the status (no number) of the people in p_user_ids, who must
--           belong to the firm. Any member of the team firm: the service
--           offers it to somebody who assigns work in a matter, for that
--           matter's candidates only.
--   all     every member of the firm, with the number (hidden when 1 or 2).
--           Owner or admin only (insufficient_privilege otherwise). The
--           service writes an insert-only audit event BEFORE it hands the
--           numbers over; if that cannot be written the read fails.
--
-- Status: `near` when the open count reaches 80% of the capacity or passes it;
-- `within` below that; null when the person has no capacity set. Capacity
-- counts requests, never hours.
--
-- security definer, pinned search_path, service_role only. Re-runnable.

create or replace function public.person_open_load(
  p_org_id uuid,
  p_user_id uuid,
  p_scope text,
  p_user_ids uuid[] default null
)
returns table (
  user_id uuid,
  open_count integer,
  count_hidden boolean,
  open_cap integer,
  status text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  if p_scope not in ('self', 'status', 'all') then
    raise exception 'invalid scope' using errcode = '22023';
  end if;
  select om.role into v_role
  from public.org_members om
  join public.organizations o on o.id = om.org_id
  where om.org_id = p_org_id
    and om.user_id = p_user_id
    and o.kind = 'team'
    and o.deleted_at is null;
  if v_role is null then
    raise exception 'not a member of the firm' using errcode = '42501';
  end if;
  if p_scope = 'all' and v_role not in ('owner', 'admin') then
    raise exception 'only an owner or admin of the firm reads everybody''s load'
      using errcode = '42501';
  end if;
  if p_scope = 'status' and cardinality(coalesce(p_user_ids, '{}')) > 100 then
    raise exception 'too many people' using errcode = '22023';
  end if;

  return query
  with wanted as (
    select om.user_id
    from public.org_members om
    where om.org_id = p_org_id
      and (
        (p_scope = 'self' and om.user_id = p_user_id)
        or (p_scope = 'status' and om.user_id = any (coalesce(p_user_ids, '{}')))
        or p_scope = 'all'
      )
  ),
  open_by_person as (
    select r.assignee_user_id as uid, count(*)::int as n
    from public.matter_requests r
    join public.matters m on m.id = r.matter_id
    join public.workspaces w on w.id = m.workspace_id
    where w.organization_id = p_org_id
      and r.assignee_user_id in (select wanted.user_id from wanted)
      and r.status not in ('closed', 'cancelled')
    group by r.assignee_user_id
  ),
  counted as (
    select wanted.user_id as uid,
           coalesce(o.n, 0) as n,
           pc.open_cap as cap
    from wanted
    left join open_by_person o on o.uid = wanted.user_id
    left join public.person_capacity pc
      on pc.org_id = p_org_id and pc.user_id = wanted.user_id
  )
  select c.uid,
         case
           when p_scope = 'status' then null
           when p_scope = 'all' and c.n between 1 and 2 then null
           else c.n
         end,
         (p_scope = 'all' and c.n between 1 and 2),
         case when p_scope = 'status' then null else c.cap end,
         case
           when c.cap is null then null
           when c.n * 5 >= c.cap * 4 then 'near'
           else 'within'
         end
  from counted c
  order by c.uid;
end;
$$;

revoke all on function public.person_open_load(uuid, uuid, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.person_open_load(uuid, uuid, text, uuid[])
  to service_role;
