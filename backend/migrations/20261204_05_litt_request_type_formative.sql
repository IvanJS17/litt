-- Migration date: 2026-12-04
--
-- Donna, layer 3, slice 5: the firm marks which request types are good for
-- training people. Only a marked type can be offered as a training route
-- (a routine, not urgent request for a pupil, with their mentor on the
-- matter); an unmarked type never is. Donna only suggests.
--
-- One flag on the firm's catalog, off by default, changed by a firm owner or
-- admin through the catalog's own route (which records an audit row). It
-- holds no text and no person.
--
-- Re-runnable: the column uses if not exists.

alter table public.matter_request_types
  add column if not exists formative boolean not null default false;
