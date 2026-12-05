# Requests mailbox over IMAP (Donna, layer 5, slice 1)

**Status:** In production since 2026-12-04. No flag: it does nothing until an owner or admin connects a mailbox.

A firm connects **one dedicated mailbox** (for example `solicitudes@firm.mx`, never a
lawyer's personal email). LiTT reads the new mail of its **inbox only** and holds
each message **«Por revisar»** in the firm's intake inbox (owners and admins),
outside every client matter. **A lawyer accepts it** (one click into the matter a
rule suggested, or another matter); only then is a **draft request** made in that
matter. **Nothing is ever sent back**: no reply, no receipt, no flag, move or
deletion in the mailbox. Donna only proposes, as she does for a request made by hand.

## Decisions (owner, 2026-12-04)

- IMAP comes before Gmail: firms use IMAP. It is built in parallel to WhatsApp.
- Nothing is answered automatically; a lawyer reviews; Donna only proposes.
- The firm is the controller of the mail and LiTT its processor; the mailbox
  provider is the firm's, not a LiTT sub-processor. The conditions of the legal
  opinion are kept in the product: a dedicated mailbox (the screen says so), the
  inbox only, new mail only, every message «Por revisar» until a lawyer accepts
  it (Donna and AI providers do not read it before), no reply, and the credential
  deleted when the mailbox is disconnected. The screen shows the legal text U2
  (private `textos-propuestos.md`) with one change: its 30-day deletion sentence
  is replaced by «stays «Por revisar» until a person discards it», because
  retention is not decided (next section).

## Not decided by the owner (safe defaults here)

- **Direct routing by rule is NOT built.** A rule is a *suggestion*: it
  pre-selects the matter in the «Por revisar» inbox. Whether a rule may send mail
  straight to a matter, without a lawyer's acceptance, is an open decision of the
  owner; it conflicts with legal condition R4-3 and with U2. If it is approved, it
  would be one switch per rule at the poll, as a separate change.
- **Retention is undecided (TD-008).** There is **no automatic deletion**: a
  message waits «Por revisar» until a person accepts it or discards it. The legal
  draft asks for 30 days (R4-4), but `docs/TECHNICAL_DEBT.md` TD-008 forbids adding
  automatic deletion of real data without a recorded decision, and there is none.
  Until there is, a waiting message is kept (sender, subject, date, size and
  attachment names; never a body).

## What MikeGC had (and what was reused)

MikeGC (`open-legal-products/mikegc`, AGPL-3.0, commit `a2a520710e7f`) has an email
intake for **Microsoft Graph (Outlook) and the Gmail API**, in
`backend/src/modules/intake/` (`intake.mailbox.ts`, `intake.mail.ts`,
`intake.outlook.ts`, `intake.gmail.ts`). **It has no IMAP**: its mailbox
connection is a union of `graph` and `gmail`
(`intake.validation.ts`, `intakeMailboxConnection`), and its test refuses
`provider: "imap"` (`intake.automation.test.ts`). It also acknowledges and replies
by email, which LiTT does not.

Ported (adapted) from `intake.mail.ts` and `intake.inboundPayload.ts` into
`backend/src/modules/email-intake/emailIntake.headers.ts`, which keeps the
MikeGC notice in its header:

| Function | Use here |
|---|---|
| `isAutomaticMail` | skips out-of-office, list and bulk mail |
| `senderAuthenticated` (and `aligned`) | a hint that the mailbox's own mail system vouched for the sender. **Changed from MikeGC's:** only the header of the mailbox's trusted authserv-id is read (Flow, 3). MikeGC's original reads the first `Authentication-Results` header whatever its authserv-id, so a sender-written header is believed when the provider adds none |
| `normalizeMessageId` | the key of a message |
| `headerValue`, `headerValues`, `cleanText`, `clip` | header and text helpers |

The design idea reused: one record per message keyed by its Message-ID, a polling
job from the last position, and accepted-sender checks. Not reused: the Graph and
Gmail clients, the webhooks, the reply path.

## Library

`imapflow` 2.12.2 (MIT, published 2026-11-20) for the IMAP client and
`mailparser` 3.15.0 (MIT, published 2026-11-20) for the MIME parse. Both are
pinned exactly; each version and all new transitive packages were published more
than seven days before they were added. `imapflow` is created with
`logger: false`, so nothing of the session is logged.

## Flow

1. **Connect** (`PUT /orgs/:orgId/email-intake/mailbox`, owner or admin, second
   factor when the account has one): host, port, `tls` (implicit TLS) or
   `starttls` (must succeed), user, app password and, optionally, the **trusted
   authserv-id** (below). **Only the inbox is read**: there is no folder choice
   (legal R4-2). The connection is tried first; a mailbox that does not work is
   not saved. The mailbox is saved first and only then are the messages that
   waited under the old mailbox deleted (their UIDs cannot be read from the new
   one). The password is encrypted with the connectors' key (AES-256-GCM, three
   columns) and is never returned or logged. **Test connection**
   (`POST .../mailbox/test`) tries the inbox without saving, once every five
   seconds per firm (`429` otherwise).
