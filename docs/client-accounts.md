# Client accounts (Donna layer 7, slices C7-1, C7-2 and C7-3)

**State: C7-3 in review. Nobody can sign in.** This page describes the firm's
switch «Cuentas de cliente» (C7-1), the identity of a client's account (C7-2) and the
invitation to it (C7-3). **No one can sign in with a client account yet**: there is no
password, no sign-in and no session. The one client route that exists shows the
state of an invitation and nothing else. An account comes to exist only by an
invitation to a person already authorized to ask the assistant, and removing that
person closes it; a client account will require a second factor. Setting up access
(password, second factor, session) is the next slice (C7-4).

## The firm's switch «Cuentas de cliente»

- A firm has one switch, **off by default**. Turning it on or off is for the
  firm's owners and administrators only (an ordinary member gets 403 and is not
  shown the setting). It is in the firm's general settings.
- It changes who can reach something, so the change asks for the second factor when
  the acting account has one (`PUT /orgs/:orgId/client-accounts`,
  `requireMfaIfEnrolled`).
- Every change is one **insert-only** record (who, when, on or off); the switch in
  force is the newest record of the firm. Asking for what is already in force
  records nothing. There is nothing to edit: the record cannot be changed or
  deleted. A personal organization has no switch.
- `GET /orgs/:orgId/client-accounts` answers `{ "client_accounts": boolean }` to
  owners and administrators.

### One guard for every client surface

Everything a client reaches is registered under the prefix `/client`, and every
route there goes through one guard, `requireClientAccountsEnabled`
(`backend/src/middleware/clientAccounts.ts`). With the firm's switch off, with no
firm known, or when the switch cannot be read, the route answers 404, exactly as a
route that does not exist. The firm the guard judges is the one the route found
(`res.locals.clientOrgId`): for the invitation page, the firm of the invitation,
set **before** the guard runs.

**Every client surface is one class.** The portal's routes (`/client`) and the
endpoint of the client's own MCP (a later slice, C7-6, reserved at `/client-mcp`)
must pass the same guard. `CLIENT_ROUTE_PREFIXES` lists both, and the class test
(`backend/src/__tests__/clientRouteGuard.test.ts`) builds the real express app,
walks its router stack recursively and fails when any route whose full path starts
with one of them has no guard ahead of its handler. It catches a loose
`app.get("/client…")`, a mount written with an array of paths, and a router mounted
under the prefix from inside another router, each with a fixture that fails. A new
client surface that is added without the guard fails CI.

Today exactly one route is registered there: `GET /client/invitations/:token`.

## The identity of a client's account

An account is the identity of **one person of the client** who a lawyer has
authorized to ask the assistant (see [Client library](client-library.md), «Who can
ask»), in the same matter and the same firm.

- **One account per authorized person, ever.** It stores the person, the matter and
  the person's **email** (trimmed and lower case, where the invitation goes). No
  password, no secret, no phone number.
- **It is not a firm user.** It is never a member of the firm or of a matter, has
  no row among the firm's accounts, and cannot pass the firm's authentication.
- **Creating and closing** are server functions (`createClientAccount`,
  `closeClientAccount` in `client-library.accounts.ts`), not routes. They are
  allowed to the people who may authorize people: an owner or editor of the retainer
  matter, or a firm administrator who is a member of the matter with that seat;
  never a person in training. Creating also needs the firm's switch on, a person
  authorized now (not removed, not past 12 months) and a matter that is not
  archived. A closed account is not reopened: the person is added again.
- **Insert-only record.** The account row is written once and never changed. Its
  creation is recorded by the database in the same statement; a close is one more
  record (who, when). Nothing is deleted.
- **Usable is derived when read** (`isClientAccountUsable`), never stored. An
  account is not usable when: it was closed; the authorized person was removed;
  the person's 12-month authorization is over (a reconfirmation brings it back);
  the firm's switch is off; or the matter is archived or no longer a private
  retainer. Removing the person stops the account at the very next read.
- The tables are read and written only by the backend; the browser roles have no
  privilege on them.

## The invitation (C7-3)

A person gets an account **only by invitation** from «Quién puede preguntar»
([Client library](client-library.md)).

- **Who and when.** **«Invitar al portal»** (or **«Reenviar invitación»**) on a person's
  row, for the people who may authorize people: an owner or editor of the retainer
  matter, or a firm administrator who is a member of the matter with that seat; never
  a person in training.
  `POST /projects/:projectId/client-library/people/:personId/invite`
  (`requireMfaIfEnrolled`, listed in `membershipStepUp.test.ts` by that path).
  Refused (409) while the firm's switch is off (`client_accounts_off`), the matter is
  archived or not a retainer, the person was removed or their 12 months are over
  (`client_account_person_removed`, `client_account_person_expired`), the person has no
  email (`client_person_no_email`) or their account was closed (`client_account_closed`).
  Nothing is written or sent in any of those cases.
- **The account** is created on the first invitation (`createClientAccount`) with
  the person's email.
- **The token** is 32 random bytes (`crypto.randomBytes`, base64url, 43 characters).
  **Only its SHA-256 is stored** (`client_account_invitations.token_hash`); the token
  is in the email's link and nowhere else: not in any table, any answer or any log. It
  is compared in constant time.
