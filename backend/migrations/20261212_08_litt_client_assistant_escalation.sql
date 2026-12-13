-- Migration date: 2026-12-12
--
-- LiTT: Donna layer 6, slice C6-4 (docs/client-library.md, "Escalation").
--
-- matter_requests: a question the client's assistant hands to the lawyer is
-- one request of the retainer like any other (it counts toward the cap and
-- the report). Four new columns say where it came from and carry what the
-- lawyer must read: origin ('client_donna'), the question, the plain reason
-- it was handed over, and whether it looked urgent. A request of any other
-- origin has all of them empty. The question is internal content: it is read
-- by the matter's members through the request, never by the client's assistant.
--
-- client_assistant_events (still insert-only; its triggers are unchanged):
-- request_id keeps the request an escalation of the client's own door created
-- (or the one a retried message had already created). The foreign key
-- restricts: requests are never deleted.
--
-- Re-runnable: columns use if not exists; constraints are dropped before they
-- are added; no function, grant or policy changes.

alter table public.matter_requests
  add column if not exists origin text,
  add column if not exists urgent boolean not null default false,
  add column if not exists client_question text,
  add column if not exists escalation_reason text;

alter table public.matter_requests drop constraint if exists matter_requests_client_donna_shape;
alter table public.matter_requests
  add constraint matter_requests_client_donna_shape check (
    (origin is null and client_question is null and escalation_reason is null and urgent = false)
    or (
      origin is not distinct from 'client_donna'
      and client_question is not null
      and char_length(btrim(client_question)) between 1 and 1500
      and escalation_reason is not null
      and escalation_reason in ('no_piece', 'excluded_topic', 'action', 'urgent', 'no_key', 'unavailable')
    )
  );

alter table public.client_assistant_events
  add column if not exists request_id uuid;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_request_fk;
alter table public.client_assistant_events
  add constraint client_assistant_events_request_fk
  foreign key (request_id, matter_id) references public.matter_requests(id, matter_id) on delete restrict;
alter table public.client_assistant_events drop constraint if exists client_assistant_events_request_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_request_shape check (request_id is null or (result = 'escalated' and door = 'whatsapp'));
create index if not exists client_assistant_events_request_idx
  on public.client_assistant_events (request_id) where request_id is not null;
