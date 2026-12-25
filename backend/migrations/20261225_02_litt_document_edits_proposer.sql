-- Migration date: 2026-12-25
-- A tracked change keeps the connection that proposed it, so that connection
-- can withdraw it while nobody has decided it. Re-runnable.
--
--   origin_grant_id  the connected application's grant that proposed the change
--                    with edit_document; null for every other writer and for
--                    changes proposed before this. When the grant row is
--                    deleted it becomes null and the change stays.
--   resolved_via     also 'mcp_withdrawal': the connection took back its own
--                    proposal, with no confirmation from the person

alter table public.document_edits
  add column if not exists origin_grant_id uuid references public.mcp_grants(id) on delete set null;

alter table public.document_edits
  drop constraint if exists document_edits_resolved_via_check;
alter table public.document_edits
  add constraint document_edits_resolved_via_check
  check (resolved_via is null or resolved_via in ('web', 'word', 'mcp', 'mcp_withdrawal'));
