-- Migration date: 2026-12-04
--
-- Organize a matter's files from the chat and from a connected application
-- (design: "work from Claude as in LiTT", slices S2 and S3).
--
-- project_subfolders.system_kind: 'unclassified' marks the one folder of a matter
--   where a new upload lands when nobody chose a folder ("Por clasificar").
--   One per matter (unique index), so two uploads at once cannot make two.
--   Folders that already exist stay as they are (null).
-- projects.index_document_id / index_tree_hash: the matter's index document (a
--   Markdown file at the top level, written by LiTT without any model) and the
--   hash of the tree it was last written for, so it is rewritten only when the
--   tree changed.
-- matter_organization_ledger: one insert-only row for each batch of changes the
--   chat or a connected application applied (a confirmed plan, a direct move or
--   rename, or an undo): what each item was before and after, and who. It holds
--   ids, folder names and file names; never the text of a document. Undo reads
--   it; a row is never changed. Nothing here deletes a document or a folder.
--
-- Re-runnable: columns and indexes use if not exists; the constraint, the
-- trigger and the policy are dropped before they are created.

alter table public.project_subfolders
  add column if not exists system_kind text;
alter table public.project_subfolders
  drop constraint if exists project_subfolders_system_kind_check;
alter table public.project_subfolders
  add constraint project_subfolders_system_kind_check
  check (system_kind is null or system_kind in ('unclassified'));
create unique index if not exists project_subfolders_system_kind_once
  on public.project_subfolders (project_id, system_kind)
  where system_kind is not null;

alter table public.projects
  add column if not exists index_document_id uuid references public.documents(id) on delete set null;
alter table public.projects
  add column if not exists index_tree_hash text;

create table if not exists public.matter_organization_ledger (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  -- No foreign key: erasing an account never blocks on, or rewrites, this record.
  actor_user_id uuid,
  source text not null check (source in ('chat', 'mcp')),
  kind text not null check (kind in ('plan', 'direct', 'undo')),
  plan_hash text not null check (char_length(plan_hash) = 64),
  tree_before text not null check (char_length(tree_before) = 64),
  tree_after text not null check (char_length(tree_after) = 64),
  ops jsonb not null check (jsonb_typeof(ops) = 'array'),
  -- For an undo: the row it reverts. A row is undone once.
  undo_of uuid,
  created_at timestamptz not null default now()
);
create index if not exists matter_organization_ledger_project_idx
  on public.matter_organization_ledger (project_id, created_at desc, id);
create unique index if not exists matter_organization_ledger_undo_once
  on public.matter_organization_ledger (undo_of)
  where undo_of is not null;

-- Insert-only. Only the end of the matter itself (its row is already gone) may
-- take its rows with it.
create or replace function public.matter_organization_ledger_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE'
     and not exists (select 1 from public.projects p where p.id = old.project_id) then
    return old;
  end if;
  raise exception 'matter_organization_ledger is insert-only; % is not allowed', tg_op
    using errcode = '55000';
end;
$$;
revoke all on function public.matter_organization_ledger_guard() from public, anon, authenticated;

drop trigger if exists matter_organization_ledger_guard_trigger on public.matter_organization_ledger;
create trigger matter_organization_ledger_guard_trigger
  before update or delete on public.matter_organization_ledger
  for each row execute function public.matter_organization_ledger_guard();

-- RLS on, no policy: the browser reads nothing; the backend (service_role)
-- authorizes each read and write itself.
alter table public.matter_organization_ledger enable row level security;
revoke all on public.matter_organization_ledger from public, anon, authenticated;
grant select, insert on public.matter_organization_ledger to service_role;
