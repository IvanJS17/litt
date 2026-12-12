# Client library

A lawyer of a retainer (iguala) matter marks one version of a document as
**for the client**. The marks are the list of what the client will be able to
read later, through the assistant. This page describes what exists today: marking,
the list, removing a mark, and the record. Nothing reaches the client yet: no
bot reads the list, and LiTT sends nothing.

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
Marking the version that is already marked, or removing a mark that is not there,
records nothing.

## Second factor

Marking and removing a mark change who can reach a document, so both routes ask
for the second factor when the account has one (`requireMfaIfEnrolled`, listed in
`backend/src/__tests__/membershipStepUp.test.ts`). Reading the list never asks.

## API

All routes are under `/projects/:projectId/client-library`.

| Route | Does |
| --- | --- |
| `GET /` | The pieces the caller can open now, newest mark first: document, file name, state (`current` or `newer_version`), marked and current version, who marked it and when. |
| `PUT /documents/:documentId` | Marks a version. Body `{ "version_id": "<the document's current version>" }`. |
| `DELETE /documents/:documentId` | Removes the mark. |

The shapes are `ClientLibrary`, `ClientLibraryPiece`, `ClientLibraryMarkInput` and
`ClientLibraryMarkResult` in `packages/contracts`.

## In the app

- In a retainer matter, a document's menu has **«Permitir al cliente»** (it asks
  one line: «El cliente podrá leer esta versión a través de Donna.») or, when the
  current version is marked, **«Quitar del cliente»**. The menu entry is shown
  only to an owner or editor who is not in training.
- The matter's menu and section bar have **«Para el cliente»**: the list, with the
  document, the version, who marked it and when, and its state («Vigente» or
  «Versión nueva sin marcar», with **«Marcar la versión actual»**). Every member of
  the matter may open it except people in training.

Copy is in es-MX and en-US.
