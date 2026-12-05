-- Migration date: 2026-12-04
--
-- Donna, layer 5, slice 2 (owner decisions of 2026-12-04): rules that send mail
-- directly to Donna, and personal mailboxes authorized by an owner or admin.
--
-- email_intake_rules.direct: per-rule switch, off by default, set by an owner or
--   admin. It takes effect only for a sender the mailbox's own mail system
--   vouched for; mail that matches no direct rule stays «Por revisar». The
--   request is made as the rule's creator (created_by), checked again at
--   delivery. A rule of a personal mailbox never goes direct.
-- email_intake_rules.mailbox_user_id: null for the firm's mailbox; the person
--   for a rule of their personal mailbox (made by that person, in matters
--   where they are owner or editor). The uniqueness of a rule is now per
--   mailbox.
-- email_intake_messages.mailbox_user_id: null for the firm's mailbox; the
--   person for a message read from their personal mailbox.
-- email_intake_messages.delivered_by_rule: the message went to Donna by a
--   direct rule, not by a person's acceptance.
-- email_intake_authorizations: the members an owner or admin allowed to connect
--   a personal mailbox. Revoking deletes the row, the credential and what waited.
-- email_intake_personal_mailboxes: one personal mailbox per authorized person.
--   Same encrypted credential as the firm's. Only messages whose verified sender
--   matches one of the person's rules are ever recorded.
--
-- Every new table has RLS on with no policy: only service_role reads and writes.
-- Re-runnable.

-- Before this migration, parseMailboxSettings defaulted a Microsoft 365
-- mailbox's authserv_id to its IMAP host without a first label
-- (outlook.office365.com -> office365.com, outlook.office.com -> office.com):
-- Exchange Online's own Authentication-Results carries no authserv-id, so
-- that stored value is a name the backend invented, not one the mail system
-- ever vouches for. Any such row connected before this migration still had
-- that value read on every poll; repoint it at the sentinel so a forged
-- Authentication-Results header is never believed for it either.
update public.email_intake_mailboxes
  set authserv_id = 'unverifiable.invalid'
  where lower(host) in ('outlook.office365.com', 'outlook.office.com', 'outlook.office.de', 'outlook.office365.us');

alter table public.email_intake_rules
  add column if not exists direct boolean not null default false,
  add column if not exists mailbox_user_id uuid;

alter table public.email_intake_rules
  drop constraint if exists email_intake_rules_direct_firm_only;
alter table public.email_intake_rules
  add constraint email_intake_rules_direct_firm_only
  check (not direct or mailbox_user_id is null);

alter table public.email_intake_rules
  drop constraint if exists email_intake_rules_once;
create unique index if not exists email_intake_rules_once_idx
  on public.email_intake_rules (org_id, coalesce(mailbox_user_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, pattern);

alter table public.email_intake_messages
  add column if not exists mailbox_user_id uuid,
  add column if not exists delivered_by_rule boolean not null default false;

create table if not exists public.email_intake_authorizations (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  authorized_by uuid not null,
  authorized_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table if not exists public.email_intake_personal_mailboxes (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  host text not null check (char_length(host) between 1 and 253),
  port integer not null check (port between 1 and 65535),
  security text not null default 'tls' check (security in ('tls', 'starttls')),
  username text not null check (char_length(username) between 1 and 320),
  password_encrypted text not null,
  password_iv text not null,
  password_tag text not null,
  authserv_id text not null check (char_length(authserv_id) between 1 and 253 and authserv_id = lower(authserv_id)),
  uid_validity bigint,
  last_uid bigint check (last_uid is null or last_uid >= 0),
  status text not null default 'active' check (status in ('active', 'error')),
  last_error text check (last_error in ('auth', 'connect', 'tls', 'folder', 'limit', 'other')),
  last_polled_at timestamptz,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

alter table public.email_intake_authorizations enable row level security;
alter table public.email_intake_personal_mailboxes enable row level security;

revoke all on public.email_intake_authorizations, public.email_intake_personal_mailboxes
  from public, anon, authenticated;
grant select, insert, update, delete on public.email_intake_authorizations to service_role;
grant select, insert, update, delete on public.email_intake_personal_mailboxes to service_role;

-- A person who leaves the firm (by choice, by removal, or by erasing the account)
-- takes their personal mailbox with them: authorization, credential, personal
-- rules and what waited from it are deleted with the membership.
create or replace function public.email_intake_cleanup_departed_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.email_intake_messages
    where org_id = old.org_id and mailbox_user_id = old.user_id and status in ('pending', 'delivering');
  delete from public.email_intake_rules where org_id = old.org_id and mailbox_user_id = old.user_id;
  delete from public.email_intake_personal_mailboxes where org_id = old.org_id and user_id = old.user_id;
  delete from public.email_intake_authorizations where org_id = old.org_id and user_id = old.user_id;
  return old;
end;
$$;

revoke all on function public.email_intake_cleanup_departed_member() from public, anon, authenticated;

drop trigger if exists org_members_email_intake_cleanup on public.org_members;
create trigger org_members_email_intake_cleanup
  after delete on public.org_members
  for each row execute function public.email_intake_cleanup_departed_member();
