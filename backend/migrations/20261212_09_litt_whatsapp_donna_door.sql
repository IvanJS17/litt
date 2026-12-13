-- Migration date: 2026-12-12
--
-- LiTT: Donna layer 6, slice C6-5, the WhatsApp group door (docs/whatsapp.md,
-- «Donna answers in the group»; docs/client-library.md).
--
-- client_whatsapp_door_events: the switch «Donna responde en este grupo» of a
-- retainer matter, as one insert-only row per change (who, when, on or off).
-- The switch is ON only when the matter's latest row says so; a matter with no
-- row is OFF. Nothing is updated in place, so the record of who turned it on
-- and off cannot be rewritten.
--
-- whatsapp_messages.donna_state: a message Donna handles at the group door
-- ('processing' while the door works, 'handled' once answered or handed to the
-- lawyer). The batch skips the petition step for it, so one message never
-- makes both a client answer and a W-3 request. Null for every other message.
--
-- whatsapp_donna_replies: the reply Donna is about to send to the group, kept
-- so a failed send is retried WITHOUT asking the model again. One row per
-- message of the group (unique), so a message gets at most one reply. The text
-- is cleared when the send ends.
--
-- client_assistant_events.sender_hash: the W-3 hash of the person who asked
-- (never the number), set only for the WhatsApp door.
--
-- Nobody reads these tables from the browser: row-level security is on with no
-- policy; the backend role (service_role) reads and writes.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

create table if not exists public.client_whatsapp_door_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  enabled boolean not null,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists client_whatsapp_door_events_seq_idx
  on public.client_whatsapp_door_events (seq);
create index if not exists client_whatsapp_door_events_matter_idx
  on public.client_whatsapp_door_events (matter_id, seq desc);

-- Insert-only (also against TRUNCATE); and the record belongs to a private retainer matter.
create or replace function public.client_whatsapp_door_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'client_whatsapp_door_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if new.matter_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'the WhatsApp door belongs to a private retainer matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_whatsapp_door_events_guard() from public, anon, authenticated;

drop trigger if exists client_whatsapp_door_events_guard_trigger on public.client_whatsapp_door_events;
create trigger client_whatsapp_door_events_guard_trigger
  before insert or update or delete on public.client_whatsapp_door_events
  for each row execute function public.client_whatsapp_door_events_guard();
drop trigger if exists client_whatsapp_door_events_no_truncate_trigger on public.client_whatsapp_door_events;
create trigger client_whatsapp_door_events_no_truncate_trigger
  before truncate on public.client_whatsapp_door_events
  for each statement execute function public.client_whatsapp_door_events_guard();

alter table public.client_whatsapp_door_events enable row level security;
revoke all on public.client_whatsapp_door_events from public, anon, authenticated;
grant select, insert on public.client_whatsapp_door_events to service_role;

-- The message Donna handles at the door.
alter table public.whatsapp_messages
  add column if not exists donna_state text;
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_donna_state_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_donna_state_check
  check (donna_state is null or donna_state in ('processing', 'handled'));

-- The reply to send, kept until the send ends.
create table if not exists public.whatsapp_donna_replies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  group_jid text not null check (char_length(group_jid) between 1 and 128),
  project_id uuid not null references public.projects(id) on delete cascade,
  wa_message_id text not null check (char_length(wa_message_id) between 1 and 128),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  reply_text text check (reply_text is null or char_length(reply_text) <= 2000),
  attempts integer not null default 0 check (attempts between 0 and 10),
  sent_wa_message_id text check (sent_wa_message_id is null or char_length(sent_wa_message_id) <= 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A reply waiting to be sent has its text; a finished one keeps none.
  constraint whatsapp_donna_replies_text_shape check (
    (status = 'pending' and reply_text is not null)
    or (status <> 'pending' and reply_text is null)
  ),
  constraint whatsapp_donna_replies_sent_shape check (
    (status = 'sent') = (sent_wa_message_id is not null)
  )
);
create unique index if not exists whatsapp_donna_replies_message_once
  on public.whatsapp_donna_replies (org_id, group_jid, wa_message_id);
create index if not exists whatsapp_donna_replies_sent_idx
  on public.whatsapp_donna_replies (org_id, group_jid, sent_wa_message_id)
  where sent_wa_message_id is not null;
create index if not exists whatsapp_donna_replies_pending_idx
  on public.whatsapp_donna_replies (created_at)
  where status = 'pending';

alter table public.whatsapp_donna_replies enable row level security;
revoke all on public.whatsapp_donna_replies from public, anon, authenticated;
grant select, insert, update on public.whatsapp_donna_replies to service_role;

-- Who asked, for the audit row of the WhatsApp door.
alter table public.client_assistant_events
  add column if not exists sender_hash text;
alter table public.client_assistant_events drop constraint if exists client_assistant_events_sender_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_sender_shape
  check (sender_hash is null or (door = 'whatsapp' and sender_hash ~ '^[0-9a-f]{32}$'));