- **Expiry: 72 hours** from when it is sent (`CLIENT_INVITATION_TTL_HOURS`). At the
  expiry instant itself it is over.
- **Single use, and one open invitation per account.** A new invitation revokes the
  previous one (and the database refuses a second open one: a trigger serializes the
  writers of one account). The old link then says «closed». «Used» is written when the
  person sets up their access (C7-4); nothing writes it yet, but the page already
  reports it.
- **Audit, append-only** (`client_account_invitation_events`, never the token or its
  hash): `invited` (written by the database in the same statement as the invitation),
  `revoked` (with its reason: `replaced`, `person_removed`, `account_closed`,
  `send_failed`), `expired` (written once, when a read finds the invitation past its
  expiry) and `used`.
- **The email** is sent only after the invitation is written, and if it is not
  accepted the invitation is revoked (`send_failed`) so a link nobody received never
  stays open (409 `client_invitation_mail_failed`). It is in es-MX (the person's
  language is not known); the en-US text is in the same catalog
  (`backend/src/lib/clientInvitationMail.ts`). It says the firm's name, that the link
  is for one use, the expiry and the link `<app origin>/client/invitation/<token>`
  (`FRONTEND_URL`). **It carries no matter, no person, no document.**
- **How the email is sent.** From the backend, with the **same SMTP account LiTT already
  uses for system email** (`no-reply@asteroitt.com`): no new provider and no new secret.
  The identity service's own templates are not used because they create a sign-in
  identity (a firm user), which a client's person is not. At startup the backend
  registers one transport (`backend/src/lib/smtpTransport.ts`, nodemailer) when all of
  `LITT_SMTP_HOST`, `LITT_SMTP_PORT`, `LITT_SMTP_USER`, `LITT_SMTP_PASS` and
  `LITT_SMTP_FROM` are set (`LITT_SMTP_SENDER_NAME` is optional, «LiTT» by default);
  `deploy/prod/compose.yaml` fills them from the `GOTRUE_SMTP_*` values of the server's
  `.env`. Port 587 requires STARTTLS, 465 is implicit TLS, every wait is bounded to 15
  s, and the address, link, token and password are never logged. With any of them
  missing, **inviting is refused (409 `client_invitation_mail_unavailable`), nothing is
  created and the interface says so**, and the startup log says invitations by email
  are off. A refusal by the mail server revokes the invitation (`send_failed`). The
  firm's switch «Cuentas de cliente» still keeps all of this unreachable until a firm
  turns it on.

### The page of an invitation

`GET /client/invitations/:token` answers `{ "state": "valid" | "expired" | "used" |
"closed", "firm_name" }` and nothing else. It is public (the token is the credential),
goes through the guard, and:

- **does not use the invitation up** (that is C7-4), creates no session and sets no
  cookie, and says nothing about the email the invitation went to;
- answers 404 `{ "detail": "Not found" }`, the same for a token that names nothing and
  for a firm whose switch is off;
- says `closed` when the person was removed, their 12 months are over, the matter is
  archived or not a retainer, the account was closed, or the invitation was replaced;
- is limited per visitor address (`RATE_LIMIT_CLIENT_INVITATION_MAX`, 60 per 15 minutes
  by default), the address coming only from the trusted proxies (rule 6);
- sends `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

The frontend page `/client/invitation/[token]` shows that state in words and has no
form.

### Removing the person, expiry, the switch

- **Removing the person closes the account explicitly**: the removal itself writes the
  account's `closed` record (who removed) and revokes the open invitation
  (`person_removed`), not only a derived «unusable». Asking again to remove a person
  already removed finishes the close if an earlier attempt stopped half way.
- The expiry of the person's authorization, or turning the switch off, make an open
  invitation stop being valid **at the next read** (derived; nothing is written).

### What is still not possible

No password, no second factor set-up, no sign-in, no session, no client page with
content, no way to ask a question as a client, no client MCP. An invitation can be sent
and its state read; that is all. The email goes out only when the SMTP settings are
set (above). Nothing in the account or the invitation tables is deleted
automatically: how long they are kept is an open decision (TD-008).

## A note on the first migration

The header of `20261213_05_litt_client_accounts.sql` says the plan was not yet
approved by the owner. It shipped and its behaviour is the intended one; the file is
not edited because deployments have already run it, and the note lives here and in
`schema.sql` next to those objects.

## Tests

`backend/src/__tests__/integration/clientAccounts.test.ts` (who creates and closes,
what an account hangs from, when it is usable),
`clientAccountsSwitch.routes.test.ts` (the switch), `clientRouteGuard.test.ts`
(the guard and its class test), `clientAccounts.migration.test.ts` and
`clientAccounts.postgres.test.ts` (constraints, triggers, insert-only, privileges),
and `membershipStepUp.test.ts` (the second factor on the switch and on the invitation).
C7-3: `clientInvitations.routes.test.ts` (who invites, the hash, one open invitation, the
page of an invitation, removal), `clientInvitations.rateLimit.test.ts`,
`clientInvitationMail.test.ts` (the email, both languages), `smtpTransport.test.ts` (the SMTP adapter, mocked),
`clientInvitations.postgres.test.ts` (constraints, triggers, insert-only, privileges) and
`clientLibraryStepUp.routes.test.ts` (the second factor on «Invitar al portal»).
