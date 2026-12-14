-- Migration date: 2026-12-13
--
-- LiTT: Donna layer 7, slice C7-4 (docs/client-accounts.md). A client's person turns an invitation into access: a password, a
-- mandatory second factor (TOTP), the acceptance of the CLIENT terms, and a session. A client account is NOT a firm user: nothing
-- here touches the identity service's users, and no row here is reachable from a browser role.
--
-- client_account_totp_setups: the secret of the second factor the page of an invitation showed, kept (encrypted by the backend,
-- AES-256-GCM) so the person who reloads the page sees the same code. One per invitation; it is not active until the invitation
-- is completed. Insert-only.
--
-- client_account_credentials: one row each time an invitation is completed: the password hash (scrypt, the parameters are in the
-- encoded value) and the encrypted secret of the second factor. Insert-only: the credentials in force are the newest row of the
-- account, so a new invitation that is completed replaces them and nothing is ever updated. One row per invitation (unique), and
-- the database does the rest in the same statement as the insert: the invitation must be open (not past its expiry), its «used»
-- event is written (the unique «ended once» index of the events makes a second use, or the use of a revoked invitation, fail),
-- and every open session of the account is revoked («credentials_reset»).
--
-- client_terms_acceptances: the version of the CLIENT terms an account accepted, insert-only, one per (account, version). The
-- version «pending» is never accepted.
--
-- client_sessions: the session of a signed-in client. OPERATIONAL, not audit: the only column that ever changes is last_seen_at
-- (never backwards), which the idle limit needs; every other column is fixed at insert (a trigger refuses any other update),
-- and a row is never deleted. Only the SHA-256 of the cookie's token is stored. The absolute life is at most 7 days.
--
-- client_session_revocations: the insert-only record that ends a session (signed out, credentials replaced, account no longer
-- usable). A session is live when it has no revocation, is not past its expiry and was seen within the idle limit.
--
-- client_account_totp_uses: the step of each accepted code of the second factor, per account, insert-only: a code works once.
--
-- Nobody reads these tables from the browser: row-level security is on with no policy and no browser role has a privilege; the
-- backend role (service_role) reads and inserts (and updates last_seen_at of a session). Functions run with the caller's rights
-- and a fixed search_path. Nothing is deleted automatically (retention is an open decision, TD-008).
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

-- ---------------------------------------------------------------------------
-- The secret of the second factor, shown by the page of an invitation
-- ---------------------------------------------------------------------------
create table if not exists public.client_account_totp_setups (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null,
  account_id uuid not null,
  secret_encrypted text not null,
  secret_iv text not null,
  secret_tag text not null,
  created_at timestamptz not null default now(),
  constraint client_account_totp_setups_invitation_unique unique (invitation_id),
  constraint client_account_totp_setups_invitation_fk foreign key (invitation_id, account_id)
    references public.client_account_invitations(id, account_id) on delete restrict,
  constraint client_account_totp_setups_secret_shape check (
    char_length(secret_encrypted) between 1 and 512
    and char_length(secret_iv) between 1 and 64
    and char_length(secret_tag) between 1 and 64
  )
);

-- ---------------------------------------------------------------------------
-- The credentials of an account (the newest row is in force)
-- ---------------------------------------------------------------------------
create table if not exists public.client_account_credentials (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  account_id uuid not null,
  invitation_id uuid not null,
  password_hash text not null,
  secret_encrypted text not null,
  secret_iv text not null,
  secret_tag text not null,
  created_at timestamptz not null default now(),
  constraint client_account_credentials_account_fk foreign key (account_id)
    references public.client_accounts(id) on delete restrict,
  constraint client_account_credentials_invitation_unique unique (invitation_id),
  constraint client_account_credentials_invitation_fk foreign key (invitation_id, account_id)
    references public.client_account_invitations(id, account_id) on delete restrict,
  constraint client_account_credentials_hash_shape check (
    char_length(password_hash) between 20 and 300
    and password_hash ~ '^scrypt[$][0-9]+[$][0-9]+[$][0-9]+[$][A-Za-z0-9_-]+[$][A-Za-z0-9_-]+$'
  ),
  constraint client_account_credentials_secret_shape check (
    char_length(secret_encrypted) between 1 and 512
    and char_length(secret_iv) between 1 and 64
    and char_length(secret_tag) between 1 and 64
  )
);
create unique index if not exists client_account_credentials_seq_idx
  on public.client_account_credentials (seq);
create index if not exists client_account_credentials_account_idx
  on public.client_account_credentials (account_id, seq desc);

