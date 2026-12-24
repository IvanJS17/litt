# WhatsApp link (Donna, layer 5, WhatsApp slices 1 to 3; the group door, layer 6 C6-5)

**Status:** Built, **off** by default (`WHATSAPP_ENABLED=false`, and the worker service only exists
with the Compose profile `whatsapp`). Slice 1 links a number, shows its status and the groups it is
in, and lets an owner or admin assign each group to one matter. **Slice 3 (W-3, below): the messages
and files of an ASSIGNED group reach LiTT**: in an iguala they feed Donna, in any other matter they
become matter material. Images and voice notes are stored as documents and read or transcribed with the firm's own key ([`media.md`](media.md)). The first
firm linked its phone on 2026-12-08. **Donna does write in a group in one case:** the group door (layer 6, «Donna answers in the group» below) replies only when the matter's switch «Donna responde en este grupo» is on, only to an authorized person of the client who mentions her or replies to her, and sends the answer a lawyer approved in a «Consulta del cliente» request; everything else from W-3 is unchanged (LiTT reads, stores and makes requests).

A firm links **its own WhatsApp number** to LiTT the way WhatsApp Web is linked: it buys a prepaid
SIM in the firm's name, installs WhatsApp on any phone, and scans a code shown in **Ajustes del
despacho › WhatsApp** (the equivalent of *Linked devices*). A group admin adds that number to the
client groups. An owner or admin assigns each group to **one matter**; a group with no matter is
ignored. Losing the number (WhatsApp ends the session or blocks it) loses the number, **not** the
firm's data in LiTT.

This uses the WhatsApp Web protocol through the open-source library Baileys, not an official
business interface. It has no guarantee of continuity: WhatsApp can end a session or block a number,
and the page says what to do then.

## What is stored

