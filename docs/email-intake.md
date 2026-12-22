# Requests mailbox over IMAP (Donna, layer 5, slices 1 and 2)

**Status:** In production since 2026-12-04 (slice 1, PR #464). Slice 2
(the owner's decisions E1, E3 and E4 below: direct rules, authorized personal
mailboxes, automatic trusted authserv-id) is built in a later pull request and is
not deployed until that one is. No flag: it does nothing until an owner or admin
connects a mailbox.

A firm connects **one dedicated mailbox** (for example `solicitudes@firm.mx`, never a
lawyer's personal email). LiTT reads the new mail of its **inbox only** and holds
each message **«Por revisar»** in the firm's intake inbox (owners and admins),
outside every client matter. **A lawyer accepts it** (one click into the matter a
rule suggested, or another matter); only then is a **draft request** made in that
matter. The one exception is a rule an owner or admin switched to **direct to
Donna** (E1, below). **Nothing is ever sent back**: no reply, no receipt, no flag,
move or deletion in the mailbox. Donna only proposes, as she does for a request
made by hand.

## Decisions (owner, 2026-12-04)

- IMAP comes before Gmail: firms use IMAP. It is built in parallel to WhatsApp.
- Nothing is answered automatically; Donna only proposes.
- The firm is the controller of the mail and LiTT its processor; the mailbox
  provider is the firm's, not a LiTT sub-processor. The conditions of the legal
  opinion are kept in the product: a dedicated mailbox (the screen says so), the
  inbox only, new mail only, every message «Por revisar» until a lawyer accepts
  it (Donna and AI providers do not read it before; E1 is the one exception), no
  reply, and the credential deleted when the mailbox is disconnected. The screen
  shows the legal text U2 (private `textos-propuestos.md`) with two changes: its
  30-day deletion sentence is replaced by «stays «Por revisar» until a person
  discards it» (E2), and «a lawyer accepts it» has the exception of E1.

### Who pays and which model runs a direct message (D-MODEL, 2026-12-05)

A message a **direct rule** sends has no person behind it: the rule's creator is only
the acting identity of the request. Donna's work on it (the strategy, the questions and
the documents to draft; the classification stays with Jev on the platform's key) runs
**only** on the firm's «Modelo de Donna» and the firm's own saved key
(`resolveDonnaChannelRoute`; `TriageContext.channel`), never on the creator's chat
model or key and never on the deployment's.

- The owner or an administrator sets it in Ajustes del despacho › «Modelos y búsqueda
  del despacho» (`PUT /orgs/:orgId/model-defaults { donna_model }`, second factor when
  enrolled, one `org.model_search_defaults.changed` event with the old and the new
  value). The server accepts only a model that runs on a key the firm itself saved.
- **The request does not wait for Donna** (owner decision, 2026-12-06). Mail that matches a
  direct rule reaches the requests list even when the AI part is missing: the rule does what
  the firm configured. When Donna is on in the matter's project and the firm has no Donna
  model or no key of its own for it, the job still makes the request exactly as it does
  otherwise (same acting identity, matter, documents and audit), marks the message delivered
  by the rule, and **does not start Donna's triage**: nothing goes to any model, Jev
  included, and no run takes a place in the month's cap. The audit event
  `email_intake.message_delivered` records `donna_not_run: donna_model_missing | donna_key_missing`.
  There is still no silent fallback: never the creator's model or key, never the deployment's.
- **Class rule: the request decides, not the caller.** Whether a request has a person behind
  it is read from the request itself (its email was delivered by a direct rule) in one place,
  `runTriage`, which every trigger ends in: creation, the job and its retry, a document linked
  later (`scheduleDocumentTriage`), «Analizar ahora» (`runTriageNow`) and any future one. No
  caller passes a flag. Without the firm's model or key, no trigger reaches Jev, any model, a
  run row or the month's cap.
- **What the request shows.** While the firm's model or key is missing and Donna has not read
  the request, its Donna card (`TriageCard.not_run_reason`, derived from the firm's route when
  the card is read, so it disappears by itself once the firm configures it) says one plain
  line, not red and without a popup: «Donna no trabajó esta solicitud: el despacho no ha
  elegido su modelo» or «… no tiene guardada la llave de ese modelo». Owners and admins get a
  link to Ajustes del despacho › «Modelos y búsqueda del despacho»; others read «Pídeselo a un
  administrador del despacho». Once configured, «Analizar ahora» (`runTriageNow`) runs on the
  firm's Donna route (a request a direct rule made is channel work whoever clicks); if it is
  still missing the answer is the same `donna_model_missing` / `donna_key_missing` and the
  card shows the same line.
- **Old codes.** Nothing sends a message back to «Por revisar» for these two reasons any
  more. `donna_model_missing` and `donna_key_missing` stay in the failure-code constraint
  (no migration: production rows may hold them) and the inbox still words them
  («Volvió a revisión: …») for rows that were returned before.
- A message a lawyer **accepted** is person work: Donna reads it on that lawyer's own
  route, as for a request made by hand.
- The email-intake settings show one line with a link to the model when a rule is
  direct and the Donna model or its firm key is missing, saying that the request is created
  without Donna working on it.

### Owner decisions of 2026-12-04 (night), quoted

- **E1, direct to Donna by rule.** A rule may send mail **directly to Donna
  without a lawyer's acceptance**, through a **per-rule switch** set by an owner
  or admin (**off by default**). It is effective **only when the sender is
  verified**; mail that matches no direct rule stays «Por revisar». The acting
  identity of the delivered request is **the rule's creator** (recorded); if that
  person lost access at delivery time, the mail goes back to «Por revisar». This
  replaces the legal draft's «a lawyer accepts it» for these rules (it conflicted
  with R4-3 and U2; the owner decided). The in-app U2 text, es-MX and en-US, says
  exactly this.
- **E2, no automatic deletion.** Kept as is (TD-008): a message waits «Por
  revisar» until a person accepts or discards it. The legal draft asks for 30 days
  (R4-4), but TD-008 forbids automatic deletion of real data without a recorded
  decision, and the decision is to keep it as is. A waiting message keeps its
  sender, subject, date, size and attachment names; never a body.
- **E3, authorized personal mailboxes.** An owner or admin can **authorize
  specific members** to connect their **personal mailbox**, with their **own
  rules**, created by that member, for matters where they are owner or editor.
  From a personal mailbox LiTT **records only messages whose verified sender
  matches one of that person's rules**; every other message is never recorded or
  read (not even its headers are stored: only the position advances). People
  without authorization use only the firm's mailbox. **Revoking** the
  authorization disconnects the mailbox and deletes the credential. Authorization
  and connection ask the second factor when the account has one
  (`requireMfaIfEnrolled`). **Pupils cannot be authorized.**
- **E4, verification is backend-only for users.** When the IMAP host is a known
  provider, the trusted authserv-id is filled in automatically (Flow, 3);
  Microsoft 365's host is filled in with the unverifiable sentinel instead,
  never a guessed domain; every other host keeps the host-domain default, and
  the owner can still override it in an advanced field.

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
   `pending`, **«Por revisar»**: no request exists and nothing is queued, except a
   message a direct rule sends (step 4).
   - **Verified** is a hint shown to the reviewer, and the condition for a direct
     rule. `senderAuthenticated` reads **only an `Authentication-Results` header whose authserv-id is the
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
     configured id, the sender's header would be read. Changing it means
     connecting the mailbox again.
     **Known providers (E4).** When the IMAP host is exactly one of these, the id is
     filled in by the backend and nobody types it: `imap.gmail.com` and
     `imap.googlemail.com` (Gmail, Google Workspace) → `mx.google.com`;
     `imap.zoho.com` and `imappro.zoho.com` → `mx.zohomail.com`. Any other host
     keeps the host-domain default, **except Microsoft 365, which has no id to
     fill in:** Microsoft Learn ("Anti-spam message headers") documents
     Exchange Online's `Authentication-Results` as starting at `spf=…` with no
     authserv-id, so its header names nobody and is never believed; mail
     through Microsoft 365 (`outlook.office365.com`, `outlook.office.com`, and
     the regional `outlook.office.de`, `outlook.office365.us`) is not marked
     verified (so no direct rule applies to it) until Microsoft documents a
     name, on a connection made today or stored from before this sentinel
     existed. Zoho's name comes from the headers Zoho sends
     (`mx.zohomail.com`), not from a Zoho page that names it; its regional
     hosts are not filled in.
     Verified is a hint for review, and the condition for a direct rule.
4. **Suggest, or send direct.** A firm rule (`email_intake_rules`: one sender
   address or one domain, subdomains included, the exact sender wins) **pre-selects**
   a matter (`suggested_matter_id`, `suggested_rule_id`), **only when the sender is
   verified**. With the rule's **direct switch off (the default)** it does not move
   the message, queue anything, or give Donna the message.
   With the switch **on** (`PATCH /rules/:ruleId { direct }`, owner or admin, second
   factor, audited `email_intake.rule_direct_changed`) and the sender verified, the
   poll checks that **the rule's creator** (`created_by`) can still write in the
   matter and, if so, records the message as `delivering` with `accepted_by` = the
   creator and `delivered_by_rule` = true, queues the delivery and audits
   `email_intake.message_routed_by_rule` (ids only). If the creator cannot, or the
   job cannot be queued, the message is recorded «Por revisar». The delivery job
   checks the creator again; if they lost access by then, the message returns to
   «Por revisar» (`access_denied`) and is no longer marked as sent by a rule.
   A rule is never direct when it is created, and only a rule of the firm's mailbox
   can be.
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

   Until accepted (or sent by a direct rule, for a verified sender), **nobody reads the message body, not Donna or an AI
   provider.** If the job cannot be queued the message goes back «Por revisar»
   with the code `queue_failed`. A delivered message keeps only a row with no
   sender, subject or attachment names.
6. **Deliver** (job `email_intake.deliver`, after acceptance or by a direct rule).
   The person the request is made for (the lawyer who accepted, or the rule's
   creator) must **still be an owner or editor of a private retainer matter** at
   that moment, or the message goes back to the inbox with a reason. The message
   is read from the mailbox (never beyond 50 MB), decoded by the **isolated parser
   process** (`mailParse` operation; `mailparser` never runs in the API process),
   and becomes:
   - a **draft request** (type "other", complexity "standard", received, nobody
     assigned, titled with the subject; event `created` with `channel: email`);
   - the text as a Markdown note (`source: email_intake`) and each attachment of
     an allowed type (`ALLOWED_DOCUMENT_TYPES`; at most 10, each as large as the message allows, which is within the
     50 MB a non-PDF document may have; names made
     safe; a `.docx` that is not a Word package is left out, as an upload of it
     would be refused) as documents of the matter, each asking the firm's storage
     limit (`requireStorageRoom`, inside `storeDerivedDocument`); a file that does
     not fit is counted as left out and the rest are kept;
   - all linked to the request as **round 1** (the email is one round, so the
     round count does not grow);
   - **Donna's triage runs as for a request made by hand** (`scheduleAutoTriage`:
     the project's Donna switch, the month's cap, the egress record), after a short
     bounded wait for the text to be indexed. The exception is a request a **direct
     rule** made: it is channel work, on the firm's Donna model only, and without
     that model or key nothing runs (see «Who pays and which model runs a direct
     message»).

   The job is **idempotent**: the request id and the count of documents already
   stored and linked (`items_done`) are kept on the row, so a retry continues after
   them and never stores the text or an attachment twice. A busy parser is tried
   again, and after the last try the message returns with `parser_busy`.