-- ---------------------------------------------------------------------------
-- The acceptance of the client terms
-- ---------------------------------------------------------------------------
create table if not exists public.client_terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  account_id uuid not null,
  version text not null,
  invitation_id uuid,
  created_at timestamptz not null default now(),
  constraint client_terms_acceptances_account_fk foreign key (account_id)
    references public.client_accounts(id) on delete restrict,
  constraint client_terms_acceptances_invitation_fk foreign key (invitation_id, account_id)
    references public.client_account_invitations(id, account_id) on delete restrict,
  constraint client_terms_acceptances_once unique (account_id, version),
  constraint client_terms_acceptances_version_shape check (
    version = btrim(version)
    and char_length(version) between 1 and 40
    and version <> 'pending'
  )
);
create unique index if not exists client_terms_acceptances_seq_idx
  on public.client_terms_acceptances (seq);

-- ---------------------------------------------------------------------------
-- Sessions and their revocations
-- ---------------------------------------------------------------------------
create table if not exists public.client_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  token_hash text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint client_sessions_account_fk foreign key (account_id)
    references public.client_accounts(id) on delete restrict,
  constraint client_sessions_token_hash_unique unique (token_hash),
  constraint client_sessions_hash_shape check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint client_sessions_life check (
    expires_at > created_at
    and expires_at <= created_at + interval '7 days'
    and last_seen_at >= created_at
  )
);
create index if not exists client_sessions_account_idx
  on public.client_sessions (account_id, created_at desc);

create table if not exists public.client_session_revocations (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  session_id uuid not null,
  account_id uuid not null,
  reason text not null check (reason in ('signed_out', 'credentials_reset', 'account_unusable')),
  created_at timestamptz not null default now(),
  constraint client_session_revocations_session_unique unique (session_id),
  constraint client_session_revocations_session_fk foreign key (session_id)
    references public.client_sessions(id) on delete restrict
);
create unique index if not exists client_session_revocations_seq_idx
  on public.client_session_revocations (seq);
create index if not exists client_session_revocations_account_idx
  on public.client_session_revocations (account_id, seq desc);

-- client_account_totp_uses: the time step of every code of the second factor that was accepted, per account. A code works once:
-- (account, step) is unique, so the second use of a code fails on the insert, and the service refuses any step at or below the
-- account's last used step, so an older code still inside the window cannot follow a newer one.
create table if not exists public.client_account_totp_uses (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  account_id uuid not null,
  step bigint not null check (step >= 0),
  used_at timestamptz not null default now(),
  constraint client_account_totp_uses_step_unique unique (account_id, step),
  constraint client_account_totp_uses_account_fk foreign key (account_id)
    references public.client_accounts(id) on delete restrict
);
create unique index if not exists client_account_totp_uses_seq_idx
  on public.client_account_totp_uses (seq);

-- ---------------------------------------------------------------------------
-- Insert-only guards
-- ---------------------------------------------------------------------------
create or replace function public.client_account_totp_setups_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_account_totp_setups is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_account_totp_setups is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.client_account_totp_setups_guard() from public, anon, authenticated;

drop trigger if exists client_account_totp_setups_guard_trigger on public.client_account_totp_setups;
create trigger client_account_totp_setups_guard_trigger
  before insert or update or delete on public.client_account_totp_setups
  for each row execute function public.client_account_totp_setups_guard();
drop trigger if exists client_account_totp_setups_no_truncate_trigger on public.client_account_totp_setups;
create trigger client_account_totp_setups_no_truncate_trigger
  before truncate on public.client_account_totp_setups
  for each statement execute function public.client_account_totp_setups_guard();

-- The credentials: insert-only, and only for an invitation that is open now.
create or replace function public.client_account_credentials_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_account_credentials is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_account_credentials is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.client_account_invitations i
    where i.id = new.invitation_id
      and i.account_id = new.account_id
      and i.expires_at > now()
  ) then
    raise exception 'the invitation is not open for this account, or is past its expiry' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.client_account_credentials_guard() from public, anon, authenticated;

drop trigger if exists client_account_credentials_guard_trigger on public.client_account_credentials;
create trigger client_account_credentials_guard_trigger
  before insert or update or delete on public.client_account_credentials
  for each row execute function public.client_account_credentials_guard();
drop trigger if exists client_account_credentials_no_truncate_trigger on public.client_account_credentials;
create trigger client_account_credentials_no_truncate_trigger
  before truncate on public.client_account_credentials
  for each statement execute function public.client_account_credentials_guard();

-- The use of the invitation is written by the database in the same statement as the credentials it set up: no credentials exist
-- for an invitation that was not used up, and an invitation already ended (revoked, expired, used) cannot be used (unique index).
create or replace function public.client_account_credentials_used_event()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.client_account_invitation_events (invitation_id, account_id, action)
  values (new.invitation_id, new.account_id, 'used');
  return new;
end;
$$;
revoke all on function public.client_account_credentials_used_event() from public, anon, authenticated;

drop trigger if exists client_account_credentials_used_event_trigger on public.client_account_credentials;
create trigger client_account_credentials_used_event_trigger
  after insert on public.client_account_credentials
  for each row execute function public.client_account_credentials_used_event();

