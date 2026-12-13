-- Migration date: 2026-12-13
--
-- LiTT: reserves R1 and R3 of the C6-5 review (docs/whatsapp.md, «Donna answers in the group»).
--
-- whatsapp_donna_replies: the per-group hourly bound of the group door is exact because `reserve_whatsapp_donna_reply`
-- takes a per-group advisory lock, counts the hour's rows and inserts the reply row ('reserved', no text yet) under that
-- lock; the door fills the row in when it has the reply, or gives it back ('released') when it sends nothing. A reply
-- given back unsent does not count in the hour; a failed one does (it was tried). Indexes for the hourly count and for the
-- sweep of rows nobody finished. There is NO automatic deletion of these rows: how long they are kept is an open
-- decision (TD-008).
--
-- Nobody reads this table from the browser (row-level security on, no policy); the function runs with the caller's
-- rights (the backend role) and a fixed search_path.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

-- The reply row is made at the door's decision, under a per-group lock that also counts the hour.
alter table public.whatsapp_donna_replies drop constraint if exists whatsapp_donna_replies_status_check;
alter table public.whatsapp_donna_replies
  add constraint whatsapp_donna_replies_status_check check (status in ('reserved', 'pending', 'sent', 'failed', 'released'));

-- The hourly count of a group, and the sweep of rows nobody finished.
create index if not exists whatsapp_donna_replies_group_hour_idx
  on public.whatsapp_donna_replies (org_id, group_jid, created_at desc);
create index if not exists whatsapp_donna_replies_reserved_idx
  on public.whatsapp_donna_replies (created_at)
  where status = 'reserved';

create or replace function public.reserve_whatsapp_donna_reply(
  p_org_id uuid,
  p_group_jid text,
  p_project_id uuid,
  p_wa_message_id text,
  p_since timestamptz,
  p_limit integer,
  p_now timestamptz
)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('whatsapp_donna_replies:' || p_org_id::text || ':' || p_group_jid, 0));
  -- One reply per message: a message that already has a row is not the door's a second time.
  if exists (
    select 1 from public.whatsapp_donna_replies r
    where r.org_id = p_org_id and r.group_jid = p_group_jid and r.wa_message_id = p_wa_message_id
  ) then
    return false;
  end if;
  -- A reply given back unsent does not count; one that failed does (it was tried).
  select count(*)::integer into v_count
  from public.whatsapp_donna_replies r
  where r.org_id = p_org_id and r.group_jid = p_group_jid and r.created_at >= p_since and r.status <> 'released';
  if v_count >= p_limit then
    return false;
  end if;
  insert into public.whatsapp_donna_replies (org_id, group_jid, project_id, wa_message_id, status, reply_text, attempts, created_at, updated_at)
  values (p_org_id, p_group_jid, p_project_id, p_wa_message_id, 'reserved', null, 0, p_now, p_now);
  return true;
end;
$$;
revoke all on function public.reserve_whatsapp_donna_reply(uuid, text, uuid, text, timestamptz, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_whatsapp_donna_reply(uuid, text, uuid, text, timestamptz, integer, timestamptz) to service_role;
