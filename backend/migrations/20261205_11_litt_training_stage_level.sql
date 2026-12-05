-- Migration date: 2026-12-05
--
-- LiTT training, "Tu postura": a pasante's level in a practice area, 1 or 2.
-- At level 1 every criterion question owes the pasante's own approach; at
-- level 2 only the first criterion question of a chat does. The current mentor
-- sets it per practice area, like the stage.
--
-- The level lives on the stage row and has its own date and author:
-- changing it must NOT touch training_stages.updated_at / updated_by. The
-- promotion by evidence counts what a pupil did "since the stage last
-- changed", and a level change is not a stage change.
--
-- A new row starts at level 1. The application puts it back to 1 when the
-- stage changes. level_updated_at is null until the level is first changed.
--
-- Re-runnable: add column if not exists, drop-before-add constraint.

alter table public.training_stages
  add column if not exists level smallint not null default 1,
  add column if not exists level_updated_at timestamptz,
  add column if not exists level_updated_by uuid references auth.users(id) on delete set null;

alter table public.training_stages
  drop constraint if exists training_stages_level_check;
alter table public.training_stages
  add constraint training_stages_level_check check (level in (1, 2));
