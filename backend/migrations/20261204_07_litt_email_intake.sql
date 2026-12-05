-- Migration date: 2026-12-04
--
-- Donna, layer 5, slice 1: a firm connects one mailbox over IMAP, LiTT reads the
-- new mail of its inbox and holds each message "to review" outside every client
-- matter. A lawyer accepts it into a matter, and only then is a request made.
-- Nothing is sent back.
--
-- email_intake_mailboxes: the firm's one mailbox. The app password is stored
--   encrypted (AES-256-GCM, the connectors' key) in three columns and is never
--   read by the browser. Disconnecting deletes the row, and with it the
--   credential. authserv_id is the mail system whose Authentication-Results
--   header is believed (set by the owner or admin, never learned).
-- email_intake_rules: a firm-configured rule that only SUGGESTS the matter for
--   the mail of one sender or one domain; a person still accepts it.
-- email_intake_messages: one row per message seen: who sent it, the subject, and
--   where it is (waiting for review, being delivered, delivered). It never holds
--   the body or an attachment; those are read from the mailbox when a lawyer
--   accepts the message. Nothing is deleted by time: a person discards a
--   waiting message, which deletes its row (retention is undecided, TD-008).
--
-- Every table has RLS on with no policy: the browser reads nothing, the backend
-- (service_role) reads and writes. The change history of the mailbox is written
-- to audit_events, which is insert-only.
--
-- document_versions.source accepts 'email_intake': the first version of a
-- document that came as an attachment (or as the text) of a delivered email.
--
-- Re-runnable: tables, indexes and policies use if not exists / drop before
-- create, and the constraint is dropped and re-added.

create table if not exists public.email_intake_mailboxes (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  host text not null check (char_length(host) between 1 and 253),
  port integer not null check (port between 1 and 65535),
  security text not null default 'tls' check (security in ('tls', 'starttls')),
  username text not null check (char_length(username) between 1 and 320),
  password_encrypted text not null,
  password_iv text not null,
  password_tag text not null,
  -- The mail system whose Authentication-Results header is believed.
  authserv_id text not null check (char_length(authserv_id) between 1 and 253 and authserv_id = lower(authserv_id)),
  uid_validity bigint,
  -- Highest UID already seen; null until the first poll sets the starting point
  -- (mail that arrived before the connection is never read).
  last_uid bigint check (last_uid is null or last_uid >= 0),
  status text not null default 'active' check (status in ('active', 'error')),
  -- A code, never the server's own words.
  last_error text check (last_error in ('auth', 'connect', 'tls', 'folder', 'limit', 'other')),
  last_polled_at timestamptz,
  connected_by uuid,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.email_intake_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('sender', 'domain')),
  pattern text not null check (char_length(pattern) between 3 and 320 and pattern = lower(pattern)),
  matter_id uuid not null references public.matters(id) on delete cascade,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint email_intake_rules_once unique (org_id, kind, pattern)
);
create index if not exists email_intake_rules_org_idx
  on public.email_intake_rules (org_id, created_at);

create table if not exists public.email_intake_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  -- sha256 of the normalized Message-ID (or of the folder position when the
  -- message has none): the same message is recorded once.
  message_key text not null check (char_length(message_key) = 64),
  uid bigint not null check (uid > 0),
  uid_validity bigint not null,
  received_at timestamptz not null,
  -- Dropped (null) once the message is delivered.
  from_address text check (from_address is null or char_length(from_address) <= 320),
  subject text check (subject is null or char_length(subject) <= 300),
  -- The mail system that received it said the sender passed DMARC or SPF/DKIM.
  sender_verified boolean not null default false,
  size_bytes bigint,
  -- Names only (never a file), at most 10, for the person who reviews it; dropped once delivered.
  attachment_names text[] check (attachment_names is null or cardinality(attachment_names) <= 10),
  -- Names only (never a file), at most 10, for the person who reviews it; dropped once delivered.
  attachment_names text[] check (attachment_names is null or cardinality(attachment_names) <= 10),
  status text not null default 'pending' check (status in ('pending', 'delivering', 'delivered')),
  -- What a rule suggests (a person may choose another matter).
  suggested_matter_id uuid references public.matters(id) on delete set null,
  suggested_rule_id uuid,
  -- Where the lawyer who accepted it sent it.
  matter_id uuid references public.matters(id) on delete set null,
  request_id uuid,
  accepted_by uuid,
  -- Why a message is back in the inbox after a delivery failed.
  failure_code text check (failure_code in ('matter_unavailable', 'access_denied', 'source_unavailable', 'too_large', 'unreadable', 'storage_full', 'parser_busy', 'queue_failed', 'other')),
  -- Documents (the text, then each attachment) already stored and linked: a retried delivery continues after them.
  items_done integer not null default 0 check (items_done >= 0),
  -- Documents (the text, then each attachment) already stored and linked: a retried delivery continues after them.
  items_done integer not null default 0 check (items_done >= 0),
  attachments_kept integer check (attachments_kept is null or attachments_kept >= 0),
  attachments_left_out integer check (attachments_left_out is null or attachments_left_out >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint email_intake_messages_once unique (org_id, message_key)
);
create index if not exists email_intake_messages_inbox_idx
  on public.email_intake_messages (org_id, status, received_at desc);

alter table public.email_intake_mailboxes enable row level security;
alter table public.email_intake_rules enable row level security;
alter table public.email_intake_messages enable row level security;

revoke all on public.email_intake_mailboxes, public.email_intake_rules, public.email_intake_messages
  from public, anon, authenticated;
grant select, insert, update, delete on public.email_intake_mailboxes to service_role;
grant select, insert, update, delete on public.email_intake_rules to service_role;
grant select, insert, update, delete on public.email_intake_messages to service_role;

alter table public.document_versions
  drop constraint if exists document_versions_source_check;
alter table public.document_versions
  add constraint document_versions_source_check
  check (source = any (array[
    'upload'::text,
    'user_upload'::text,
    'assistant_edit'::text,
    'user_accept'::text,
    'user_reject'::text,
    'generated'::text,
    'ai_review_report'::text,
    'user_edit'::text,
    'converted'::text,
    'compared'::text,
    'split'::text,
    'mcp_client'::text,
    'email_intake'::text
  ]));
