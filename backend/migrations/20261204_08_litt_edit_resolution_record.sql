-- Migration date: 2026-12-04
--
-- Accepting or rejecting a tracked change records who did it and from where.
-- Until now the decision only changed the change's status; nothing said which
-- person decided or whether it was the web, Word or a connected application.
--
-- document_edits (changes LiTT proposed in a stored document):
--   resolved_by          the person who decided (kept as a null id if the
--                        account is later erased, like the other audit trails)
--   resolved_via         'web', 'word' or 'mcp'
--   resolved_version_id  the version the decision produced; the version that
--                        carried the change is left as it was
-- word_document_edits (changes decided inside Word): the same two columns.
--
-- Columns only: no text, no grants change. Re-runnable.

alter table public.document_edits
  add column if not exists resolved_by uuid references auth.users(id) on delete set null,
  add column if not exists resolved_via text,
  add column if not exists resolved_version_id uuid references public.document_versions(id) on delete set null;

alter table public.document_edits
  drop constraint if exists document_edits_resolved_via_check;
alter table public.document_edits
  add constraint document_edits_resolved_via_check
  check (resolved_via is null or resolved_via in ('web', 'word', 'mcp'));

alter table public.word_document_edits
  add column if not exists resolved_by uuid references auth.users(id) on delete set null,
  add column if not exists resolved_via text;

alter table public.word_document_edits
  drop constraint if exists word_document_edits_resolved_via_check;
alter table public.word_document_edits
  add constraint word_document_edits_resolved_via_check
  check (resolved_via is null or resolved_via in ('web', 'word', 'mcp'));
