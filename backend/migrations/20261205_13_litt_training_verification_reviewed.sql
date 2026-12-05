-- Migration date: 2026-12-05
--
-- LiTT training, "Tu postura", the mentor's side: marking a verification work
-- as reviewed. A work with verification turns may have no turn notes, so it
-- has no two-minute review to carry the mentor's "reviewed" mark
-- (training_work_reviews.reviewed_at needs a generated review). The mark lives
-- on the verification turn instead: the mentor marks every verification turn of
-- the work, and a later turn is unmarked until they mark it again.
--
-- * training_turn_kinds.mentor_reviewed_at / mentor_reviewed_by: when and which
--   current mentor marked the turn reviewed. Learning data like the rest of
--   the table (RLS on, service role only, behind training_can_read_learning).
--   Only a verification turn can be marked.
--
-- Re-runnable: if not exists, drop-before-add constraints.

alter table public.training_turn_kinds
  add column if not exists mentor_reviewed_at timestamptz,
  add column if not exists mentor_reviewed_by uuid references auth.users(id) on delete set null;

alter table public.training_turn_kinds
  drop constraint if exists training_turn_kinds_reviewed_check;
alter table public.training_turn_kinds
  add constraint training_turn_kinds_reviewed_check check (
    (mentor_reviewed_at is null and mentor_reviewed_by is null)
    or (mentor_reviewed_at is not null and kind = 'verification')
  );
