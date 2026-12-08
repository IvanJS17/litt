-- Migration date: 2026-12-08
--
-- WhatsApp: a group is assigned to a matter, and for a person a matter is a PROJECT.
--
-- 20261208_10 tied the assignment to public.matters, but a matters row exists only for the few
-- projects bound to a private team (a retainer, a succession); every ordinary project has none, so
-- nothing could be assigned. The assignment is now the project: project_id is the one matter the
-- group goes to (null = ignored). matter_id stays, optional: it is filled only when that project
-- has a matters row. Deleting the project unassigns the group.
--
-- Re-runnable: column and index use if not exists; the backfill touches only unfilled rows.

alter table public.whatsapp_groups
  add column if not exists project_id uuid references public.projects(id) on delete set null;

-- A group assigned under the earlier rule keeps its matter: take the project from it.
update public.whatsapp_groups g
   set project_id = m.project_id
  from public.matters m
 where g.matter_id = m.id
   and g.project_id is null
   and m.project_id is not null;

create index if not exists whatsapp_groups_project_idx
  on public.whatsapp_groups (project_id) where project_id is not null;
