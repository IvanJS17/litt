-- Migration date: 2026-12-05
--
-- «Modelo de Donna» (docs/email-intake.md, docs/firm-models.md). Mail a direct
-- rule sends has no person behind it, so Donna reads it only with the firm's own
-- model and key. When the firm has set no Donna model, or has no key of its own
-- for it, the message goes back to «Por revisar» with one of two new reasons:
-- donna_model_missing, donna_key_missing. The model itself needs no column: it is
-- one more key of organizations.model_search_defaults (20261204_01), which keeps
-- its row-level security and grants.

alter table public.email_intake_messages
  drop constraint if exists email_intake_messages_failure_code_check;
alter table public.email_intake_messages
  add constraint email_intake_messages_failure_code_check
  check (failure_code in ('matter_unavailable', 'access_denied', 'source_unavailable', 'too_large', 'unreadable', 'storage_full', 'parser_busy', 'queue_failed', 'donna_model_missing', 'donna_key_missing', 'other'));
