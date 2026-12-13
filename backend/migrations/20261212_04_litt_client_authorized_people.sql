-- Migration date: 2026-12-12
--
-- LiTT: the people of the client a lawyer authorizes to ask the assistant, per
-- retainer (iguala) matter. This migration only records the lawyer's
-- decisions; nothing here sends anything to anyone.
--
-- client_authorized_events: one insert-only row per «added», «removed» and
-- «reconfirmed» (who, when, which matter and person). The current state is
-- derived from it: a person is authorized when their newest event is not a
-- removal and their authorization (the added or newest reconfirmed event) is
-- less than 12 months old. The 12 months are worked out when the list is read
-- (backend/src/modules/client-library), never stored, so an expired person
-- stops counting with no write.
--
-- The WhatsApp number is NEVER stored. An «added» row keeps the hashes the
-- WhatsApp module gives a sender of that number (lib/whatsappSender.ts: the
-- keyed hash of the firm and the sender id; two when a Mexican number may
-- arrive in either WhatsApp form) and the last four digits, for display.
-- person_id has no foreign key on purpose: it names the person across their
-- events. actor_user_id has none either: the record outlives the account.
-- The matter is kept (on delete restrict), as for the other insert-only
-- matter records.
--
-- Nobody reads this table from the browser: the hashes stay on the server.
-- Row-level security is on and no policy exists for the browser role; the
-- backend role (service_role) inserts and reads, and the backend authorizes
-- every request explicitly.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

create table if not exists public.client_authorized_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  person_id uuid not null,
  action text not null check (action in ('added', 'removed', 'reconfirmed')),
  person_name text,
  role_title text,
  phone_hashes text[],
  phone_last4 text,
  actor_user_id uuid,
  created_at timestamptz not null default now(),
  -- Only an «added» row describes the person; the others only name them.
  constraint client_authorized_events_shape check (
    case action
      when 'added' then
        person_name is not null
        and char_length(person_name) between 1 and 120
        and (role_title is null or char_length(role_title) between 1 and 120)
        and phone_hashes is not null
        and cardinality(phone_hashes) between 1 and 2
        and array_to_string(phone_hashes, ',') ~ '^[0-9a-f]{32}(,[0-9a-f]{32})?$'
        and phone_last4 ~ '^[0-9]{4}$'
      else
        person_name is null and role_title is null and phone_hashes is null and phone_last4 is null
    end
  )
);
create unique index if not exists client_authorized_events_seq_idx
  on public.client_authorized_events (seq);
create index if not exists client_authorized_events_matter_idx
  on public.client_authorized_events (matter_id, person_id, seq desc);
-- A person is added once.
create unique index if not exists client_authorized_events_added_once_idx
  on public.client_authorized_events (person_id) where action = 'added';

-- Insert-only; the list belongs to a private retainer matter; a removal or a
-- reconfirmation names a person already added to THIS matter.
create or replace function public.client_authorized_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'client_authorized_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'authorized people belong to a private retainer matter'
      using errcode = '23514';
  end if;
  if new.action <> 'added' and not exists (
    select 1 from public.client_authorized_events e
    where e.person_id = new.person_id and e.matter_id = new.matter_id and e.action = 'added'
  ) then
    raise exception 'the person was not added to this matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_authorized_events_guard() from public, anon, authenticated;

drop trigger if exists client_authorized_events_guard_trigger on public.client_authorized_events;
create trigger client_authorized_events_guard_trigger
  before insert or update or delete on public.client_authorized_events
  for each row execute function public.client_authorized_events_guard();

alter table public.client_authorized_events enable row level security;

revoke all on public.client_authorized_events from public, anon, authenticated;
grant select, insert on public.client_authorized_events to service_role;
