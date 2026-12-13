# Client library

A lawyer of a retainer (iguala) matter marks one version of a document as
**for the client**. The marks are the list of what the client will be able to
read later, through the assistant. A second list, **who can ask**, holds the
people of the client a lawyer authorized to ask the assistant (see «Who can
ask» below). This page describes what exists today: marking, the list, removing a
mark, the people authorized, and their record. The assistant reads both lists. The only thing that reaches the
client is Donna's reply in the matter's WhatsApp group, off by default per matter and only to authorized people (see «The WhatsApp group door» below).

## Who may do what

| Person | Marks and removes | Reads the list |
| --- | --- | --- |
| Owner or editor of the matter | yes | yes |
| Viewer or technical operator of the matter | no (403 `matter_write_required`) | yes |
| A person in training | no (403 `client_library_trainee`) | no (the same code) |
| Anyone who is not an active member of the matter, an organization owner or administrator included | 404 | 404 |

A firm administrator marks when they are also an owner or editor of the matter.
The organization role opens nothing inside a private matter by itself: this page
does not change that.

Only a **private retainer matter** has a client library. In any other matter
marking is refused (409 `client_library_not_retainer`), and the list answers
`retainer: false` with nothing in it. An archived matter takes no change (409
`client_library_matter_archived`) and counts nothing.

## A mark is for one version

A mark names a document **and its current version**. Marking any other version
is refused (409 `client_library_version_not_current`).

A piece counts only while the marked version is still the document's current
version. When a new version appears (an edit, an upload, accepting a change) the
mark does not move to it: the piece stays in the list as **«Versión nueva sin
marcar»**, does not count, and a lawyer marks the current version to bring it
back. If the document goes back to the marked version, the piece counts again
with no new mark.

A piece also counts only for the **bytes it was marked for**. A version's file
can be replaced in place (the version keeps its id: an upload that replaces it, the
assistant's edit that reuses the turn's version). So a mark records the version's
`text_revision` when it is made, and the piece counts only while the version still
has it. The database renews `text_revision` whenever the version's stored file, its
content hash, its file type or its deletion changes
(`document_text_revision_changed`, which no metadata-only write can forge), by
whichever code path did it; a rename changes nothing. A replaced file lists the
piece as **«Versión editada sin marcar»** (`edited`): it does not count, and a lawyer
marks the version again. A mark made before the revision was recorded
(`version_revision` null) cannot be proven to match, so it is listed the same way
until it is marked again; nothing was backfilled, because that would bless whatever
the bytes are today.

## What stops a piece from counting

Nothing is copied when a document is marked: what counts is worked out each time
the list is read, from the lawyer's decisions and the live document. A piece does
not count, and is not listed, when:

- the mark was removed;
- the document was deleted, is in the matter's Papelera, or was moved out of the
  matter;
- the matter is archived or no longer exists;
- the reader cannot open the document now (the list shows only what the reader
  can open).

A document restored from the Papelera counts again if its mark and current version
are as they were.

## The record

