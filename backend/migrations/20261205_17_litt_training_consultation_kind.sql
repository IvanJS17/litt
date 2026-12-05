-- Migration date: 2026-12-05
--
-- LiTT training, tabular review: a pasante's question about the table of a
-- review is a CONSULTATION unless it asks for judgment (docs/training.md,
-- "Tabular review"). A consultation owes no approach and asks LiTT for no
-- findings, so it is a third kind next to criterion and verification, and the
-- supervision of verification work (kind = 'verification') does not count it.
--
-- training_turn_kinds: `kind` and `proposed_kind` may also be 'consultation'.
-- The other checks already fit it: the attempt check lets only a criterion
-- turn owe or read an approach, and the findings check lets only a
-- verification carry findings. No grant, policy or column changes. Re-runnable.

alter table public.training_turn_kinds
  drop constraint if exists training_turn_kinds_kind_check;
alter table public.training_turn_kinds
  add constraint training_turn_kinds_kind_check check (
    kind in ('criterion', 'verification', 'consultation')
    and proposed_kind in ('criterion', 'verification', 'consultation')
    and proposed_via in ('rules', 'scope')
  );
