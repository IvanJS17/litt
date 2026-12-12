-- Migration date: 2026-12-12
--
-- LiTT: the client library of a retainer (iguala) matter. A lawyer marks ONE
-- version of a document as "for the client"; the client will read it later
-- through the assistant. This migration only records the lawyer's decisions.
--
-- client_library_events: one insert-only row per mark and per unmark (who,
-- when, which matter, document and version). The current state is derived
-- from it: a document is marked when its newest event (by seq) is a "marked"
-- one. Nothing is copied: the document, its current version, its Papelera
-- state and the matter's own state are read when the library is read, so a
-- newer version, a removed mark, a deleted or trashed document and an
-- archived matter each stop a piece from counting without any write here.
--
-- document_id, version_id and actor_user_id have no foreign key on purpose:
-- the record outlives the document, the version and the account, and an
-- insert-only table cannot take a cascading delete. The matter is kept
-- (on delete restrict), as for the other insert-only matter records.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

create table if not exists public.client_library_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  document_id uuid not null,
  version_id uuid not null,
  action text not null check (action in ('marked', 'unmarked')),
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists client_library_events_seq_idx
  on public.client_library_events (seq);
create index if not exists client_library_events_matter_idx
  on public.client_library_events (matter_id, document_id, seq desc);

-- Insert-only; and the library belongs to a private retainer matter.
create or replace function public.client_library_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'client_library_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'a client library belongs to a private retainer matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_library_events_guard() from public, anon, authenticated;

drop trigger if exists client_library_events_guard_trigger on public.client_library_events;
create trigger client_library_events_guard_trigger
  before insert or update or delete on public.client_library_events
  for each row execute function public.client_library_events_guard();

-- RLS: read by the people who can open the matter; every write is the
-- backend's (service_role), which authorizes it explicitly.
alter table public.client_library_events enable row level security;

revoke all on public.client_library_events from public, anon, authenticated;
grant select on public.client_library_events to authenticated;
grant select, insert on public.client_library_events to service_role;

drop policy if exists client_library_events_select_member on public.client_library_events;
create policy client_library_events_select_member on public.client_library_events
  for select to authenticated using (public.matter_role(matter_id) is not null);
