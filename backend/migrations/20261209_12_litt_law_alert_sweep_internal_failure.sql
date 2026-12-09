-- Migration date: 2026-12-09
--
-- «Cambios de ley»: a sweep that stopped on an error LiTT did not expect leaves
-- a failed row too (failure_code 'internal'), so an iguala reads «sin revisar»
-- and never keeps showing the last good review. The list of codes grows by one;
-- the table stays insert-only.
--
-- Re-runnable: the constraint is dropped before it is created.

alter table public.law_alert_sweeps drop constraint if exists law_alert_sweeps_failure_code_check;
alter table public.law_alert_sweeps
  add constraint law_alert_sweeps_failure_code_check check (
    failure_code is null
    or failure_code in (
      'no_connection', 'revoked', 'quota', 'service_down', 'invalid_response', 'switch_off', 'not_allowed',
      'too_many_notices', 'not_recorded', 'internal'
    )
  );
