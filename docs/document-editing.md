# Editing Word documents

How the assistant (and a person, through «Copia limpia») changes a stored
Word file. This replaces upstream's T18 engine: see
`UPSTREAM_COMPATIBILITY_LEDGER.md` §34.1, «rejected engine; LiTT option B».

## One rule: the file is never opened in the API

Every change to a stored `.docx` runs in the isolated parser process, as one
op, `docxEdit` (`backend/src/lib/docxEdit.ts`, registered in
`lib/extraction/ops.ts`). It gets the stored bytes and a validated request and
returns new bytes plus a summary of what was applied and what was skipped. It
has the parser's limits (200 MB in, 64 MB out, time and memory per
`EXTRACTION_*`), and its process ends with the request's slot (rule 5).

| Piece | Where | Runs in |
|---|---|---|
| Request types, validation of a format edit, the packed answer | `lib/docxEditInput.ts` | API and parser (no engine) |
| Client: `applyTrackedEdits`, `resolveTrackedChange`, `cleanCopyBytes` | `lib/docxEditClient.ts` | API |
| The op body | `lib/docxEdit.ts` | parser only |
| Tracked substitutions and accept/reject of one change (the XML rewriter) | `lib/docxTrackedChanges.ts`, called by the op | parser only |
| Format changes, paragraph and table-row inserts/deletes and clean copy (`docxodus`, WebAssembly) | `lib/docxEdit.ts` via `lib/docxCompare.ts` `loadEngine` | parser only |
| Completing an inserted paragraph or table row (literal text, neighbour's numbering and format) | `lib/docxParagraphEdits.ts`, called by the op | parser only |
| Comments by the assistant (anchor, plain text, author) | `lib/docxCommentEdits.ts`, called by the op | parser only |

The XML rewriter stayed as the engine of substitutions: moving it out of the API
did not change what it wrote.
`src/__tests__/docxEditsIsolated.test.ts` fails when an API module imports the
rewriter, the engine or the op body.

The writers keep their shape: the storage limit is asked before any bytes are
stored (`requireStorageRoom`), and activating a version names the version it
was made from.

## Kinds of change

- **Tracked substitution** (`edit_document.edits`): `w:del` + `w:ins`, author =
  the person's name; each has a `document_edits` row the person accepts or rejects.
- **Tracked format change** (`edit_document.format_edits`): `w:rPrChange` /
  `w:pPrChange`, author the same. No `document_edits` row: the change lives in the
  file and the person resolves it in the editor. Fields: `paragraph` (finds one
  paragraph), `find` (a range inside it), `font_family`, `font_size_pts` (1–200),
  `bold`, `italic`, or `like` (copy font, size, bold, italic and layout —
  alignment, spacing, line spacing — from another paragraph).
- **Tracked paragraph insert / delete** (`edit_document.paragraph_edits`, up to 50 per
  call): `{op: "insert_after" | "insert_before", anchor, text, like?}` or
  `{op: "delete", paragraph}`; `anchor`, `like` and `paragraph` are text that finds ONE
  paragraph of the body (not inside a table or content control); a connected application may give the
  paragraph's number instead (see «Paragraph numbers»). Both marks are tracked, the
  paragraph's content **and its paragraph mark** (`w:ins`/`w:del` in `w:pPr/w:rPr`), author =
  the person's name. One `document_edits` row each, keyed by the id of the paragraph mark, so
  accept/reject from the card decides the whole paragraph: accepting an insertion or rejecting
  a deletion keeps it as plain content; rejecting an insertion or accepting a deletion removes
  the paragraph entirely (no empty paragraph left). See «Numbering» and «Deciding a paragraph that
  holds other changes» below.
- **Tracked table-row insert / delete** (`edit_document.row_edits`, connected applications only, up to 50 per
  call): one `document_edits` row each, keyed by the id of the row mark. See «Table rows».
- **Comment** (`edit_document.comment_edits`, up to 30 per call): `{anchor, text}`. A native Word
  comment (`w:comment`, not a tracked change: nothing to accept or reject; the person replies or
  deletes it in the editor or in Word). See «Comments» below. A connected application can also
  reply to a comment and resolve its thread, and says who each comment is for (`audience`); see
  «Word comments» in [mcp-server.md](mcp-server.md).
- **Clean copy** (`POST /single-documents/:id/clean-copy`, body
  `{comments: "keep" | "remove"}`): a NEW document (version 1, source
  `converted`, `… (copia limpia).docx`) from the current version with every
  tracked change accepted. The original does not change. Asked without comments, it is not made
  when one cannot be removed. The produced file is validated as a Word package; of the files LiTT writes
  through this op, only the clean copy and the exports are validated.

## What a tracked substitution leaves as it was

One rule: **undoing the new changes gives back the paragraph as it was** — the same text, in the same order,
with the same marks and elements (`reconstructParagraph`, `lib/docxTrackedChanges.ts`).

- **Rewritten in place.** Only the runs a change touches are cut, where they are. Links, content controls,
  fields, moved text, bookmarks, comment ranges and pending deletions neither move nor leave. Another pending
  deletion in the middle of a change stays pending.
- **Inside a pending insertion** (`w:ins`, anyone's, LiTT's included) the wrapper stays, with its attributes,
  over all it held: the runs not touched, what is left on each side of the change and the text now deleted
  (`<w:ins B><w:del LiTT>…</w:del></w:ins>`). The new text goes in its own `w:ins` at paragraph level, so the
  wrapper is split in two there with the same `w:id`: it is one change, and deciding it by its id reaches both.
- **A change does not cross what it cannot rewrite.** When what changes (after widening to whole words) has in
  its middle a link, a content control, a simple field, a smart tag, custom XML, an equation, moved text, a text
  direction span, or a mark of a complex field, that edit is refused and nothing of it is written; the reason
  says what is in the way and to send one edit for each side. At an edge of the change it is no obstacle, nor is
  a `find` that runs across it while what changes stays on one side. With `occurrence: "all"`, one such place
  refuses the edit. A change inside the result of a complex field is made like any other.
- **What is read is more than what is edited.** The stored text and what the assistant reads
  (`extractDocxReadingText`) include the text inside links, content controls, simple fields, smart tags, custom
  XML and moved-here text; only what `extractDocxBodyText` has can be changed.
- **An edit changes only the place that was pointed at.** A paragraph with such text is searched as it is read,
  and also in its editable text (so a `find` that leaves that text out still counts); two matches that overlap are
  one, as read. A match can be made when what `find` names can be edited, even if its context runs through a link.
  It cannot when `find` touches that text, when a pure insertion points inside it or right before it, or when the
  new text would be written on its other side (words added at the end of a `find` that stops right before a link,
  text inserted after a link that ends its paragraph). Then:
  - without `occurrence`, if it is the only match of a strategy, the edit is refused there, without looking with
    less context; several matches are ambiguous as ever;
  - with a number, the edit is refused when any match cannot be made, since a reader and an edit would not count
    them alike: point to the place with context or `paragraph`;
  - with `"all"`, the others are changed and `errors` says how many cannot be changed; if none can be made, it is refused. A connected
    application writes all or nothing, so there that call writes nothing.

**Known limits.**

- Each part of a split insertion counts in the number of insertions an outline reports, and the web editor shows
  each part as a change of its own, decided on its own there. A deletion split by the edge of another person's
  insertion shows as one card; one with another person's deletion in its middle shows as two. Nothing is lost:
  what is not decided stays marked.
- An export with reasons puts the reason of a change marked in several pieces with one `w:id` once, on the first
  piece. The engine takes no comment on a shared id, so in the exported copy, and only there, the other pieces get
  ids of their own.

## Several documents at once

A connected application edits up to 20 documents as one delivery (`apply_document_batch`,
[mcp-server.md](mcp-server.md)). Each document is built by the same code as one edit
(`buildTrackedEdits` and the row helpers of `documents.trackedEdits.ts`), so it leaves the same
version row and change rows. What differs is the order of writing (`documents.editBatch.ts`):

1. every file is built and stored, asking the storage limit for all the bytes the batch adds to
   the document's space so far; no row is written;
2. `commit_document_edit_batch` (migration `20261225_03_litt_document_edit_batch.sql`), in ONE
   transaction: it locks the documents in id order and, for each, requires that it is not in the
   Papelera, that the current version is the base and that the base holds the object the changes
   were built from; creates the version, inserts the change rows and activates it. One refusal
   leaves no version, row or job in any document, and names that document.

The rows carry `document_edits.batch_id` (null for every other writer; no foreign key, there is no
batch table) and the proposing connection, so `withdraw_document_changes` takes them back document
by document, and `withdraw_document_batch` takes the whole batch back.

The withdrawal of a batch writes the same way (`documents.batchWithdrawal.ts`). Each document is
worked out by the part of `resolveChanges` that writes nothing (`planResolution`), its result is
stored, and then a second function, `withdraw_document_edit_batch` (migration
`20261225_04_litt_document_batch_withdrawal.sql`), in ONE transaction: it locks the documents in id
order; refuses if a person decided any change of the batch, or if a pending change of it is not among
the ones named; and, per document, with the same conditions on the current version and its object,
creates the version, marks the changes `rejected` / `mcp_withdrawal` with that version, and activates
it. One refusal leaves no version, changed row or job in any document. The version row and the change
rows are the ones a withdrawal of one document leaves.

## Paragraph numbers

A paragraph is named by its position, from 1, in `bodyParagraphs` (`lib/docxTrackedChanges.ts`): the one walk
of the body, into tables and content controls, that the text reader, the substitution matcher, the reading by
paragraph (`docxEdit`, kind `paragraphs`) and the engine operations share. The number holds for one version. A
substitution may name it (`paragraph`: `find` and `occurrence` then count inside it); it adds and removes no
paragraph, so the engine pass that follows reads the same numbers, turned into anchors by element path before
its first operation. A number that does not exist refuses that item and says the range. Only connected
applications are given numbers; the assistant's schema has none. See «Reading by paragraph» in
[mcp-server.md](mcp-server.md).

For inserting next to a paragraph, deleting it, or taking it as the one a new paragraph looks like, a paragraph of
the body is a direct child of the `w:body` of `word/document.xml` (`bodyChildIndex` in `lib/docxEdit.ts`). The
engine gives each anchor an element path that is relative to its part, so the part is asked first; then the path
has to be the body's own plus one step (a page colour puts `w:background` before the body, so the body is not
always the first element). A paragraph of a footnote, an endnote, a comment, a header or a footer is refused like
one inside a table. This holds for the assistant too.

