-- Migration date: 2026-12-12
--
-- LiTT: the record of what the client's assistant did with each question of a
-- retainer (iguala) matter (docs/client-library.md, «Probar como cliente»).
--
-- client_assistant_events: one insert-only row per question and its result:
-- which door it came from (the lawyer's test screen, later the client's
-- WhatsApp), who the acting member was, whether Donna answered or would hand
-- the question to the lawyer, why, whether the question held an urgent word,
-- and the document versions an answer cited. Never the question's text or the
-- answer: only the question's SHA-256 and length, so a row can be matched to a
-- message without keeping what the client wrote.
--
-- document ids and version ids in `cited` and asked_by_user_id have no foreign
-- key on purpose: the record outlives the document, the version and the
-- account, and an insert-only table cannot take a cascading delete. The matter
-- is kept (on delete restrict), as for the other insert-only matter records.
--
-- Nobody reads this table from the browser: row-level security is on and no
-- policy exists for the browser role; the backend role (service_role) inserts
-- and reads, and the backend authorizes every request explicitly.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

create table if not exists public.client_assistant_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  door text not null check (door in ('prueba', 'whatsapp')),
  asked_by_user_id uuid,
  result text not null check (result in ('answered', 'escalated')),
  reason text check (reason in ('no_piece', 'excluded_topic', 'action', 'urgent', 'no_key', 'unavailable')),
  urgent boolean not null default false,
  cited jsonb not null default '[]'::jsonb check (jsonb_typeof(cited) = 'array' and jsonb_array_length(cited) <= 20),
  question_sha256 text not null check (question_sha256 ~ '^[0-9a-f]{64}$'),
  question_chars integer not null check (question_chars between 0 and 1500),
  created_at timestamptz not null default now(),
  -- An answer cites at least one piece and has no reason; a hand-over cites none and has one.
  constraint client_assistant_events_shape check (
    case result
      when 'answered' then reason is null and jsonb_array_length(cited) >= 1
      else reason is not null and jsonb_array_length(cited) = 0
    end
  )
);
create unique index if not exists client_assistant_events_seq_idx
  on public.client_assistant_events (seq);
create index if not exists client_assistant_events_matter_idx
  on public.client_assistant_events (matter_id, seq desc);

-- Insert-only (also against TRUNCATE); and the record belongs to a private retainer matter.
create or replace function public.client_assistant_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'client_assistant_events is insert-only; % is not allowed', tg_op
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
revoke all on function public.client_assistant_events_guard() from public, anon, authenticated;

drop trigger if exists client_assistant_events_guard_trigger on public.client_assistant_events;
create trigger client_assistant_events_guard_trigger
  before insert or update or delete on public.client_assistant_events
  for each row execute function public.client_assistant_events_guard();
drop trigger if exists client_assistant_events_no_truncate_trigger on public.client_assistant_events;
create trigger client_assistant_events_no_truncate_trigger
  before truncate on public.client_assistant_events
  for each statement execute function public.client_assistant_events_guard();

alter table public.client_assistant_events enable row level security;

revoke all on public.client_assistant_events from public, anon, authenticated;
grant select, insert on public.client_assistant_events to service_role;