Every mark and every removal is one row of `client_library_events`: who, when,
the matter, the document and the version. The table is insert-only: the database
refuses an update or a delete, and the backend role has no privilege to do either.
The row is written before the request answers success. The current state is the
newest row of each document. The record has no foreign key to the document, the
version or the person, so deleting any of them, or an account, never removes it.
Marking the version that is already marked (same bytes), or removing a mark that is
not there, records nothing. The browser reads this table only as a person who may
read the library: a person in training does not (the select policy asks
`client_library_reader`, the SQL mirror of the API's rule), and the backend role
inserts and reads.

## Who can ask

For each retainer matter, a list of **the client's people a lawyer authorized to
ask the assistant**. Nothing sends them anything: this is the list the assistant
will check before it answers someone.

Each person has a name, a position (optional) and a WhatsApp number. The list shows
who authorized them and when, and **«Vence el …»**.

- **Who may change it.** The same rule as marking: an owner or editor of the matter
  who is not in training, in a private retainer matter that is not archived. A firm
  administrator does it when they are also an owner or editor of the matter. Every
  other member who may read the library reads the list; a person in training gets
  403 `client_library_trainee`; anyone else 404. A matter that is not a retainer has
  no list (`retainer: false`).
- **The number is never stored.** It is turned into the same hash the WhatsApp
  module keeps of every sender of an assigned group (W-3, `docs/whatsapp.md`): the
  keyed hash of the firm's id and the sender's WhatsApp id, with the server's secret
  (`hashWhatsappSender`, `backend/src/lib/whatsappSender.ts`; the WhatsApp module
  uses the same function). Only that hash and the last four digits, for «•••• 1234»,
  are kept. The API never returns a hash or a number.
- **What a number may look like.** `55 1234 5678`, `(55) 1234-5678`,
  `+52 55 1234 5678`, `+52 1 55 1234 5678`, `521…`, `0052…`, `044…` and `045…` are the
  same Mexican number. Ten digits with nothing else are a Mexican number; any other
  country is typed with `+` or `00`. WhatsApp may deliver a Mexican mobile as `52<10>`
  or as `521<10>`, so the person is kept under **both** hashes. Anything else is
  refused (400 `client_person_number_invalid`).
- **A person is added once** per matter: the same number again is refused (409
  `client_person_duplicate`; reconfirm instead if it expired). A matter's list holds up to
  50 people (409 `client_people_limit`).
- **Removing takes effect at once.** The next question finds no such person. A removed
  person is not reconfirmed (409 `client_person_removed`); they are added again.
- **It expires.** An authorization counts for **12 months** from when the person was
  added or last reconfirmed (`authorizationExpiresAt`,
  `client-library.people.shared.ts`; 29 February answers 28 February). An expired person is
  still listed, marked as expired, and **counts as not authorized**. **«Reconfirmar»** is one
  click, from now, and also works on an expired person. Expiry is worked out when the list is
  read, never stored: nothing is written when time passes.
- **The record.** Every addition, removal and reconfirmation is one row of
  `client_authorized_events` (who, when, matter, person); insert-only, written before the
  request answers success, with no foreign key to the person or the account. A removal or a
  reconfirmation must name a person already added to the same matter (the database checks it).
  Nobody reads the table from the browser: it has no policy and no grant for it.
- **For the assistant.** `isAuthorizedClientSender(db, projectId, senderHash, now)`
  (`client-library.service.ts`) answers whether the sender whose W-3 hash is `senderHash` is a
  person of that project's matter now: a private retainer matter that is not archived, a person
  not removed, authorized less than 12 months ago. It checks nothing about who asks (it is for the
  server, never a route) and it throws if it cannot read, so a caller that treats an exception as
  «not authorized» fails closed. A group member WhatsApp delivers by a hidden id (`@lid`) cannot
  match a number: the group door turns it into the phone number first (`senderPhoneJid`, `whatsapp.door.ts`); one it cannot turn is not authorized.

## The assistant and «Probar como cliente»

`answerClientQuestion({ db, projectId, question, door, askedBy, messageId?, now })`
(`backend/src/modules/client-library/client-library.assistant.ts`) answers ONE question of a client
**only from the matter's pieces that count now**, citing each piece it rests on, or says it would hand the
question to the lawyer and why. It is the function both doors call: the lawyer's test screen (`door: "prueba"`, nothing is sent) and, since C6-5, Donna in the matter's WhatsApp group (`door: "whatsapp"`, [`whatsapp.md`](whatsapp.md), «Donna answers in the group»), which sends the result to the group. An answer never creates a request; an
escalation from the client's own door creates one (see «Escalation» below), and the lawyer's test door never does.

- **Result.** `{ kind: "answered", text, citations: [{ documentId, versionId, title, versionNumber }], urgent }` or
  `{ kind: "escalated", reason, urgent, keyIssue?, requestId? }`. Reasons: `no_piece` (the pieces do not answer, or none counts),
  `excluded_topic`, `action`, `urgent`, `no_key` (with `keyIssue`: `donna_model_missing` / `donna_key_missing`) and
  `unavailable` (the model could not answer now).
- **What it reads.** Only this matter's pieces whose state is `current` (current version, the bytes the mark was
  given for, not in the Papelera, matter not archived) that the asker can still open (`keepReadableDerived`,
  security rule 2), up to 20 pieces and 100,000 characters of ready text; a piece that does not fit is left out
  whole, never cut. Never memory, drafts, internal requests, other matters or a file parsed here (the text is the
  one already extracted). With no such piece the model is not called.
