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
ask the assistant**. This is the list the assistant (and the WhatsApp door) checks before it answers someone; Donna replies to a person on it only in the matter's group, only while the switch «Donna responde en este grupo» is on, and only when they mention her or reply to her.

Each person has a name, a position (optional), and a **WhatsApp number, an email, or both**
(at least one). The list shows who authorized them and when, and **«Vence el …»**, and
the state of their invitation to the portal ([Client accounts](client-accounts.md)).

- **Who may change it.** The same rule as marking: an owner or editor of the matter
  who is not in training, in a private retainer matter that is not archived. A firm
  administrator does it when they are also an owner or editor of the matter. Every
  other member who may read the library reads the list; a person in training gets
  403 `client_library_trainee`; anyone else 404. A matter that is not a retainer has
  no list (`retainer: false`).
- **The number is never stored in full.** It is turned into the same hash the WhatsApp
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
- **Number or email.** The WhatsApp number is optional when the person has an email, and the
  email optional when they have a number; neither is refused (400
  `client_person_contact_required`; blank counts as absent). The email is kept normalized
  (trimmed, lower case; 400 `client_person_email_invalid`) and appears once per matter
  among the people not removed (409 `client_person_email_duplicate`; a removed person's
  email, and the same email in another matter, do not count). The database checks the
  same: a number (hashes and last four digits together), an email, or both, never neither.
  **A person with no number cannot ask by WhatsApp**: the group door and
  `isAuthorizedClientSender` still require a number match. A person with no email cannot
  be invited to the portal. People added before this keep working unchanged.
- **A person is added once** per matter: the same number again is refused (409
  `client_person_duplicate`; reconfirm instead if it expired). A matter's list holds up to
  50 people (409 `client_people_limit`).
- **Removing takes effect at once.** The next question finds no such person, and the person's
  client account (if they were invited) is closed with a record of its own. A removed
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
  SHA-256 and length; since C6-8 also **the question's text and the answer Donna composed**, see «Conversaciones con
  Donna» below; for `no_key`, which setting was missing (`key_issue`); for an escalation of
  the client's door, the id of the request it created or of the one a retried message had already created), recorded before the result is returned; a result whose record fails is withheld.
  The browser has no access to the table; the matter's team reads it through the server (C6-8). The WhatsApp door records the asker as a W-3 hash (`sender_hash`), which stands for the number and keeps it nowhere.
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
- **What the client is told.** One fixed phrase, no model, never saying when, the same for **every** reason and however urgent
  the question looked (a missing key or an unavailable model is never revealed; urgency is only a flag on the request):
  «No tengo una respuesta aprobada para eso. Lo turno al abogado.» (en-US: «I don't have an approved answer for that. I'm
  handing it to the lawyer.»). It lives in `ESCALATION_CLIENT_REPLIES` (`client-library.assistant.shared.ts`, es-MX and en-US)
  and is read with `escalationClientReply(locale)`; the client's door sends it (`whatsapp.door.ts`) and «Probar como cliente»
  shows it. What the client gets afterwards, if anything, is the answer a lawyer writes in the request and approves (next section).
- **Where the question came from.** From WhatsApp the request also keeps the id of the group and of the client's message
  (`client_wa_group_jid`, `client_wa_message_id`: ids only, never a number), so an approved answer can be sent back to that group
  quoting that message. A request without them (made before this, or any other origin) has nothing to answer on WhatsApp.

## The lawyer's answer (C6-4)

A question the assistant handed over is a request like any other, and **the lawyer answers inside it**. Nothing goes to the
client's group until a lawyer **approves** that answer; then Donna sends it, and the lawyer decides whether to keep it as a
«para el cliente» piece (default: no). In the request's detail, for a question of the client, **«Respuesta para el cliente»**
(`ClientAnswerCard.tsx`) shows the box, **«Guardar borrador»**, **«Aprobar y enviar»** (with the line «Se enviará al grupo de WhatsApp del
cliente tal como está.») and the checkbox **«Guardar también como respuesta para el cliente»**. Hidden for a person in training; the
server decides again on every call.

