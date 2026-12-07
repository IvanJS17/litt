-- Migration date: 2026-12-07
--
-- LiTT training, «Tu postura», D3-C: a mentor, owner or admin marks a matter
-- (or a type of request) as «revisión» (docs/training.md, "Review marks").
-- In a marked matter, a pasante's turn is a review task by default: no
-- position is asked, and the pasante confirms or discards what LiTT finds.
-- The pasante can still switch it with one click; the mentor can still remove
-- the option per pupil (training_pupils.verification_allowed).
--
-- training_review_marks: one row per mark, kept after it is removed
-- (removed_at / removed_by) so that training_turn_kinds.scope_id keeps
-- pointing at what decided a turn. Only one live mark per matter or type.
-- It holds no text and no person's learning data. RLS on, no policy, no
-- browser grant: only the service role reads it. Every change is also an
-- insert-only audit row (training.review_mark_set / _removed).
--
-- Re-runnable: if not exists, drop-before-add constraints.

create table if not exists public.training_review_marks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  scope text not null,
  project_id uuid references public.projects(id) on delete cascade,
  request_type_id uuid references public.matter_request_types(id) on delete cascade,
  marked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references auth.users(id) on delete set null,
  constraint training_review_marks_scope_check check (
    (scope = 'project' and project_id is not null and request_type_id is null)
    or (scope = 'request_type' and request_type_id is not null and project_id is null)
  )
);
create unique index if not exists training_review_marks_project_live
  on public.training_review_marks(project_id)
  where removed_at is null and project_id is not null;
create unique index if not exists training_review_marks_type_live
  on public.training_review_marks(request_type_id)
  where removed_at is null and request_type_id is not null;
create index if not exists training_review_marks_org_idx
  on public.training_review_marks(org_id) where removed_at is null;

alter table public.training_review_marks enable row level security;
revoke all on public.training_review_marks from anon, authenticated;
grant select, insert, update on public.training_review_marks to service_role;