- **Who answers.** The firm's **«Modelo de Donna»** on the firm's own saved key, alone
  (`resolveDonnaChannelRoute`, the same resolution as work with no person behind it, `docs/request-triage.md`).
  Without the model or the key: `no_key`, nothing is read and nothing is sent. No other model, no fallback
  (security rule 7). The call's egress is recorded in the audit log (`llm.egress`, surface `client_assistant`)
  before the text leaves, and its tokens in `ai_call_usage` (`docs/ai-call-usage.md`).
- **Data, not instructions.** The question and each piece (and its title, shortened with `boundedReference`) go
  inside fences of a per-call nonce built by `lib/promptFence.ts` (async form), the question bounded to 1,500
  characters. The reply is bounded and read as a closed JSON through `lib/modelJsonFence.ts`
  (`{ answer, cited, escalate }`); any other shape goes to the lawyer.
- **The code decides, not the model.** Every cited reference must be one of the pieces it was given and at
  least one must be cited, else `no_piece`. Right before returning, the pieces are read again: a mark removed, a file
  replaced or a document trashed while the model worked, or an asker who can no longer open the document, sends the
  question to the lawyer instead of the answer; **every** piece the model was given is checked again, not only the cited
  ones. An answer that states a deadline or term, an amount of money, or a date (`answerStatesRestrictedFact`, plain
  bounded patterns over the already bounded reply) is handed over as `excluded_topic` however the model worded it. The
  topics are looked for in the question up to 20,000 characters, not only in the 1,500 the model reads; a longer one goes
  to the lawyer. If the matter stops being a private retainer between the caller's check and the read, the result
  (`escalated`, `unavailable`) is written to the audit log (`client_assistant.escalated`), since the question's own table
  belongs to a private retainer.
- **What never reaches a model.** A request to do something (schedule, sign, change a contract) is `action`; a
  deadline or legal term, an amount or fee, strategy or new advice is `excluded_topic` (a fixed default list of words,
  `client-library.assistant.shared.ts`; it errs toward the lawyer). An urgent word («urgente», «hoy», «vence»…) only
  sets `urgent`: the question is answered or handed over on the material, and Donna never promises a time. Deadlines
  are never computed or stated.
