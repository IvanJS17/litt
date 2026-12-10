-- Migration date: 2026-12-10
--
-- LiTT: a Word chat is born in the workspace the person chooses (Personal or
-- a firm they are an active member of), like a chat started on its own in the
-- web assistant. Adapted from upstream MikeOSS 25c76a81b (#652), WITHOUT its
-- redefinition of purge_expired_organizations(): LiTT keeps the neutralised
-- stub of 20261023_12_litt_no_org_purge.sql (returns 0, nothing is deleted),
-- and organizations_no_team_delete / soft_delete_organization still refuse a
-- firm's deletion with 0A000. This file does not touch any of them.
--
--   word_chats.org_id                 null is Personal; fixed at creation;
--                                     on delete restrict (a firm is never
--                                     deleted, so the restriction never fires)
--   memory_source_org_id()            gains the Word branch
--   memory_source_allows_app_memory() a Word chat passes the same ownership
--                                     and active-membership test as a
--                                     standalone chat
--
-- A Word chat is private to its author and is never shared: nothing moves
-- when a member leaves, and its author loses access with their membership
-- (the API checks it on every request). Existing rows keep a null org_id and
-- stay Personal.
--
-- Safe to re-run: add column / create index if not exists, create or replace.

alter table public.word_chats
  add column if not exists org_id uuid
    references public.organizations(id) on delete restrict;

-- The task pane lists one document's chats in one workspace, newest first.
create index if not exists idx_word_chats_document_org_updated
  on public.word_chats(word_document_id, org_id, updated_at desc);

-- The restrict foreign key looks a chat up by organization.
create index if not exists idx_word_chats_org on public.word_chats(org_id);

-- The workspace a conversation's own-memory belongs to: the team
-- organization of a chat started on its own there, or of a Word chat started
-- there, otherwise null — Personal. A chat in a project and a tabular review
-- chat are never a workspace's: what they may learn is decided by
-- memory_source_allows_app_memory.
create or replace function public.memory_source_org_id(
  p_surface text,
  p_conversation_id uuid
)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_surface = 'chat' then (
      select chat.org_id
      from public.chats chat
      where chat.id = p_conversation_id
        and chat.project_id is null
        and public.org_is_team(chat.org_id)
    )
    when p_surface = 'word' then (
      select chat.org_id
      from public.word_chats chat
      where chat.id = p_conversation_id
        and public.org_is_team(chat.org_id)
    )
  end;
$$;

create or replace function public.memory_source_allows_app_memory(
  p_surface text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_project_id uuid
)
returns boolean
language sql
-- Re-read grants after the caller's project-row lock wait. A stable function
-- could retain the statement's older snapshot while a concurrent share wins.
volatile
security definer
set search_path = public, pg_temp
as $$
  -- App memory is private to one user, so it may only learn from a
  -- conversation nobody else can read. That is a property of the
  -- conversation itself (its owner, organization, and direct grants) and,
  -- when it lives in a project, of the project too. The read path in the
  -- routes applies the same three tests before showing app memory.
  --
  -- A chat started on its own in a team organization's workspace is private
  -- to its author too, and learns into that author's memory FOR THAT
  -- WORKSPACE (memory_source_org_id says which). A chat in an organization's
  -- project is the project's, and never learns into anybody's own memory.
  -- A Word chat is never shared and never in a project: it is a standalone
  -- chat that only its author, while still a member, can reach.
  select case
    when p_surface = 'word' then
      p_project_id is null
      and exists (
        select 1
        from public.word_chats chat
        where chat.id = p_conversation_id
          and chat.user_id = p_actor_user_id
          and (
            not public.org_is_team(chat.org_id)
            or exists (
              select 1 from public.active_org_members member
              where member.org_id = chat.org_id
                and member.user_id = p_actor_user_id
            )
          )
      )
    when p_surface = 'chat' then
      exists (
        select 1
        from public.chats chat
        where chat.id = p_conversation_id
          and chat.user_id = p_actor_user_id
          and (
            not public.org_is_team(chat.org_id)
            or (
              chat.project_id is null
              and exists (
                select 1 from public.active_org_members member
                where member.org_id = chat.org_id
                  and member.user_id = p_actor_user_id
              )
            )
          )
          and not exists (
            select 1
            from public.chat_access_grants grant_row
            where grant_row.chat_id = chat.id
          )
      )
      and (
        p_project_id is null
        or public.memory_project_is_private(p_project_id)
      )
    when p_surface = 'tabular' then
      p_project_id is not null
      and exists (
        select 1
        from public.tabular_review_chats chat
        join public.tabular_reviews review on review.id = chat.review_id
        where chat.id = p_conversation_id
          and review.user_id = p_actor_user_id
          and review.org_id is null
          and not exists (
            select 1
            from public.tabular_review_access_grants grant_row
            where grant_row.tabular_review_id = review.id
          )
      )
      and public.memory_project_is_private(p_project_id)
    else false
  end;
$$;