2. **Poll** (job `email_intake.poll`, queued by a one-minute sweep for each
   mailbox due: every 2 minutes, every 15 when it failed). No IDLE. The mailbox
   is opened **read-only**. The first poll only records where "new" starts
   (UID of the last message, and the inbox's UIDVALIDITY): **mail already in the
   inbox is never read.** Each poll reads the **headers and the attachment names
   from the message structure** (never a body or an attachment) of at most 100
   new messages. A changed UIDVALIDITY starts over the same way.
3. **Record** (table `email_intake_messages`): one row per message, keyed by the
   hash of its Message-ID (or of its inbox position when it has none), unique per
   firm, so a copy is recorded once. Automatic mail is skipped. A row holds
   sender, subject, date, size, attachment names (at most 10) and whether the
   sender was verified; **never a body or an attachment**. Every row starts
   `pending`, **«Por revisar»**: no request exists and nothing is queued.
   - **Verified** is only a hint shown to the reviewer. `senderAuthenticated`
     reads **only an `Authentication-Results` header whose authserv-id is the
     mailbox's trusted authserv-id** (the same name, or a name under it:
     `mx.firm.mx` under `firm.mx`), and only the **topmost** one of those. A
     header a sender wrote, with another authserv-id or none, is never read, so a
     sender cannot get a pass by adding their own header. No configured id, no
     header from that system, or a failed check: not verified.
   - **The trusted authserv-id** is stored per mailbox and **shown** on the
     screen. It is **never learned from the provider** on connect or test (a
     learned value is one the provider's reply, or someone in between, could
     choose). An owner or admin sets it; if it is left empty it defaults to the
     IMAP host without its first name (`imap.firm.mx` becomes `firm.mx`).
     Providers that name themselves otherwise (Gmail uses `mx.google.com`) need
     it typed; until then their mail is simply not marked verified. Residual
     risk: if the provider adds no header of its own and a sender guesses the
     configured id, the sender's header would be read. That is why verified is a
     hint and never a gate. Changing it means connecting the mailbox again.
4. **Suggest.** A firm rule (`email_intake_rules`: one sender address or one
   domain, subdomains included, the exact sender wins) **pre-selects** a matter
   (`suggested_matter_id`, `suggested_rule_id`), **only when the sender is
   verified**. It does not move the message, queue anything, or give Donna the
   message.
5. **The «Por revisar» inbox** is read by owners and admins (`GET .../messages`):
   sender, subject, date, attachment names and the suggested matter (shown only
   to someone who can write in it). No body. One person either
   - **accepts** it (`POST .../messages/:id/assign`): one click on «Aceptar en
     <suggested matter>», or choosing another matter they own or edit. The row
     records `accepted_by` and the matter, the audit records
     `email_intake.message_accepted`, and the delivery job is queued; or
   - **discards** it («Descartar», `POST .../messages/:id/discard`): the row (its
     sender, subject and attachment names) is **deleted** and
     `email_intake.message_discarded` is recorded in the insert-only audit, with
     ids only. The mailbox itself is untouched.

   Until accepted, **nobody reads the message body, not Donna or an AI
   provider.** If the job cannot be queued the message goes back «Por revisar»
   with the code `queue_failed`. A delivered message keeps only a row with no
   sender, subject or attachment names.
