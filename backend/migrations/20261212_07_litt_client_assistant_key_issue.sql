-- Migration date: 2026-12-12
--
-- LiTT: client_assistant_events keeps which firm setting was missing when the
-- question was handed to the lawyer because Donna's model or key was not ready
-- (docs/client-library.md, "Probar como cliente"). Nobody could tell it from the
-- record before. The table stays insert-only (its triggers are unchanged) and
-- still holds no text of the question.
--
-- Re-runnable: the column uses if not exists; the constraint is dropped before
-- it is added.

alter table public.client_assistant_events
  add column if not exists key_issue text;

alter table public.client_assistant_events drop constraint if exists client_assistant_events_key_issue_check;
alter table public.client_assistant_events
  add constraint client_assistant_events_key_issue_check check (
    key_issue is null or (reason is not distinct from 'no_key' and key_issue in ('donna_model_missing', 'donna_key_missing'))
  );
