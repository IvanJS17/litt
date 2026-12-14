-- Migration date: 2026-12-13
--
-- LiTT: Donna layer 7, slice C7-5 (docs/client-accounts.md, docs/client-library.md, «Conversaciones con Donna»). The client's own
-- portal becomes a third door of the SAME assistant core: `portal`, next to the lawyer's test (`prueba`) and WhatsApp (`whatsapp`).
--
-- client_assistant_events (insert-only, unchanged guards):
--   door            also accepts 'portal'.
--   client_account_id  the client ACCOUNT that asked (never an email: the address stays in client_accounts). Required when the door is
--                   'portal' and null on every other door (client_assistant_events_account_shape). It names the matter's own account
--                   (foreign key on the pair, so an event cannot name an account of another matter) and indexes the person's own history.
--   request_shape   an escalation of the portal door may name its request, like WhatsApp's. A portal question handed over because the
--                   person who invited the client can no longer reach the matter has no request (reason 'unavailable', request_id null).
-- client_assistant_reservations: the portal door takes its place in the same monthly cap of the matter as WhatsApp.
--
-- Re-runnable: if not exists, drop-before-create.

alter table public.client_assistant_events drop constraint if exists client_assistant_events_door_check;
alter table public.client_assistant_events
  add constraint client_assistant_events_door_check check (door in ('prueba', 'whatsapp', 'portal'));

alter table public.client_assistant_events
  add column if not exists client_account_id uuid;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_account_fk;
alter table public.client_assistant_events
  add constraint client_assistant_events_account_fk
  foreign key (client_account_id, matter_id) references public.client_accounts(id, matter_id) on delete restrict;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_account_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_account_shape check ((door = 'portal') = (client_account_id is not null));

alter table public.client_assistant_events drop constraint if exists client_assistant_events_request_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_request_shape check (request_id is null or (result = 'escalated' and door in ('whatsapp', 'portal')));

-- A person's own history: their account's questions, newest first.
create index if not exists client_assistant_events_account_idx
  on public.client_assistant_events (client_account_id, seq desc) where client_account_id is not null;

alter table public.client_assistant_reservations drop constraint if exists client_assistant_reservations_door_check;
alter table public.client_assistant_reservations
  add constraint client_assistant_reservations_door_check check (door in ('whatsapp', 'portal'));