6. **Deliver** (job `email_intake.deliver`, only after acceptance). The lawyer who
   accepted must **still be an owner or editor of a private retainer matter** at
   that moment, or the message goes back to the inbox with a reason. The message
   is read from the mailbox (never beyond 20 MB), decoded by the **isolated parser
   process** (`mailParse` operation; `mailparser` never runs in the API process),
   and becomes:
   - a **draft request** (type "other", complexity "standard", received, nobody
     assigned, titled with the subject; event `created` with `channel: email`);
   - the text as a Markdown note (`source: email_intake`) and each attachment of
     an allowed type (`ALLOWED_DOCUMENT_TYPES`; at most 10 of 15 MB; names made
     safe; a `.docx` that is not a Word package is left out, as an upload of it
     would be refused) as documents of the matter, each asking the firm's storage
     limit (`requireStorageRoom`, inside `storeDerivedDocument`); a file that does
     not fit is counted as left out and the rest are kept;
   - all linked to the request as **round 1** (the email is one round, so the
     round count does not grow);
   - **Donna's triage runs exactly as for a request made by hand**
     (`scheduleAutoTriage`: the project's Donna switch, the month's cap, the
     egress record), after a short bounded wait for the text to be indexed.

   The job is **idempotent**: the request id and the count of documents already
   stored and linked (`items_done`) are kept on the row, so a retry continues after
   them and never stores the text or an attachment twice. A busy parser is tried
   again, and after the last try the message returns with `parser_busy`.
7. **Disconnect** (`DELETE .../mailbox`): the credential row is deleted at
   once, with the messages waiting for review. The mailbox itself is untouched.

## Who can do what

| Who | |
|---|---|
| Owner or admin of the firm | everything above. A matter's name is shown only to someone who can open it. |
| Any other member (a pupil included) | `403 org_admin_required` on every route |
| Not in the firm; a personal space | `404` |

Every write asks `requireMfaIfEnrolled`. Every route authenticates with
`requireAuth`, so the Terms gate applies (`termsGate.test.ts`).

## Data

Migration `20261204_07_litt_email_intake.sql` (also in `schema.sql` and its
ledger, before `20261204_08`): `email_intake_mailboxes` (one per firm, with
`authserv_id` and no folder), `email_intake_rules`, `email_intake_messages` (with
`suggested_matter_id`, `suggested_rule_id`, `accepted_by`, `attachment_names`,
`items_done`), and `'email_intake'` as a `document_versions.source`. RLS is on
with no policy and the browser has no privilege: only `service_role` reads and
writes. Every change (connect, disconnect, rule added or removed, message
accepted, discarded or delivered, a poll that received mail) is one `audit_events`
row (insert-only) with ids, hosts and counts, never a password, sender, subject or
text.

## Limits

2 minutes between polls; 100 headers per poll; 20 MB per message; 10 attachments
of 15 MB; 50,000 characters of text; 100 rules per firm; 200 messages listed.
Memory is bounded: a poll holds header data only, and one message source is held
at a time.

## Egress and safety

The host is typed by a person, so it is resolved and refused when any address is
private, loopback or a metadata address (`lib/privateIp.ts`); the connection goes
to the address that was checked. Certificates are always verified (TLS 1.2 or
later). Text that comes from the server is bounded before it is scanned. The
email's text reaches a model only through Donna's triage, which already fences
and bounds document text (`promptFence`).

## Tests

`backend/src/modules/email-intake/__tests__/` (pure rules and the trusted
authserv-id, the IMAP adapter against a mocked client, settings, polling, inbox,
delivery, routes with step-up and roles, the migration text),
`backend/src/modules/documents/__tests__/documents.emailIntake.test.ts` (repeated
names, the storage limit), `backend/src/lib/extraction/__tests__/mailParse.test.ts`
(a real MIME through `mailparser`), and
`frontend/src/app/components/requests/EmailIntakeSettings.test.tsx` (including the
«¿Qué es esto?» that opens the guide `donna_email_intake`).

## Not here

Gmail and Outlook APIs, IDLE, replies or receipts, reading the inbox history,
personal mailboxes, an inbox body preview, direct delivery by rule (owner
decision pending), any automatic deletion (TD-008), WhatsApp (another slice).
