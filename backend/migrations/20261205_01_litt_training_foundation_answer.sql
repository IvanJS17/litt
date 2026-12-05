-- Migration date: 2026-12-05
--
-- LiTT training: the question about a pasante's basis is answered in place.
-- Until now «Responder» carried the question to the composer and the answer
-- went out as a new turn. The answer now lives with the note it answers.
--
-- training_turn_notes:
--   foundation_answer       the pasante's answer to foundation_question, 10 to
--                           2000 characters; editable until the mentor marks
--                           the work reviewed (enforced by the route)
--   foundation_answered_at  when it was last saved
--
-- Learning data like the rest of the note: no grants change (service role
-- only), and it goes with the membership through the existing cascade.
-- Re-runnable.

alter table public.training_turn_notes
  add column if not exists foundation_answer text,
  add column if not exists foundation_answered_at timestamptz;

alter table public.training_turn_notes
  drop constraint if exists training_turn_notes_foundation_answer_check;
alter table public.training_turn_notes
  add constraint training_turn_notes_foundation_answer_check check (
    (foundation_answer is null) = (foundation_answered_at is null)
    and (foundation_answer is null or char_length(foundation_answer) between 10 and 2000)
  );
