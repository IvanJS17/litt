-- Migration date: 2026-12-07
--
-- LiTT training, «Tu postura», «pistas sin turno» (docs/training.md, "Hints
-- without a turn"): a hint asked from inside the card is no chat turn. It is
-- still one rung of the 3-hint ladder, so it is written where the ladder
-- already reads its rungs: a turn note with mode 'hint' and the rung in
-- `step`.
--
-- * hint_text: the hint's text. Learning data like the rest of the note (same
--   table, same visibility: the pupil and their current mentor). Today only the
--   hint's own route writes it; no reader shows it yet.
-- * hint_after: names the ladder a rung belongs to (the note just before the
--   run of hints, or the nil uuid). With the unique index below the server
--   RESERVES a rung before calling the model, so concurrent asks cannot all take
--   the same one and the limit of three holds. Hint turns leave it null.
--
-- Re-runnable: add column if not exists, drop-before-add constraint.

alter table public.training_turn_notes
  add column if not exists hint_text text;
alter table public.training_turn_notes
  add column if not exists hint_after uuid;
alter table public.training_turn_notes
  drop constraint if exists training_turn_notes_hint_text_check;
alter table public.training_turn_notes
  add constraint training_turn_notes_hint_text_check check (
    hint_text is null or (mode = 'hint' and char_length(hint_text) between 1 and 4000)
  );

create unique index if not exists training_turn_notes_hint_rung
  on public.training_turn_notes(
    coalesce(chat_id, word_chat_id, tabular_chat_id), hint_after, step
  ) where hint_after is not null;
