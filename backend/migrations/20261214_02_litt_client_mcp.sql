-- Migration date: 2026-12-14
--
-- LiTT: Donna layer 7, slice C7-6 (docs/client-accounts.md, docs/mcp-server.md). The client's own Claude or ChatGPT connects to
-- LiTT at `/client-mcp`: the SAME authorization server as the lawyers' `/mcp`, a different resource and a different holder.
--
-- mcp_grants: the holder of a connection is a firm user (`user_id`, as before) OR a client account (`client_account_id`), never both
--   and never neither (mcp_grants_holder_check). A grant of the client's resource (`.../client-mcp`) belongs to an account and a grant of
--   `/mcp` to a user (mcp_grants_resource_holder), so the two kinds cannot be mixed. Codes and tokens keep pointing at mcp_grants.
-- mcp_oauth_audit, mcp_tool_calls (insert-only, unchanged guards): the client account a row is about (no foreign key, like user_id: the
--   record outlives the account's rows).
-- client_assistant_events / client_assistant_reservations: the `mcp` door, a fourth door of the same assistant core. It names the client
--   account like the portal does, may name its send (the day's key of a question) and counts in the same monthly cap of the matter.
--
-- Re-runnable: if not exists, drop-before-create.

alter table public.mcp_grants alter column user_id drop not null;

alter table public.mcp_grants
  add column if not exists client_account_id uuid references public.client_accounts(id) on delete cascade;

alter table public.mcp_grants drop constraint if exists mcp_grants_holder_check;
alter table public.mcp_grants
  add constraint mcp_grants_holder_check check ((user_id is null) <> (client_account_id is null));

alter table public.mcp_grants drop constraint if exists mcp_grants_resource_holder;
alter table public.mcp_grants
  add constraint mcp_grants_resource_holder check ((client_account_id is not null) = (resource like '%/client-mcp'));

create index if not exists mcp_grants_client_account
  on public.mcp_grants (client_account_id, created_at desc) where client_account_id is not null;

alter table public.mcp_oauth_audit add column if not exists client_account_id uuid;
alter table public.mcp_tool_calls add column if not exists client_account_id uuid;
create index if not exists mcp_tool_calls_client_account
  on public.mcp_tool_calls (client_account_id, created_at desc) where client_account_id is not null;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_door_check;
alter table public.client_assistant_events
  add constraint client_assistant_events_door_check check (door in ('prueba', 'whatsapp', 'portal', 'mcp'));

alter table public.client_assistant_events drop constraint if exists client_assistant_events_account_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_account_shape check ((door in ('portal', 'mcp')) = (client_account_id is not null));

alter table public.client_assistant_events drop constraint if exists client_assistant_events_request_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_request_shape check (request_id is null or (result = 'escalated' and door in ('whatsapp', 'portal', 'mcp')));

alter table public.client_assistant_events drop constraint if exists client_assistant_events_message_shape;
alter table public.client_assistant_events
  add constraint client_assistant_events_message_shape check (client_message_id is null or door in ('portal', 'mcp'));

alter table public.client_assistant_reservations drop constraint if exists client_assistant_reservations_door_check;
alter table public.client_assistant_reservations
  add constraint client_assistant_reservations_door_check check (door in ('whatsapp', 'portal', 'mcp'));