## Numbering

Word computes list numbers; nothing is typed. docxodus 17.2.0 inserts a bare paragraph with
no style and no `numPr`, and reads its text as markdown (`*a*`, `# x`, `2. x` would be
interpreted; `1. x` is a list item in a list of its own, level 0 only). So the op inserts a
paragraph carrying a unique token through the engine (a real tracked insertion, both marks),
and `docxParagraphEdits.ts` completes it on the saved package: the real text goes in byte for
byte, and the new paragraph takes **the paragraph properties of the anchor (or of `like`)** —
`pStyle`, `numPr` (same `numId`, same `ilvl`), indents, alignment, spacing — and the direct run
format of its first run (font, size…). So «insert after clause 7» is numbered like clause 7,
inserting after a sub-item `(a)` gives the next sub-item `(b)`, and `like` (e.g. a top-level
clause) chooses another model. Later numbers shift when Word (or the editor) lays the list
out, and again when the change is accepted or rejected. A paragraph deleted keeps its `numPr`
under the `w:del` marks, so the redline still shows its number until the deletion is accepted.
Text inserted in one call cannot be used as an anchor in the same call (it is not in the file
when the next op looks for it). Numbers typed into the text itself (and cross-references) are
not Word's: the prompt tells the model to update those.

## Deciding a paragraph that holds other changes

A paragraph proposed as inserted or deleted is a **container**: it is decided by the id of its paragraph
mark, and deciding it decides only what is its own (`resolveContainer`, `lib/docxTrackedChanges.ts`). Both
decision routes (the web card, `documents.edits.ts`, and the connected tools' decisions and withdrawals,
`documents.editResolution.ts`) give the resolver the ids of the document's other pending changes, one list per change
(`del_w_id` / `ins_w_id` of each `pending` row that is not being decided).

- **Its own marks:** the paragraph mark, and every `w:ins` / `w:del` inside it, at any depth, of the same
  kind and the same `w:author` that belongs to no other pending change.
- **The paragraph stays** (an insertion accepted, a deletion rejected): only its own marks leave. An insertion
  becomes text; a deletion reads as text again, also one nested in another person's insertion. Everything else
  stays as it was, except what the same call asked for by id, which is decided like any change.
- **The paragraph leaves** (an insertion rejected, a deletion accepted): it is removed whole, and the asked
  ids inside count as decided. Another pending change whose marks were all inside is closed as `rejected` with
  that decision's `resolved_by`, `resolved_via` and `resolved_version_id` (`closeRemovedChanges`), and both the
  connected tool and the web route name it in `closed_edit_ids`. A change with a mark still in the file stays
  pending, unless the next section rejects it; deciding a closed change later answers `already_resolved` with
  `rejected`.
- A paragraph inserted by one person and then deleted by another carries two marks. Each change is recorded
  with the id of its own mark and decided by it.

**Proposing.** A paragraph that holds a pending insertion by the author of the edit (the mark of their own
pending inserted paragraph included) is not deleted: the engine would erase that text without trace. The
substitutions of a call are written first, so a substitution and the deletion of its paragraph in one call are
refused too. Another person's pending marks, and the author's own pending deletion, do not prevent it.

A table row proposed as inserted or deleted is decided by the same rule (see «Table rows»).

**Known limits.** A mark of the same kind and author that LiTT did not record (made in Word under the same
name, for example) cannot be told apart from the paragraph's own: it leaves with the paragraph mark when the
paragraph stays. A decision taken inside the viewer (right-click) is the editor's own; the rule applies to the
decisions the server writes.

