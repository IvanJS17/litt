-- Migration date: 2026-12-08
--
-- Donna, layer 5, WhatsApp slice 1: a firm links its own WhatsApp number to LiTT
-- (a linked device, scanned from a QR in Firm settings) and assigns each group
-- the number is in to one matter. No message content is stored (docs/whatsapp.md).
--
-- whatsapp_sessions: one linked number per firm. The session credentials (the
--   Baileys auth state, signal keys included) are the account itself: they are
--   stored encrypted (AES-256-GCM, the connectors' key) and only the backend
--   reads them. Unlinking deletes them. The pairing QR is stored encrypted, for
--   at most about a minute, and cleared as soon as the number is linked.
--   lease_holder / lease_expires_at: the one process that holds the live socket
--   of this firm (whatsapp_claim_session), so two workers never fight over it.
-- whatsapp_groups: the groups the number is in, as much as the assignment
--   needs: the group id, its name, how many people it has. matter_id is the one
--   matter the group is assigned to; a group with no matter is ignored. Nothing
--   else about a group, a member or a message is kept.
--
-- Both tables have RLS on with no policy: the browser reads nothing, the backend
-- (service_role) reads and writes. Link, unlink and assignment changes are
-- recorded in audit_events, which is insert-only.
--
-- Re-runnable: tables, indexes and functions use if not exists / create or replace.

create table if not exists public.whatsapp_sessions (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  -- starting: asked to link, the worker has not shown a code yet.
  -- waiting_qr: a code is shown. connected. disconnected: the connection dropped and is retried
  -- (or the code expired and a new one must be asked for). closed: WhatsApp ended the session.
  status text not null default 'starting' check (status in ('starting', 'waiting_qr', 'connected', 'disconnected', 'closed')),
  -- Why the session is closed, or why a link did not complete (codes, never WhatsApp's own words).
  closed_reason text check (closed_reason in ('logged_out', 'banned', 'other')),
  last_error text check (last_error in ('qr_expired', 'connection')),
  -- false once the firm unlinked: the worker that holds the socket logs the device out and deletes the row.
  wanted boolean not null default true,
  creds_encrypted text,
  creds_iv text,
  creds_tag text,
  qr_encrypted text,
  qr_iv text,
  qr_tag text,
  qr_expires_at timestamptz,
  -- The last four digits of the linked number, so a person can recognise it. Never the whole number.
  account_tail text check (account_tail is null or char_length(account_tail) <= 4),
  linked_by uuid not null,
  linked_at timestamptz,
  last_seen_at timestamptz,
  closed_at timestamptz,
  lease_holder text check (lease_holder is null or char_length(lease_holder) <= 200),
  lease_expires_at timestamptz,
  -- The page asks for the group list to be read again (opened, or the button); the worker serves it.
  groups_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_groups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  group_jid text not null check (char_length(group_jid) between 1 and 128),
  subject text not null default '' check (char_length(subject) <= 200),
  participant_count integer not null default 0 check (participant_count >= 0),
  -- The one matter the group is assigned to; null = ignored. Deleting the matter unassigns the group.
  matter_id uuid references public.matters(id) on delete set null,
  assigned_by uuid,
  assigned_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint whatsapp_groups_once unique (org_id, group_jid)
);
create index if not exists whatsapp_groups_org_idx
  on public.whatsapp_groups (org_id, subject);
create index if not exists whatsapp_groups_matter_idx
  on public.whatsapp_groups (matter_id) where matter_id is not null;

alter table public.whatsapp_sessions enable row level security;
alter table public.whatsapp_groups enable row level security;

revoke all on public.whatsapp_sessions, public.whatsapp_groups from public, anon, authenticated;
grant select, insert, update, delete on public.whatsapp_sessions to service_role;
grant select, insert, update, delete on public.whatsapp_groups to service_role;

-- The lease on a firm's live socket. A process takes it (or renews its own) for
-- p_ttl_seconds; another process gets false until it lapses. A database lease and
-- not a session advisory lock: the backend reaches Postgres through PostgREST,
-- where a session lock would not survive from one request to the next.
create or replace function public.whatsapp_claim_session(p_org uuid, p_holder text, p_ttl_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  claimed integer;
begin
  update public.whatsapp_sessions
     set lease_holder = p_holder,
         lease_expires_at = now() + make_interval(secs => greatest(p_ttl_seconds, 1))
   where org_id = p_org
     and (lease_holder is null or lease_holder = p_holder or lease_expires_at is null or lease_expires_at < now());
  get diagnostics claimed = row_count;
  return claimed = 1;
end;
$$;

create or replace function public.whatsapp_release_session(p_org uuid, p_holder text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.whatsapp_sessions
     set lease_holder = null, lease_expires_at = null
   where org_id = p_org and lease_holder = p_holder;
$$;

revoke all on function public.whatsapp_claim_session(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.whatsapp_release_session(uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_claim_session(uuid, text, integer) to service_role;
grant execute on function public.whatsapp_release_session(uuid, text) to service_role;
