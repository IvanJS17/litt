-- Migration date: 2026-12-05
--
-- LiTT training, "Tu postura": «te faltó» and «qué hacer». The contrast that
-- already compares a pasante's approach with the answer now also returns, in
-- the same model call, one short sentence for what the approach lacked and one
-- for what to do next, shown in the result strip under the answer.
--
-- training_turn_notes:
--   missing    what the approach lacked, 1 to 160 characters; null on older
--              notes and when the model gave none
--   next_step  what to do next, 1 to 160 characters; same
--
-- Computed from the matter's documents like the contrast itself: read only
-- while the reader can open the matter (security rule 2). Learning data like
-- the rest of the note: no grants change (service role only), and it goes with
-- the membership through the existing cascade. Re-runnable.

alter table public.training_turn_notes
  add column if not exists missing text,
  add column if not exists next_step text;

alter table public.training_turn_notes
  drop constraint if exists training_turn_notes_steps_check;
alter table public.training_turn_notes
  add constraint training_turn_notes_steps_check check (
    (missing is null or char_length(missing) between 1 and 160)
    and (next_step is null or char_length(next_step) between 1 and 160)
  );