Tests: `__tests__/integration/mcp.tools.routes.test.ts` (the connected tools and the web card),
`lib/__tests__/docxEditParagraphs.test.ts` (the resolver on files the op made).

## Rejecting an insertion that has changes made on it

Rejecting an insertion also closes what was done on its words. When a tracked insertion is rejected, every other
pending change **made on it** is rejected **whole** (all its marks), in the same engine pass, the same new version
and with the same record; the answer names them. A change is made on a rejected insertion when

- one of its marks is **inside** that `w:ins` (a deletion of some of its words, or a substitution that starts or
  ends there, also one that reaches text outside it), or
- one of its own insertions sits **between two parts** of that `w:ins` (same `w:id`, with only other tracked
  changes and markers that show nothing between them): text typed in its middle. An insertion that is inside a
  deletion written between those parts counts too (a file another editor saved).

It repeats until nothing more is found, so a change made on such a change goes too. Only `w:ins` and `w:del` are
compared, by their `w:id` (`insertionIndex` / `marksMadeOn`, `lib/docxTrackedChanges.ts`); the engine takes the
document's other pending changes one list of ids per change and reports what it rejected this way in
`rejectedWithIds`, apart from `removedIds` (what left with a paragraph or a row).

**Not closed:** a change that only touches the edge of the insertion; a deletion of the whole paragraph that holds
it, which stays valid; and nothing is closed this way when accepting. Tracked format changes have no row: one inside
rejected text leaves with it.

**What each path answers:**

- the web card: the route's `closed_edit_ids`. The decided card says how many other changes were closed, each closed
  card reads as rejected and says why, and «Rechazar todo» does not ask about them again;
- `resolve_document_changes` (asked for in a connected application's conversation, or by the person's click in the
  panel of pending changes): the first step works the decision out without writing and lists them in
  `also_closed`, with their text; the confirmation is bound to that set, and the second step writes nothing when
  the decision would close a different one (`changes_changed`). Its answer names them in `closed_edit_ids`;
- the withdrawals, which nobody confirms, close none of them unasked: `would_close_other_changes` when one is
  another connection's or person's, `withdraw_together` when it is the connection's own.

The limits are in [followups.md](followups.md).

## Accepting a change made on a pending insertion

A change made on the words of a pending insertion is accepted **after** that insertion, or **together** with it.
Accepted first, its words would read as text of their own and stay if the insertion were rejected later: with «300»
→ «350» and then «350» → «360», accepting the second and rejecting the first would leave «360300».

**Refused:** accepting a change made on the insertion of another pending change that has a record and is not
accepted in the same decision. «Made on» is the test of the section above, followed down the chain: with C made on
B and B on A, accepting C alone waits for B and A, and accepting A and C waits for B. A change that only deletes
words inside the insertion waits too.

**Not refused:**

