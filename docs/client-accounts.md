# Client accounts (Donna layer 7, slices C7-1 to C7-7)

**State: layer 7 is built and closed (C7-1 to C7-6 are in production, `prod-20261214c`; C7-7 is the closing proof, see «Closing the layer»). Nobody can reach it in production: the firm's switch cannot be
turned on while the client terms are «pending».** This page describes the firm's
switch «Cuentas de cliente» (C7-1), the identity of a client's account (C7-2), the
invitation to it (C7-3) and how a person turns an invitation into access: password,
mandatory second factor, acceptance of the **client** terms, sign-in and session (C7-4).
An account comes to exist only by an invitation to a person already authorized to ask the
assistant, and removing that person closes it. **A signed-in client (C7-5) asks Donna, reads their
own questions and what they were told, and reads, as text, the pieces Donna answers from** (§ «What a client sees and asks
(C7-5)»), **and the state of the retainer's requests that came in through a door of the client: kind, date and state** (§ «The state of the
requests (C7-5b)»): nothing else of the matter.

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

The routes registered there are listed in «The routes of the client's namespace» below. Every response of
the namespace, a 404 and a 429 included, carries `Cache-Control: no-store` and `Referrer-Policy: no-referrer`
(`clientResponseHeaders`, mounted ahead of the namespace and set again by the guard), because links in it carry credentials.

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
  writers of one account). The old link then says «closed». «Used» is written by the
  database in the same statement as the credentials the invitation set up (C7-4).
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

- **does not use the invitation up** (completing it does, C7-4), creates no session and sets no
  cookie, and says nothing about the email the invitation went to;
- answers 404 `{ "detail": "Not found" }`, the same for a token that names nothing and
  for a firm whose switch is off;
- says `closed` when the person was removed, their 12 months are over, the matter is
  archived or not a retainer, the account was closed, or the invitation was replaced;
- is limited per visitor address (`RATE_LIMIT_CLIENT_INVITATION_MAX`, 60 per 15 minutes
  by default), the address coming only from the trusted proxies (rule 6);
