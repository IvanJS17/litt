-- Migration date: 2026-12-07
--
-- LiTT training, «Tu postura», «pistas sin turno» (docs/training.md, "Hints
-- without a turn"): a hint asked from inside the card is no chat turn. It is
-- still one rung of the 3-hint ladder, so it is written where the ladder
-- already reads its rungs: a turn note with mode 'hint' and the rung in
-- `step`. This column holds the hint's text, so the pupil's card can show it
-- again and the mentor reads what was given. It is learning data like the rest
-- of the note (same table, same visibility); only a hint note carries it.
--
-- Re-runnable: add column if not exists, drop-before-add constraint.

alter table public.training_turn_notes
  add column if not exists hint_text text;
alter table public.training_turn_notes
  drop constraint if exists training_turn_notes_hint_text_check;
alter table public.training_turn_notes
  add constraint training_turn_notes_hint_text_check check (
    hint_text is null or (mode = 'hint' and char_length(hint_text) between 1 and 4000)
  );
