-- Migration date: 2026-12-13
--
-- LiTT: Donna layer 7, slice C7-3 (docs/client-accounts.md). A lawyer invites a person of the client to a client account by
-- email; the person may have a WhatsApp number, an email, or both. Nothing here gives anyone access: no password, no sign-in,
-- no session. The invitation can be looked at (valid, expired, used, closed) and that is all.
--
-- client_authorized_events.person_email: the person's email, normalized (lower case, trimmed), kept in the «added» row. The
-- WhatsApp number becomes optional: an «added» row has the number (hashes and last four digits, together), the email, or both,
-- never neither. Rows written before this migration all have a number, so they keep working unchanged. The CHECK is written so
-- that no operand can be NULL: a row that does not satisfy it is refused, never let through.
--
-- client_account_invitations: one row per invitation sent to an account (insert-only). It holds only the SHA-256 of the random
-- token (hex), never the token; the expiry; who sent it. At most one invitation per account is open at a time: the guard
-- trigger serializes the writers of one account with an advisory lock and refuses a second open one (the service revokes the
-- previous one first).
--
-- client_account_invitation_events: the insert-only record of an invitation: «invited» (written by the database in the same
-- statement as the invitation), then at most one of «revoked» (with its reason), «expired» (written when a read finds it past its
-- expiry) or «used» (written by a later slice, when the person sets up access). Whether an invitation is open is worked out when
-- read: no terminal event, the expiry not passed, the account usable. No event carries the token or its hash.
--
-- Nobody reads these tables from the browser: row-level security is on with no policy and no browser role has a privilege; the
-- backend role (service_role) reads and inserts. No row is deleted automatically (retention is an open decision, TD-008).
-- Functions run with the caller's rights and a fixed search_path.
--
-- Re-runnable: if not exists, create or replace, drop-before-create.

-- ---------------------------------------------------------------------------
-- The authorized person: an email, and the number optional
-- ---------------------------------------------------------------------------
alter table public.client_authorized_events add column if not exists person_email text;

alter table public.client_authorized_events drop constraint if exists client_authorized_events_shape;
alter table public.client_authorized_events add constraint client_authorized_events_shape check (
  case action
    when 'added' then
      person_name is not null
      and char_length(person_name) between 1 and 120
      and (role_title is null or char_length(role_title) between 1 and 120)
      -- the number: hashes and last four digits come together, or neither
      and (
        (phone_hashes is null and phone_last4 is null)
        or (
          phone_hashes is not null
          and phone_last4 is not null
          and cardinality(phone_hashes) between 1 and 2
          and array_to_string(phone_hashes, ',') ~ '^[0-9a-f]{32}(,[0-9a-f]{32})?$'
          and phone_last4 ~ '^[0-9]{4}$'
        )
      )
      -- the email: normalized, one address
      and (
        person_email is null
        or (
          person_email = lower(btrim(person_email))
          and char_length(person_email) between 3 and 254
          and person_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
          and person_email !~ '[[:cntrl:]]'
        )
      )
      -- at least one way to reach them
      and (phone_hashes is not null or person_email is not null)
    else
      person_name is null and role_title is null and phone_hashes is null and phone_last4 is null and person_email is null
  end
);

-- ---------------------------------------------------------------------------
-- The invitation
-- ---------------------------------------------------------------------------
create table if not exists public.client_account_invitations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  matter_id uuid not null,
  token_hash text not null,
  expires_at timestamptz not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint client_account_invitations_id_account unique (id, account_id),
  constraint client_account_invitations_token_hash_unique unique (token_hash),
  constraint client_account_invitations_account_fk foreign key (account_id, matter_id)
    references public.client_accounts(id, matter_id) on delete restrict,
  constraint client_account_invitations_hash_shape check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint client_account_invitations_expiry check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);
create index if not exists client_account_invitations_account_idx
  on public.client_account_invitations (account_id, created_at desc);