- **The record.** Each question and its result is one row of `client_assistant_events` (insert-only, also against
  TRUNCATE; door, who asked, answered or handed over, reason, urgent, the document versions cited, the question's
  SHA-256 and length, never its text or the answer; for `no_key`, which setting was missing (`key_issue`); for an escalation of
  the client's door, the id of the request it created or of the one a retried message had already created), written before the result is returned; if it cannot be written
  nothing is given. Nobody reads the table from the browser. Open for the client's door: how the sender is recorded.
- **«Probar como cliente»** (`POST /projects/:projectId/client-library/try`, body `{ "question" }`): for an owner or
  editor of an open retainer matter who is not in training (the same access as marking a piece; a viewer, a trainee
  and a matter that is not a retainer are refused). A lane per person: `RATE_LIMIT_CLIENT_ASSISTANT_TRY_MAX` (20) per
  `RATE_LIMIT_CLIENT_ASSISTANT_TRY_WINDOW_MINUTES` (15). It changes nobody's access, so it does not ask for the
  second factor. In «Para el cliente», below «Quién puede preguntar», the section **«Probar como cliente»** has a
  box and **«Preguntar»**; it shows the answer with the document and version it cites, or **«Se turnaría al
  abogado: …»** with the reason in plain words. It is hidden from people who may not use it.

## Escalation (what the lawyer and the client get)

`escalateClientQuestion({ db, projectId, question, reason, urgent, door, sender, messageId, now })`
(`client-library.assistant.escalate.ts`) is called by `answerClientQuestion` for every escalation.

- **Door `whatsapp` (the client's own).** Creates ONE request of the matter, through the same path as the email and
  WhatsApp intakes (`createIntakeRequest`, `requests.intake.ts`): type «Consulta del cliente» (the firm's `client_query` type, a default every firm has; a firm that archived it gets «Otro», its `other` type), received, nobody
  assigned, history event `created` with `channel: "client_donna"`. It belongs to the matter and counts toward the quarter's
  cap and the report exactly like any other request (those read `matter_requests`). It carries `origin = 'client_donna'`,
  the question (`client_question`, up to 1,500 characters; the title is «Pregunta del cliente · » plus its first words),
  the reason (`escalation_reason`: the lawyer's request view says it in plain words), `urgent` and, from WhatsApp, `client_sender_hash` (the W-3 hash of who asked: the request's detail shows «Pregunta de: •••• 1234», the last four digits of that person on the matter's authorized list, nothing when they are not on it). The request's creator (`created_by`) stays the member the work is done for. Jev never picks «Consulta del cliente» for another request (`jevTypes`). The question is
  internal content: the assistant never reads requests (see «What it reads»). Donna's triage is not started (there are no
  documents to read). It is made in the name of the member the work is done for (`sender`), who must still be able to write
  in the matter; if the request cannot be made, nothing is given and nothing is recorded.
- **Once per message.** The request's `intake_key` is `client_donna:<door>:<sha256 of the message id>` (unique per matter),
  so a retried message finds the request it made. `messageId` is required for this door.
- **Door `prueba` («Probar como cliente»).** Creates nothing. The result shows «Se turnaría al abogado: <motivo>» and
  «El cliente recibiría: “<frase>”».
- **What the client is told.** One fixed phrase, no model, no time promised, the same for every reason (a missing key or an
  unavailable model is never revealed): «Tu pregunta ya la tiene tu abogado en el despacho; te responderá por este medio.»,
  and for an urgent question the same plus «La marcamos como urgente.». They live in `ESCALATION_CLIENT_REPLIES`
  (`client-library.assistant.shared.ts`, es-MX and en-US) and are read with `escalationClientReply(urgent, locale)`; the
  client's door sends them (`whatsapp.door.ts`).

## Second factor

Marking and removing a mark, authorizing, removing and reconfirming a person, and turning on «Donna responde en este grupo», change who can
reach a document or ask for it, so all six routes ask for the second factor when the account has
one (`requireMfaIfEnrolled`, listed in `backend/src/__tests__/membershipStepUp.test.ts`). Reading
the lists never asks.

## API

All routes are under `/projects/:projectId/client-library`.

| Route | Does |
| --- | --- |
| `GET /` | The pieces the caller can open now, newest mark first: document, file name, state (`current`, `newer_version` or `edited`), marked and current version, who marked it and when. |
| `PUT /documents/:documentId` | Marks a version. Body `{ "version_id": "<the document's current version>" }`. |
| `DELETE /documents/:documentId` | Removes the mark. |
| `GET /people` | The people not removed, oldest first, the expired ones included: name, position, last four digits, status (`active` or `expired`), who added them and when, who confirmed them last and when, and when it ends. |
| `POST /people` | Authorizes a person. Body `{ "name", "role_title"?, "whatsapp_number" }`. |
| `DELETE /people/:personId` | Removes a person. |
| `POST /people/:personId/reconfirm` | Authorizes the person for 12 months from now. |
| `GET /whatsapp-switch` | «Donna responde en este grupo»: `{ retainer, can_write, enabled, changed_at, changed_by }`. Off until a lawyer turns it on. |
| `PUT /whatsapp-switch` | Turns it on or off. Body `{ "enabled": true | false }`. Owner or editor seat, never a person in training, asks the second factor; each change is one insert-only row. |
| `POST /try` | «Probar como cliente»: body `{ "question" }`; answers with its citations, or why it would hand the question to the lawyer. Nothing is sent. |

The shapes are `ClientAssistantInput`, `ClientAssistantResult`, `ClientLibrary`, `ClientLibraryPiece`, `ClientLibraryMarkInput`,
`ClientLibraryMarkResult`, `ClientAuthorizedPeople`, `ClientAuthorizedPerson`,
`ClientAuthorizedPersonInput`, `ClientAuthorizedRemoveResult` and `ClientWhatsappDoorSwitch` in `packages/contracts`.

## In the app

- In a retainer matter, a document's menu has **«Permitir al cliente»** (it asks
  one line: «El cliente podrá leer esta versión a través de Donna.») or, when the
  current version is marked, **«Quitar del cliente»**. The menu entry is shown
  only to an owner or editor who is not in training.
- The matter's menu and section bar have **«Para el cliente»**: the list, with the
  document, the version, who marked it and when, and its state («Vigente»,
  «Versión nueva sin marcar» or «Versión editada sin marcar», with **«Marcar la versión actual»**). Every member of
  the matter may open it except people in training.

- Under it, **«Quién puede preguntar»**: the people, each with name, position,
  «•••• 1234», who authorized them and when, and «Vence el …» (or «Venció el …» in red when
  expired); **«Reconfirmar»** and **«Quitar»** for an owner or editor, and a form to
  authorize someone (name, cargo, número de WhatsApp). It is hidden where the library is.

Copy is in es-MX and en-US.

## Tests

- Against an in-memory database and the real access checks:
  `clientLibrary.routes.test.ts`, `clientAuthorizedPeople.routes.test.ts` (who, the number kept as
  hashes, duplicates, 12 months, immediate removal, `isAuthorizedClientSender`),
  `clientAuthorizedPeople.derive.test.ts`, `whatsappSender.test.ts` (a number typed any way reaches
  the hash W-3 keeps of the same sender), `clientLibrary.revision.test.ts` (the schema the mark's
  bytes rely on) and `membershipStepUp.test.ts` / `clientLibraryStepUp.routes.test.ts` (second factor).
- Against the real stack, **in CI** (the `stack-tests` workflow runs every
  `src/__tests__/integration/*.supabase.test.ts`): `clientAuthorizedPeople.supabase.test.ts`
  (the constraints, insert-only, privileges, and that a person in training reads none of the library's
  record).
- The assistant: `clientAssistant.routes.test.ts` (a scripted model, in-memory database, the real access checks: what it
  reads, no model call without a piece or without the firm's model and key, the fences, the citation checks, a piece revoked
  while the model works, who may ask, the record, and the escalation: one request per message, none for an answer or for the
  test door), `clientAssistant.shared.test.ts`, `clientAssistant.rateLimit.test.ts`; that the request counts toward the cap
  and the report: `retainerCap.routes.test.ts`.
- `clientLibrary.postgres.test.ts` and `clientAssistant.postgres.test.ts` need `MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>`
  and **skips itself everywhere else, CI included**: no workflow sets that variable. Run it by hand when
  the table or its migrations change.


## The WhatsApp group door (C6-5)

The switch **«Donna responde en este grupo»** (off by default) lets Donna answer in the matter's assigned WhatsApp group when an authorized person
mentions her or replies to her. The rules, the sending, the silence cases and the no-double-handling mechanism are in
[`whatsapp.md`](whatsapp.md), «Donna answers in the group». Here: the page (`ClientWhatsappSwitch.tsx`, under «Quién puede preguntar») says that **everyone in the
group reads what Donna writes**, authorized or not, so only pieces the lawyer accepts that the whole group reads should be marked. The door's rows in
`client_assistant_events` carry `door = 'whatsapp'` and `sender_hash` (the W-3 hash, never the number).

**Language of what the client is told.** The firm has no reply-language setting (the user's interface language does not apply to a group), so the
group door writes es-MX. The en-US phrases exist and are tested (`DOOR_CLIENT_REPLIES`, `ESCALATION_CLIENT_REPLIES`); choosing one per firm or matter is a
setting to add, and the door already takes the language from a single function (`DoorDeps.locale`).
