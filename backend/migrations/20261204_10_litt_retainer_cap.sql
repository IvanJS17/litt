-- Migration date: 2026-12-04
--
-- Donna, layer 4, slice 4: the optional cap of a retainer (docs/retainer-panel.md).
--
-- A retainer may include a number of requests per quarter (1 to 500). The
-- matter owner sets it, changes it or clears it; the partner's panel shows the
-- quarter's requests as used / included. It is the firm's own figure for
-- pricing the retainer: it is never part of the report the client receives.
--
-- matter_retainer_cap_events: insert-only. Every change is one row (who, when,
--   the cap before and the cap after; null means no cap), and the cap in force
--   is the newest row (`seq` orders them). There is no column to update, so
--   there is no way to change a cap without leaving the record of it. Rows
--   belong to a private retainer matter, and go only with the matter itself. The actor column has no foreign key,
--   so erasing an account is never blocked by it. No column holds hours.
--
-- Read by the matter's owner and editors only (not viewers, not the firm's
-- admins); every write is the backend's, after it checks the caller is the
-- matter owner.
--
-- Re-runnable: the table uses if not exists, constraints and triggers are
-- dropped before they are created, functions use create or replace.

create table if not exists public.matter_retainer_cap_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete cascade,
  included_requests integer check (included_requests between 1 and 500),
  previous_requests integer check (previous_requests between 1 and 500),
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists matter_retainer_cap_events_matter_idx
  on public.matter_retainer_cap_events (matter_id, seq desc);

-- Insert-only; and a cap belongs to a private retainer matter.
create or replace function public.matter_retainer_cap_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Only the end of the matter itself (its row is already gone) may take its
  -- events with it: erasing an account ends its personal organization's matters.
  if tg_op = 'DELETE'
     and not exists (select 1 from public.matters where id = old.matter_id) then
    return old;
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'matter_retainer_cap_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'a retainer cap belongs to a private retainer matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.matter_retainer_cap_events_guard() from public, anon, authenticated;

drop trigger if exists matter_retainer_cap_events_guard_trigger on public.matter_retainer_cap_events;
create trigger matter_retainer_cap_events_guard_trigger
  before insert or update or delete on public.matter_retainer_cap_events
  for each row execute function public.matter_retainer_cap_events_guard();

-- ---------------------------------------------------------------------------
-- RLS: read by the matter's owner and editors; every write is the backend's
-- (service_role), which authorizes it explicitly.
-- ---------------------------------------------------------------------------
alter table public.matter_retainer_cap_events enable row level security;

revoke all on public.matter_retainer_cap_events from public, anon, authenticated;
grant select on public.matter_retainer_cap_events to authenticated;
grant select, insert on public.matter_retainer_cap_events to service_role;

drop policy if exists matter_retainer_cap_events_select_writer on public.matter_retainer_cap_events;
create policy matter_retainer_cap_events_select_writer on public.matter_retainer_cap_events
  for select to authenticated
  using (public.matter_role(matter_id) in ('matter_owner', 'editor'));