create table if not exists public.client_account_invitation_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  invitation_id uuid not null,
  account_id uuid not null,
  action text not null check (action in ('invited', 'revoked', 'expired', 'used')),
  reason text check (reason is null or reason in ('replaced', 'person_removed', 'account_closed', 'send_failed')),
  actor_user_id uuid,
  created_at timestamptz not null default now(),
  constraint client_account_invitation_events_invitation_fk foreign key (invitation_id, account_id)
    references public.client_account_invitations(id, account_id) on delete restrict,
  constraint client_account_invitation_events_shape check (
    (action = 'invited' and reason is null and actor_user_id is not null)
    or (action = 'revoked' and reason is not null)
    or (action in ('expired', 'used') and reason is null and actor_user_id is null)
  )
);
create unique index if not exists client_account_invitation_events_seq_idx
  on public.client_account_invitation_events (seq);
create index if not exists client_account_invitation_events_invitation_idx
  on public.client_account_invitation_events (invitation_id, seq desc);
create index if not exists client_account_invitation_events_account_idx
  on public.client_account_invitation_events (account_id, seq desc);
-- An invitation is sent once, and ends once: revoked, expired or used.
create unique index if not exists client_account_invitation_events_invited_once_idx
  on public.client_account_invitation_events (invitation_id) where action = 'invited';
create unique index if not exists client_account_invitation_events_ended_once_idx
  on public.client_account_invitation_events (invitation_id) where action in ('revoked', 'expired', 'used');

-- Insert-only; at most one open invitation per account (open: not ended and not past its expiry).
create or replace function public.client_account_invitations_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_account_invitations is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_account_invitations is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  -- The writers of one account go one at a time, so two invitations sent together cannot both find none open.
  perform pg_advisory_xact_lock(hashtextextended('client_account_invitations:' || new.account_id::text, 0));
  if exists (
    select 1 from public.client_account_invitations i
    where i.account_id = new.account_id
      and i.expires_at > now()
      and not exists (
        select 1 from public.client_account_invitation_events e
        where e.invitation_id = i.id and e.action in ('revoked', 'expired', 'used')
      )
  ) then
    raise exception 'the account already has an open invitation'
      using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function public.client_account_invitations_guard() from public, anon, authenticated;

drop trigger if exists client_account_invitations_guard_trigger on public.client_account_invitations;
create trigger client_account_invitations_guard_trigger
  before insert or update or delete on public.client_account_invitations
  for each row execute function public.client_account_invitations_guard();
drop trigger if exists client_account_invitations_no_truncate_trigger on public.client_account_invitations;
create trigger client_account_invitations_no_truncate_trigger
  before truncate on public.client_account_invitations
  for each statement execute function public.client_account_invitations_guard();

-- The sending is recorded by the database in the same statement as the invitation, so no invitation exists without its event.
create or replace function public.client_account_invitations_invited_event()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.client_account_invitation_events (invitation_id, account_id, action, actor_user_id)
  values (new.id, new.account_id, 'invited', new.created_by);
  return new;
end;
$$;
revoke all on function public.client_account_invitations_invited_event() from public, anon, authenticated;

drop trigger if exists client_account_invitations_invited_event_trigger on public.client_account_invitations;
create trigger client_account_invitations_invited_event_trigger
  after insert on public.client_account_invitations
  for each row execute function public.client_account_invitations_invited_event();

create or replace function public.client_account_invitation_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'client_account_invitation_events is never truncated' using errcode = '55000';
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'client_account_invitation_events is insert-only; % is not allowed', tg_op
      using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.client_account_invitation_events_guard() from public, anon, authenticated;

drop trigger if exists client_account_invitation_events_guard_trigger on public.client_account_invitation_events;
create trigger client_account_invitation_events_guard_trigger
  before insert or update or delete on public.client_account_invitation_events
  for each row execute function public.client_account_invitation_events_guard();
drop trigger if exists client_account_invitation_events_no_truncate_trigger on public.client_account_invitation_events;
create trigger client_account_invitation_events_no_truncate_trigger
  before truncate on public.client_account_invitation_events
  for each statement execute function public.client_account_invitation_events_guard();

alter table public.client_account_invitations enable row level security;
alter table public.client_account_invitation_events enable row level security;
revoke all on public.client_account_invitations from public, anon, authenticated;
revoke all on public.client_account_invitation_events from public, anon, authenticated;
grant select, insert on public.client_account_invitations to service_role;
grant select, insert on public.client_account_invitation_events to service_role;
