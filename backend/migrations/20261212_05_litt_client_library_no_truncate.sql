-- Migration date: 2026-12-12
--
-- LiTT: the two insert-only records of the client library also refuse TRUNCATE.
-- client_library_events (20261212_02) and client_authorized_events (20261212_04)
-- refuse UPDATE and DELETE row by row; TRUNCATE is a statement of its own that
-- a row trigger never sees. The same guard function now also runs before a
-- TRUNCATE, once per statement: its first test (tg_op <> 'INSERT') refuses it
-- with the same message as an update or a delete.
--
-- Re-runnable: drop-before-create.

drop trigger if exists client_library_events_no_truncate_trigger on public.client_library_events;
create trigger client_library_events_no_truncate_trigger
  before truncate on public.client_library_events
  for each statement execute function public.client_library_events_guard();

drop trigger if exists client_authorized_events_no_truncate_trigger on public.client_authorized_events;
create trigger client_authorized_events_no_truncate_trigger
  before truncate on public.client_authorized_events
  for each statement execute function public.client_authorized_events_guard();
