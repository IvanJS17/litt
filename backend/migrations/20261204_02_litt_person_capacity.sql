-- Migration date: 2026-12-04
--
-- Donna, layer 3, slice 1 (docs/person-capacity.md): how many open requests a
-- person can carry at once (`open_cap`) and up to five of the firm's practice
-- areas they work in (`practice_areas`), per person and organization.
--
-- Capacity counts REQUESTS, never hours. There is no column for time, rates or
-- ratings. The person reads their own values; the firm's owners and admins,
-- and a pupil's current mentor, write them (the backend module checks who).
--
-- Every change leaves one row in `person_capacity_history` (who, when, the
-- values after the change). That history is insert-only: UPDATE is always
-- refused, and DELETE is refused unless the person's membership of the firm is
-- already gone (leaving, removal, account erasure or deleting the firm delete
-- the history with the membership, as the rest of a person's firm data).
--
-- The write goes through `set_person_capacity`, which changes the current row
-- and writes the history row in one transaction, and writes nothing when the
-- values did not change. Service role only; RLS on, no browser access.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

create table if not exists public.person_capacity (
  org_id uuid not null,
  user_id uuid not null,
  open_cap integer,
  practice_areas text[] not null default '{}',
  -- No foreign key: an erased account must not block, nor be rewritten by, this row.
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id),
  constraint person_capacity_member_fkey foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade,
  constraint person_capacity_cap_check check (open_cap is null or open_cap between 1 and 50),
  constraint person_capacity_areas_check check (cardinality(practice_areas) <= 5)
);

create table if not exists public.person_capacity_history (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  user_id uuid not null,
  open_cap integer,
  practice_areas text[] not null default '{}',
  changed_by uuid,
  changed_at timestamptz not null default now(),
  constraint person_capacity_history_member_fkey foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade,
  constraint person_capacity_history_cap_check check (open_cap is null or open_cap between 1 and 50),
  constraint person_capacity_history_areas_check check (cardinality(practice_areas) <= 5)
);
create index if not exists person_capacity_history_person_idx
  on public.person_capacity_history(org_id, user_id, changed_at desc);

alter table public.person_capacity enable row level security;
alter table public.person_capacity_history enable row level security;
revoke all on public.person_capacity from anon, authenticated;
revoke all on public.person_capacity_history from anon, authenticated;
grant select, insert, update, delete on public.person_capacity to service_role;
grant select, insert, update, delete on public.person_capacity_history to service_role;

create or replace function public.person_capacity_history_insert_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and not exists (
    select 1 from public.org_members om
    where om.org_id = old.org_id and om.user_id = old.user_id
  ) then
    return old;
  end if;
  raise exception 'person_capacity_history is insert-only; % is not allowed', tg_op
    using errcode = '55000';
end;
$$;

drop trigger if exists person_capacity_history_insert_only on public.person_capacity_history;
create trigger person_capacity_history_insert_only
  before update or delete on public.person_capacity_history
  for each row execute function public.person_capacity_history_insert_only();

-- Sets a person's capacity and practice areas and records the change. Returns
-- true when something changed, false when the values were already these.
create or replace function public.set_person_capacity(
  p_org_id uuid,
  p_user_id uuid,
  p_open_cap integer,
  p_practice_areas text[],
  p_changed_by uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_areas text[] := coalesce(p_practice_areas, '{}');
  v_current public.person_capacity%rowtype;
begin
  if not exists (
    select 1 from public.org_members om
    where om.org_id = p_org_id and om.user_id = p_user_id
  ) then
    raise exception 'not a member of the firm' using errcode = '23503';
  end if;

  select * into v_current from public.person_capacity
   where org_id = p_org_id and user_id = p_user_id
   for update;
  if found
     and v_current.open_cap is not distinct from p_open_cap
     and v_current.practice_areas = v_areas then
    return false;
  end if;

  insert into public.person_capacity as pc (org_id, user_id, open_cap, practice_areas, updated_by, updated_at)
  values (p_org_id, p_user_id, p_open_cap, v_areas, p_changed_by, now())
  on conflict (org_id, user_id) do update
    set open_cap = excluded.open_cap,
        practice_areas = excluded.practice_areas,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
  insert into public.person_capacity_history (org_id, user_id, open_cap, practice_areas, changed_by)
  values (p_org_id, p_user_id, p_open_cap, v_areas, p_changed_by);
  return true;
end;
$$;

revoke all on function public.set_person_capacity(uuid, uuid, integer, text[], uuid)
  from public, anon, authenticated;
grant execute on function public.set_person_capacity(uuid, uuid, integer, text[], uuid)
  to service_role;
