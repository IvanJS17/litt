# Client accounts (Donna layer 7, slices C7-1 and C7-2)

**State: in review, nothing reachable.** This page describes what the two first
slices put in place: the firm's switch «Cuentas de cliente» and the identity of a
client's account. **No one can sign in with a client account yet**: there is no
password, no sign-in, no session and no client route. The slices are built on a
working assumption (an account will be created from an invitation to a person
already authorized to ask the assistant, and removing that person will close it)
that the owner has not yet approved; nothing here depends on how the invitation is
sent.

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

### One guard for the client's namespace

Everything a client reaches will be registered under the prefix `/client`, and
every route there goes through one guard, `requireClientAccountsEnabled`
(`backend/src/middleware/clientAccounts.ts`). With the firm's switch off, with no
firm known, or when the switch cannot be read, the route answers 404, exactly as a
route that does not exist. A test of the class
(`backend/src/__tests__/clientRouteGuard.test.ts`) fails when any route under that
prefix is registered without the guard. **No route is registered there today**, so
while the switch is off (and also when it is on) nothing new is reachable.

## The identity of a client's account

An account is the identity of **one person of the client** who a lawyer has
authorized to ask the assistant (see [Client library](client-library.md), «Who can
ask»), in the same matter and the same firm.

- **One account per authorized person, ever.** It stores the person, the matter and
  the person's **email** (trimmed and lower case, kept for a later invitation). No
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

## Tests

`backend/src/__tests__/integration/clientAccounts.test.ts` (who creates and closes,
what an account hangs from, when it is usable),
`clientAccountsSwitch.routes.test.ts` (the switch), `clientRouteGuard.test.ts`
(the guard and its class test), `clientAccounts.migration.test.ts` and
`clientAccounts.postgres.test.ts` (constraints, triggers, insert-only, privileges),
and `membershipStepUp.test.ts` (the second factor on the switch).