- rejecting, always;
- accepting both together, or the insertion first and the change after it;
- a change made on an insertion that has no record in LiTT (a counterparty's, made in Word): accepted as before;
- a change inside a paragraph or a table row proposed as a whole: the mark of that paragraph or row does not count,
  since rejecting it removes everything in it;
- two insertions each typed between the parts of the other (only in a file another editor saved): neither waits.
  A substitution whose deletion sits inside the other's insertion waits all the same, even with its insertion
  typed between that one's parts: the two marks of the accepted change are compared one by one.

**What each path answers**, writing nothing:

- the web card: 409 with the code `decide_first` and the `edit_ids` to decide first. The card says so and stays
  pending; «Aceptar todo» goes on with the other cards;
- `resolve_document_changes` (from the conversation or from the panel of pending changes, which points at the cards
  to decide first): the first step answers `decide_first`, naming them (at most 20 in the message, all in
  `edit_ids`), and gives no confirmation; the second step works the decision out again and answers the same if it comes to that. `all: true`
  and a change asked together with its insertion are not refused;
- the withdrawals only reject.

The engine only reports (`madeOnPendingIds`, `marksBeneath` in `lib/docxTrackedChanges.ts`); the services refuse
(`documents.edits.ts`, `documents.editResolution.ts`).

## A file another program saved

**The rule.** When a file that LiTT's change engine did not write becomes the current version of a document with
changes still to decide, LiTT looks for each of them again in that file. The one it finds stays pending, with the
numbers its marks have there. The one it does not find is closed, **counted neither as accepted nor as rejected**.
Both are written in the transaction that makes the file current: there is no current file with pending changes
that carry another file's numbers.

Another program may give every tracked mark a new `w:id`, so each change is looked for by what it is (the kind of
mark, its author, its words and, between two alike, the text around them), as the file that was current until then
has it (`lib/docxRefind.ts`, in the parser process: rule 5). One function of the documents module does it
(`documents.outsideFile.ts`); a document with no change to decide costs one read, and no file is downloaded or
opened.

| What happens | Code | Looked for in |
|---|---|---|
| A new version is uploaded (the web, a connected application, a skill's file) | `processNewDocumentVersion` | the uploaded file. **Not the web editor's save** |
| The file of a version is replaced | `processReplacementDocumentVersion` | the uploaded file, only when that version is the current one; a sealed version gets a new version instead, with the same answer |
| «Save as new version» from another document | `createVersionFromDocument` | the copy |
| The current version is deleted | `deleteVersion` | the version that becomes current, compared with the deleted one |

LiTT's own writers do not look: proposed changes, decisions, withdrawals and batches are the engine's, «Volver a la
versión anterior» closes the changes of the reply it undoes as rejected, and after a web editor save the person's
decision is recorded on its own (the file is saved first).

**A decision made meanwhile.** A decision reads the current file before the numbers of the change it decides: the
web card reads the document's pending changes after the file and starts over when the change is no longer pending or
its marks have other numbers, and a connection names the version it listed. The version a decision writes names the
one it was made on. So a decision made while a file from outside becomes current starts over or is refused, and is
never made in that file with the numbers the marks had in the one before.

**What is written** (`…_over_pending_changes`, migration `20261227_01_litt_pending_changes_after_outside_file.sql`).
A change found takes its new `del_w_id` / `ins_w_id`; its `version_id` stays. A closed one has
`status = 'gone'`, `resolved_at`, `resolved_version_id` = the version that became current, and no `resolved_by` or
`resolved_via`. It is not listed or counted as pending and cannot be decided or withdrawn (the web card answers
`already_resolved` with `gone`, a connection `changes_changed`), and it does not stop the withdrawal of a batch.
The cards stored with messages and playbook runs read their row when loaded: the status, `gone` included, and the
new numbers. The database refuses the whole write when the current version, its file or the pending changes are no
longer what was read; everything is read and searched again, three times in all, and then an upload ends as
`document_changed`. When the document had changes to decide, the upload's result (`get_upload_status`), «save as new
version» and the deletion say how many were found (`changes_found`) and closed (`changes_gone`).

**What the person sees.** A closed change's card says why, offers no decision and counts with the resolved ones,
also for a person who clicks on a card the server had already closed (what the click painted on the document is
undone). After an upload, a replaced file, a copy from another document or the deletion of the current version,
the web says once how many pending changes are still in the file and how many were closed
(`lib/fileFromOutside.ts`); a notice that reports closed changes stays until it is closed. The cards on screen are
read again, with the chat or the playbook runs that drew them, so none needs the page loaded again
(`lib/serverEditCards.ts`; the web editor's save and another person's upload do not prompt that read).

**A decision made in the document** (right-click) is recorded on the card whose marks have the numbers decided,
and a card drawn before a file from outside has the numbers of another file. So that decision, never a click on a
card's button, sends the numbers its card had (`card_marks`). The server answers 409 `changes_changed`, before it
reads the file or writes anything, when the change has other ones. On that answer, or when the change turns out
to be closed already (it keeps its numbers), the web reads the cards again and looks for the marks once more,
one time. It does the same once, per page, when no card on screen has the numbers decided: those may be what an
earlier file from outside made old, and the decision would otherwise be lost while its card still offers a decision.
If no card has them then either, nothing is recorded, as before.

**All are closed** when either file is not a Word file, or the new one is too large or cannot be read as one. **One
is closed although its words may still be in the file** when several alike cannot be told apart, its mark is now
in pieces under different numbers, only half of a substitution is left, an inserted paragraph lost its paragraph
mark, or the mark now has another author.

**Nothing is closed and the file does not become current** when the search itself fails (a file that cannot be
read, the reader out of memory or busy): an upload is retried, and the web route answers as for any other failure
(503 when the reader is busy).

**Known limits.**

- Not measured with a file saved by Microsoft Word.
- The web editor's save does not look.
- The changes are read just before the write: with none to decide at that moment the file is written without
  searching, and one recorded in that same instant is not looked for.
- An upload processed again after its version was already written says neither count.

## Table rows

A connected application deletes a row, or inserts one next to it, with `edit_document.row_edits`:
`{op: "delete", paragraph}` or `{op: "insert_after" | "insert_before", paragraph, cells}`. The assistant in
LiTT and in Word has no rows.

- **Naming the row.** `paragraph` is the number of a paragraph that is in the row (see «Paragraph numbers»); in
  a table inside a cell it names the inner table's row. Every row of a call is located in the file as it was
  read, also when the same call inserts paragraphs or rows before it: the cell anchors are taken when the
  session opens.
- **What is written.** The row mark in `w:trPr`, the mark of each paragraph of the row and, for a deletion, its
  text in `w:del`, all in the person's name.
- **A new row** has the cells of the row it goes next to, with their cell properties; each paragraph takes the
  paragraph properties and the run format of the first paragraph of the cell it is modelled on. `cells` fills
  from left to right, one line of at most 5,000 characters each, stored as typed (the engine reads a cell's text
  as markdown and gives the paragraph no format, so the op writes a token and completes it like an inserted
  paragraph). Cells not given stay empty, and at least one has text: a row without any would not show in a
  reading by paragraph.
- **One change each.** A deletion records the row mark's id in `del_w_id` and the cells' texts in
  `deleted_text`, from left to right joined by ` | ` (the paragraphs of one cell by a space), with no bound of
  its own, like a deleted paragraph. An insertion records `ins_w_id` and, in `inserted_text`, the texts given,
  joined the same way. It is listed, shown and decided like a paragraph, and the reason is kept the same way.
- **Refused, writing nothing:** a paragraph that is not in a table; a row that is already a pending inserted or
  deleted row, whoever proposed it; deleting a row that holds, at any depth, a pending insertion by the same
  author (also one made earlier in the same call: a substitution, or a row inserted in a table inside it);
  deleting a row that would leave its table with none of the rows it had when read, not counting those with a
  pending deletion and those this call deletes (a row inserted by an earlier call counts, one inserted by this
  call does not); deleting the same row twice; more texts than the row has cells; a new row with no text; text
  for a position whose cell in the reference row is part of a vertical merge (`w:vMerge`), because Word does not
  show what a continuation cell holds: that position is left empty (the one exception is `insert_before` of the
  row where the merge starts, whose new cell is a cell of its own); and what the engine refuses, with its
  message (today, deleting a row where a vertical merge starts). Completing the texts fails closed too: no
  version is written if one of a new row's texts would land in a continuation cell.
- **Deciding.** A row is a container like a paragraph: the same `resolveContainer`, with the marks of its
  `w:trPr`. See «Deciding a paragraph that holds other changes»; everything there holds for a row. A table that a
  decision leaves without any row is removed; where it was all the body or a cell held, an empty paragraph takes its
  place, because Word needs one there. A pending row inside the decided one (a table inside a cell) keeps
  what it marks as its own: every insertion or deletion in it of its row mark's kind and author.

**Known limits.**

- With two pending deletions, a row and one inside it, rejecting the inner one first reads its text as live
  again although the outer row is still pending deletion; deciding the outer row then gives the right result.
- Text for a merged column is also refused below the last row of a merged block (`insert_after`), where the
  engine would give the new row a cell of its own.
- Two `insert_after` of the same row in one call land in the reverse order of the call, as two paragraphs
  inserted after the same one do.
- An export with reasons does not put a row change's reason in the margin: it is counted in `reasons_not_added`.

Tests: `__tests__/integration/mcp.tools.routes.test.ts` («table rows»), `lib/__tests__/docxEditRows.test.ts`.

## Comments

The assistant writes native Word comments (`edit_document.comment_edits`, web chat and matter
chat; the Word add-in has its own tool, below). Same rules as every other kind: they run ONLY in
the isolated op (rule 5), they are part of the turn's one version and of its «Volver a la versión
anterior», and what is saved is what the web editor shows (test below).

- **Anchor.** `anchor` is text that finds ONE passage (up to 400 characters, a piece of a
  paragraph's own text, not its list number). Refused with a reason when it is not found, when
  several paragraphs contain it, or when it occurs twice inside its paragraph. The comment is
  attached to exactly those words (`commentRangeStart`/`End` around them), so it highlights
  exactly them in Word and in the editor. Text inserted in the same call cannot be an anchor.
  Comments are written first in the pass, against the text the model read.
- **Author.** `«<person> (LiTT)»`, initials `LiTT`, dated when written. The person is the one the
  assistant acts for, the same name the tracked changes carry (stage 1), so the comment is
  attributable to them; the `(LiTT)` mark is what Word shows next to the name, so nobody mistakes
  the assistant's note for the person's own words. (Tracked changes keep the plain name: they are
  proposals the person accepts or rejects, and the card says whose they are; a comment has no
  such step.) With no person known the author is just «LiTT». The editor's bubble shortens the
  initials to «LiT»; the author, the text and the anchor are what the parity test pins.
- **Text is model output, stored as plain text.** At most 2000 characters, no control or
  bidirectional-override characters, line breaks become spaces. The engine reads a comment as
  markdown (`[x](url)` would become a hyperlink, `*x*` italics), so the op adds the comment with a
  unique token and then writes the model's words into `word/comments.xml` byte for byte,
  XML-escaped: no field, no hyperlink, no formatting can get in. A test feeds markdown, a link,
  a field-looking `{=HYPERLINK …}`, `<b>`, `&` and `$&` and asserts one plain run.
- **Not offered where the engine does not show it as saved:** nothing so far.
- **Word add-in** (`add_word_comments`, a client tool like `apply_word_edits`, up to 20 per
  call, anchor up to 200 characters on one paragraph): the backend validates with the same plain-text
  rules, the pane writes each comment with `Range.insertComment` on the ONE place the anchor finds
  (not found / ambiguous are reported per comment, never guessed) and reports one outcome per
  comment. A comment is not a change: no card, no transcript event; the model says it was added,
  never that the document changed. A Word without `WordApi 1.4` answers `unsupported` for every
  comment and the document is not touched; the tool result tells the model to say so in one
  plain sentence and offer the note in the chat or as a tracked change (no retry, no error toast).
  Author in Word is the signed-in Word user, as for any comment written through Office.js.
  Tests: `backend/.../wordClientComments.test.ts` (validation, outcomes, adapter),
  `frontend/src/wordAddin/wordComments.test.ts` (the pane against an in-memory Word host:
  supported / unsupported / not found / ambiguous / refused), and
  `word-addin/e2e/client-tool-comments.spec.ts` (CI only).

## What is refused, and why it is said

The engine silently ignores a field it does not know (`fontSize` instead of
`fontSizePts` changed nothing), and records changes only in tracked mode 1
(modes 0 and 2 write directly). So the op checks every field itself and fixes
the mode, and a format edit is refused, with a reason the model reads, when it:
has an unknown field (the supported ones are listed), a size outside 1–200 or a
non-boolean flag, finds no paragraph or more than one, would change nothing,
asks to «format like» itself, or combines `like` with `find`. A paragraph edit is refused
for an unknown field (the supported ones are listed), an `op` that is not one of the three,
text that is empty, longer than 5000 characters or has line breaks (one paragraph per op), an
anchor/`like`/`paragraph` that is not found or matches several paragraphs («use a longer piece
of text»), or one inside a table or content control. A paragraph that holds a pending insertion of the
same author is not deleted (see «Deciding a paragraph that holds other changes»). What a row edit refuses is in
«Table rows». If the engine cannot record the change as
a tracked one, the op undoes it and refuses. A body that
inflates past 8 MB, or a package that lies about its size, is refused by the
parser's limits (and text with a character XML cannot carry is refused, see below); `acceptAllRevisions` fails closed, so a clean copy is never half clean.

## Consistency harness

Two layers, both required (owner decision O14: what is saved must match what the
web editor shows; what does not match is not offered).

1. **Backend** (`lib/__tests__/docxEdit.test.ts`): each kind of change goes through the
   real op in the real parser process; the result reopens with the readers the app uses
   (`extractDocxBodyText`, the package XML, `docxodus` again) and carries the expected
   `w:ins`, `w:del`, `w:rPrChange`, `w:pPrChange` (or none, for a clean copy).
2. **Editor** (`frontend/.../views/DocxView.savedMatchesEditor.test.tsx`): one small
   synthetic file per kind, made by the op itself, is opened with the editor `DocxView`
   uses (`@docx-editor.dev/react` `DocxEditor` over `@docx-editor.dev/core`, same bytes,
   same review module) and what a person sees is read back from it: the accepted text,
   the replace/insertion/deletion marks, the format-change marks (`rPrChange`,
   `pPrChange`, with their properties), and the effective font, size, bold, italic,
   alignment and line spacing of the changed text. A clean copy must show no mark.

Fixtures: `frontend/src/app/components/shared/views/__fixtures__/docxEdit/*.docx`
(`substitution`, `font`, `emphasis`, `like`, `clean`, and for paragraphs `insert-numbered`,
`insert-sub`, `insert-plain`, `delete-numbered`, `delete-plain`: a numbered contract with a
sub-item; for comments `comment`, `comment-numbered`). The editor test reads the numbers the editor itself lays out (`marker` of each
paragraph in the layout) in the three views: `proposed` (everything accepted), `original`
(everything rejected) and `all-markup`. Regenerate them, from `backend/`:

    GENERATE_EDITOR_FIXTURES=1 npx vitest run src/lib/__tests__/generateEditorFixtures.test.ts

Without the variable that file only checks that the committed fixtures carry the markup of
their kind. Regenerate after changing the op, and commit the new files.
After a `docxodus` bump the regenerated files carry the same markup; only the generated ids and dates differ (checked for 17.1.0, 2026-12-12), so they need not be committed. Run the document gates with Node 22 (the CI and image version): with Node 26 the isolated parser stops on its memory budget, also with the older engine.

Result (`@docx-editor.dev/core` 2.40.0): every kind offered matches (eleven of eleven).

| Kind | In the editor |
|---|---|
| Tracked substitution | one replace mark by LiTT over the whole word or figure (`$8,000.00` → `$9,500.00`); accepted text has the new amount |
| Font family and size | effective Calibri 14 on the paragraph, one `rPrChange` mark listing both; neighbours unchanged |
| Bold and italic of a range | only that word is bold and italic; one `rPrChange` mark listing both |
| «Format like» | effective font, size, bold, alignment and line spacing equal the model's; one `rPrChange` and one `pPrChange` mark |
| Clean copy | no mark of any kind; accepted text; the proposed formatting kept |
| Insert after a numbered clause | one insert mark (content + paragraph mark) by LiTT; accepted view numbers `1.`, `(a)`, `2.`, **`3.` new**, `4.` (the old 3); rejected view is the original |
| Insert after a sub-item | accepted view: the new paragraph is `(b)`, the clauses after it are still `2.`, `3.` |
| Insert after a plain paragraph | no number appears; numbered clauses do not move |
| Delete a numbered clause | one delete mark by LiTT; accepted view closes up (`2.` is the old 3); redline and rejected view still show it as `2.` |
| Delete a plain paragraph | gone once accepted, back once rejected; numbering untouched |
| Comment on a passage | one comment by «Ana Pérez (LiTT)», attached to exactly the anchor's words, its text literal (`*x*` and `[x](http://…)` shown as typed), unresolved, no replies; no tracked change; the paragraph text unchanged |
| Comment on a numbered clause | attached to the anchor inside that clause; the numbering (`1.`, `(a)`, `2.`, `3.`) untouched |

Retired because the editor does not show it as saved: nothing so far (paragraph insert and
delete, numbered and plain, and comments match; none was retired). One limit, not a
mismatch: the `pPrChange` card summarises the alignment but not the line spacing (the
spacing is shown on the text itself). If a later editor version stops showing a kind as
saved, the test fails, and that kind is removed from `edit_document` (refused with a
reason to the model) and listed here.

## Unsaved edits

When a new version of the open document arrives (the assistant saved one) and
the person has edits not yet saved, `DocxView` saves them first; if they cannot
be saved (the document moved on) it shows ONE amber notice in the viewer's header
(`shared.docxView.newVersionMessage`, `role="status"`; not an error, not a toast) and keeps the
person's edits on screen. The notice offers «Cargar la versión nueva» (discards the unsaved edits) and
«Descargar mis cambios» (their live edits as a file). `useDocxSave` adds no error of its own for a
conflict. A save that meets a newer version before the viewer knew of one shows the same notice with
only the download. A different document opens at once.

## Read by default, «Editar» to edit

Every viewer (the assistant's panel and the matter workspace) opens a Word document to be **read**:
the formatting bar is off and the editor is locked (`toolbarVisible` false) until the person presses
«Editar» (`showToolbarToggle`; the button is the pencil in the title row). Opening never puts the
keyboard inside an editor, and walking through the page with Tab never changes the contract. The two
things that still work in read mode keep working: deciding a tracked change from the right-click menu
(it lifts the lock only for the length of the decision, `unlock` in `EigenpalDocxRenderer`) and the
chat card ↔ document sync. A reader without `content.edit` has no «Editar» at all.

In edit mode: **Esc** leaves the editor (focus to the viewer's container, the next Tab leaves the
document; announced in the content's `aria-describedby`), and **Tab** indents only after the person has
clicked into the text or typed. Justification: the trap was that every Tab typed a tab character
("Cambios sin guardar" without wanting it); keyboard arrival is navigation, a click or a keystroke is
intent. The editor's dictionary is the package's Spanish one plus LiTT's words
(`app/lib/docxEditorLocale.ts`); `docxEditorLocale.test.ts` fails if a key is missing or a string stays
in English.

## Going back to the previous version («Volver a la versión anterior»)

All the edits the assistant makes to one document in ONE reply are one version
(`turnEditState` in the chat engine: the first `edit_document` creates it, the next ones in
the same reply replace its file, so the person sees one `Vn`). The card of the edited document
offers «Volver a la versión anterior» when it knows the version that was current before the
reply (`previous_version_id`, carried by the `doc_edited` event and saved with the message).

- `POST /single-documents/:id/versions/:versionId/undo` `{restore_version_id}`
  (`restorePreviousVersion`, `documents.versions.ts`). Needs `content.edit` (403 otherwise,
  404 for a stranger). It moves the current pointer with `activateDocumentVersion`: **no copy,
  no new bytes** (storage rule 15 does not move). The reply's pending `document_edits` are
  marked rejected (resolved via `web`) so they no longer show as pending.
- Only a version the assistant wrote can be undone this way (`source = assistant_edit`), and
  the previous one must still exist and be older.
- **If the person saved, accepted or rejected something after the reply**, the current version
  is no longer the reply's: the server answers 409 `document_edited_since`, nothing changes,
  and the card says so in a calm sentence («se editó o guardó después de esta respuesta…
  abre el historial»). Going back would drop that work, so it is never done silently.
- Asking twice is not an error (`already: true`); a race at activation is the same 409.
- Not an access change (nobody gains or loses access to anything), so no second factor:
  `membershipStepUp.test.ts` stays as it is; it needs the same permission as renaming a version.
- ORDER: if the document is open with unsaved edits, they are saved (or the person is asked,
  exactly as when closing a tab) BEFORE the undo is sent (`viewers.settle`, `onBeforeRestore` of
  the card). Choosing «Seguir editando» in that question (or «Conservar los cambios» on the card)
  sends nothing and says nothing; so a viewer is never
  left on a version that is no longer current. Only then does the server's 409 apply.
- After going back, the open viewer of that document (side panel of the chat, and the matter's
  document view) moves to the restored version through the same path as choosing a version in
  the tab (`viewers.requestClose`). If the restored version cannot be read the card says to reopen the document.
- A version replaced IN PLACE after the reply (same row, new bytes: upload processing rewrites a
  version and re-stamps its `created_at`, which the assistant's own edits never do) is the same
  409: the row is newer than the newest `document_edits` row of the reply. No new column.
- The card asks once (Volver / Conservar los cambios), is disabled while working, never shows a
  red error, and has es-MX and en-US sentences. After «Conservar los cambios» (or after choosing to
  keep editing) the focus returns to «Volver a la versión anterior».
- **Focus and announcement.** Opening the question is a `role="alertdialog"` (named «Volver a la
  versión anterior», described by the question) and moves the focus to «Conservar los cambios», the
  safe answer; when it ends (done or refused) the focus goes to the result line (`tabIndex=-1`).
- **After «Volver»: the whole screen moves** (see «One path for a change of version»). The cards of
  the turn say «Retirado» (disabled), the tab keeps its «V1», the explorer says V1, and what is
  opened later is the current version. After a reload, when the current version is the one before
  the reply (`head === previous_version_id`, from `getDocument`; no new field), the line says «Ya se
  volvió a la versión anterior a esta respuesta» instead of «se editó o guardó después».
- **Only what can work is offered** (see «The assistant's cards»): «Volver» is not drawn for a person
  without `content.edit`, and not while the document's current version is no longer the reply's or its
  open viewer holds unsaved edits.
- Limits: one undo goes back to the version before the reply's first edit, as long as the
  reply's edits are one version. A playbook review run in the same reply, or a sealed
  (training) base, makes a second version in that reply; going back then returns to the one just
  before the last. Live Ctrl+Z of the assistant is out of scope.

## «Ver» on an answer opens the current version

«Ver» on the edit card, the format-changes card and the document chip of an answer (edited or
created document) opens the document at its CURRENT version, never the one that answer made, so
nobody reads an old version believing it is current (owner decision 2026-12-12). The current
version is read at the click (`resolveCurrentHead` in `lib/documentState.ts`); if the answer's
version already is the current one, «Ver» does what it always did (the edit card still jumps to its
change). Under the edited document's card a quiet line says «Esta respuesta editó la V2; «Ver» abre
la versión actual.» when they differ. If the current version cannot be read, nothing is opened (an old version never
passes for the current one) and a calm line says so («ya no está disponible» on 403/404, otherwise
«no se pudo comprobar»); the click can be repeated. The rule is by class (written once in
`components/assistant/message/answerDocumentOpens.ts`, with a test): what the answer PRODUCED opens
the current version (edit card, format card, edited and created chips); what it CONSULTED opens the
version it names (citations, «read», «found», copies and replicas: a citation points at a specific text). Old versions stay in the version history.

## One path for a change of version

When a document's version changes, everything that shows it moves to the new one at the same time,
whichever action changed it. The client has ONE function for that,
`documentVersionChanged({documentId, versionId, versionNumber, cause, withdrawnVersionId})`
(`lib/documentVersionChanged.ts`), and nothing else decides a version on its own. It:

1. updates the head the chat reads (`lib/documentState.ts`: «Volver» is offered only on the current
   version) and records the **cause** only when this session saw it (`assistant-edit`, `decision`,
   `undo`, `save`, `upload`); an unseen cause is `undefined`, never guessed;
2. marks the undone turn's version as withdrawn (`withdrawnVersionId`, from «Volver»): its cards show
   «Retirado» and offer nothing; the server's `edits_withdrawn` confirms it, the ids are not needed;
3. tells the hosts once per version (`onDocumentVersionChanged`): the project page re-reads the
   explorer's list (a decision also forces its tab to refetch);
4. when the caller can move its viewer, moves the open tab and header with `followDocumentVersion`
   (the same path as choosing the version in the tab), or says on the cards that the document must be
   reopened.

Callers (the writes behind them are enforced by `src/__tests__/versionChangePath.test.ts`; the
list itself is kept by hand): the
assistant's edit (when a reply ends), a decision on a card and a right-click decision, «Volver a la
versión anterior», a Word save (`useDocxSave`), «Cargar la versión actual» in the Word viewer (`DocxView.loadCurrent`,
which announces the version it read as current), a Markdown save (`MarkdownView`), an upload of a
new version or «save as new version» from another document (`DocTable`, `SkillAssets`) and
deleting a version (`DocTable`, `SkillAssets`: `cause: "delete"`, announcing the version that became
current). Not announced because the current version keeps its id: renaming a version, replacing a
version's file in place and approving a version for training. The guard test fails when a mikeApi
write to `/versions` is in neither list, or when a CALL of one of the guarded functions has no
`documentVersionChanged` within the next 15 lines (a second silent path in a file that announces for
another one is caught; the one delegate, `UndoTurnEdits`, announces through `AssistantMessage`). The word-addin has no version writes.
A call site does not move the viewer itself: the announcement does, through its subscribers (the project
page listens to `onDocumentVersionChanged`, then `followDocumentVersion` moves the open tab). So the guard
requires the announcement and the last test pins that a production subscriber exists; requiring each call
site to «also move the viewer» would duplicate that path. Comments that name a guarded function are not
calls. Known limit: a second guarded call placed within the 15 lines before an announcement that belongs to
another call is not caught.

Details: a cause is stored with the version it made and only speaks for that version (the notice
never blames the assistant for another version's change, and a notice that only knows the save met
a conflict, without the version that is waiting, names no one); a burst of announcements (a bulk decision
makes one version per change) is ONE re-read of the project, and if that read fails the explorer keeps
its previous list until `useProjectDocumentRefresh` reads it again (focus, visible, every minute while
a document is open); `followDocumentVersion` does not read the version list for a document no open
tab shows (the project page reports its tabs; once any host reports, a host that does not report is not
counted).
«Cargar la versión actual» after a save conflict drops the edits only for a move that happens (the
host is not asked a second time, because the notice already asked); if the tab does not move the
discard is taken back and saving keeps working.

A decision that meets a change already decided (`already_resolved` with another status than asked;
`gone` is not a decision, see «A file another program saved») does not just flip: the card says «Este cambio ya se había rechazado o retirado antes (por ejemplo,
al volver a la versión anterior); tu decisión no se aplicó.»

The viewer's notice when a save meets a newer version says «Hay una versión más reciente de este
documento» and does not name the assistant unless this session saw the assistant make the current
version (`useHeadCause`). It ALWAYS offers «Cargar la versión actual» (it reads which version is
current when the viewer did not know) and «Descargar mis cambios»; if the current version cannot be
read it says so and the edits stay.

## Comments (stage 2 part 2)

Part 2 shipped the comments (above) and one leftover of the part-1 review: the standalone assistant
page (`/assistant/chat/:id`, the one people use) now settles the document side panel before
«Volver a la versión anterior» and its open viewer follows the restored version, through the same
`useDocumentPanelBridge` hook `ChatView` uses (before, the wiring lived only in `ChatView`, which
the page does not render). The 409 explanation (`document_edited_since`) is unchanged.

## The assistant's cards: who sees what

One rule, by class: a card offers only what that person can do now, says so when it cannot, and never
fails silently.

- **Who sees the decision actions.** `AssistantMessage` takes one `canEdit` (`content.edit`: the matter
  role in the matter chat, the chat's standing in the assistant page; the same permission the viewer's
  right-click asks for). Without it «Aceptar», «Rechazar», «Aceptar todo», «Rechazar todo» and
  «Volver a la versión anterior» are not drawn; the change text and «Ver» stay, and one gray line says
  «Solo puedes ver estas propuestas; quien edita el asunto las acepta o rechaza» (once per group, on the
  card when there is only one). The server still refuses (403) whatever the client does.
- **«Volver» availability** (`UndoTurnEdits`, `lib/documentState.ts`). Offered only if the current version
  of the document is still the reply's AND its open viewer has no unsaved edits. The client knows this
  without polling: ONE `GET /single-documents/:id` per document (shared by every card of every message,
  `current_version_id`), then kept up to date by what the page already learns: the version a decision
  returns, the version a viewer save makes (`useDocxSave`), the restored version, and the viewer's own
  dirty state (`DocxView`). A read that fails offers «Volver» anyway: the server's 409 stays the
  authority. If the document moved on or the viewer is dirty, the calm 409 sentence is shown from the
  start with a text button «Abrir historial de versiones» (it opens the document if needed and the
  version picker of its tab, `lib/versionHistoryRequest.ts`) and no confirmation to go through. Only the picker of the VISIBLE tab answers: a tab that is mounted but hidden (`inert`) never opens a menu (`active` goes from `DocumentContent` to `DocumentVersionPicker`). If a tab of that document is already open, the host brings it forward as it is (`onActivateDocument`: `switchTab` in the matter page, `setActiveTabId` + `show` in the assistant panel; never `openTab`/`openDocument`, so its version and what the person was reading do not move) and its picker opens as it becomes visible; only without an open tab is the document opened. The tab is brought forward BEFORE the picker is asked to open (`openVersionHistory` in `lib/versionHistoryRequest.ts`), so a viewer that is folded (layout B) or off-screen (one-view mobile) is shown first and the menu never opens on an invisible anchor; both host callbacks go through `activateIfOpen` (tested). A request is held for a few seconds only for the picker of the document that asked, and only when something is going to show it. With unsaved edits in the viewer the picker is closed to changes, so no button is drawn.
- **A failed decision is told on the card.** Every failed accept/reject (card or «todo») paints one line:
  «No se pudo guardar la aceptación; se revirtió.» plus the reason from `describeError` (gray for a
  refusal or conflict, amber for anything else, never red, never a raw error), and the optimistic
  repaint is reverted. A decision taken in the viewer that could not be recorded is still retried once
  and left to the card's own buttons (the document already shows it).
- **The change reads as a lawyer does** («~~$12,500.00~~ → $13,000.00»): the server's rewriter widens it,
  in the file itself, to the whole word or figure (`lib/docxEditDisplay.ts`; see below). The card shows
  what the server sends (`lib/editWidening.ts`) and works nothing out.
- **One truth of the version.** After a decision from the card or from the right-click, the viewer's tab
  and header move to the version the route returns (`lib/followDocumentVersion.ts`, through the same
  `requestClose` + `onVersionChange` path as choosing a version), so explorer, tab and header agree. A
  bulk decision moves the viewer once per document at a time and ends on the last version. If the version list cannot be read (or lacks the version) the viewer cannot be moved, and the card says so in a gray line: «La decisión se guardó. Vuelve a abrir el documento para ver la versión nueva.»
- **Format changes** have no `document_edits` row, so the `doc_edited` event carries `format_changes`
  (how many `rPrChange`/`pPrChange` the call made) and the answer shows one minimal card per document:
  «2 cambios de formato en el documento. Revísalos en el visor (clic derecho → Aceptar o Rechazar)» and
  «Ver» (a reader is told they can only view them). The count is the number the assistant made; it does
  not go down as the person decides them in the viewer.

## The change on screen (stage 2 part 3)

Upstream's screen improvements, adapted to LiTT's `DocxView` (no upstream engine: the same isolated op
and the same routes as before). Nothing here adds a route, a table or a permission.

1. **One change, every revision id.** An added or removed paragraph is two revisions in the file: its
   words and its paragraph mark (the mark has no size on screen, so a bubble anchored by it alone docked at
   the bottom). The editor lists them as ONE review item, and the viewer now finds, highlights, scrolls to
   and decides the change by all of them: `expandRevisionIds` (`views/docxRevisionIds.ts`) widens the ids a
   card knows to every address of the editor's item (not through a native replacement, which the editor
   pairs with a neighbour whatever their edits). New annotations also carry `w_ids` (the ids of the paragraph's
   or row's own marks: its mark and the insertions or deletions inside it of the same kind and author, never
   another person's), and the card's optimistic repaint (`docxEditElements`) reaches the mark and the words.
   On the server, deciding several changes at once (`resolveChanges`, used by the MCP tools and the batch
   decision) is ONE op call with every id of every change; the op says which ids it found
   (`foundIds`), and a change none of whose ids is in the file is refused as before (`changes_changed`),
   nothing written. Ids inside an inserted or deleted paragraph may be named together with its mark: each is
   decided and reported in `foundIds` (see «Deciding a paragraph that holds other changes»).
2. **Right-click Accept / Reject in read mode.** A person with `content.edit` (`canEdit`) who right-clicks a
   tracked change in the viewer while the toolbar is off gets «Aceptar cambio marcado» / «Rechazar cambio marcado»; the
   viewer lifts its read-only lock only for the length of that decision (`unlock` in
   `EigenpalDocxRenderer`), which is deliberate, never on typing. The result is saved at once as a new version
   (the same save the Save button makes). Anyone else (a reader, a viewer opened as a plain reader) gets the
   engine's normal menu and nothing new: the viewer does not intercept the click.
3. **The card and the document agree.**
   - Decided in the document: once the file without the change is stored, the viewer announces the ids
     (`lib/docxDecisionBus.ts`) and the card of that change records the decision through the **existing**
     `POST /single-documents/:id/edits/:editId/accept|reject` route. The route already treats a change that
     has left the file as «record only» (status, `resolved_by`, `resolved_via`, no new version), under the same
     `content.edit` check, so there is one row and one reader of it. The card shows no spinner and no red
     error: a failed record is tried once more and otherwise the card stays pending for its own buttons.
     Nothing is announced if the save failed (the save says so).
   - Decided on the card: unchanged, the card's route writes the new version and the viewer follows it
     (unsaved edits are saved first, «Cargar la versión nueva» if they cannot be).
   - The cards listen from the message (`EditorDecisionSync`), so a collapsed group still records.

## Review fixes of 2026-12-12 (what the card says and who it says it to)

- **A tracked substitution covers whole words and figures** (2026-12-24). The rewriter knows the paragraph's
  real text around the minimal diff, so when an edge of it falls inside a word or figure it widens the CHANGE
  there (`lib/docxEditDisplay.ts`, linear, at most 60 characters a side, without the sentence's punctuation; a figure
  includes its currency sign and «%»):
  the `w:del` / `w:ins` marks, `document_edits.deleted_text` / `inserted_text` and the card say the same.
  An insertion or deletion of whole words stays pure; one inside a word (`proyecto` → `proyectos`) marks the
  whole word. A tab, a break, a link or a note reference ends a word; tabs, breaks and note references stay where they are
  in the rewritten runs (see «What a tracked substitution leaves as it was»).
  The annotation still carries `display_deleted` / `display_inserted` for a widened change, equal to the
  change; a stored answer from before this shows what it stored.
- **The stored event is the live one.** `docEditedEvent(payload)` builds the `doc_edited` event for the stream
  and for the saved message, so a new field (`format_changes`) cannot be dropped from one of them.
- **The viewer's card uses the same `canEdit`** as the chat's cards and the right-click menu: a reader sees
  «Ver» only.
- **One notice per failed decision.** The card's own line speaks; no chip above the document.

## Text that goes into the file's XML

XML 1.0 cannot carry U+0000–U+0008, U+000B, U+000C, U+000E–U+001F, U+FFFE, U+FFFF or a lone surrogate, and
escaping does not help: Word calls such a file corrupt. One validator, `lib/xmlText.ts`, serves every kind
of edit: substitution replacement text (`validateTextEdit`), paragraph insert text, comment text, and the
font family are checked where the request is validated and refused with a reason naming the field and the
position («text has a character a Word file cannot hold (U+0001 at position 12): remove it and send the text
again»), and `runDocxEdit` checks them again before it opens the file (`assertXmlSafeArgs`), so a new caller
cannot skip it. The author's name (not model output) is cleaned instead of refused. A new kind of edit that
writes text uses `xmlTextProblem`; it never writes its own pattern. Tests: `lib/__tests__/docxEditXmlText.test.ts`.

## Not yet

Nothing from upstream's list is pending. Not taken from upstream: its own engine (rejected, option B),
replaying an assistant edit in the open editor as one Ctrl+Z step (live undo stays out of scope; «Volver a
la versión anterior» is the undo), and the list number of an added paragraph drawn as an insertion.

Two more rules of the same class (follow-ups of #572):

- **Learning the current version is a change for that window too.** «Cargar la versión actual»
  (`DocxView.loadCurrent`) announces the version it read through `documentVersionChanged` with no cause,
  so the explorer moves with the tab. The announcement is once per version (no loop) and joins the
  40 ms re-read batch. A Word save moves the tab and header to the saved version through the same
  follow path (`useDocxSave` → `onVersionSaved`), also when the tab had followed another version
  earlier (a version that moves the head without moving the viewer clears the viewer's «followed»
  mark, `headMovedTo`); the viewer is not remounted (the editor and its undo stack stay). The version
  menu (`DocumentVersionPicker`) re-reads its list on any version change of its document
  (`useDocumentHead`), so the new version is listed and «Actual» is the real one.
- **A turn is withdrawn when the head is the version it started from.** The store
  (`documentState.registerTurn` / `recomputeWithdrawn`) derives it in ONE place, whether the head was
  learned live (any window's «Volver», a decision, a restore) or read on load: all the turn's cards
  show «Retirado» (disabled) and «Aceptar todo» / «N cambios marcados» disappear. Cards never decide.