| Where | What | Never |
| --- | --- | --- |
| `whatsapp_sessions` (one row per firm) | status, why it closed, the last four digits of the number, who linked it, when, the last signal, the lease of the process that holds the connection; the **saved WhatsApp session** (credentials and signal keys, the account itself) and the **pairing code**, both **encrypted** (AES-256-GCM, the connectors' key `lib/mcp/client.ts`) | the whole number, a message, a contact |
| `whatsapp_groups` (one row per group) | the group id, its name, **how many people** it has, the matter it is assigned to, who assigned it and when, **when its last message arrived** | who is in it, any message, any file |
| `whatsapp_messages` (W-3) | per message of an **assigned** group: WhatsApp's message id (so a redelivery is stored once), a **hash** of the sender's id with the firm's id, the kind (text, file, image, voice), the time, the stored document and the request it fed. The sender's **name as WhatsApp shows it** and the **text** wait here **only until the batch closes**, then are cleared | the sender's number, the text after the batch is written, image or voice bytes, anything of an unassigned group, a 1:1 chat or a status |
| `whatsapp_days` (W-3) | which document is the conversation of a group on a day | any text |
| `audit_events` (insert-only) | `whatsapp.linked`, `whatsapp.unlinked`, `whatsapp.group_assigned`, `whatsapp.group_unassigned`, `whatsapp.session_closed`, `whatsapp.file_stored`, `whatsapp.batch_written` (batch id, counts, document, request, what Donna did) and `llm.egress` for each classification, with ids only | the number, a group's name, the code |

All four tables have RLS on with **no policy** and no grant to `anon` or `authenticated`: the browser
reads nothing; only the backend (`service_role`) does. Unlinking deletes the saved session and the
code at once and the groups with them; the row goes when the process that holds the connection has
logged the device out. When WhatsApp ends the session (removed from *Linked devices*, or blocked),
the saved session is deleted and the status says so; the groups and their assignments stay, so
linking the same number again does not lose them.

**Privacy by construction** (all in `whatsapp.baileys.ts` and `whatsapp.ingest.ts`, with tests):

- No history: `syncFullHistory` is off, every history notification is refused, and the history events
  are not subscribed to. LiTT never reads a message from before the link.
- Nothing is sent, with ONE exception (the group door, «Donna answers in the group» below): no read receipts,
  `markOnlineOnConnect` off (the phone keeps its own notifications). Only that door sends, only text, only to the group a
  message came from, only after a lawyer turned it on for that matter. The library's own log is silent (it can carry message text and the code).
- The **ingestion boundary** (`createIngest`) is the only place a received message is judged, from the
  chat id alone, before anything is read: a chat that is not a group (personal chats, status
  updates, broadcast lists, channels) is dropped; a group that is not assigned is dropped; only a
  message of an **assigned** group reaches the **sink** (`whatsapp.sink.ts`, plugged in
  `workers/whatsappWorker.ts`). Nothing reaches it from an unassigned group, a 1:1 chat or a status update.

## Architecture

```
browser ──HTTPS──> API (/orgs/:orgId/whatsapp)  ──┐ reads and writes rows
                                                  ├── whatsapp_sessions / whatsapp_groups (Postgres)
litt-whatsapp (own process, same image) ──────────┘ holds the sockets, writes what happened
        │
        └── WebSocket ──> WhatsApp
```

- **Outside the API process.** The socket runs in `node dist/whatsapp.js` (`backend/src/whatsapp.ts`,
  logic in `workers/whatsappWorker.ts` and `modules/whatsapp/whatsapp.manager.ts`): the backend image
  with another command, like the other workers' topology (`worker.ts`). It is deliberately **not** in
  `WORKER_REGISTRY`, which runs inside the API process. The API never loads the WhatsApp library.
- **One process, every firm.** The manager looks at the sessions every 3 seconds and keeps a socket
  per linked firm, up to `WHATSAPP_MAX_SESSIONS` (default 10).
- **One live socket per firm.** A firm's socket is opened only by the process that holds its
  **lease**: `whatsapp_claim_session(org, holder, ttl)` updates the row atomically (free, lapsed, or
  already mine), the holder renews it on every pass (30 s lease), and a process that fails to renew
  closes its socket at once, without logging the device out. A crashed process is replaced
  by another one within the lease. It is a database lease and not a session advisory lock because the
  backend reaches Postgres through PostgREST, where a session lock does not outlive a request.
- **The API and the worker talk only through the row.** Link = a new row (`starting`); the worker
  shows a code (`waiting_qr`), then `connected`; unlink = `wanted = false`, and the process that holds the
  socket logs the device out and deletes the row. If the service does not answer for two minutes the
  status says so (`worker_stale`).
- **Reconnection** waits 2 s, then doubles up to 5 minutes (with jitter) and shows «sin conexión»;
  WhatsApp asking for a new connection right after pairing is not a failure; a code nobody scans
  is tried three times and then waits for a new request.
- **Closed by WhatsApp:** 401 (the device was removed or the session logged out) and 403 (the
  number blocked) are told apart as far as WhatsApp lets them be; both wipe the credentials, show an
  alert and write `whatsapp.session_closed`. The distinction is best effort.

## The flag

`WHATSAPP_ENABLED=true` turns it on, nothing else does (`1` and `TRUE` are off). Off:

- the API answers `available: false` and the page says the server does not offer it;
- `POST /link` answers 503 `whatsapp_unavailable`;
- the worker process exits at once with code 0 without connecting anything;
- in `deploy/prod/compose.yaml` the service `litt-whatsapp` has `profiles: [whatsapp]`, so
  `config --services` does not list it and `litt-deploy.sh` does not wait for it. To turn the
  feature on set **both** `WHATSAPP_ENABLED=true` and `COMPOSE_PROFILES=whatsapp` in the stack's
  `.env`. `deploy/prod/README.md` lists the steps. Only a service was added; no network was
  renamed.

## Memory

Measured on 2026-12-08 on a disposable local stack with the backend image (Node 22), the worker
process alone, reading `VmRSS` and `VmHWM` of the process (`/proc/<pid>/status`):

| State of the worker | RSS | Peak (`VmHWM`) |
| --- | --- | --- |
| Started, no firm linked (the WhatsApp library is not loaded yet) | 147 MB | 166 MB |
| 1 firm, socket open to WhatsApp, waiting for the code to be scanned | 191 MB | 208 MB |
| 3 firms, the same state | 193 MB | 208 MB |

The library is loaded once, when the first firm connects (about +45 MB); each further socket
added about 1 MB. `docker stats` shows less (135 MB with one firm) because it leaves out file
cache. The service had `mem_limit: 384m` in both compose files before pictures (it is now 768m, see below), which is about 175 MB over the
one-firm peak, and the worker keeps at most `WHATSAPP_MAX_SESSIONS` firms (default 10). **Measured
in production on 2026-12-24**, one firm with its phone linked and connected, 16 minutes after a
start: 213 MiB in use and a peak of 257 MiB (the container's `memory.current` and `memory.peak`), under the
768 MiB limit. Measure again, and adjust the limit and `WHATSAPP_MAX_SESSIONS` together, once a group's
messages and files arrive. The VPS has about 1.7 GB free.

## Library

`baileys` 7.0.0 (published 2026-12-01 12:49 UTC, so more than seven days old when the pull request
was opened), license MIT (WhiskeySockets/Baileys), pinned exactly. Its
dependencies were read for license and advisories: `libsignal` is GPL-3.0 (compatible with LiTT's
AGPL-3.0-only), the rest are MIT, BSD or BlueOak; `scripts/audit-gate.mjs` passes with no new
allowlist entry. The only package with an install script is `baileys` itself, and it only checks the
Node version. The pairing code is drawn into an SVG by the server with `qrcode-generator` (MIT, no
dependencies), so the browser needs no QR library and never receives the code as text.

## Who can do what

Link, unlink, assign and unassign are for **owners and admins** of a team firm; a member, a lawyer
or a pupil gets 403, a stranger and a personal workspace get 404. Link, unlink, assign and unassign
ask for the second factor when the account has one (`requireMfaIfEnrolled`); refreshing the group
list (`POST /groups/refresh`) does not, because it only reads from the connected number.
`membershipStepUp.test.ts` lists both sets and checks the live router. The pairing code is shown
only to the person who asks for it, as an image, with `Cache-Control: no-store` and a limit of 40 requests a minute per person
(`RATE_LIMIT_WHATSAPP_QR_MAX`); it is never in the status, never logged.

### Which matters a group can go to

For a person a matter is a **project**: that is what the app creates and lists. A group is assigned
to one project of the firm (`whatsapp_groups.project_id`); `matter_id` is optional and is filled
only when that project has a row in `matters`, which exists just for the few projects bound to a
team (a retainer, a succession). Ordinary projects have none, so the choice never starts
from `matters`.

**Eligible** (`eligibleProjects`, `whatsapp.projects.ts`): a project of the firm
(`projects.org_id`), not archived, that the person may **edit** by the verdict the rest of LiTT
uses, `checkProjectAccess` plus `can(role, "content.edit")` (the creator, an owner of the firm on a
project open to the firm, a member it was shared with, an access override). A project bound to
any matter (a row in `matters`, whatever its visibility) also needs the person's active **owner or editor** seat in that matter, and the
matter to be open. Not offered and not accepted: another firm's project, an archived one, one the
person cannot edit, one walled off by an override, a private team the person has no writing seat in.
A retainer is not required. One function answers both questions: the page lists what it returns and
`PUT …/matter` accepts only a `{ project_id }` found in it, so the two cannot disagree (a test walks
every project of the test world for both). The projects of those tests are made by `createProject`,
the service behind «new matter», not inserted.

What a message becomes depends on the project (see «Messages and files of assigned groups» below): a retainer (a `matters` row with `is_retainer`) turns petitions into requests; any other project keeps material only. Assigning is never blocked by this.

## Routes

```
GET    /orgs/:orgId/whatsapp                     status, groups, the matters a group may go to
POST   /orgs/:orgId/whatsapp/link                ask to link a number (202)
GET    /orgs/:orgId/whatsapp/qr                  the pairing code as an SVG, while it is valid
DELETE /orgs/:orgId/whatsapp/link                unlink
POST   /orgs/:orgId/whatsapp/groups/refresh      read the group list again (202; no second factor)
PUT    /orgs/:orgId/whatsapp/groups/:groupId/matter     { project_id }
DELETE /orgs/:orgId/whatsapp/groups/:groupId/matter
```

## The group list stays fresh

The library pushes changes of groups the number is in (joined, left, renamed), and the worker also
reads the whole list when the number connects and every 30 minutes. A read that **fails** (WhatsApp
limits these) is tried again after 2 minutes, then 4, 8 and at most every 10, until it works. A
person can also ask: opening the page with the number connected, or the *Refresh the list* button,
sets `whatsapp_sessions.groups_requested_at`; the worker serves it on its next pass (a few seconds),
and never reads more than once every 30 seconds however many people ask, so WhatsApp is not
hammered. Nothing is deleted on a failed read.

## Operations

- **Turn it on:** `WHATSAPP_ENABLED=true` and `COMPOSE_PROFILES=whatsapp` in `.env`, then
  `up -d litt-whatsapp backend`. The migration `20261208_10_litt_whatsapp_link.sql` runs with
  `db-init`.
- **Turn it off:** set `WHATSAPP_ENABLED=false` and recreate `backend` and `litt-whatsapp` (or drop
  the profile). Linked firms keep their saved session until they unlink; nothing connects.
- **Logs:** `[report]` lines tagged `whatsapp-worker`. They carry no number, group name, message or
  code.
- **Inactivity** (according to WhatsApp): a linked device is closed if the phone is not used for
  more than 14 days, and disconnected after 30 days of inactivity. The in-app guide says so.
- **Backups** contain the encrypted session. Without the encryption key they are useless; with it
  they are the account. Treat that key accordingly.
- **A closed session** needs a person to link again; nothing in LiTT is lost.

## Messages and files of assigned groups (W-3)

**Owner decisions.** Assigning a group **is the acceptance** (W2): its messages go straight to the matter, with
no «Por revisar» step. If the asunto is an **iguala** (a project whose `matters` row has `is_retainer`), each
**petition** becomes a Donna request and counts toward the month's cap. In **any other asunto** files are saved as
matter documents and the text is grouped into **one document per day per group** («WhatsApp – <grupo> – <fecha>», in
the folder «WhatsApp»); **no requests** exist there (O7). Donna sends nothing to the group or the client from this pipeline. **One exception, decided by the owner on 2026-12-12 (O20), for the group door only:** *Donna replies in a retainer matter's assigned group only when an owner or editor of the matter (or a firm administrator who is a member with that seat) turned on «Donna responde en este grupo» for it (off by default) AND the message mentions the linked account or replies to a message Donna sent there AND its sender is an authorized person of the client; she then writes the answer with its sources, or the fixed hand-over phrase, quoting that message. She never writes anything else, to anyone else.* See «Donna answers in the group» below.
Everything is done for the person who assigned the group (`whatsapp_groups.assigned_by`), who must still be able to
write in the matter; if not, the batch waits (and is deleted if the group is unassigned meanwhile): reassign the group.

**Pipeline** (`whatsapp.sink.ts`, `whatsapp.batch.ts`; the worker looks for batches every 30 s):

1. **Ingest.** The sink writes the minimal record above. A file of an allowed type (`documentTypes.ts`: pdf, docx, doc,
   xlsx, xlsm, xls, pptx, ppt, md) is downloaded at once (WhatsApp's copy does not wait) and stored through the
   documents module (`storeWhatsappFile`: the storage limit is asked first, rule 15; source `whatsapp`; folder
   «WhatsApp»). It is **not** stored, and the conversation says so with the reason (`[archivo no guardado: x (tipo de
   archivo no permitido)]`), when: the type is not allowed, it is over the limit of its type (a PDF **200 MB**; Word, Excel, PowerPoint and Markdown **50 MB**; a picture
   20 MB; a recording 25 MB; also asked of the library, so it is not even downloaded), its first bytes do not fit its type, it cannot be downloaded, the group already stored 40
   files in 24 h, the storage is full, or the person cannot write in the matter. **No antivirus** (owner decision
   pending; the status quo, option A): allowed types, a size limit, a signature check, no execution, and a stored file is
   read only by the isolated extraction process like any upload.
   A file is streamed from WhatsApp to a temporary file on the worker's disk. Up to 25 MiB it is then read into memory;
   over that it is never held whole: it is checked, hashed and uploaded to storage from disk (`storeDerivedDocument`), and
   the temporary file is removed.
2. **Batch.** A group's waiting messages close as one batch after **10 minutes without a new message** or at **30
   messages**. Closing writes the lines (`**14:05 · Nombre**` and the text) to the day's conversation document as
   **its next version** (one version per batch, never per message; a new document if the day has none, the person
   moved it to the Papelera, replaced it with a file that is not text, or it holds more than 400,000 characters), then
   clears the text from `whatsapp_messages`. Days are those of Mexico City.
3. **Iguala only: classify.** When the project has Donna on, the firm has her model and key, and the person can write
   in the matter, the batch is classified by **Jev** (the platform's classifier, `lib/jev.ts`, as Donna's triage does:
   the egress is recorded before the text leaves, tokens go to `ai_call_usage`): *new petition*, *follow-up of one of
   the matter's open requests (the 15 newest)*, or *conversation only*. The client's text goes in the call's `state` as
   **data**, bounded to its last 6,000 characters, **inside a block fenced by the shared builders** (`lib/jevState.ts` → `fencedAsync`, a
   nonce per call; the triage's `jevState` uses the same helper) with each open request's title fenced too, and the questions say
   to ignore any order inside the blocks (rules 4 and 13; `promptFenceUse.test.ts` requires every caller of Jev to build its state
   that way, with the citation check as the one listed exception). **Only a clear answer
   acts** (0.6 for the kind; 0.7 for which request and that it applies); anything else is conversation only. A batch
   of only images or voice notes that nobody read or transcribed is not classified; a picture's reading and a voice note's
   transcript join the text, bounded to 1,500 characters a line ([`media.md`](media.md)).
   - **New** → `createIntakeRequest` (the email «directo a Donna» intake: a draft request `received`, its history says
     `whatsapp`, its title the first words of the petition), linked (round 1) to the day's conversation document and the
     batch's files, then `startIntakeTriage`: Donna's run takes its place in the month's cap like any. The request is
     Donna's **channel work**: no person accepted it, so she reads it only on the firm's «Modelo de Donna» and key
     (`isDirectRuleRequest` recognises it through `whatsapp_messages.starts_request`).
   - **Follow-up** → the same material is linked to that request as its **next round**, only when the match is
     unambiguous. If WhatsApp made the request Donna reads the new material (coalesced, skipped if nothing changed); if a
     person made it, only the material is linked and a person re-runs it.
   - **Conversation** → only the day's document.
   A limit of this version: a request links the whole **day's** conversation document (its latest version), not only
   the batch, so two petitions of one day share that text.
4. **No Donna model or no key (rule 7).** Nothing is asked of any model, **no request is created**, and the material
   is kept (the day's document and the files). Settings › WhatsApp says so on each iguala group, with the same two
   reasons as the email notice (the firm has not chosen her model / has no saved key for it). No other model or key
   is ever used. If Jev is not configured or fails, the same: material only, nothing created, the reason in the batch's
   audit event.

**Durability and retention.** Closing a batch is two steps. First the lines are written to the day's document and the
messages are marked `written`, **keeping their text**. Only after Donna has been given the batch (a request made, a follow-up
linked, or the decision that nothing is to be made) are the text and the sender's name cleared and the messages marked `done`.
A process that dies in between leaves `written` rows: any pass, 5 minutes later, finishes them (the request of a batch carries the key `whatsapp:<batch id>` in `matter_requests.intake_key`, unique per matter: a pass that finds it
continues that request instead of making another, and does not ask the classifier again). **Retention:** whatever happens (the person who assigned the group lost write access, the storage is
full, the database fails), the text and name of a message that is still waiting after **24 hours** are cleared and the message
is marked `expired`; a `[report]` line says how many. 24 hours is the 10 quiet minutes plus a working day to fix the cause; the
text of an expired message is not recoverable from the record. A group whose batch keeps failing is reported at most every 10
minutes.

**Deployment (production).** The worker runs from the backend image with its own environment: `deploy/prod/compose.yaml` gives
`litt-whatsapp` the same `R2_*` (four), `TYPESAFE_API_KEY`, `STORAGE_QUOTA_*` and `DONNA_DAILY_RUN_CAP_PER_PERSON` lines as `backend`
(without them it cannot store a file or a document, cannot classify, and applies the default caps).
`deploymentSettings.test.ts` follows the imports of `backend/src/whatsapp.ts` and requires every setting they read, except the
ones listed with a reason (HTTP server limits, upload route limiters, the citation check: code the worker never runs).
**Safety net:** if the worker starts with no file storage it writes one `[report]` line (`whatsapp.storage_unavailable`), sets
`whatsapp_sessions.intake_problem = 'storage'` (Settings › WhatsApp then shows «El servidor no puede guardar lo que llega por
WhatsApp; avisa a soporte»), records **no** message and closes no batch until storage is back (the mark clears itself).

**Visibility.** Content lands only in the assigned matter and is as visible as the matter is (an iguala's private
team). Training rules are unchanged: a pupil sees what the matter's access allows. The record tables are not readable
by the browser.

**Shown.** A request a group made shows «WhatsApp · <grupo>» in the matter's request list and detail; the
conversation documents are named after the group, the files sit in the folder «WhatsApp», and their versions carry
the source `whatsapp`. Settings › WhatsApp shows each assigned group's last message time.

**Operation.** Closing a batch runs Donna's code inside the `litt-whatsapp` process (a request's triage runs there):
watch `docker stats litt-whatsapp` after the first real group.

**Images and voice notes.** Stored as documents of the matter in the folder «WhatsApp» (a phone's HEIC picture becomes a JPEG in the
isolated process), read by the firm's Donna model or transcribed with the firm's OpenAI, Mistral or Groq key; with no such key or
model the conversation says so («imagen sin leer», «nota de voz sin transcribir»). Details, limits and what leaves: [`media.md`](media.md).
The worker runs with `mem_limit: 768m` and `EXTRACTION_MAX_MEMORY_MB=512` for the HEIC conversion.

**Left.** The antivirus decision. Known small gap: a batch whose writer lost access waits until retention clears it, with no notice yet in Settings.


## Import an exported chat (W-0)

A matter's «Subir» menu has «Importar chat de WhatsApp», for whoever may add documents. It takes the file WhatsApp makes
with «Exportar chat» (a `.zip` with or without attachments, or a plain `.txt`). It needs no linked number and works
with `WHATSAPP_ENABLED` off.

- **Opened in the browser** (`frontend/src/app/lib/whatsappExport.ts`): what reaches the server is an ordinary folder
  upload, with its permission, types, limits and storage check. There is no route, table or migration of its own.
- **Result:** one folder named after the file, with the conversation as Markdown (a new document every 400,000
  characters, between messages) and the attachments beside it.
- **Dates stay as the phone wrote them.** Whether the day or the month goes first depends on that phone.
- **Attachments** follow the matter's own list of types; the table says when some were left out (videos, contacts). At most
  500 files, like any folder, and 300 MiB. A larger file is not read, one with more files is not unpacked, and the person is
  told to export the chat without files. Pictures and recordings are read as in any upload ([`media.md`](media.md)).
- **It is material, not a petition:** the import makes no Donna request, in an iguala either.

## Donna answers in the group (layer 6, C6-5)

**Off by default, per matter.** In a retainer (iguala) matter, **«Donna responde en este grupo»** (page: *Para el cliente*, under the people
authorized to ask; `GET/PUT /projects/:projectId/client-library/whatsapp-switch`, [`client-library.md`](client-library.md)) turns the door on.
Only an owner or editor of the matter, or a firm administrator who is a member of it with that seat, can change it; never a person in training; it asks the
second factor when the account has one (`requireMfaIfEnrolled`, listed in `membershipStepUp.test.ts`); every change is one insert-only row
(`client_whatsapp_door_events`: matter, on or off, who, when) and the switch is on only when the latest row says so. **While it is off nothing is sent, no model is asked, and a message is stored as W-3 stores it**: the test compares the stored `whatsapp_messages` row (every column except its id, timestamps and project id) of the same message delivered with and without the door, and asserts no send and no model call. The door is asked about a message only when it is addressed to Donna, and then only to read the switch.

**When Donna acts** (`whatsapp.door.ts`, called by the sink in `whatsapp.sink.ts`): only for a message that
1. **mentions the linked account**: its phone-number id or its LID is in `contextInfo.mentionedJid` (`addressedTo`; the device part is ignored; the
   transport hands over both own ids, `whatsapp.baileys.ts`), **or replies to a message Donna sent** in that group (the quoted `stanzaId` is
   the id of a reply this door sent and recorded, `whatsapp_donna_replies.sent_wa_message_id`; a reply to a message the firm's phone wrote is not enough);
2. is in a group assigned to an **open private retainer** matter whose switch is on (an archived or closed matter is silent: W-3 as today);
3. comes from an **authorized person**: the sender is hashed with `hashWhatsappSender` after a LID is turned into the phone number (the message's own
   `participantAlt`, else `sock.signalRepository.lidMapping.getPNForLID`); one that cannot be turned is not authorized. Not authorized, expired or
   unresolvable: **no message of any kind goes out**, no model call, no row of the door, and the message is W-3's as today (a petition creates a request, O7). This is decided in `plan()` before anything is queued, so nothing can be sent to someone who is not authorized.
4. is within the group's bound: at most `WHATSAPP_DOOR_REPLIES_PER_HOUR` replies (default 20, `litt-whatsapp` environment) to one group in an hour, failed ones included (a reply given back unsent does not count). **The bound is exact, also under a burst:** `plan()` takes the reply's row (`status = 'reserved'`) with the database function `reserve_whatsapp_donna_reply`, which, under a per-group advisory lock, counts the hour's rows and inserts the new one in one step, so messages that arrive together cannot pass it. Over it, or a message that already has its row: no reply, and the message follows W-3 as today.
Every other message follows W-3 as before. Donna never replies to a message of the number itself.

**What runs.** For an authorized question the door runs `answerClientQuestion` (the same core as «Probar como cliente», nothing copied) with
`door: 'whatsapp'`, the WhatsApp message id and the sender hash, as `whatsapp_groups.assigned_by` (the same person W-3 acts for), who must still be
able to write in the matter; if not, nothing is answered and the message waits for W-3 as today. The `llm.egress`, citation and audit rules of the core are unchanged.
- **Answered:** the answer plus one line per cited piece (`Fuente: <título> (versión N)`), quoting the client's message, up to 1,800 characters (the answer is cut first).
  **No request is made.**
- **Handed to the lawyer:** the one fixed phrase «No tengo una respuesta aprobada para eso. Lo turno al abogado.» (`escalationClientReply(locale)`: the same for every reason and for an urgent
  question, and it never says when); `escalateClientQuestion` makes exactly ONE request (idempotent on the WhatsApp message id), which keeps the id of the group and of the message.
  Nothing internal is ever written to the group (no reason, no key problem). The lawyer's answer comes later, only once approved (below).
- **Only text is read; media escalates.** An authorized picture, voice note or file, or a mention with no question, is handed to the lawyer: ONE request (a placeholder question such as `[imagen]`, reason `no_piece`, idempotent on the message id), a `client_assistant_events` row, and the same fixed hand-over phrase. No model is asked.
- **Silence:** archived matter; scope lost between the checks (`escalateLostScope`); the assigning member cannot write; any failure of the door (reported, then W-3 as today).
- **Language:** the firm has no reply-language setting yet, so everything is es-MX; the en-US phrases exist (`DOOR_CLIENT_REPLIES`, `ESCALATION_CLIENT_REPLIES`) and a language per firm is a later setting.

**No double handling.** The sink stores the message as always, marked `whatsapp_messages.donna_state = 'processing'` from the insert when the door took it,
then `'handled'` once the answer is recorded or the request made. The batch (`whatsapp.batch.ts`, `isHandledAtDoor`) still writes it into the day's document
as material but leaves it out of what the classifier reads: it never becomes a W-3 petition as well. A message the door releases (no access, scope
lost, failure) goes back to `null` and W-3 treats it as always. A `processing` row older than 15 minutes (a process that died) counts as W-3's again, **except** that the batch also skips any message whose WhatsApp id already has the door's request (`intake_key` `client_donna:whatsapp:<hash of the id>`), so a crash between making the request and marking the message cannot make a second request.

**Nothing is sent on what was true when `plan()` decided.** The model can take up to a minute, so right before the reply is kept (`deliver`) and right before **every** send attempt the door asks again (`whyNot`): the matter is still an open private retainer, the switch is still on, the group is still the matter's, the sender is still authorized (not removed, not expired); the one question is `answerSendBlocker` (`client-library.answers.send.ts`). If not: nothing is sent, the reply row is given back (`released`) or marked `failed`, and one audit row `whatsapp.donna_reply_blocked` records the reason (`matter_not_open`, `switch_off`, `group_unassigned`, `sender_not_authorized`, `check_failed`; a check that cannot be made says no) and the stage (`before_enqueue`, `before_send`, `before_request`), ids only. The message then **follows W-3 if it had not been handed to the lawyer yet** (it goes back to `donna_state = null`), **or stays as the request** the core already made. A second run of the same message finds no reserved row and does nothing, so the model is not asked twice.

**Cap of answers (C6-6).** Before it asks the model, the core checks the matter's own monthly cap of answers ([`client-library.md`](client-library.md), «The assistant's monthly cap of answers»). When it is used the question is handed to the lawyer (reason `cap_reached`): ONE request, the same fixed phrase, no model. That request counts toward the retainer's cap of requests like any other; an answer never does.

**Sending** happens in the worker process (the API never loads the library), after the result is recorded: the reply is kept in `whatsapp_donna_replies` (one row per
message, so at most **one reply per incoming message**), sent with `sock.sendMessage(group, { text }, { quoted })`, nobody tagged, tried up to 3 times (waiting 2 s, then 4 s), and
marked `sent` (with the sent message id, which is how a reply to Donna is recognised) or `failed`; the text is cleared when the send ends. A retry **never asks the model again**.
A reply still waiting 10 minutes (its process died) is given up on, never sent late, and recorded as an audit row `whatsapp.donna_reply_expired`, **always**: under the member who assigned the group, else the matter's creator, else the project's owner, else a firm owner, with the firm and the matter in the row, even if the group was removed (`sweepReplies`, `expiredReplySubject`). A row only reserved that nobody finished is given back (`released`) by the same sweep. **Retention:** `whatsapp_donna_replies` rows (ids, status, attempts; no text once finished) are kept: nothing deletes them automatically, and how long they should be kept is an open decision (TD-008). Indexes: `whatsapp_donna_replies_group_hour_idx` (the hourly count), `whatsapp_donna_replies_reserved_idx` and `whatsapp_donna_replies_pending_idx` (the sweep). Each reply writes an `audit_events` row `whatsapp.donna_replied` (kind, outcome, attempts, ids only).
The result is recorded in `client_assistant_events` (door `whatsapp`, the asker as the W-3 hash `sender_hash`; since C6-8 also the question's text and the answer Donna composed), and the outcome of the send is a second insert-only row, `client_assistant_deliveries` (`sent` or `not_sent`, with its reason code and the exact text). `whatsapp_donna_replies.reply_text` is only the outbox: it is cleared when the send ends, and the record above is what stays ([`client-library.md`](client-library.md), «Conversaciones con Donna»).

## The lawyer's answer to the group (layer 6, C6-4)

Besides its own replies, the group door sends **one more thing**: the answer a lawyer wrote inside a «Consulta del cliente» request and **approved**
([`client-library.md`](client-library.md), «The lawyer's answer»). Nothing is sent before the approval, and the text is sent exactly as approved (at most 1,800
characters, text only, nobody tagged, no model).

- **Queued by the API, sent by the worker.** Approving calls `enqueue_client_answer_reply`: one `reserved` row of `whatsapp_donna_replies`, key `answer:<answer id>` (so an answer is queued once, however
  often it is approved or sent again), taken under the same per-group lock and counted in the same hourly bound (`WHATSAPP_DOOR_REPLIES_PER_HOUR`) as the door's own replies. It uses **no** place of the assistant's monthly cap.
- **The send path is the door's.** Every few seconds (`ANSWER_TICK_MS`) the worker (`whatsapp.answers.ts`, started by `whatsappWorker.ts`) takes the waiting rows of the firms it is connected for (`WhatsappManager.canSend`) and hands each to
  `DonnaDoor.deliverApproved`, which is the door's `deliver`: the reply's row is filled in, **every check is asked again right before it is kept and right before each send** (matter open, switch on, group still the matter's, the person who asked still
  authorized), up to 3 attempts, the outcome written on the row, one audit row `whatsapp.donna_replied` (kind `lawyer_answer`) or `whatsapp.donna_reply_blocked`. The message is sent by `WaSocket.sendQuotedText`, **quoting the client's message by its id** (`client_wa_message_id`) with the
  question as the quote; the quote carries no sender number, because none is kept.
- **Recorded.** `client_answer_events` gets one `sent` row with the WhatsApp message id, or a `not_sent` row with the reason, which the request's card shows. A process that dies after taking a row leaves a row nobody takes again: the sweep gives up on it and the lawyer sends it again.
- **When nothing is sent:** the question has no WhatsApp message to answer (a request from before the ids were kept), or any check fails (the person who asked is no longer authorized, the switch is off, the matter is not open, the group is no longer the matter's), or the group's hour is used up, or this worker is not connected for the firm (the row waits; after 10 minutes the sweep gives it up).

**Everyone in the group reads what Donna writes**, authorized or not; the page says so beside the switch. Legal texts (L1 to L6, W2) are adjusted before the owner turns it on in production.