7. **Disconnect** (`DELETE .../mailbox`): the credential row is deleted at
   once, with the messages waiting for review. The mailbox itself is untouched.
8. **Personal mailboxes (E3)**, `/orgs/:orgId/email-intake/personal/*`:
   - An owner or admin authorizes (`PUT /authorizations/:userId`) or revokes
     (`DELETE /authorizations/:userId`) a member; `GET /authorizations` lists who.
     A pupil (`training_pupils`) is refused with `422 email_intake_pupil_not_allowed`;
     a person who is not in the firm is `404`. Audited `email_intake.personal_authorized`
     and `email_intake.personal_revoked`.
   - The authorized member has `GET /personal`, `PUT|DELETE /personal/mailbox`,
     `POST|DELETE /personal/rules`, `GET /personal/messages` and
     `POST /personal/messages/:id/assign|discard`. Anyone else (not authorized, or a
     pupil) gets `403 email_intake_personal_not_authorized`. Rules are the member's
     own (`mailbox_user_id` = them), for matters where they are owner or editor, and
     never direct. The credential is encrypted exactly like the firm's.
   - Each personal mailbox is polled by its own job (`email_intake.poll` with the
     person's id), read-only, new mail only, headers only. **A message is recorded
     only if its sender is verified and one of that person's rules names it**;
     otherwise nothing of it is stored (no sender, subject, size, attachment names
     or key): only the mailbox's position advances. A recorded message is «Por
     revisar» **for that person only** (the firm's inbox lists the firm's mailbox
     only), and they accept it into a matter they write in; delivery reads it with
     their credential.
   - **Revoking** deletes the authorization, the personal mailbox row (the
     credential), and the messages waiting or being delivered. The poll also checks,
     every time, that the person is still in the firm, still authorized and not a
     pupil; if not, it deletes the credential and reads nothing.

## Who can do what

| Who | |
|---|---|
| Owner or admin of the firm | everything above, including the direct switch and the authorizations. A matter's name is shown only to someone who can open it. |
| A member an owner or admin authorized (not a pupil) | the `/personal` routes, for their own mailbox, rules and messages only |
| Any other member (a pupil included) | `403 org_admin_required` on the firm's routes; `403 email_intake_personal_not_authorized` on `/personal` |
| Not in the firm; a personal space | `404` |

Every write asks `requireMfaIfEnrolled`. Every route authenticates with
`requireAuth`, so the Terms gate applies (`termsGate.test.ts`).

## Data

Migration `20261204_12_litt_email_intake_rules_personal.sql` (also in `schema.sql`
and its ledger) adds `email_intake_rules.direct` (default false; a check keeps it
off for personal rules) and `mailbox_user_id` (a rule is now unique per mailbox),
`email_intake_messages.mailbox_user_id` and `delivered_by_rule`, and the tables
`email_intake_authorizations` and `email_intake_personal_mailboxes` (same
encrypted credential, RLS on, `service_role` only). Migration
`20261204_07_litt_email_intake.sql` (also in `schema.sql` and its
ledger, before `20261204_08`): `email_intake_mailboxes` (one per firm, with
`authserv_id` and no folder), `email_intake_rules`, `email_intake_messages` (with
`suggested_matter_id`, `suggested_rule_id`, `accepted_by`, `attachment_names`,
`items_done`), and `'email_intake'` as a `document_versions.source`. RLS is on
with no policy and the browser has no privilege: only `service_role` reads and
writes. Every change (connect, disconnect, rule added or removed, message
accepted, discarded or delivered, routed by a direct rule, the direct switch changed, a
member authorized or revoked, a personal mailbox connected or disconnected, a poll
that received mail) is one `audit_events`
row (insert-only) with ids, hosts and counts, never a password, sender, subject or
text.

## Limits

2 minutes between polls; 100 headers per poll; 50 MB per message (the whole RFC 822 source, so
base64 attachments add up to about 36 MB of files; the sender's provider sets its own limit, not LiTT); 10 attachments; 50,000 characters of text; 100 rules per firm; 200 messages listed.
Memory is bounded: a poll holds header data only, and one message source is held
at a time. A message over 25 MB is read only while no other large file is being read
(`docs/document-ocr.md`): otherwise its delivery is deferred 30 s before it is downloaded.

## Egress and safety

The host is typed by a person, so it is resolved and refused when any address is
private, loopback or a metadata address (`lib/privateIp.ts`); the connection goes
to the address that was checked. Certificates are always verified (TLS 1.2 or
later). Text that comes from the server is bounded before it is scanned. The
email's text reaches a model only through Donna's triage, which already fences
and bounds document text (`promptFence`).

## Tests

`backend/src/modules/email-intake/__tests__/` (pure rules and the trusted
authserv-id of known providers, the IMAP adapter against a mocked client, settings,
polling, direct delivery by rule, personal mailboxes and authorizations, inbox,
delivery, routes with step-up and roles, the migration texts),
`backend/src/modules/documents/__tests__/documents.emailIntake.test.ts` (repeated
names, the storage limit), `backend/src/lib/extraction/__tests__/mailParse.test.ts`
(a real MIME through `mailparser`), and
`frontend/src/app/components/requests/EmailIntakeSettings.test.tsx` (including the
«¿Qué es esto?» that opens the guide `donna_email_intake`).

## The same path from WhatsApp

A WhatsApp group the firm assigned to an iguala reaches Donna through the same intake as a direct rule: a draft request
(`createIntakeRequest`, `channel: whatsapp` in its history), its material linked as rounds (`linkIntakeDocuments`), Donna's
triage (`startIntakeTriage`) and the month's cap. It is channel work too: no person accepted it, so Donna reads it only on the firm's
«Modelo de Donna» and key (`isDirectRuleRequest` also recognises a request a group made). What differs, and why, is in
[`whatsapp.md`](whatsapp.md) (with no model nothing is created; the material is kept).

## Not here

Gmail and Outlook APIs, IDLE, replies or receipts, reading the inbox history,
an inbox body preview, a direct rule on a personal mailbox, any automatic
deletion (TD-008), WhatsApp (another slice).
