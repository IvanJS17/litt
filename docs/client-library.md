# Client library

A lawyer of a retainer (iguala) matter marks one version of a document as
**for the client**. The marks are the list of what the client will be able to
read later, through the assistant. A second list, **who can ask**, holds the
people of the client a lawyer authorized to ask the assistant (see «Who can
ask» below). This page describes what exists today: marking, the list, removing a
mark, the people authorized, and their record. Nothing reaches the client yet: no
bot reads either list, and LiTT sends nothing.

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
  match a number: the assistant will have to resolve it first (not built).

## Second factor

Marking and removing a mark, and authorizing, removing and reconfirming a person, change who can
reach a document or ask for it, so all five routes ask for the second factor when the account has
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

The shapes are `ClientLibrary`, `ClientLibraryPiece`, `ClientLibraryMarkInput`,
`ClientLibraryMarkResult`, `ClientAuthorizedPeople`, `ClientAuthorizedPerson`,
`ClientAuthorizedPersonInput` and `ClientAuthorizedRemoveResult` in `packages/contracts`.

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
- `clientLibrary.postgres.test.ts` needs `MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>`
  and **skips itself everywhere else, CI included**: no workflow sets that variable. Run it by hand when
  the table or its migrations change.
