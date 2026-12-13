-- Migration date: 2026-12-13
--
-- LiTT: Donna layer 6, slice C6-6 (docs/client-library.md, «The assistant's monthly cap of answers»).
--
-- client_assistant_cap_events: the monthly cap of ANSWERS of the client's assistant, per retainer matter, as one
-- insert-only row per change (who, when, value). The cap in force is the matter's latest row; a matter with no row
-- has the default the code names (50 a month). 0 means the assistant never answers: it hands every question to the
-- lawyer. This cap is NOT the retainer's cap of requests (matter_retainer_cap_events); they never count each other.
--
-- client_assistant_reservations: one insert-only row per question that is about to reach the model. The answer cap is
-- exact because `reserve_client_assistant_answer` takes a per-matter advisory lock, counts the month's answered
-- results plus the reservations still held (no result yet and younger than the hold), and inserts the reservation
-- while it holds the lock: two questions at once cannot both take the last place. The result row of the question
-- (`client_assistant_events.reservation_id`) consumes its reservation, so nothing is ever updated or deleted.
--
-- client_assistant_events: a new reason, 'cap_reached' (the question was handed to the lawyer without asking the
-- model because the month's cap was used); reservation_id names the reservation the row consumed (one result per
-- reservation).
--
-- matter_requests.escalation_reason: also allows 'cap_reached'.
--
-- Nobody reads these tables from the browser: row-level security is on with no policy; the backend role
-- (service_role) reads and writes, and the functions run with the caller's rights and a fixed search_path.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

create table if not exists public.client_assistant_cap_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  monthly_cap integer not null check (monthly_cap between 0 and 2000),
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists client_assistant_cap_events_seq_idx
  on public.client_assistant_cap_events (seq);
create index if not exists client_assistant_cap_events_matter_idx
  on public.client_assistant_cap_events (matter_id, seq desc);

create table if not exists public.client_assistant_reservations (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  door text not null check (door in ('whatsapp')),
  created_at timestamptz not null default now()
);
create unique index if not exists client_assistant_reservations_seq_idx
  on public.client_assistant_reservations (seq);
create index if not exists client_assistant_reservations_matter_idx
  on public.client_assistant_reservations (matter_id, created_at);

-- Insert-only (also against TRUNCATE); and the record belongs to a private retainer matter.
create or replace function public.client_assistant_cap_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception '% is insert-only; % is not allowed', tg_table_name, tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'the client assistant belongs to a private retainer matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_assistant_cap_events_guard() from public, anon, authenticated;

drop trigger if exists client_assistant_cap_events_guard_trigger on public.client_assistant_cap_events;
create trigger client_assistant_cap_events_guard_trigger
  before insert or update or delete on public.client_assistant_cap_events
  for each row execute function public.client_assistant_cap_events_guard();
drop trigger if exists client_assistant_cap_events_no_truncate_trigger on public.client_assistant_cap_events;
create trigger client_assistant_cap_events_no_truncate_trigger
  before truncate on public.client_assistant_cap_events
  for each statement execute function public.client_assistant_cap_events_guard();

drop trigger if exists client_assistant_reservations_guard_trigger on public.client_assistant_reservations;
create trigger client_assistant_reservations_guard_trigger
  before insert or update or delete on public.client_assistant_reservations
  for each row execute function public.client_assistant_cap_events_guard();
drop trigger if exists client_assistant_reservations_no_truncate_trigger on public.client_assistant_reservations;
create trigger client_assistant_reservations_no_truncate_trigger
  before truncate on public.client_assistant_reservations
  for each statement execute function public.client_assistant_cap_events_guard();

alter table public.client_assistant_cap_events enable row level security;
alter table public.client_assistant_reservations enable row level security;
revoke all on public.client_assistant_cap_events from public, anon, authenticated;
revoke all on public.client_assistant_reservations from public, anon, authenticated;
grant select, insert on public.client_assistant_cap_events to service_role;
grant select, insert on public.client_assistant_reservations to service_role;

-- The result row consumes its reservation; one result per reservation.
alter table public.client_assistant_events
  add column if not exists reservation_id uuid;
alter table public.client_assistant_events drop constraint if exists client_assistant_events_reservation_fk;
alter table public.client_assistant_events
  add constraint client_assistant_events_reservation_fk
  foreign key (reservation_id) references public.client_assistant_reservations(id) on delete restrict;
create unique index if not exists client_assistant_events_reservation_idx
  on public.client_assistant_events (reservation_id) where reservation_id is not null;
-- What the month's count reads: the answered results of real doors, by matter and time.
create index if not exists client_assistant_events_answered_idx
  on public.client_assistant_events (matter_id, created_at) where result = 'answered';

alter table public.client_assistant_events drop constraint if exists client_assistant_events_reason_check;
alter table public.client_assistant_events
  add constraint client_assistant_events_reason_check check (
    reason is null or reason in ('no_piece', 'excluded_topic', 'action', 'urgent', 'no_key', 'unavailable', 'cap_reached')
  );

alter table public.matter_requests drop constraint if exists matter_requests_client_donna_shape;
alter table public.matter_requests
  add constraint matter_requests_client_donna_shape check (
    (origin is null and client_question is null and escalation_reason is null and urgent = false and client_sender_hash is null)
    or (
      origin is not distinct from 'client_donna'
      and client_question is not null
      and char_length(btrim(client_question)) between 1 and 1500
      and escalation_reason is not null
      and escalation_reason in ('no_piece', 'excluded_topic', 'action', 'urgent', 'no_key', 'unavailable', 'cap_reached')
      and (client_sender_hash is null or client_sender_hash ~ '^[0-9a-f]{32}$')
    )
  );

-- The month's place for one answer, atomically. `p_reserve = false` only reads (the panel and the lawyer's test).
-- Counts: answered results of real doors (never 'prueba') inside [p_month_start, p_month_end) plus the reservations
-- of the same month that no result consumed yet and are younger than p_hold_seconds (a process that died while the
-- model worked gives its place back after that).
create or replace function public.reserve_client_assistant_answer(
  p_matter_id uuid,
  p_door text,
  p_month_start timestamptz,
  p_month_end timestamptz,
  p_now timestamptz,
  p_default_cap integer,
  p_hold_seconds integer,
  p_reserve boolean
)
returns table (o_allowed boolean, o_used integer, o_cap integer, o_reservation_id uuid)
language plpgsql
set search_path = public
as $$
declare
  v_cap integer;
  v_used integer;
  v_held integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('client_assistant_answers:' || p_matter_id::text, 0));

  select e.monthly_cap into v_cap
  from public.client_assistant_cap_events e
  where e.matter_id = p_matter_id
  order by e.seq desc
  limit 1;
  v_cap := coalesce(v_cap, p_default_cap);

  select count(*)::integer into v_used
  from public.client_assistant_events e
  where e.matter_id = p_matter_id
    and e.result = 'answered'
    and e.door <> 'prueba'
    and e.created_at >= p_month_start
    and e.created_at < p_month_end;

  select count(*)::integer into v_held
  from public.client_assistant_reservations r
  where r.matter_id = p_matter_id
    and r.created_at >= p_month_start
    and r.created_at < p_month_end
    and r.created_at > p_now - make_interval(secs => p_hold_seconds)
    and not exists (select 1 from public.client_assistant_events e where e.reservation_id = r.id);

  if not p_reserve then
    return query select (v_used + v_held < v_cap), v_used + v_held, v_cap, null::uuid;
    return;
  end if;
  if v_used + v_held >= v_cap then
    return query select false, v_used + v_held, v_cap, null::uuid;
    return;
  end if;
  insert into public.client_assistant_reservations (matter_id, door, created_at)
  values (p_matter_id, p_door, p_now)
  returning id into v_id;
  return query select true, v_used + v_held + 1, v_cap, v_id;
end;
$$;
revoke all on function public.reserve_client_assistant_answer(uuid, text, timestamptz, timestamptz, timestamptz, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.reserve_client_assistant_answer(uuid, text, timestamptz, timestamptz, timestamptz, integer, integer, boolean) to service_role;
