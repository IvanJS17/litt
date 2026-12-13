-- Migration date: 2026-12-13
--
-- LiTT: Donna layer 6, slice C6-4b, the lawyer's answer to a «Consulta del cliente»
-- (docs/client-library.md, «The lawyer's answer»; docs/whatsapp.md, «The lawyer's answer to the group»).
--
-- client_answers: the lawyer's written answer to a question the client's assistant handed over (a request with origin
-- 'client_donna'). It is a DRAFT until a lawyer approves it; approving freezes it (text, hash, who, when): a frozen row can
-- never change and none is ever deleted, so a new answer is a new row. One open draft per request. A row approved with
-- `as_piece` is also a «para el cliente» piece of the library: the assistant may read and cite its (immutable) text.
--
-- client_answer_events: the insert-only record of what happened to an answer: draft saved, approved (who, text hash, whether it
-- was saved as a piece), sent (the WhatsApp message id), not sent (why), piece removed (who). One 'sent' and one 'piece_removed'
-- per answer at most.
--
-- matter_requests.client_wa_group_jid / client_wa_message_id: the WhatsApp group and the message of the client a question
-- came from (ids only, never a number), so an approved answer can be sent to that group quoting that message. Empty for any
-- other request.
--
-- whatsapp_donna_replies.answer_id: the outbox row of an approved answer (key 'answer:<id>'), sent by the WhatsApp worker
-- through the door's delivery path. `enqueue_client_answer_reply` takes the row under the same per-group lock as the door's
-- own replies, so an approved answer counts in the group's hourly bound (it protects the number) and is queued once.
--
-- Nobody reads these tables from the browser: row-level security is on with no policy; the backend role (service_role) reads
-- and writes, and the function runs with the caller's rights and a fixed search_path. No row is deleted automatically: how
-- long they are kept is an open decision (TD-008).
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

alter table public.matter_requests
  add column if not exists client_wa_group_jid text,
  add column if not exists client_wa_message_id text;

alter table public.matter_requests drop constraint if exists matter_requests_client_donna_shape;
alter table public.matter_requests
  add constraint matter_requests_client_donna_shape check (
    (
      origin is null and client_question is null and escalation_reason is null and urgent = false and client_sender_hash is null
      and client_wa_group_jid is null and client_wa_message_id is null
    )
    or (
      origin is not distinct from 'client_donna'
      and client_question is not null
      and char_length(btrim(client_question)) between 1 and 1500
      and escalation_reason is not null
      and escalation_reason in ('no_piece', 'excluded_topic', 'action', 'urgent', 'no_key', 'unavailable', 'cap_reached')
      and (client_sender_hash is null or client_sender_hash ~ '^[0-9a-f]{32}$')
      and (
        (client_wa_group_jid is null and client_wa_message_id is null)
        or (
          client_wa_group_jid is not null and client_wa_message_id is not null
          and char_length(client_wa_group_jid) between 1 and 128
          and char_length(client_wa_message_id) between 1 and 128
        )
      )
    )
  );

create table if not exists public.client_answers (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters(id) on delete restrict,
  request_id uuid not null,
  body text not null check (char_length(body) <= 1800 and char_length(btrim(body)) >= 1),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- Set together when a lawyer approves: the answer is then frozen.
  approved_by uuid,
  approved_at timestamptz,
  text_sha256 text,
  title text,
  as_piece boolean not null default false,
  constraint client_answers_request_fk foreign key (request_id, matter_id)
    references public.matter_requests(id, matter_id) on delete restrict,
  constraint client_answers_id_matter unique (id, matter_id),
  constraint client_answers_approval_shape check (
    (
      approved_at is null and approved_by is null and text_sha256 is null and title is null and as_piece = false
    )
    or (
      approved_at is not null and approved_by is not null
      and text_sha256 is not null and text_sha256 ~ '^[0-9a-f]{64}$'
      and title is not null and char_length(btrim(title)) between 1 and 200
    )
  )
);
-- One open draft per request; a new answer starts only after the last one was approved.
create unique index if not exists client_answers_one_draft_idx
  on public.client_answers (request_id) where approved_at is null;
