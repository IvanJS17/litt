-- Migration date: 2026-12-22
-- LiTT: a document summary counts against the member's monthly limit on jobs
-- that run with the firm's key (20261201_01_litt_firm_key_member_limit.sql).
--
-- The «Resumen» tab (20261222_01_litt_document_summaries.sql) spends the firm's
-- key like the other four kinds of job, so its reservation kind joins the
-- allowed values of firm_key_job_reservations.kind. Nothing else changes: the
-- table stays insert-only and the existing rows keep their kind. Re-runnable:
-- the constraint is dropped if present and added again.

alter table public.firm_key_job_reservations
  drop constraint if exists firm_key_job_reservations_kind_check;
alter table public.firm_key_job_reservations
  add constraint firm_key_job_reservations_kind_check
  check (kind in ('chat', 'workflow', 'playbook_review', 'tabular_run', 'document_summary'));
