-- Migration date: 2026-12-05
--
-- LiTT training, "Tu postura": a pasante's message is either a criterion
-- question (it owes their own approach first) or a verification task
-- (mechanical checking, owes none). See docs/training.md, "Verification tasks".
--
-- * training_turn_kinds: one row per pasante turn in a chat the server keeps,
--   whether or not it carries an approach: the kind used, what the fixed rules
--   proposed, and whether the approach was owed and given. `signals` holds
--   words of the fixed lists and counts only, never text of the message. It is
--   learning data like training_turn_notes: it hangs from org_members with on
--   delete cascade, has RLS on and no policy or browser grant, so only the
--   service role reads it, behind the same visibility rule (the person and
--   their current mentor).
-- * training_pupils.verification_allowed: the current mentor may remove the
--   option of marking a message as a verification task. On by default.
--
-- Re-runnable: if not exists, drop-before-add constraints.

create table if not exists public.training_turn_kinds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  trainee_user_id uuid not null,
  chat_id uuid references public.chats(id) on delete cascade,
  word_chat_id uuid references public.word_chats(id) on delete cascade,
  tabular_chat_id uuid references public.tabular_review_chats(id) on delete cascade,
  message_id uuid not null,
  -- What was used and what the server proposed.
  kind text not null,
  proposed_kind text not null,
  proposed_via text not null,
  -- The scope that marked the turn as verification, when one did (a later card
  -- adds the table and its foreign key).
  scope_id uuid,
  signals jsonb not null default '{}'::jsonb,
  -- The pasante's level in the practice area at the time of the turn.
  level smallint not null default 1,
  attempt_owed boolean not null,
  attempt_given boolean not null,
  findings_status text not null default 'none',
  created_at timestamptz not null default now(),
  constraint training_turn_kinds_member_fkey foreign key (org_id, trainee_user_id)
    references public.org_members(org_id, user_id) on delete cascade,
  constraint training_turn_kinds_one_chat check (
    num_nonnulls(chat_id, word_chat_id, tabular_chat_id) = 1
  ),
  constraint training_turn_kinds_kind_check check (
    kind in ('criterion', 'verification')
    and proposed_kind in ('criterion', 'verification')
    and proposed_via in ('rules', 'scope')
  ),
  constraint training_turn_kinds_level_check check (level in (1, 2)),
  constraint training_turn_kinds_findings_check check (
    findings_status in ('none', 'pending', 'ready', 'unparsed')
    and (kind = 'verification' or findings_status = 'none')
  ),
  -- A verification task owes no approach and reads none.
  constraint training_turn_kinds_attempt_check check (
    kind = 'criterion' or (not attempt_owed and not attempt_given)
  ),
  constraint training_turn_kinds_signals_check check (
    jsonb_typeof(signals) = 'object' and octet_length(signals::text) <= 2000
  )
);
create unique index if not exists training_turn_kinds_message_key
  on public.training_turn_kinds(message_id);
create index if not exists training_turn_kinds_chat_idx
  on public.training_turn_kinds(chat_id) where chat_id is not null;
create index if not exists training_turn_kinds_word_chat_idx
  on public.training_turn_kinds(word_chat_id) where word_chat_id is not null;
create index if not exists training_turn_kinds_tabular_chat_idx
  on public.training_turn_kinds(tabular_chat_id) where tabular_chat_id is not null;
create index if not exists training_turn_kinds_trainee_idx
  on public.training_turn_kinds(org_id, trainee_user_id);
alter table public.training_turn_kinds enable row level security;
revoke all on public.training_turn_kinds from anon, authenticated;
grant select, insert, update, delete on public.training_turn_kinds to service_role;

alter table public.training_pupils
  add column if not exists verification_allowed boolean not null default true;