create index if not exists client_answers_request_idx
  on public.client_answers (request_id, created_at desc);
create index if not exists client_answers_piece_idx
  on public.client_answers (matter_id, approved_at desc) where as_piece;

create table if not exists public.client_answer_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  matter_id uuid not null references public.matters(id) on delete restrict,
  request_id uuid not null,
  answer_id uuid not null,
  action text not null check (action in ('draft_saved', 'approved', 'sent', 'not_sent', 'piece_removed')),
  actor_user_id uuid,
  text_sha256 text check (text_sha256 is null or text_sha256 ~ '^[0-9a-f]{64}$'),
  as_piece boolean,
  reason text check (
    reason is null or reason in (
      'no_message', 'matter_not_open', 'switch_off', 'group_unassigned', 'sender_not_authorized', 'sender_unknown',
      'hourly_bound', 'send_failed', 'check_failed'
    )
  ),
  wa_message_id text check (wa_message_id is null or char_length(wa_message_id) between 1 and 128),
  created_at timestamptz not null default now(),
  constraint client_answer_events_answer_fk foreign key (answer_id, matter_id)
    references public.client_answers(id, matter_id) on delete restrict,
  constraint client_answer_events_shape check (
    (action = 'draft_saved' and actor_user_id is not null and text_sha256 is not null and as_piece is null and reason is null and wa_message_id is null)
    or (action = 'approved' and actor_user_id is not null and text_sha256 is not null and as_piece is not null and reason is null and wa_message_id is null)
    or (action = 'sent' and wa_message_id is not null and as_piece is null and reason is null and text_sha256 is null)
    or (action = 'not_sent' and reason is not null and as_piece is null and wa_message_id is null and text_sha256 is null)
    or (action = 'piece_removed' and actor_user_id is not null and as_piece is null and reason is null and wa_message_id is null and text_sha256 is null)
  )
);
create unique index if not exists client_answer_events_seq_idx
  on public.client_answer_events (seq);
create index if not exists client_answer_events_answer_idx
  on public.client_answer_events (answer_id, seq desc);
create index if not exists client_answer_events_matter_idx
  on public.client_answer_events (matter_id, seq desc);
-- An answer is sent once and its piece is removed once.
create unique index if not exists client_answer_events_sent_once_idx
  on public.client_answer_events (answer_id) where action = 'sent';
create unique index if not exists client_answer_events_removed_once_idx
  on public.client_answer_events (answer_id) where action = 'piece_removed';

-- An answer is a draft until it is approved; then it is frozen (no update, no delete, no truncate), and it belongs to a private
-- retainer matter. Approving states the hash of the very text, which the database checks.
create or replace function public.client_answers_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_answers is never truncated' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'client_answers is never deleted' using errcode = '55000';
  end if;
  if tg_op = 'INSERT' then
    if new.approved_at is not null then
      raise exception 'an answer starts as a draft' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.matters m
      where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
    ) then
      raise exception 'the client answers belong to a private retainer matter' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.approved_at is not null then
    raise exception 'an approved answer is frozen' using errcode = '55000';
  end if;
  if new.id <> old.id or new.matter_id <> old.matter_id or new.request_id <> old.request_id
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'only the text of a draft changes' using errcode = '55000';
  end if;
  if new.approved_at is not null
     and new.text_sha256 is distinct from encode(sha256(convert_to(new.body, 'UTF8')), 'hex') then
    raise exception 'the approval does not state the hash of the text' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_answers_guard() from public, anon, authenticated;

drop trigger if exists client_answers_guard_trigger on public.client_answers;
create trigger client_answers_guard_trigger
  before insert or update or delete on public.client_answers
  for each row execute function public.client_answers_guard();
drop trigger if exists client_answers_no_truncate_trigger on public.client_answers;
create trigger client_answers_no_truncate_trigger
  before truncate on public.client_answers
  for each statement execute function public.client_answers_guard();

