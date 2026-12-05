-- Migration date: 2026-12-05
--
-- LiTT training, «Tu postura», the mentor's level suggestion: «Ahora no».
-- When LiTT suggests moving a pasante from level 1 to level 2 in a practice
-- area and the mentor answers «Ahora no», the suggestion stays hidden until 5
-- new attempts arrive after that moment.
--
-- * training_stages.level_suggestion_snoozed_at: when the mentor snoozed the
--   suggestion for that stage row. Null: not snoozed. Like the level, it is
--   not the stage: it never touches updated_at / updated_by, which the
--   promotion by evidence counts from. The application clears it when the
--   stage or the level changes.
--
-- Re-runnable: add column if not exists.

alter table public.training_stages
  add column if not exists level_suggestion_snoozed_at timestamptz;
