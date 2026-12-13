-- Migration date: 2026-12-13
--
-- LiTT: Donna's full record (owner decision of 2026-12-13; docs/client-library.md, «Conversaciones con Donna»).
--
-- LiTT keeps every question Donna receives and what she answered: the question's text, who asked, through which door and when,
-- the answer Donna composed (or, when she handed the question to the lawyer, the reason and the fixed phrase), and the pieces
-- (with version) the answer cited. The matter's team reads it under «Para el cliente»; nothing deletes it (TD-008).
--
-- client_assistant_events (still insert-only; its guard and no-truncate triggers are unchanged) gains:
--   question_text   the question as Donna read it (at most 1500 characters, the same bound as always)
--   answer_text     the answer Donna composed, or the fixed phrase of a hand-over (the one the client is, or in the lawyer's test would be, told)
--   recorded_texts  true on every row written from now on. A row written before this migration is false and holds neither text:
--                   the rows already there cannot be updated (insert-only), so they stay as they are and say so. A boolean and not a
--                   created_at cutoff because the moment this runs on each database is not known when it is written, and the caller
--                   chooses created_at. A row is true if and only if it carries both texts (client_assistant_events_texts_shape), and
--                   a trigger refuses any new row that is false, so no new row can be a hole.
--
-- client_assistant_deliveries (new, insert-only): what became of the reply a door sent for a question. The event is written before the
-- client is told, so what became of the send is a second row that points at it, never an update: sent, or not sent with why (a check
-- that no longer held, or a send that failed after its tries), with the exact text that was (or would have been) sent. Only the
-- WhatsApp door has one; «Probar como cliente» sends nothing. A reply with no row of this kind is shown as «sin confirmar».
--
-- Nobody reads either table from the browser: row-level security is on and no policy exists for the browser role; the backend role
-- (service_role) inserts and reads, and the backend authorizes every request explicitly. No foreign key leaves the record to a
-- person: it outlives accounts.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

alter table public.client_assistant_events
  add column if not exists recorded_texts boolean not null default false,
  add column if not exists question_text text,
  add column if not exists answer_text text;
-- The rows that exist now keep false (the column was added with it); every row from now on is true unless it says otherwise.
alter table public.client_assistant_events alter column recorded_texts set default true;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_texts_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_texts_shape
  check (recorded_texts = (question_text is not null and answer_text is not null));
alter table public.client_assistant_events drop constraint if exists client_assistant_events_texts_bounds;
alter table public.client_assistant_events
  add constraint client_assistant_events_texts_bounds
  check (
    not recorded_texts
    or (
      char_length(question_text) <= 1500
      and question_chars = char_length(question_text)
      and char_length(answer_text) between 1 and 2000
    )
  );

-- A new row always carries its texts (a row from before this migration is the only kind that does not).
create or replace function public.client_assistant_events_texts_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.recorded_texts is not true then
    raise exception 'a client assistant event must carry its texts'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_assistant_events_texts_guard() from public, anon, authenticated;

drop trigger if exists client_assistant_events_texts_trigger on public.client_assistant_events;
create trigger client_assistant_events_texts_trigger
  before insert on public.client_assistant_events
  for each row execute function public.client_assistant_events_texts_guard();

-- A delivery names its event and the event's matter together.
create unique index if not exists client_assistant_events_id_matter_idx
  on public.client_assistant_events (id, matter_id);

create table if not exists public.client_assistant_deliveries (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  event_id uuid not null,
  status text not null check (status in ('sent', 'not_sent')),
  -- Why it was not sent: a code (the door's own: a check that no longer held, send_failed, ...). Null when it was sent.
  reason text check (reason ~ '^[a-z_]{1,64}$'),
  -- The exact text that was sent (or would have been, when it was not).
  reply_text text not null check (char_length(reply_text) between 1 and 2000),
  created_at timestamptz not null default now(),
  constraint client_assistant_deliveries_shape check (
    (status = 'sent' and reason is null) or (status = 'not_sent' and reason is not null)
  )
);
alter table public.client_assistant_deliveries drop constraint if exists client_assistant_deliveries_event_fk;
alter table public.client_assistant_deliveries
  add constraint client_assistant_deliveries_event_fk
  foreign key (event_id, matter_id) references public.client_assistant_events(id, matter_id) on delete restrict;
create unique index if not exists client_assistant_deliveries_seq_idx
  on public.client_assistant_deliveries (seq);
create index if not exists client_assistant_deliveries_event_idx
  on public.client_assistant_deliveries (event_id);

-- Insert-only (also against TRUNCATE); and only an event of the WhatsApp door has one.
create or replace function public.client_assistant_deliveries_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'client_assistant_deliveries is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.client_assistant_events e
    where e.id = new.event_id and e.matter_id = new.matter_id and e.door = 'whatsapp'
  ) then
    raise exception 'a delivery belongs to an event of the WhatsApp door'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_assistant_deliveries_guard() from public, anon, authenticated;

drop trigger if exists client_assistant_deliveries_guard_trigger on public.client_assistant_deliveries;
create trigger client_assistant_deliveries_guard_trigger
  before insert or update or delete on public.client_assistant_deliveries
  for each row execute function public.client_assistant_deliveries_guard();
drop trigger if exists client_assistant_deliveries_no_truncate_trigger on public.client_assistant_deliveries;
create trigger client_assistant_deliveries_no_truncate_trigger
  before truncate on public.client_assistant_deliveries
  for each statement execute function public.client_assistant_deliveries_guard();

alter table public.client_assistant_deliveries enable row level security;

revoke all on public.client_assistant_deliveries from public, anon, authenticated;
grant select, insert on public.client_assistant_deliveries to service_role;