- **Who.** The same people as marking a piece (`authorizeLibrary(write)`): an owner or editor seat of an open retainer matter who is
  not in training. Never a trainee, a viewer or a stranger. Only for a request with `origin = 'client_donna'` (any other: 409
  `client_answer_not_client_request`).
- **Draft, approve, freeze.** `client_answers`: one row per answer. While it is a **draft** (one per request) the text can change and
  it reaches nobody: not the group, not the assistant. **Approving** takes the exact text on the screen (`body`), stores who, when and
  its SHA-256 (the database checks the hash against the text), and **freezes** the row for good: no update, no delete, no truncate
  (`client_answers_guard_trigger`, `client_answers_no_truncate_trigger`). A different text for an approved answer is refused
  (409 `client_answer_already_approved`); a new answer is a new row. The text is at most 1,800 characters (one reply to the group), kept
  as written (never edited, never passed through a model) and sent as text only.
- **The record** (`client_answer_events`, insert-only, also against TRUNCATE): `draft_saved`, `approved` (who, hash, whether it was saved as a
  piece), `sent` (the WhatsApp message id; one per answer), `not_sent` (why) and `piece_removed` (who; one per answer). Never the text,
  never a number. Nothing here is deleted automatically: how long it is kept is an open decision (TD-008).
- **Sending.** Approving **queues** the answer in the door's own outbox (`whatsapp_donna_replies`, key `answer:<id>`) with
  `enqueue_client_answer_reply`; the API never loads the WhatsApp library. The WhatsApp worker (`whatsapp.answers.ts`) sends it through the
  door's `deliver` path, quoting the client's message, as text, once ([`whatsapp.md`](whatsapp.md), «The lawyer's answer to the group»).
  A question with no WhatsApp message (made before the ids were kept) is approved and **sends nothing**; the card says so.
- **Checked again before it goes** (when approving, and in the worker right before the reply is kept and before every send): the matter
  is still an open private retainer, «Donna responde en este grupo» is on, the group is still assigned to the matter, and the person
  who asked is still authorized (not removed, not expired). If any fails nothing is sent and the card says why («No enviada: …») with
  **«Enviar de nuevo»**; the answer stays approved.
- **Counts.** An approved answer is the lawyer's, not the assistant's: it uses **no** place in the assistant's monthly cap and calls no
  model; it **does** count in the group's hourly bound of replies (`WHATSAPP_DOOR_REPLIES_PER_HOUR`, the same lock and count as the door's own
  replies, because that bound protects the number). When the hour is used up it is not sent and the card says so; **«Enviar de nuevo»** queues it again
  later. The request counts once toward the retainer's cap and report; approving or sending adds nothing.
