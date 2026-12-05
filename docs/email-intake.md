# Requests mailbox over IMAP (Donna, layer 5, slice 1)

**Status:** Built, not deployed. No flag: it does nothing until an owner or admin connects a mailbox.

A firm connects **one dedicated mailbox** (for example `solicitudes@firm.mx`, never a
lawyer's personal email). LiTT reads the new mail of one folder and turns it
into **draft requests** of a retainer matter for a lawyer to review. **Nothing is
ever sent back**: no reply, no receipt, no flag, move or deletion in the mailbox.
Donna only proposes, as she does for a request made by hand.

## Decisions (owner, 2026-12-04)

- IMAP comes before Gmail: firms use IMAP. It is built in parallel to WhatsApp.
- Nothing is answered automatically; a lawyer reviews; Donna only proposes.
- The firm is the controller of the mail and LiTT its processor; the mailbox
  provider is the firm's, not a LiTT sub-processor. The conditions of the legal
  opinion are kept in the product: a dedicated mailbox (the screen says so), new
  mail only, minimal retention, no reply, and the credential deleted when the
  mailbox is disconnected.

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
| `senderAuthenticated` (and `aligned`) | a rule only speaks for a sender the receiving mail system vouched for |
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
   `starttls` (must succeed), user, app password and the folder. The connection
   is tried first; a mailbox that does not work is not saved. The password is
   encrypted with the connectors' key (AES-256-GCM, three columns) and is never
   returned or logged. **Test connection** (`POST .../mailbox/test`) tries it
   without saving and returns the folders to choose from, once every five
   seconds per firm (`429` otherwise).
2. **Poll** (job `email_intake.poll`, queued by a one-minute sweep for each
   mailbox due: every 2 minutes, every 15 when it failed). No IDLE. The mailbox
   is opened **read-only**. The first poll only records where "new" starts
   (UID of the last message, and the folder's UIDVALIDITY): **mail already in the
   folder is never read.** Each poll reads **headers only** of at most 100 new
   messages. A changed UIDVALIDITY starts over the same way.
3. **Record** (table `email_intake_messages`): one row per message, keyed by the
   hash of its Message-ID (or of its folder position when it has none), unique per
   firm, so a copy is recorded once. Automatic mail is skipped. A row holds
   sender, subject, date, size and whether the sender was verified; **never a
   body or an attachment**.
4. **Route.** A firm rule (`email_intake_rules`: one sender address or one domain,
   subdomains included, the exact sender wins) sends the message to its matter,
   **only when the mail system vouched for the sender** (Authentication-Results
   DMARC, or SPF/DKIM aligned with From); a forged From never reaches a client's
   matter. At most 20 messages per poll go to matters by rule. Anything else
   waits in the **unassigned inbox**, with its sender, subject and date.
5. **The unassigned inbox** is read by owners and admins (`GET .../messages`). One
   chooses a matter they own or edit (`POST .../messages/:id/assign`) or discards
   the message (its sender and subject are deleted). Until then **nobody reads the
   message body, not Donna or an AI provider**. **A message nobody accepts is
   deleted after 30 days** (hourly sweep); delivered messages keep only a row
   with no sender or subject.
6. **Deliver** (job `email_intake.deliver`). The person the work is done for (the
   rule's author, or whoever sent it from the inbox) must **still be an owner or
   editor of a private retainer matter** at that moment, or the message goes
   back to the inbox with a reason. The message is read from the mailbox (never
   beyond 20 MB), decoded by the **isolated parser process** (`mailParse`
   operation; `mailparser` never runs in the API process), and becomes:
   - a **draft request** (type "other", complexity "standard", received, nobody
     assigned, titled with the subject; event `created` with `channel: email`);
   - the text as a Markdown note (`source: email_intake`) and each attachment of
     an allowed type (`ALLOWED_DOCUMENT_TYPES`; at most 10 of 15 MB; names made
     safe; a `.docx` that is not a Word package is left out, as an upload of it
     would be refused) as documents of the matter, each asking the firm's storage limit
     (`requireStorageRoom`, inside `storeDerivedDocument`); a file that does not
     fit is counted as left out and the rest are kept;
   - all linked to the request as **round 1** (the email is one round, so the
     round count does not grow);
   - **Donna's triage runs exactly as for a request made by hand**
     (`scheduleAutoTriage`: the project's Donna switch, the month's cap, the
     egress record), after a short bounded wait for the text to be indexed.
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
ledger): `email_intake_mailboxes` (one per firm), `email_intake_rules`,
`email_intake_messages`, and `'email_intake'` as a `document_versions.source`.
RLS is on with no policy and the browser has no privilege: only `service_role`
reads and writes. Every change (connect, disconnect, rule added or removed,
message assigned, discarded or delivered, a poll that received mail) is one
`audit_events` row (insert-only) with ids, hosts and counts, never a password,
sender, subject or text.

## Limits

2 minutes between polls; 100 headers per poll; 20 rule deliveries per poll; 20 MB
per message; 10 attachments of 15 MB; 50,000 characters of text; 100 rules per
firm; 200 messages listed. Memory is bounded: a poll holds header data only, and
one message source is held at a time.

## Egress and safety

The host is typed by a person, so it is resolved and refused when any address is
private, loopback or a metadata address (`lib/privateIp.ts`); the connection goes
to the address that was checked. Certificates are always verified (TLS 1.2 or
later). Text that comes from the server is bounded before it is scanned. The
email's text reaches a model only through Donna's triage, which already fences
and bounds document text (`promptFence`).

## Tests

`backend/src/modules/email-intake/__tests__/` (pure rules, the IMAP adapter
against a mocked client, settings, polling, inbox, delivery, routes with step-up
and roles, the migration text), `backend/src/lib/extraction/__tests__/mailParse.test.ts`
(a real MIME through `mailparser`), and
`frontend/src/app/components/requests/EmailIntakeSettings.test.tsx`.

## Not here

Gmail and Outlook APIs, IDLE, replies or receipts, reading the inbox history,
personal mailboxes, an inbox body preview, WhatsApp (another slice).
