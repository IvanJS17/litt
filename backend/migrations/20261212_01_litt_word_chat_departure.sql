-- Migration date: 2026-12-12
--
-- LiTT: a person's Word chats in a firm's workspace stay with the firm when
-- they leave it (owner decision 2026-12-12; AGENTS.md, Retention: work inside
-- a firm stays with the firm), the same as their other private chats in
-- that firm (20261013_05_org_departure_retention.sql). Nothing is deleted:
-- a departure marks the person's Word chats of that firm as left behind
-- (archived_at), and the API treats a marked chat as not theirs on every read
-- (list, detail, send, memory, export, "delete all my chats"), so a person who
-- is invited back does not recover it. Their Personal Word chats (org_id null)
-- and those of any other firm are not touched. Deleting the ACCOUNT still
-- removes them with it (word_chats.user_id on delete cascade): that is the
-- owner's earlier decision for account erasure and is not changed here.
--
-- The chats already left behind (the person is no longer a member) are marked
-- too; they were already unreachable, so this changes nothing anyone sees.
--
-- Safe to re-run: add column if not exists, create or replace, drop trigger
-- if exists.

alter table public.word_chats
  add column if not exists archived_at timestamptz;

create or replace function public.archive_departed_member_word_chats()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Security definer: the trigger also fires when the identity service deletes an
  -- account (its membership rows cascade), a role with no grant on word_chats.
  if public.org_is_team(old.org_id) then
    update public.word_chats
      set archived_at = now()
      where org_id = old.org_id
        and user_id = old.user_id
        and archived_at is null;
  end if;
  return old;
end;
$$;

revoke all on function public.archive_departed_member_word_chats() from public, anon, authenticated;
grant execute on function public.archive_departed_member_word_chats() to service_role;

drop trigger if exists org_members_archive_word_chats on public.org_members;
create trigger org_members_archive_word_chats after delete
  on public.org_members for each row
  execute procedure public.archive_departed_member_word_chats();

update public.word_chats chat
  set archived_at = now()
  where chat.org_id is not null
    and chat.archived_at is null
    and not exists (
      select 1 from public.org_members member
      where member.org_id = chat.org_id and member.user_id = chat.user_id
    );