- **As a piece.** With the checkbox, the approved answer is also a piece of the library: its frozen text, its title (the client's question,
  one line, up to 200 characters), who approved it and when. «Para el cliente» lists it under **«Respuestas para el cliente»** with
  **«Quitar del cliente»** (one insert-only `piece_removed` row; the answer and what was sent stay). The assistant reads it with the
  documents (`readAnswerPieces`, same maximum of pieces and characters), as data inside the same fences, under the reference `A1`, `A2`…
  (oldest approval first) and cites it as **«Respuesta del abogado del <fecha>»** (the group's line: `Fuente: Respuesta del abogado del 13 de diciembre
  de 2026`). The code checks again, right before returning, that each answer it was given still counts.
- **Access (security rule 2).** An answer is not computed from documents, so `keepReadableDerived` has nothing to check; what takes its place
  is the asker's seat in the matter, read every time the pieces are read (`readAnswerPieces`: an active member of the matter; an archived matter reads none).
  A person who is not on the matter gets no answer piece, and a removed piece is never read.
- **Second factor.** Approving, sending again and removing a piece change what the client can reach, so they ask for it
  (`requireMfaIfEnrolled`, listed in `membershipStepUp.test.ts`). Saving a draft reaches nobody and asks none.

## The assistant's monthly cap of answers (C6-6)

The assistant has its **own** cap per retainer matter: how many **answers** it gives a month. It is separate from the retainer's cap of requests
(`matter_retainer_cap_events`, [`retainer-report.md`](retainer-report.md)): an answer is **not** a request and never counts toward that cap or the report; an
escalation **is** a request (as before) and never counts toward this one. Nothing in `retainer-report/` reads the assistant's records (a test pins it).

- **Value.** A whole number from 0 to 2000 per calendar month of **America/Mexico_City**. Nobody ever set one: **50**
  (`DEFAULT_MONTHLY_ANSWER_CAP`). **0 = the assistant never answers**: every question that would reach the model is handed to the lawyer.
- **Record.** One insert-only row per change (`client_assistant_cap_events`: matter, value, who, when); the cap in force is the latest row. Triggers
  `client_assistant_cap_events_guard_trigger` and `…_no_truncate_trigger`. Each change also writes the audit row `client_assistant.cap_changed`.
- **Who changes it.** The same people as the switch and the authorized list: an owner or editor seat of the open retainer matter who is not in training (a firm administrator only when they are a member of the matter with that seat); **never a person in training**, a viewer or a stranger (`authorizeLibrary(write)`). Every call is authorized on the server.
  **No second factor**: the cap changes how much Donna says, not who can reach anything (the pieces, the people and the switch decide that, and each of them asks for it).
- **Enforced in the core** (`answerClientQuestion`, `client-library.assistant.ts`, step 3b), for every door, **before anything leaves for the model**: when the month's answers
  have reached the cap the question is handed to the lawyer with the new reason `cap_reached` (the same fixed phrase, one request from the client's door, none from the test door), no model call.
  A question the code already hands over (an action, an excluded topic, nothing to read) keeps its own reason.
- **What counts.** The `answered` results of real doors (`door <> 'prueba'`) in the month. «Probar como cliente» neither uses the cap nor ignores it: it **reads** it
  (no place is taken) and shows «Se turnaría al abogado: …tope…» when the client would be handed over.
- **Exact under a burst.** `reserve_client_assistant_answer` (migration `20261213_02`) takes `pg_advisory_xact_lock` per matter, counts the month's answers **plus the places
  still held** by questions in flight, and inserts a reservation (`client_assistant_reservations`, insert-only) in the same step. The result row of the question
  (`client_assistant_events.reservation_id`, unique) consumes its place, whether it was an answer or a hand-over, so a hand-over gives the place back by existing. A place whose
  process died (no result after 300 s) stops counting. A burst can therefore never pass the cap, not even by the number of questions in flight. If the cap cannot be read the
  question is not answered (the door releases it to W-3; the test door says it could not).
- **Panel.** In «Para el cliente», under the switch: «Respuestas de Donna este mes: N de M» (`ClientAnswerCap.tsx`, `GET/PUT /answer-cap`), the edit field for those who may, and the history (who, when, value). Hidden for a person in training and for a matter that is not a retainer.

## Conversaciones con Donna (C6-8)

Owner decision of 2026-12-13: LiTT keeps every question Donna receives and what she answered, for the firm's security and to know what
Donna said. It covers the lawyer's test door, WhatsApp, since C7-5 the client's portal and, since C7-6, the client's own AI app (door `mcp`, labelled «Claude/ChatGPT»).

- **What is stored** (`client_assistant_events`, insert-only; migration `20261213_07_litt_donna_conversations.sql`):
  `question_text` (the question as Donna read it, at most 1,500 characters), `answer_text` (the answer Donna composed, or, for a hand-over, the
  fixed phrase the client is told: `ESCALATION_CLIENT_REPLIES`), `recorded_texts`, plus what was already there: door (`prueba` is marked as such), who
  (the acting member for the test, the sender's W-3 hash for WhatsApp), when, result, reason, urgent, the cited pieces with their version and,
  for a hand-over, the request it made. The text is never written to a log. A character a text column cannot hold (NUL, a lone surrogate) is
  replaced by U+FFFD so the question is still recorded.
- **No holes.** `recorded_texts` is true on every new row and a row is true only if it carries both texts (`client_assistant_events_texts_shape`,
  lengths in `_texts_bounds`); the trigger `client_assistant_events_texts_trigger` refuses a new row that is false. The rows from before the
  migration cannot be updated (insert-only), so they stay false with no texts and the screen says «Se registró antes de que se guardara el texto».
  A flag and not a `created_at` cutoff: the moment the migration runs on each database is not known when it is written, and the caller chooses `created_at`.
- **What became of a WhatsApp reply** is a second insert-only row that points at the event (an append; the event itself is untouched): `client_assistant_deliveries` (migration above; triggers
  `client_assistant_deliveries_guard_trigger` and `_no_truncate_trigger`; only for an event of the WhatsApp door). The door writes it after
  it knows the outcome: `sent`, or `not_sent` with a reason code (a check that stopped holding: `matter_not_open`, `switch_off`, `group_unassigned`,
  `sender_not_authorized`, `sender_unknown`, `check_failed`; `send_failed` after its tries; `reply_not_held`), and in both cases the exact text that was sent
  (or would have been: the answer with its source lines, cut as the door cuts it). A reply with no such row (the process stopped before it was written) reads as «sin confirmar».
  `whatsapp_donna_replies.reply_text` is still cleared when the send ends: it is the outbox, and this row is the record. The lawyer's approved answers keep their own record (`client_answer_events`).
- **Reading.** `GET /projects/:projectId/client-library/conversations?limit=1..100&before=<seq>` (`listDonnaConversations`), newest first, with `next_before`
  as the cursor. The same who-reads rule as the library list: an active member of the matter who is not in training; another matter's records never
  show. It asks no second factor (a read). The question and the answer are shown as recorded; what is computed from documents is not: each cited
  document passes `keepReadableDerived` at read time (rule 2) and a citation the reader cannot open now is left out. The person who asked is shown by the
  name and role of the authorized person (a removed person is still named) or «Persona autorizada»; never a number.
- **Screen.** «Para el cliente», below «Respuestas de Donna este mes» (the cap's counter; a different thing): the section **«Conversaciones con Donna»**
  (`ClientDonnaConversations.tsx`): when, door, who, question, answer or «Turnada al abogado» with the reason and the fixed phrase and a link to the matter's requests,
  the cited pieces with version, and for WhatsApp the outcome of the send (`sent` or `not_sent`) with its reason. A page of 25 with «Ver conversaciones anteriores».
- **The portal door (C7-5).** A question asked in the client's portal (`docs/client-accounts.md`, «What a client sees and asks») is one more row with
  door `portal` and `client_account_id` (the account, never an email). It acts for the lawyer who created the account; the screen names the
  authorized person of that account («Portal · Ana Pérez, Gerente»); the client gets the text in the answer to their own request. When that lawyer lost the matter, the row is a hand-over with reason `unavailable` and an empty `request_id`; the screen labels it «Sin respuesta y sin solicitud» and explains that the person who invited the client lost access to the matter. The client sees only their own rows, through the portal.
- **Not deleted.** Nothing deletes these rows or reads them for anything else; how long they are kept is the open decision TD-008.
- **Open.** A question that arrives after the matter stopped being a private retainer (between the check and the read) has no event to be recorded on: its result goes to the audit log (`client_assistant.escalated`) with the text left out.

- **The `mcp` door (C7-6).** A question asked by the client's own Claude or ChatGPT through `/client-mcp` (`ask_donna`, [`mcp-server.md`](mcp-server.md)) is one more row with door `mcp` and
  `client_account_id`, written by the same core and the same code as the portal's (`askDonnaAsClient` with the door; nothing is copied). It acts for the lawyer who created the account, takes its place in the
  **same monthly cap** of the matter as every real door, and has the same «unavailable» path. Its send id is made from the question itself (account, normalized question, Mexico City day), so asking the same
  thing the same day finds the record. The screen labels it «Claude/ChatGPT» next to the name of the authorized person; the client's own history shows the rows of both of their doors and nobody else's.

## Second factor

Marking and removing a mark, authorizing, removing and reconfirming a person, and turning on «Donna responde en este grupo», change who can
reach a document or ask for it, so all six routes ask for the second factor when the account has
one (and so do approving a lawyer's answer, sending it again and removing it as a piece, below) (`requireMfaIfEnrolled`, listed in `backend/src/__tests__/membershipStepUp.test.ts`). Reading
the lists never asks.

## API

All routes are under `/projects/:projectId/client-library`.

| Route | Does |
| --- | --- |
| `GET /` | The pieces the caller can open now, newest mark first: document, file name, state (`current`, `newer_version` or `edited`), marked and current version, who marked it and when. |
| `PUT /documents/:documentId` | Marks a version. Body `{ "version_id": "<the document's current version>" }`. |
| `DELETE /documents/:documentId` | Removes the mark. |
| `GET /people` | The people not removed, oldest first, the expired ones included: name, position, last four digits, status (`active` or `expired`), who added them and when, who confirmed them last and when, and when it ends. |
| `POST /people` | Authorizes a person. Body `{ "name", "role_title"?, "whatsapp_number"?, "email"? }` (at least one of the two). The list also says `client_accounts: { enabled, mail_available }` and each person's `email` and `invitation` (`none`, `sent`, `expired`, `used`, `closed`). |
| `POST /people/:personId/invite` | Invites the person to the portal by email, or sends it again (revokes the previous invitation). No body. Second factor if the account has one. [`client-accounts.md`](client-accounts.md) |
| `DELETE /people/:personId` | Removes a person. |
| `POST /people/:personId/reconfirm` | Authorizes the person for 12 months from now. |
| `GET /whatsapp-switch` | «Donna responde en este grupo»: `{ retainer, can_write, enabled, changed_at, changed_by }`. Off until a lawyer turns it on. |
| `PUT /whatsapp-switch` | Turns it on or off. Body `{ "enabled": true | false }`. Owner or editor seat, never a person in training, asks the second factor; each change is one insert-only row. |
| `GET /conversations` | «Conversaciones con Donna»: one page of the matter's questions and what Donna did with them, newest first (`?limit=1..100`, default 25; `?before=<next_before>`): texts, door, who, result, reason, cited pieces the reader can open now, delivery. Same readers as `GET /`; 400 `client_conversations_bad_page` for a bad cursor. |
| `GET /answer-cap` | The assistant's monthly cap: `{ retainer, can_write, monthly_cap, is_default, default_cap, month, used, history[] }`. |
| `PUT /answer-cap` | Sets it. Body `{ "monthly_cap": 0..2000 }`. Same people as the switch; no second factor (it decides how much, not who). One insert-only row and one audit row; the same value writes nothing. |
| `POST /try` | «Probar como cliente»: body `{ "question" }`; answers with its citations (a document version, or «Respuesta del abogado del <fecha>»), or why it would hand the question to the lawyer. Nothing is sent. |
| `GET /requests/:requestId/answer` | The request's open draft (only for those who may write) and its approved answers, each with what became of it (`queued`, `sent`, `no_whatsapp`, `not_sent` and why). |
| `PUT /requests/:requestId/answer/draft` | Saves the open draft. Body `{ "body" }`. Reaches nobody; no second factor. |
| `POST /requests/:requestId/answer/:answerId/approve` | Approves the exact text and queues it for the group. Body `{ "body", "save_as_piece"? }`. Asks the second factor. |
| `POST /requests/:requestId/answer/:answerId/send` | Queues an approved answer that was not sent, again (never twice). Asks the second factor. |
| `DELETE /answers/:answerId` | Removes an answer saved as a piece from the library. Asks the second factor. |

The shapes are `ClientAssistantInput`, `ClientAssistantResult`, `ClientLibrary`, `ClientLibraryPiece`, `ClientLibraryMarkInput`,
`ClientLibraryMarkResult`, `ClientAuthorizedPeople`, `ClientAuthorizedPerson`,
`ClientAuthorizedPersonInput`, `ClientAuthorizedRemoveResult`, `ClientWhatsappDoorSwitch` and `ClientAssistantCap` in `packages/contracts`.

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
  authorize someone (name, cargo, número de WhatsApp y/o correo). Each person shows their email and the state of their invitation, with **«Invitar al portal»** / **«Reenviar invitación»** (disabled, with its reason, while the firm's switch «Cuentas de cliente» is off or invitation emails are not configured). It is hidden where the library is.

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
- `clientLibrary.postgres.test.ts`, `clientAssistant.postgres.test.ts`, `donnaAnswerCap.postgres.test.ts` (the only one that races real database sessions on the
  reservation functions), `whatsappDonnaDoor.postgres.test.ts` and `clientAnswers.postgres.test.ts` need `MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>` and
  skip themselves without it. **CI sets it**: the `PostgreSQL integration tests` job of `ci.yml` starts one disposable container and runs every `*.postgres.test.ts`
  (see [e2e-ci.md](e2e-ci.md#postgresql-integration-tests)). Locally, run them by hand when a table or its migrations change.
  `donnaAnswerCap.migration.test.ts` and `clientAnswers.migration.test.ts` read the migrations as text and run in the ordinary backend job.
- The class rules together (C6-7): `clientLayer.e2e.routes.test.ts`, three retainer matters (A and B of one firm, C of another) with their pieces, people and switch set up
  through the routes, the client's message through the real group sink and door with a fake socket and a scripted model: a question never meets another matter's
  material (asserted on the fenced prompt), a revocation counts on the next question and between composing and sending, an edit un-marks, an archived matter is
  silent (if the matter is archived while the model works, nothing is sent to the client; the question reaches the lawyer as a request), a citation is mandatory and must be of the matter's own pieces, a lawyer's answer saved as a piece is citable only in its matter, the cap and the hourly bound are per matter / per group.
- The lawyer's answer: `clientAnswers.routes.test.ts` (draft → approve → queued once, frozen, who may, MFA by `membershipStepUp.test.ts`, each reason it is not sent, no WhatsApp message,
  saved as a piece → cited, removed → not cited, the request counted once, the assistant's cap untouched, the fixed phrase for every reason), `whatsapp/__tests__/answers.test.ts` (the worker: sent once, quoting the message,
  asked again before every send, retries) and `clientAnswers.migration.test.ts` (the migration as text, in CI). `clientAnswers.postgres.test.ts` (needs `MIKE_TEST_POSTGRES_CONTAINER`;
  CI's PostgreSQL job runs it) is the one that proves the frozen rows, the insert-only record and the outbox function against a real database.
- The cap: `clientAssistant.routes.test.ts` («the monthly cap…»: cap reached, 0, the test door, the Mexico City month edges, a burst, who may set it) with an in-memory stand-in of the two
  database functions (`helpers/donnaRpcs.ts`, written line by line like the SQL), and `door.test.ts` for the reserves of the group door.


## The WhatsApp group door (C6-5)

The switch **«Donna responde en este grupo»** (off by default) lets Donna answer in the matter's assigned WhatsApp group when an authorized person
mentions her or replies to her. The rules, the sending, the silence cases and the no-double-handling mechanism are in
[`whatsapp.md`](whatsapp.md), «Donna answers in the group». Here: the page (`ClientWhatsappSwitch.tsx`, under «Quién puede preguntar») says that **everyone in the
group reads what Donna writes**, authorized or not, so only pieces the lawyer accepts that the whole group reads should be marked. The door's rows in
`client_assistant_events` carry `door = 'whatsapp'` and `sender_hash` (the W-3 hash, never the number).

**Language of what the client is told.** The firm has no reply-language setting (the user's interface language does not apply to a group), so the
group door writes es-MX. The en-US phrases exist and are tested (`DOOR_CLIENT_REPLIES`, `ESCALATION_CLIENT_REPLIES`); choosing one per firm or matter is a
setting to add, and the door already takes the language from a single function (`DoorDeps.locale`).
