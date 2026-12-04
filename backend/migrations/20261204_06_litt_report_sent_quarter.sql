-- Migration date: 2026-12-04
--
-- Donna, layer 4, slice 1: the retainer report can cover a calendar quarter,
-- and the lawyer can record that a quarterly report was sent (docs/retainer-report.md).
--
-- The sent record gains the kind of period it was. A rolling report still
-- covers exactly 30, 60 or 90 days; a quarterly one covers a calendar quarter
-- (up to 92 days, or fewer when the quarter was still in progress). The
-- existing rule that the period's length equals its dates stays. The record
-- stays insert-only; no column holds hours, an estimate or the report itself.
--
-- Re-runnable: the column uses if not exists, constraints are dropped before
-- they are created.

alter table public.matter_report_sent_events
  add column if not exists period_kind text not null default 'days';

alter table public.matter_report_sent_events
  drop constraint if exists matter_report_sent_events_period_days_check;
alter table public.matter_report_sent_events
  drop constraint if exists matter_report_sent_events_kind_check;
alter table public.matter_report_sent_events
  add constraint matter_report_sent_events_kind_check check (
    (period_kind = 'days' and period_days in (30, 60, 90))
    or (period_kind = 'quarter' and period_days between 1 and 92)
  );