- sends `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

The frontend page `/client/invitation/[token]` shows that state in words and, when the invitation is valid,
the form that sets up the access (below).

### Removing the person, expiry, the switch

- **Removing the person closes the account explicitly**: the removal itself writes the
  account's `closed` record (who removed) and revokes the open invitation
  (`person_removed`), not only a derived «unusable». Asking again to remove a person
  already removed finishes the close if an earlier attempt stopped half way.
- The expiry of the person's authorization, or turning the switch off, make an open
  invitation stop being valid **at the next read** (derived; nothing is written).

## Setting up access, signing in and the session (C7-4)

A client account is **not a firm user**: no identity-service (GoTrue/Supabase) user exists for it, it never
passes `requireAuth`, and a firm's session never passes `requireClientSession`. Its credentials live with the
account, in tables only the backend reads.

### The routes of the client's namespace

All of them go through the guard (§ «One guard») and, for a change of state, the Origin check. Each is listed
in `CLIENT_PORTAL_ROUTE_LIST` (`backend/src/lib/termsGate.ts`) with how it is judged; `termsGate.test.ts` walks the
live router and fails for a route that is not listed or a session route that does not pass `requireClientSession`.

| Route | Who | What |
|---|---|---|
| `GET /client/invitations/:token` | the token | `{ state, firm_name }`; uses nothing up |
| `POST /client/invitations/:token/totp` | the token | the secret of the second factor for this invitation: `{ secret, otpauth_uri, qr_code, terms_version, firm_name }`. The same on every reload. Refused 409 `client_terms_pending` while the client terms are pending |
| `POST /client/invitations/:token/complete` | the token | `{ password, totp_code, accepted_terms_version }`: sets the credentials, uses the invitation up, records the acceptance, starts a session (cookie) |
| `POST /client/session` | email + password + code | signs in; ONE generic failure |
| `DELETE /client/session` | session | signs out (works while the terms are outstanding) |
| `GET /client/me` | session + current terms | `{ firm_name, name }` and nothing of the matter |
| `POST /client/terms-acceptance` | session | `{ version }`: accepts the CURRENT client terms |
| `POST /client/questions` | session + current terms | C7-5, `{ question, client_message_id, locale? }` → `{ result: "answered" \| "escalated" \| "unavailable", text, citations }` |
| `GET /client/questions?before=<seq>` | session + current terms | C7-5, the person's OWN questions, newest first, 20 a page: `{ questions, next_before }` |
| `GET /client/requests?before=<cursor>` | session + current terms | C7-5b, kind, date received and state of the retainer's client-door requests, newest first, 20 a page: `{ requests, next_before }` |
| `GET /client/pieces` | session + current terms | C7-5, the pieces Donna may cite now: title, marked version, date of the mark |
| `GET /client/pieces/:pieceId` | session + current terms | C7-5, the TEXT of one piece (the same text Donna reads); no file |

### The second factor is required, from the first day

Completing an invitation needs the code of the second factor: there is no account without it. TOTP of RFC 6238
(HMAC-SHA-1, 6 digits, 30 s step), secret of 160 random bits in base32, accepted at the current step and one step
before and after (±30 s; each candidate step is compared in constant time). The page shows a QR code (drawn by the
server as an SVG image) and the key to type by hand. The secret is made on the first ask and **bound to the
invitation** (`client_account_totp_setups`, one per invitation), so a reload shows the same code; it is not active
until the invitation is completed. It is stored **encrypted** (AES-256-GCM, with the helper `encryptString` of
`lib/mcp/client.ts`, keyed by `MCP_CONNECTORS_ENCRYPTION_SECRET` or `USER_API_KEYS_ENCRYPTION_SECRET`: the same
secret the firm's provider keys and connectors use).

**A code works once.** The step a code matched is recorded per account (`client_account_totp_uses`, insert-only,
`unique (account_id, step)`) when the code is accepted, at a sign-in and when completing an invitation. A step already
used is refused (the unique row decides a race between two requests), and so is any step lower than the last one used,
so an older code still inside the window cannot follow a newer one. The refusal is the same as for a wrong code (the one
generic sign-in failure; the same `client_totp_code_invalid` at completion). A code is claimed only when everything else
is right, so a wrong password burns none. Consequence for the person: after completing the set-up, the first sign-in needs
the next code (up to 30 s later); the same after a re-invitation, whose steps count against the same account.

### Password

At least 12 and at most 128 characters (counted as characters, after NFKC normalization), not equal to the email;
**no composition rules**. Stored with `scrypt` of `node:crypto` (N = 2^15, r = 8, p = 1, 64-byte key, 16-byte random
salt), as the encoded value `scrypt$N$r$p$salt$hash` (base64url), so the cost can be raised later and old hashes
still verify. Verification is asynchronous and compares in constant time; a stored value with parameters out of
bounds never verifies. Nothing logs a password, a code, a secret, a token or an email.

### Signing in

`POST /client/session { email, password, totp_code }`. **Any wrong field, an email that names nothing, an account
with no credentials yet, a person who was removed, a firm with the switch off: the same 401 `client_sign_in_failed`**,
with the same work done: every sign-in checks exactly five password-and-code pairs, the missing ones against a hash and a
secret nobody holds, so the time says nothing about whether the email exists or how many accounts share it. A person who has
accounts in more than one matter (same email, at most five) signs in to the one whose password and code match.
Limits (rule 6; the address comes only from the trusted proxies, `TRUST_PROXY_HOPS`): **10 refused attempts per account and
client address, and 100 per account across addresses, per 15 minutes** (`RATE_LIMIT_CLIENT_SIGNIN_ACCOUNT_MAX`,
`RATE_LIMIT_CLIENT_SIGNIN_GLOBAL_MAX`, `RATE_LIMIT_CLIENT_SIGNIN_WINDOW_MINUTES`; the key is a digest of the email normalized exactly as the account lookup normalizes it, `lib/clientEmail.ts`, so every
spelling of one address, Unicode forms included, shares one budget). Completing an
invitation: **10 refused attempts per invitation** per 15 minutes whatever the address
(`RATE_LIMIT_CLIENT_COMPLETE_MAX`), because the code is six digits. The routes also pass the invitation page's per-address limit.

### Recovery is a new invitation

There is no self-service reset and no recovery codes. A person who lost their password or their authenticator asks
the firm, who sends the invitation again («Reenviar invitación»). **Completing the new invitation replaces the
password and the second factor** (a new credentials row; the newest is in force) and, in the same database statement,
**ends every open session of the account**. Nothing changes until it is completed: the old credentials keep working
until then.

### The session

On signing in or completing an invitation the server sets the cookie `litt_client_session`: 32 random bytes
(base64url), **only its SHA-256 is stored** (`client_sessions`). `HttpOnly`; `Secure` (except in tests and development,
`NODE_ENV !== "production"`); `SameSite=Strict`; **`Path=/api/client`**, which is what the browser sees (the web app
forwards `/api/*` to the backend, whose namespace is `/client`), so the cookie is sent to no page and to no firm route;
`Expires` at the session's absolute end. **Absolute life 7 days, idle limit 12 hours.** `last_seen_at` moves forward
at most once a minute.

A session row is **operational, not audit**: the only column that ever changes is `last_seen_at` (the database refuses
any other update, a move backwards, a delete and a truncate), because the idle limit needs it. Ending a session is an
**insert-only revocation** (`client_session_revocations`: `signed_out`, `credentials_reset`, `account_unusable`); no
audit row is ever updated.

`requireClientSession` (`backend/src/middleware/clientSession.ts`) runs on every route after sign-in: it loads the
session from the cookie, asks `isClientAccountUsable` **now** (removing the person, the end of their 12 months, an
archived matter, a matter that is no longer a retainer, a closed account or the firm's switch off end access at the next
request; the session is then revoked, so it does not come back if the switch is turned on again or the person is added
again), and checks the account accepted the **current** client terms (403 `client_terms_acceptance_required`, with
`params.terms_version`). It puts the firm in `res.locals.clientOrgId` for the guard. A read that fails fails closed.
Only signing out and accepting the terms run before the current terms are accepted.

**Origin check (CSRF, in depth):** every request of the namespace that is not a GET, HEAD or OPTIONS must carry the app's
own origin (`FRONTEND_URL`) in `Origin`, or it is refused 403 `client_origin_refused` before anything is read
(`middleware/clientOrigin.ts`).

### The client terms and the «pending» gate

The client has terms and a privacy notice of their own, separate from the firm users' Terms (`LEGAL_VERSION`). **Legal has
not written them.** The mechanism ships with the version `CLIENT_TERMS_VERSION = "pending"` (`backend/src/lib/clientTerms.ts`):

- the firm's switch **refuses to turn ON** while the version is `pending` (409 `client_terms_pending`; the settings say why);
  a firm that had it on can always turn it off;
- the second factor's secret and completing an invitation are refused (409 `client_terms_pending`), and the database
  refuses to record an acceptance of `pending` (`client_terms_acceptances`, one per account and version, insert-only);
- `/client/terms` shows its title and «El texto de estos términos está pendiente de revisión legal» only outside production;
  in production the path does not exist. Nothing is reachable in production anyway, because the switch cannot be on.

When legal delivers the text: set the version in `clientTerms.ts`, add the text next to it and the page; every account then
accepts again on its next request (403, then the landing asks). Tests replace the version with `setClientTermsVersionForTests`.

### Rule 12 and the Terms gate

A client does not go through `requireAuth`, so the firm's Terms gate (`TERMS_GATE_ALLOW_LIST`) is not touched. The
client router is **not exempt as a whole**: each of its routes is listed with the reason, and a session route must pass
`requireClientSession`, which enforces the client terms.

### The pages

`/client/invitation/[token]` (the setup form: password, QR code with the key to type, code, checkbox with the terms version),
`/client/sign-in` (no «forgot my password»: it says to ask the firm for a new invitation), `/client` (after signing in, since C7-5:
the portal below; it also asks to accept new terms, also when they move while the portal is open) and
`/client/terms`. All in es-MX and en-US.

## What a client sees and asks (C7-5)

The client's portal is a **third door of the same assistant core** as «Probar como cliente» (`prueba`) and the WhatsApp group
(`whatsapp`): `answerClientQuestion` with `door: "portal"`. No logic of answers, pieces, cap, escalation or record is written
again (`client-library.portal.ask.ts` only decides who it acts for and what leaves). Nothing here turns anything on: the firm's switch
still cannot be turned on while the client terms are «pending».

### Whom it acts for

Like the WhatsApp door acts for whoever assigned the group (`assigned_by`), the portal acts for **the lawyer who created the client's
account** (`client_accounts.created_by`, the one who invited the person). That person's access gates every piece (rule 2,
`keepReadableDerived`), the work is charged to their firm, and a request, if one is made, is made in their name. Before the core runs the
portal asks, with the helper the WhatsApp door uses (`checkIntakeTarget`), that they can still write in the matter.

**When they cannot** (they left the matter, their seat changed): the portal has no W-3 to hand the message back to, and handing it over
needs that same person's access. So no model is asked, no request is made and no place of the monthly cap is taken. The question IS
recorded in the same record (door `portal`, the account, result `escalated`, reason `unavailable`, no request, the question and what was
sent), so the matter's team sees it under «Conversaciones con Donna» with the label «Sin respuesta y sin solicitud». The client gets
`{ result: "unavailable", text, citations: [] }` with a fixed phrase of its own that does **not** say the question was passed on:
«Donna no puede responder por ahora. Comunícate con tu despacho.» (`PORTAL_UNAVAILABLE_REPLIES`; English: «Donna can't answer right now.
Please contact your firm.»). The firm's remedy is to **remove the person and add them again**: that closes the account and a new one is
bound to whoever invites them.

### The record, the cap and one request per send

- `client_assistant_events` (migration `20261213_09_litt_client_portal_door.sql`): `door` also accepts `portal`; `client_account_id` names the
  account that asked, required for that door and null on every other (`client_assistant_events_account_shape`), and an account of the SAME
  matter (foreign key on `(client_account_id, matter_id)`). Never an email: the address stays in `client_accounts`. A portal hand-over may name
  its request (`client_assistant_events_request_shape`).
- **One cap.** The portal reserves its place in the matter's monthly cap like WhatsApp (`reserveAnswer`, `reserve: true`; the reservations'
  `door` accepts `portal`). With a cap of N, N answers between WhatsApp and the portal use it up and the next portal question is handed over
  as `cap_reached`.
- **One request per send.** The browser makes a UUID v4 (`client_message_id`) for each send and keeps it for a retry of the same text. The
  escalation key is `escalationIntakeKey("portal", "<accountId>:<client_message_id>")`: the same send, repeated, makes ONE request; the same id
  from another person is another send. An id that is not a UUID v4 is 400 `client_message_id_invalid`.
- **A repeated send is answered from its record (C7-5b).** The record of the question keeps the browser's `client_message_id`
  (`client_assistant_events.client_message_id`, migration `20261214_01_litt_portal_send_id.sql`; null on every other door; unique per account). A
  send that already has its record, answered, handed over or «unavailable», is returned as recorded: the same text and the pieces it rests on
  (read again under rule 2), with no second call to the model, no second place of the cap and no second record. Two sends of the same id racing
  each other: the unique index refuses the second record and that send returns the first one.
- **The lawyer loses the matter between the check and the request (C7-5b).** If the person Donna acts for passes `checkIntakeTarget` and then
  loses write before the request for the lawyers is made, the request is refused (`EscalationRefusedError`) and the portal falls to the SAME
  recorded `unavailable` path as a failed check (the record and the fixed phrase), never a 500. A failure of the system is still a failure.
- **What the client is told.** `text` is exactly what the record keeps as sent: Donna's answer (with the pieces it rests on in `citations`),
  the fixed hand-over phrase (`escalated`: the lawyers have the question) or the phrase above (`unavailable`). Never a reason, a request, a person of
  the firm, a model or a provider's error. `locale` (`es-MX` by default, `en-US`) picks the language of the fixed phrases.

### Their own history

`GET /client/questions` returns only rows of door `portal` that name **the account of the session**, newest first, 20 a page
(`?before=<seq>`, 400 `client_questions_bad_page` for a bad cursor). Never another person's question of the same client, never WhatsApp's, never
the lawyer's test. A cited document is shown only while the lawyer the portal acts for can still open it (rule 2); a result with no request that
reads `unavailable` is shown as such. A person removed from the list has no session any more (401): the access is judged on every request.

### The state of the requests (C7-5b)

`GET /client/requests?before=<cursor>` answers `{ requests, next_before }`, newest received first, 20 a page (`next_before` is `"<received_on>.<id>"`; any
other cursor is 400 `client_requests_bad_page`). Behind the same session, terms and switch guards as the rest (`CLIENT_PORTAL_ROUTE_LIST`).

**Which requests.** Those of **the retainer of the account** that came in through **a door of the client**, told by structured data and never by text:
`matter_requests.origin = 'client_donna'` (an escalation of Donna: WhatsApp group or portal) or an `intake_key` that starts with `whatsapp:` (a request
the assigned WhatsApp group made, W-3). It is the state of the retainer, not only of this person's questions. **Left out in v1:** the ones that came in by
email (the sender may be anyone: there is no structured link to an authorized person) and the ones the firm made by hand. Never another matter's.

**What is shown of each**, a closed list built field by field (`requests.client.ts`): `id`, `type_name` (the name the firm gave the type; null when it
was never renamed) and `type_seed_key` (the default type, which the page words in the reader's language), `received_on`, `status` and `closed_on`.
The firm's six states reach the client as four: `received` → `received`; `in_review`, `with_client`, `with_counterparty` → `in_progress`; `closed` →
`answered`; `cancelled` → `cancelled` (the page says «recibida», «en proceso», «respondida», «cancelada»). **Never:** title, the client's question,
the reason it was handed over, urgency, who has it or their level, notes, rounds, documents, playbooks, who created it. A test holds the exact list of
keys and fills every internal column of the rows to see that none leaks.

### The pieces and their text

`GET /client/pieces` lists exactly the pieces `answerClientQuestion` may cite now (`chooseCountingPieces`, shared with the core: current version,
the bytes the mark was given for, not in the Papelera, not archived, readable by the lawyer the portal acts for, at most 20, newest first) and the
lawyer's answers saved as pieces. `GET /client/pieces/:pieceId` returns the **text** of that version, the same text the model is given
(`readMarkedText`); there is no download and no file in v1. A piece of another matter, unmarked, replaced, unreadable, with no text ready, or that does
not exist is the same 404.

### Limits

`POST /client/questions` is one model call on the firm's key: **20 per 15 minutes per account** (`RATE_LIMIT_CLIENT_QUESTION_MAX`,
`RATE_LIMIT_CLIENT_QUESTION_WINDOW_MINUTES`; in the portal's router, where the session is known) and **60 per client address** (`RATE_LIMIT_CLIENT_QUESTION_ADDRESS_MAX`; in
`app.ts` with the other client limits, the address coming only from the trusted-proxy chain, rule 6). The question has at most 1,500 characters
(`QUESTION_MAX_CHARS`; 400 `client_question_required`, `client_question_too_long`).

### The page

`/client`: the greeting and the firm, a short notice (Donna answers only from what the firm marked for the client; if she cannot, she passes the question to
the lawyer), the box to ask, «Tus preguntas» (the person's own, with «Cargar más» and the pieces each answer rests on, each opening its text),
«Tus solicitudes» (C7-5b: kind, day received and state in plain text, with «Cargar más» and an empty state), and «Lo que Donna puede leer» (the pieces; a piece opens as plain text). es-MX and en-US, tú. For the lawyer, «Conversaciones con Donna» shows the
door «Portal» and the name of the authorized person of that account.

### Texts new for the client (for legal)

The fixed phrase «Donna no puede responder por ahora. Comunícate con tu despacho.» / «Donna can't answer right now. Please contact your firm.»,
the notice above, and the portal's screen texts (`clientAccess.portal.*` in both catalogs, including «Tus solicitudes» of C7-5b: its subtitle «Las
solicitudes que llegaron a tu despacho por WhatsApp o por este portal, y en qué van. Aquí solo ves el tipo, la fecha y el estado.», «Recibida el {fecha}»,
«Estado: recibida / en proceso / respondida el {fecha} / cancelada el {fecha}» and the empty state «Todavía no hay solicitudes.»). The hand-over phrase is the existing one.

### What is still not possible

No notifications, no detail of a request, no requests made by email or by hand in the client's list, no file download. In production nothing here
is reachable: the firm's switch cannot be turned on until legal delivers the client terms. The invitation email goes out only
when the SMTP settings are set (above). Nothing in these tables is deleted automatically (retention is an open decision,
TD-008). Password hashes of replaced credentials stay in the insert-only table.

## The client's own AI app (C7-6)

A client can connect their own Claude or ChatGPT to their matter. It is the lawyers' MCP server with another **resource** and another **holder**
([`mcp-server.md`](mcp-server.md), «The client's resource»): the same authorization server and OAuth code (registration, CIMD, PKCE `S256`, `iss`, one-use
codes and refresh tokens, revocation by reuse, opaque hashed tokens, RFC 7009), the resource `<LITT_MCP_PUBLIC_URL>/client-mcp`, and a connection that belongs to a
**client account**, never to a firm user. Nothing here turns anything on: the client terms are still «pending», the firm's switch cannot be turned on,
and `LITT_MCP_SERVER` still rules every MCP route (off: 404).

- **Consent, under the client's session.** `/oauth/authorize` with `resource=…/client-mcp` sends the browser to `/client/connect/authorize?request=<id>`, a page of the
  portal. The person is already signed in with password and second factor (C7-4); without a session they sign in and come back (`?next=` accepts only that one address).
  The page shows the app, where it sends the person back to (with the notice for an app on their own machine), what it asks (`litt.client.read`, `litt.client.send`) and a
  fixed notice: the app is a service of its provider, not of LiTT or of the firm, and what it reads from the portal is sent to that provider. Reading is the base of every
  connection; sending drafts is the person's to add. The API is `GET /client/connect/authorizations/:id` and `POST …/decision` (client session, the app's Origin, the current client
  terms). A firm user can never approve a `/client-mcp` request and a client can never approve a `/mcp` one: each reads the other's as one that does not exist.
- **«Apps conectadas»** (the portal, `GET /client/connections`, `DELETE /client/connections/:id`): the person's live connections with what each may do and its dates, and
  «Quitar acceso». Revoking cuts the app at its next call. **Signing out of the portal does NOT cut a connection** (like the lawyers'): the connection is its own
  credential and the section says so. Removing the person, their 12 months ending, closing the account, the firm's switch off or an archived matter cut it at the next call
  too: the gate asks `isClientAccountUsable` and the client terms on every call, and nothing is cached.
- **The questions an app asks are the portal's** (`ask_donna`, door `mcp`): the same core, acting for the lawyer who created the account, with the same «unavailable»
  path, the same monthly cap of the matter (a place is taken from the one count, whatever the door), and the same record. The same question (compared without case or
  extra spaces) from the same account on the same day (Mexico City) is ONE send: it finds the record the first one made and returns it, with no second model call,
  no second place of the cap and no second request. The person's own history in the portal shows their questions of both doors.
- **A draft to the lawyer** (`send_draft_to_lawyer`): see [`mcp-server.md`](mcp-server.md). One request per file, marked as an unreviewed draft of the client; it shows in
  «Tus solicitudes» like the requests of the other doors of the client (its `intake_key` starts with `client_mcp:`: structured data, never text).
- **For the lawyer**, «Conversaciones con Donna» shows the door «Claude/ChatGPT» and the name of the authorized person.

### Limits of the client's MCP

Per connection: 60 reads a minute and 20 writes (a question to Donna or a draft) every 15 minutes (`RATE_LIMIT_CLIENT_MCP_READ_MAX`, `…_READ_WINDOW_SECONDS`,
`…_WRITE_MAX`, `…_WRITE_WINDOW_MINUTES`); new drafts to the lawyer: 10 a day per account and 30 per matter (`RATE_LIMIT_CLIENT_MCP_SEND_MAX`, `…_SEND_MATTER_MAX`; in memory, per
process, like the MCP's own budgets). A file already sent costs nothing.

**These ceilings are per process.** The per-connection budgets (`takeGrantBudget`), the daily limits of new drafts and the limiters of sign-in, invitation and question are tables in the memory of
the backend, not rows in the database: production runs **one backend replica** (as [`mcp-server.md`](mcp-server.md) already assumes for the MCP slots), so each is exactly the number above.
With two replicas each would count on its own and the real ceiling would be that number times the replicas; moving them to a table is the day that changes (no table exists for it today, on purpose).
A restart empties them. What does NOT depend on the process, and holds with any number of replicas, is the monthly cap of answers (a database count shared by WhatsApp, the portal and the MCP)
and «one request per send» (a unique key of the database).

### Texts new for the client (for legal), C7-6

`clientAccess.connect.*` (the consent page: «Conecta {client} con tu portal», the return address, the notice for an app on their own computer, what each permission
does, «Lo que redactes con la app llega a tu abogado como borrador sin revisar, hasta que él lo revise.», and the provider notice «{client} es un servicio de su proveedor, no de LiTT
ni de tu despacho. Todo lo que la app lea de tu portal se envía a ese proveedor, que lo trata según sus propias condiciones.»), `clientAccess.portal.connections.*`
(«Apps conectadas»; «Cerrar sesión en el portal no desconecta tus apps. Quita su acceso aquí.»), the two sentences of `errors.code` (`mcp_invalid_scopes`, `connection_not_found`),
and, for the client's own AI, the **server instructions** and the tool descriptions of `/client-mcp` (English, in `mcp.client.endpoint.ts` and `mcp.client.tools.ts`), which tell the
AI that answers come only from what the firm marked, that what the client writes with it is an unreviewed draft, and how to hand it to the lawyer. The title the lawyers see on a draft starts with
«Borrador del cliente (sin revisar): ». All in es-MX and en-US, tú.

## Closing the layer (C7-7)

**What exists.** The firm's switch (C7-1), the account of a person already authorized (C7-2), the invitation by email (C7-3), password + mandatory TOTP + client terms + session (C7-4), the portal where the client asks Donna,
reads their own history and the pieces as text, and sees the state of their requests (C7-5, C7-5b), and the client's own AI app (`/client-mcp`, «Apps conectadas», `send_draft_to_lawyer`, C7-6). All of it is
behind the switch, which refuses to turn on while the client terms are `pending`.

**What the closing proof shows** (`clientMcp.routes.test.ts`, «C7-7»; the same invariants over WhatsApp are in `clientLayer.e2e.routes.test.ts`): with two retainers of one firm, each with its own person and account,
(1) the one never reaches the other, by portal and by MCP: pieces, text, what the model is given, history, requests and drafts; (2) a revocation counts on the very next call of a session or a token already
open (removing the person, closing the account, archiving the matter, the firm's switch), touches nobody else, and revoking one connection in «Apps conectadas» cuts only that one; a portal session that met an
account not usable is revoked for good (the person signs in again), a connection is judged anew at every call; (3) one monthly cap per matter is shared by WhatsApp, the portal and the MCP: the next question of
any door is handed over as `cap_reached` with no model call, the lawyer's own test spends none and the other matter does not feel it.

**What is missing to turn it on** (nothing in code): (1) legal writes the client terms and the notice to the client (account privacy notice; that the client's AI app is a service of its provider) and
(2) `CLIENT_TERMS_VERSION` is set to the version of those terms, which lifts the `pending` gate; then the owner turns the switch on for one test firm and tries it with a real Claude and a real ChatGPT.
Until then no firm can turn the switch on, no invitation can be accepted and nothing here is reachable.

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
and `membershipStepUp.test.ts` (the second factor on the switch and on the invitation). `clientAccess.routes.test.ts` pins its clock (Date only) in the middle of a 30-second step: the second factor is a function of the step, and a test that computed its codes and its expected steps across a boundary failed once in a while.
C7-5: `clientPortalQuestions.routes.test.ts` (asking, the own history, the pieces and their text, the lawyer who lost the matter, the shared cap, one
request per send), `clientPortalQuestions.rateLimit.test.ts`, `clientPortalDoor.migration.test.ts` and `clientPortalDoor.postgres.test.ts` (the record's checks),
`clientSessions.slots.test.ts`, and the frontend suites `client-portal/ClientPortal.test.tsx` and `app/client/page.test.tsx`.
C7-6: `clientMcp.routes.test.ts` (the OAuth flow of `/client-mcp` end to end, a token good for one resource only, nobody of the other kind approving, the account ending the connection, the shared
cap, one send per question a day, the own history, one request per file, its bounds), `clientMcp.migration.test.ts`, `mcp.scopeDeclared.test.ts` (the client's tools declare scope and lane), `clientRouteGuard.test.ts`, and the
frontend suites `app/client/connect/authorize/page.test.tsx` and `client-portal/ClientPortalConnections.test.tsx`.
C7-5b: `clientPortalRequests.routes.test.ts` (which requests, the closed list of keys, the six states as four, another matter's, paging, the guards),
the reservations of C7-5 in `clientPortalQuestions.routes.test.ts` (a lost write is an «unavailable» record, a repeated send is answered from its record),
`clientPortalSendId.migration.test.ts`, the send-id check in `clientPortalDoor.postgres.test.ts`, and the frontend sections of `ClientPortal.test.tsx`.
C7-4: `clientAccess.routes.test.ts` (set-up, sign-in, sessions, re-invitation, client terms, Origin),
`clientAccess.rateLimit.test.ts`, `clientSessionIsNotAFirmSession.routes.test.ts` (real `requireAuth`), `clientCredentials.test.ts`
(password policy, scrypt, TOTP with fixed times and the RFC 6238 vectors), `clientAccess.migration.test.ts`,
`clientAccess.postgres.test.ts`, `clientInvitations.inviteLimit.test.ts` («Invitar al portal» is limited to 20 an hour per person asking
and per matter, `RATE_LIMIT_CLIENT_INVITE_MAX`), and the client section of `termsGate.test.ts`.
C7-3: `clientInvitations.routes.test.ts` (who invites, the hash, one open invitation, the
page of an invitation, removal), `clientInvitations.rateLimit.test.ts`,
`clientInvitationMail.test.ts` (the email, both languages), `smtpTransport.test.ts` (the SMTP adapter, mocked),
`clientInvitations.postgres.test.ts` (constraints, triggers, insert-only, privileges) and
`clientLibraryStepUp.routes.test.ts` (the second factor on «Invitar al portal»).
