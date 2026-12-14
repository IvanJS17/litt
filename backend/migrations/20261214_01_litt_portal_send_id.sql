-- Migration date: 2026-12-14
--
-- LiTT: Donna layer 7, slice C7-5b (docs/client-accounts.md). A send of the client's portal is named by the browser's own
-- `client_message_id`; until now only the request it made was idempotent. The record of the question keeps that id, scoped to the
-- account, so a send repeated after it was answered finds the same record and is given the same text and pieces, with no second
-- call to the model and no second place of the cap.
--
-- client_assistant_events (insert-only, unchanged guards):
--   client_message_id  the browser's message id (a UUID) of a portal send; null on every other door and on rows written before this.
--                      One record per account and message id (unique partial index): two sends racing each other cannot both record.
--
-- Re-runnable: if not exists, drop-before-create.

alter table public.client_assistant_events
  add column if not exists client_message_id uuid;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_message_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_message_shape check (client_message_id is null or door = 'portal');

create unique index if not exists client_assistant_events_send_once
  on public.client_assistant_events (client_account_id, client_message_id) where client_message_id is not null;
