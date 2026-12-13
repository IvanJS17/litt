-- Migration date: 2026-12-13
--
-- LiTT: Donna layer 7, slices C7-1 and C7-2 (docs/client-accounts.md). Built under the recommendation of the plan, which the
-- owner has not yet approved; nothing here gives anyone access (no password, no sign-in, no session, no route).
--
-- org_client_accounts_events (C7-1): the firm's switch «Cuentas de cliente». Insert-only: every change is one row (who, when,
-- on or off) and the switch in force is the newest row of the firm (`seq` orders them). A firm with no row has it OFF. There is
-- no column to update, so there is no way to change the switch without leaving the record of it. Not for a personal
-- organization. The actor column has no foreign key, so erasing an account is never blocked by it.
--
-- client_accounts (C7-2): the identity of one client person who may, later, have an account: one per person authorized to ask
-- the assistant of the SAME matter (client_authorized_events), with the email (normalized, kept for the invitation). It is not a
-- firm user: it has no auth.users row, no organization membership and no matter membership. The row is written once and never
-- changed; whether the account is usable is worked out when read (the person removed or past 12 months, the firm's switch off,
-- the matter archived, the account closed), never stored.
--
-- client_account_events (C7-2): the insert-only record of an account: created (written by the database itself in the same
-- statement as the account) and closed (once).
--
-- Nobody reads these tables from the browser: row-level security is on with no policy and no browser role has a privilege; the
-- backend role (service_role) reads and inserts. No row is deleted automatically: how long they are kept is an open decision
-- (TD-008). Functions run with the caller's rights and a fixed search_path.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

-- ---------------------------------------------------------------------------
-- C7-1: the firm's switch
-- ---------------------------------------------------------------------------
create table if not exists public.org_client_accounts_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  enabled boolean not null,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists org_client_accounts_events_seq_idx
  on public.org_client_accounts_events (seq);
create index if not exists org_client_accounts_events_org_idx
  on public.org_client_accounts_events (organization_id, seq desc);

create or replace function public.org_client_accounts_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'org_client_accounts_events is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'org_client_accounts_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.organizations o
    where o.id = new.organization_id and o.personal_user_id is null
  ) then
    raise exception 'client accounts belong to a firm, not to a personal organization'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.org_client_accounts_events_guard() from public, anon, authenticated;

drop trigger if exists org_client_accounts_events_guard_trigger on public.org_client_accounts_events;
create trigger org_client_accounts_events_guard_trigger
  before insert or update or delete on public.org_client_accounts_events
  for each row execute function public.org_client_accounts_events_guard();
drop trigger if exists org_client_accounts_events_no_truncate_trigger on public.org_client_accounts_events;
create trigger org_client_accounts_events_no_truncate_trigger
  before truncate on public.org_client_accounts_events
  for each statement execute function public.org_client_accounts_events_guard();

alter table public.org_client_accounts_events enable row level security;
revoke all on public.org_client_accounts_events from public, anon, authenticated;
grant select, insert on public.org_client_accounts_events to service_role;

-- ---------------------------------------------------------------------------
-- C7-2: the identity of a client's account
-- ---------------------------------------------------------------------------
create table if not exists public.client_accounts (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters(id) on delete restrict,
  person_id uuid not null,
  email text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint client_accounts_person_once unique (person_id),
  constraint client_accounts_id_matter unique (id, matter_id),
  constraint client_accounts_email_shape check (
    email = lower(btrim(email))
    and char_length(email) between 3 and 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and email !~ '[[:cntrl:]]'
  )
);
create index if not exists client_accounts_matter_idx
  on public.client_accounts (matter_id, created_at desc);
create index if not exists client_accounts_email_idx
  on public.client_accounts (email);

create table if not exists public.client_account_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  account_id uuid not null,
  matter_id uuid not null,
  action text not null check (action in ('created', 'closed')),
  reason text check (reason is null or reason in ('lawyer', 'system')),
  actor_user_id uuid,
  created_at timestamptz not null default now(),
  constraint client_account_events_account_fk foreign key (account_id, matter_id)
    references public.client_accounts(id, matter_id) on delete restrict,
  constraint client_account_events_shape check (
    (action = 'created' and reason is null and actor_user_id is not null)
    or (
      action = 'closed' and reason is not null
      and (reason is not distinct from 'system' or actor_user_id is not null)
    )
  )
);
create unique index if not exists client_account_events_seq_idx
  on public.client_account_events (seq);
create index if not exists client_account_events_account_idx
  on public.client_account_events (account_id, seq desc);
-- An account is created once and closed once.
create unique index if not exists client_account_events_created_once_idx
  on public.client_account_events (account_id) where action = 'created';
create unique index if not exists client_account_events_closed_once_idx
  on public.client_account_events (account_id) where action = 'closed';

-- The account row is written once and never changed. It names a person authorized in THIS matter, and the matter is a private
-- retainer matter. (The person's list is the insert-only record client_authorized_events: a partial unique index cannot be the
-- target of a foreign key, so the database checks the pair here.)
create or replace function public.client_accounts_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_accounts is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_accounts is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.matters m
    where m.id = new.matter_id and m.is_retainer and m.visibility = 'private'
  ) then
    raise exception 'a client account belongs to a private retainer matter'
      using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.client_authorized_events e
    where e.person_id = new.person_id and e.matter_id = new.matter_id and e.action = 'added'
  ) then
    raise exception 'a client account names a person authorized in this matter'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_accounts_guard() from public, anon, authenticated;

drop trigger if exists client_accounts_guard_trigger on public.client_accounts;
create trigger client_accounts_guard_trigger
  before insert or update or delete on public.client_accounts
  for each row execute function public.client_accounts_guard();
drop trigger if exists client_accounts_no_truncate_trigger on public.client_accounts;
create trigger client_accounts_no_truncate_trigger
  before truncate on public.client_accounts
  for each statement execute function public.client_accounts_guard();

-- The creation is recorded by the database in the same statement as the account, so no account exists without its event.
create or replace function public.client_accounts_created_event()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.client_account_events (account_id, matter_id, action, actor_user_id)
  values (new.id, new.matter_id, 'created', new.created_by);
  return new;
end;
$$;
revoke all on function public.client_accounts_created_event() from public, anon, authenticated;

drop trigger if exists client_accounts_created_event_trigger on public.client_accounts;
create trigger client_accounts_created_event_trigger
  after insert on public.client_accounts
  for each row execute function public.client_accounts_created_event();

create or replace function public.client_account_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_account_events is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_account_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.client_account_events_guard() from public, anon, authenticated;

drop trigger if exists client_account_events_guard_trigger on public.client_account_events;
create trigger client_account_events_guard_trigger
  before insert or update or delete on public.client_account_events
  for each row execute function public.client_account_events_guard();
drop trigger if exists client_account_events_no_truncate_trigger on public.client_account_events;
create trigger client_account_events_no_truncate_trigger
  before truncate on public.client_account_events
  for each statement execute function public.client_account_events_guard();

alter table public.client_accounts enable row level security;
alter table public.client_account_events enable row level security;
revoke all on public.client_accounts from public, anon, authenticated;
revoke all on public.client_account_events from public, anon, authenticated;
grant select, insert on public.client_accounts to service_role;
grant select, insert on public.client_account_events to service_role;