-- New credentials end every session of the account that is still open.
create or replace function public.client_account_credentials_revoke_sessions()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.client_session_revocations (session_id, account_id, reason)
  select s.id, s.account_id, 'credentials_reset'
  from public.client_sessions s
  where s.account_id = new.account_id
    and not exists (select 1 from public.client_session_revocations r where r.session_id = s.id);
  return new;
end;
$$;
revoke all on function public.client_account_credentials_revoke_sessions() from public, anon, authenticated;

drop trigger if exists client_account_credentials_revoke_sessions_trigger on public.client_account_credentials;
create trigger client_account_credentials_revoke_sessions_trigger
  after insert on public.client_account_credentials
  for each row execute function public.client_account_credentials_revoke_sessions();

create or replace function public.client_terms_acceptances_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_terms_acceptances is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_terms_acceptances is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.client_terms_acceptances_guard() from public, anon, authenticated;

drop trigger if exists client_terms_acceptances_guard_trigger on public.client_terms_acceptances;
create trigger client_terms_acceptances_guard_trigger
  before insert or update or delete on public.client_terms_acceptances
  for each row execute function public.client_terms_acceptances_guard();
drop trigger if exists client_terms_acceptances_no_truncate_trigger on public.client_terms_acceptances;
create trigger client_terms_acceptances_no_truncate_trigger
  before truncate on public.client_terms_acceptances
  for each statement execute function public.client_terms_acceptances_guard();

-- A session: inserted, and afterwards only last_seen_at moves (forward); never deleted.
create or replace function public.client_sessions_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_sessions is never truncated' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'client_sessions rows are never deleted' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' then
    if (new.id, new.account_id, new.token_hash, new.created_at, new.expires_at)
       is distinct from (old.id, old.account_id, old.token_hash, old.created_at, old.expires_at) then
      raise exception 'only last_seen_at of a client session changes' using errcode = '55000';
    end if;
    if new.last_seen_at < old.last_seen_at then
      raise exception 'last_seen_at of a client session never goes back' using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.client_sessions_guard() from public, anon, authenticated;

drop trigger if exists client_sessions_guard_trigger on public.client_sessions;
create trigger client_sessions_guard_trigger
  before insert or update or delete on public.client_sessions
  for each row execute function public.client_sessions_guard();
drop trigger if exists client_sessions_no_truncate_trigger on public.client_sessions;
create trigger client_sessions_no_truncate_trigger
  before truncate on public.client_sessions
  for each statement execute function public.client_sessions_guard();

create or replace function public.client_session_revocations_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_session_revocations is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_session_revocations is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.client_session_revocations_guard() from public, anon, authenticated;

drop trigger if exists client_session_revocations_guard_trigger on public.client_session_revocations;
create trigger client_session_revocations_guard_trigger
  before insert or update or delete on public.client_session_revocations
  for each row execute function public.client_session_revocations_guard();
drop trigger if exists client_session_revocations_no_truncate_trigger on public.client_session_revocations;
create trigger client_session_revocations_no_truncate_trigger
  before truncate on public.client_session_revocations
  for each statement execute function public.client_session_revocations_guard();

create or replace function public.client_account_totp_uses_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_account_totp_uses is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_account_totp_uses is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.client_account_totp_uses_guard() from public, anon, authenticated;

drop trigger if exists client_account_totp_uses_guard_trigger on public.client_account_totp_uses;
create trigger client_account_totp_uses_guard_trigger
  before insert or update or delete on public.client_account_totp_uses
  for each row execute function public.client_account_totp_uses_guard();
drop trigger if exists client_account_totp_uses_no_truncate_trigger on public.client_account_totp_uses;
create trigger client_account_totp_uses_no_truncate_trigger
  before truncate on public.client_account_totp_uses
  for each statement execute function public.client_account_totp_uses_guard();

-- ---------------------------------------------------------------------------
-- Row-level security and privileges: the backend role only
-- ---------------------------------------------------------------------------
alter table public.client_account_totp_setups enable row level security;
alter table public.client_account_credentials enable row level security;
alter table public.client_terms_acceptances enable row level security;
alter table public.client_sessions enable row level security;
alter table public.client_session_revocations enable row level security;
alter table public.client_account_totp_uses enable row level security;

revoke all on public.client_account_totp_setups from public, anon, authenticated;
revoke all on public.client_account_credentials from public, anon, authenticated;
revoke all on public.client_terms_acceptances from public, anon, authenticated;
revoke all on public.client_sessions from public, anon, authenticated;
revoke all on public.client_session_revocations from public, anon, authenticated;
revoke all on public.client_account_totp_uses from public, anon, authenticated;

grant select, insert on public.client_account_totp_setups to service_role;
grant select, insert on public.client_account_credentials to service_role;
grant select, insert on public.client_terms_acceptances to service_role;
grant select, insert on public.client_sessions to service_role;
grant update (last_seen_at) on public.client_sessions to service_role;
grant select, insert on public.client_session_revocations to service_role;
grant select, insert on public.client_account_totp_uses to service_role;
