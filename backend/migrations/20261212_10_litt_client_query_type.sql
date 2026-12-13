-- Migration date: 2026-12-12
--
-- LiTT: Donna layer 6, slice C6-5 reserves of C6-4 (docs/client-library.md, "Escalation").
--
-- matter_request_types: a new default type, seed key 'client_query' («Consulta del
-- cliente»), the type a question the client's assistant hands to the lawyer is filed
-- under. The seed check allows it, and every firm that already has a catalog gets it
-- once (a firm with no types gets it with the others on its first read; a firm that
-- archived or renamed it keeps what it did: the unique index on firm and seed key
-- means nothing is added twice).
--
-- matter_requests.client_sender_hash: for a question of the client, the W-3 hash of the
-- person who asked (never their number). The request's detail shows «Pregunta de: ••••
-- 1234» by finding that hash in the matter's authorized people. A request of any other
-- origin has none.
--
-- Re-runnable: constraints are dropped before they are added; columns and rows use if
-- not exists / on conflict do nothing; no function, grant or policy changes.

alter table public.matter_request_types drop constraint if exists matter_request_types_seed_key_check;
alter table public.matter_request_types
  add constraint matter_request_types_seed_key_check check (
    seed_key is null or seed_key in (
      'contracts_clients', 'contracts_suppliers', 'intellectual_property',
      'shareholder_meetings', 'corporate_books', 'client_query', 'other'
    )
  );

insert into public.matter_request_types (organization_id, seed_key, sort_order)
select t.organization_id, 'client_query', coalesce(max(t.sort_order), 0) + 10
from public.matter_request_types t
group by t.organization_id
on conflict do nothing;

alter table public.matter_requests
  add column if not exists client_sender_hash text;

alter table public.matter_requests drop constraint if exists matter_requests_client_donna_shape;
alter table public.matter_requests
  add constraint matter_requests_client_donna_shape check (
    (origin is null and client_question is null and escalation_reason is null and urgent = false and client_sender_hash is null)
    or (
      origin is not distinct from 'client_donna'
      and client_question is not null
      and char_length(btrim(client_question)) between 1 and 1500
      and escalation_reason is not null
      and escalation_reason in ('no_piece', 'excluded_topic', 'action', 'urgent', 'no_key', 'unavailable')
      and (client_sender_hash is null or client_sender_hash ~ '^[0-9a-f]{32}$')
    )
  );
