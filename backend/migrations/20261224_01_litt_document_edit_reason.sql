-- Migration date: 2026-12-24
--
-- The reason given for each tracked change is kept with the change, so a later
-- reader of the pending changes can say why each one was proposed. It was only
-- carried in the stored chat event before. Older rows stay null. Re-runnable.

alter table public.document_edits
  add column if not exists reason text;

alter table public.document_edits
  drop constraint if exists document_edits_reason_length_check;
alter table public.document_edits
  add constraint document_edits_reason_length_check
  check (reason is null or char_length(reason) <= 2000);
