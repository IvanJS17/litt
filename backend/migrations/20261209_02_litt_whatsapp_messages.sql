-- Migration date: 2026-12-09
--
-- Donna, layer 5, WhatsApp slice 3: the messages and files of an ASSIGNED group reach LiTT.
-- In an iguala they feed Donna (requests); in any other matter they become matter material
-- (documents and one conversation document per group per day). Nothing is ever sent to the group.
--
-- whatsapp_messages: a minimal record of each message of an assigned group, only until its batch is
--   closed: the sender's name as WhatsApp shows it, a hash of the sender id (never the number) and
--   the text wait here, and are CLEARED when the batch is written to the matter's documents. What
--   stays is a ledger without content: the WhatsApp message id (so a redelivered message is not
--   stored twice), the sender hash, the kind, the time, the stored document and the request it fed.
-- whatsapp_days: the conversation document of one group on one day («WhatsApp – <grupo> – <fecha>»),
--   so each batch of that day is added to the same document.
-- whatsapp_groups.last_message_at: when the last message of the group was received (Settings shows it).
-- document_versions.source accepts 'whatsapp': a file that came through a group, or its conversation.
--
-- Both new tables have RLS on with no policy and no grant to anon or authenticated: the browser reads
-- nothing, only the backend (service_role) does. Deleting the matter deletes its rows.
--
-- Re-runnable: tables and indexes use if not exists; the constraint is dropped and re-added.

alter table public.whatsapp_groups
  add column if not exists last_message_at timestamptz;

-- Set by the worker when the server cannot keep what a group sends ('storage': no file storage configured); the firm's
-- page says so. Null when all is well.
-- One request per closed batch: the batch's key is kept on the request, so a worker that dies after making it and
-- tries again finds it instead of making a second card (whatsapp.batch.ts).
alter table public.matter_requests
  add column if not exists intake_key text check (intake_key is null or char_length(intake_key) <= 100);
create unique index if not exists matter_requests_intake_key_once
  on public.matter_requests (matter_id, intake_key) where intake_key is not null;

alter table public.whatsapp_sessions
  add column if not exists intake_problem text check (intake_problem is null or intake_problem in ('storage'));

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  group_jid text not null check (char_length(group_jid) between 1 and 128),
  project_id uuid not null references public.projects(id) on delete cascade,
  wa_message_id text not null check (char_length(wa_message_id) between 1 and 128),
  sender_hash text not null check (char_length(sender_hash) between 1 and 64),
  -- The name as WhatsApp shows it and the text: cleared (null) once the batch is written to the matter.
  sender_name text check (sender_name is null or char_length(sender_name) <= 120),
  body text check (body is null or char_length(body) <= 8000),
  kind text not null check (kind in ('text', 'file', 'image', 'voice')),
  from_me boolean not null default false,
  sent_at timestamptz not null,
  document_id uuid references public.documents(id) on delete set null,
  version_id uuid references public.document_versions(id) on delete set null,
  -- pending: waits for its batch to close. batching: a worker took it. written: in the matter's documents, not yet given
  -- to Donna (the text stays until it is, so a crash loses no petition). done: given, text cleared. expired: still waiting
  -- after 24 hours, text cleared (docs/whatsapp.md).
  status text not null default 'pending' check (status in ('pending', 'batching', 'written', 'done', 'expired')),
  batch_id uuid,
  claimed_at timestamptz,
  -- The request this message's batch fed; starts_request is true when the batch MADE that request
  -- (a follow-up only adds material to a request somebody else made).
  request_id uuid references public.matter_requests(id) on delete set null,
  starts_request boolean not null default false,
  created_at timestamptz not null default now(),
  constraint whatsapp_messages_once unique (org_id, group_jid, wa_message_id)
);
create index if not exists whatsapp_messages_open_idx
  on public.whatsapp_messages (status, org_id, group_jid, sent_at) where status <> 'done';
create index if not exists whatsapp_messages_request_idx
  on public.whatsapp_messages (request_id) where request_id is not null;
create index if not exists whatsapp_messages_project_idx
  on public.whatsapp_messages (project_id);

create table if not exists public.whatsapp_days (
  org_id uuid not null references public.organizations(id) on delete cascade,
  group_jid text not null check (char_length(group_jid) between 1 and 128),
  day date not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  document_id uuid references public.documents(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, group_jid, day)
);

alter table public.whatsapp_messages enable row level security;
alter table public.whatsapp_days enable row level security;
revoke all on public.whatsapp_messages, public.whatsapp_days from public, anon, authenticated;
grant select, insert, update, delete on public.whatsapp_messages to service_role;
grant select, insert, update, delete on public.whatsapp_days to service_role;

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
    'email_intake'::text,
    'whatsapp'::text
  ]));
