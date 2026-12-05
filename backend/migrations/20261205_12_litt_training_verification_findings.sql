-- Migration date: 2026-12-05
--
-- LiTT training, "Tu postura": the findings of a verification task. A pasante
-- sends LiTT to check documents (spelling, an RFC, cross-references); LiTT
-- closes its answer with a list of findings, and the pasante decides each one:
-- correct, not an error, or other (with an optional note). The lesson is to
-- verify, not to trust the AI. See docs/training.md, "Verification tasks".
--
-- * training_verification_findings: one row per finding the server could read
--   from the assistant's reply (at most 50 per turn), with the pupil's
--   decision. The finding text is computed from documents, so it is read only
--   after the reader's access to the work is judged again (security rule 2).
--   The mentor's own verdict columns are written by a later slice; they are
--   here so the table is created once. Learning data like training_turn_kinds:
--   it hangs from org_members with on delete cascade, has RLS on and no policy
--   or browser grant, so only the service role reads it, behind the same
--   visibility rule (the person and their current mentor).
-- * training_turn_kinds.findings_status: none (no findings), pending (a
--   verification turn whose answer is not read yet), parsed (the findings were
--   stored) or unparsed (the block could not be read). Nothing wrote `ready`.
--
-- Re-runnable: if not exists, drop-before-add constraints.

update public.training_turn_kinds set findings_status = 'parsed' where findings_status = 'ready';

alter table public.training_turn_kinds
  drop constraint if exists training_turn_kinds_findings_check;
alter table public.training_turn_kinds
  add constraint training_turn_kinds_findings_check check (
    findings_status in ('none', 'pending', 'parsed', 'unparsed')
    and (kind = 'verification' or findings_status = 'none')
  );

create table if not exists public.training_verification_findings (
  id uuid primary key default gen_random_uuid(),
  turn_kind_id uuid not null references public.training_turn_kinds(id) on delete cascade,
  org_id uuid not null,
  trainee_user_id uuid not null,
  -- The work the findings belong to (exactly one chat) and the assistant
  -- message they were read from.
  chat_id uuid references public.chats(id) on delete cascade,
  word_chat_id uuid references public.word_chats(id) on delete cascade,
  tabular_chat_id uuid references public.tabular_review_chats(id) on delete cascade,
  message_id uuid not null,
  ordinal smallint not null,
  location text not null default '',
  finding text not null,
  source text not null default '',
  -- The pupil's decision and the note they wrote with it.
  decision text,
  note text,
  decided_at timestamptz,
  -- The current mentor's verdict on a finding the pupil dismissed (a later slice).
  mentor_verdict text,
  mentor_by uuid references auth.users(id) on delete set null,
  mentor_at timestamptz,
  mentor_note text,
  created_at timestamptz not null default now(),
  constraint training_verification_findings_member_fkey foreign key (org_id, trainee_user_id)
    references public.org_members(org_id, user_id) on delete cascade,
  constraint training_verification_findings_one_chat check (
    num_nonnulls(chat_id, word_chat_id, tabular_chat_id) = 1
  ),
  constraint training_verification_findings_ordinal_check check (ordinal between 1 and 50),
  constraint training_verification_findings_text_check check (
    char_length(location) <= 200
    and char_length(finding) between 1 and 1000
    and char_length(source) <= 200
  ),
  constraint training_verification_findings_decision_check check (
    (decision is null) = (decided_at is null)
    and (decision is null or decision in ('correct', 'not_error', 'other'))
    and (note is null or (decision is not null and char_length(note) between 1 and 500))
  ),
  constraint training_verification_findings_mentor_check check (
    (mentor_verdict is null) = (mentor_at is null)
    and (mentor_verdict is null or (mentor_verdict in ('agree', 'disagree') and decision = 'not_error'))
    and (mentor_note is null or (mentor_verdict is not null and char_length(mentor_note) between 1 and 1000))
  )
);
create unique index if not exists training_verification_findings_ordinal_key
  on public.training_verification_findings(turn_kind_id, ordinal);
create index if not exists training_verification_findings_message_idx
  on public.training_verification_findings(message_id);
create index if not exists training_verification_findings_chat_idx
  on public.training_verification_findings(chat_id) where chat_id is not null;
create index if not exists training_verification_findings_word_chat_idx
  on public.training_verification_findings(word_chat_id) where word_chat_id is not null;
create index if not exists training_verification_findings_tabular_chat_idx
  on public.training_verification_findings(tabular_chat_id) where tabular_chat_id is not null;
create index if not exists training_verification_findings_trainee_idx
  on public.training_verification_findings(org_id, trainee_user_id);
alter table public.training_verification_findings enable row level security;
revoke all on public.training_verification_findings from anon, authenticated;
grant select, insert, update, delete on public.training_verification_findings to service_role;