-- Insert-only (also against TRUNCATE); and the record belongs to a private retainer matter.
create or replace function public.client_answer_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'client_answer_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'the client answers belong to a private retainer matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_answer_events_guard() from public, anon, authenticated;

drop trigger if exists client_answer_events_guard_trigger on public.client_answer_events;
create trigger client_answer_events_guard_trigger
  before insert or update or delete on public.client_answer_events
  for each row execute function public.client_answer_events_guard();
drop trigger if exists client_answer_events_no_truncate_trigger on public.client_answer_events;
create trigger client_answer_events_no_truncate_trigger
  before truncate on public.client_answer_events
  for each statement execute function public.client_answer_events_guard();

alter table public.client_answers enable row level security;
revoke all on public.client_answers from public, anon, authenticated;
grant select, insert, update on public.client_answers to service_role;

alter table public.client_answer_events enable row level security;
revoke all on public.client_answer_events from public, anon, authenticated;
grant select, insert on public.client_answer_events to service_role;

-- The outbox row of an approved answer.
alter table public.whatsapp_donna_replies
  add column if not exists answer_id uuid;
alter table public.whatsapp_donna_replies drop constraint if exists whatsapp_donna_replies_answer_fk;
alter table public.whatsapp_donna_replies
  add constraint whatsapp_donna_replies_answer_fk
  foreign key (answer_id) references public.client_answers(id) on delete restrict;
create unique index if not exists whatsapp_donna_replies_answer_once_idx
  on public.whatsapp_donna_replies (answer_id) where answer_id is not null;
-- What the worker looks for: answers waiting to be sent.
create index if not exists whatsapp_donna_replies_answer_waiting_idx
  on public.whatsapp_donna_replies (created_at) where answer_id is not null and status = 'reserved';

-- Queues an approved answer for its group, once. Returns 'exists' (it is already waiting or sent), 'bound' (the group's hourly
-- bound of replies is used: nothing was queued) or 'queued' (a new row, or a failed or released one made waiting again). The
-- hour is counted under the SAME per-group lock as `reserve_whatsapp_donna_reply`, with the same rule, so an approved answer
-- counts in the bound like any reply of the door; it never touches the assistant's monthly cap.
create or replace function public.enqueue_client_answer_reply(
  p_org_id uuid,
  p_group_jid text,
  p_project_id uuid,
  p_answer_id uuid,
  p_since timestamptz,
  p_limit integer,
  p_now timestamptz
)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_key text := 'answer:' || p_answer_id::text;
  v_status text;
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('whatsapp_donna_replies:' || p_org_id::text || ':' || p_group_jid, 0));
  select r.status into v_status
  from public.whatsapp_donna_replies r
  where r.org_id = p_org_id and r.group_jid = p_group_jid and r.wa_message_id = v_key;
  if v_status is not null and v_status in ('reserved', 'pending', 'sent') then
    return 'exists';
  end if;
  select count(*)::integer into v_count
  from public.whatsapp_donna_replies r
  where r.org_id = p_org_id and r.group_jid = p_group_jid and r.created_at >= p_since
    and r.status <> 'released' and r.wa_message_id <> v_key;
  if v_count >= p_limit then
    return 'bound';
  end if;
  if v_status is not null then
    update public.whatsapp_donna_replies
    set status = 'reserved', reply_text = null, attempts = 0, sent_wa_message_id = null, created_at = p_now, updated_at = p_now
    where org_id = p_org_id and group_jid = p_group_jid and wa_message_id = v_key;
  else
    insert into public.whatsapp_donna_replies (org_id, group_jid, project_id, wa_message_id, answer_id, status, reply_text, attempts, created_at, updated_at)
    values (p_org_id, p_group_jid, p_project_id, v_key, p_answer_id, 'reserved', null, 0, p_now, p_now);
  end if;
  return 'queued';
end;
$$;
revoke all on function public.enqueue_client_answer_reply(uuid, text, uuid, uuid, timestamptz, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_client_answer_reply(uuid, text, uuid, uuid, timestamptz, integer, timestamptz) to service_role;
