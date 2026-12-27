# Open follow-ups

Technical follow-ups that are not yet done, grouped by area. Each item names the
pull request where it was found. Items marked **(unverified)** were not confirmed
against the current code and need checking before they are scheduled.

**Authority:** the debt with exit criteria is in [`TECHNICAL_DEBT.md`](TECHNICAL_DEBT.md).
This file lists follow-ups by area. Where it and the debt ledger disagree, the ledger wins.
Sections below that say a PR is pending or a test is flaky were written before the
2026-11-16 and 2026-11-17 fixes; the «Current open items (2026-12-01)» section is the up-to-date part.

## Recording downloads from the web (2026-12-26)

What is recorded is in [document-export.md](document-export.md), «Downloads from the web are recorded».

**Open:**

- a download from an open Word or PowerPoint document should be recorded also when the server does not answer;
- the row of a ZIP should reach the log of every firm and matter whose documents it lists, with its detail;
- declared limit: viewing a document is not recorded.

## Connected apps (MCP v2, layer 4: the matter's timeline) (2026-12-27)

What it shows is in [mcp-server.md](mcp-server.md), «The matter's timeline».

**Open:**

- renames and moves made by hand on the web, changes to a version's label and Word comments should leave a dated
  record the timeline can tell;
- what left of a document that was later deleted for good, or that moved to another matter, should still appear in
  `your_outputs`;
- a draft held for approval should stay left out of the Papelera events after it is deleted for good;
- a document brought into the matter from elsewhere should be told as arriving (it keeps its own creation date);
- decisions recorded without a resulting version should be told apart by day;
- not verified with a real client, nor against the real REST layer.

## Connected apps (MCP v2, layer 4: what is left in a matter's documents) (2026-12-26)

**Open:**

- a marker's appearance should carry its paragraph number, once a stored text says which extraction made it;
- company names are compared within one reply (20 documents at most): a matter with more should be compared whole;
- a capitalised word right before a company name should not be read as part of it;
- a date filled in between brackets should be listed among the dates;
- the filled fields of a PDF form and the line written for an unread picture or recording should not be listed as
  bracketed text;
- a marker in a footnote or an endnote should say which note, and a stored Word body holding one of the headings of
  LiTT's notes section should still be searched whole;
- the files are opened for comments and tracked changes of every document checked, also of those the size of the
  reply then leaves out;
- not verified with a real client.

## Connected apps (MCP v2, layer 4: what the other side sent back) (2026-12-26)

**Open** (what is there is in [mcp-server.md](mcp-server.md), «What the other side sent back»):

- the tracked changes another person left in a file should be decidable through the connection, shown with their
  text;
- tracked formatting changes should be counted too;
- finding LiTT's pending changes again in a file another program saved ([document-editing.md](document-editing.md),
  «A file another program saved») has not been measured with a file saved by Microsoft Word;
- the web editor's save does not look for the pending changes in the file it writes;
- a change recorded in the instant between the read that found none to decide and the write of a file from outside
  is not looked for, and an upload processed again after its version was written says neither count;
- a change LiTT closed because it could not find it in a file from outside stays closed when that version is
  deleted and the one before it becomes current again, like a change accepted or rejected in a deleted version;
- a decision taken in the document whose marks the stored change does not have either is not recorded, and its card
  still offers a decision; recording it would need the search to run again after the web editor's save, which the
  next design of that save has to answer;
- a decision made on a card in the instant a file replaces the current version under the same version is written
  on the file before it: a version's base names the version, not its file;
- not verified with a real client nor with a file saved by Microsoft Word.

## Connected apps (MCP v2, layer 4: the matter's brief) (2026-12-26)

**Open:**

- «the previous brief» is the newest earlier call recorded for the person and the matter: the call for a later page
  counts, and so does one that was recorded and then failed on a read (give `since` to count from an older date);
  two briefs asked at the same instant can count from each other;
- moves made in LiTT, version labels, Word comments, going back to an earlier version and restoring from the
  Papelera carry no date, so the brief cannot count them;
- the first page lists every folder of the matter, as `list_matter_tree` does: a matter with very many folders or
  very long names could pass the reply limit (`result_too_large`);
- not verified with a real client.

## File names (2026-12-26)

**Open:**

- the upload of a new version still accepts `destination.filename` and does not read it, for the pages and Word
  panes opened before the release that stopped sending it: remove it from the schema (`uploads.manifest.ts`) in the
  release after that one;
- «Descargar» on a Word or PowerPoint document open in the web reads the name with a `GET` of the file that it
  cancels at the headers (the web gateway forwards no `HEAD`). Seen on one machine only, with a 12 MB file; not
  measured over a real network. When the name cannot be read in 10 seconds the file leaves with its stored name.
- the web's rename dialogs should read a name's extension by the server's rule (`nameExtension`,
  `backend/src/lib/documentTypes.ts`), shared from `packages/client`, in `DocTable.tsx`, `ProjectPageParts.tsx` and
  `DocumentSidePanel.tsx`: `Acuerdo v1.2` has no extension, and the server stores it keeping the document's;
- «Renombrar» should accept a written ending only when it is the document's own type, from the web and from a
  connected application alike: `Renamed.docx` on a PDF should keep `.pdf`;
- the names LiTT derives from a stored one should set the extension apart by the same rule: a clean copy, a
  comparison, a conversion (`documents.cleanCopy.ts`, `documents.compare.ts`, `documents.convert.ts`) and the
  numbering of a repeated name inside a zip. `Acuerdo v1.2` should give `Acuerdo v1.2 (copia limpia).docx`.

## Connected apps (MCP v2, layer 2: export of chosen documents) (2026-12-25)

**Open:**

- there is no signing order among the exported files (a later layer);
- the confirmation is not single-use (10 minutes): a repeated call sends and records the same files again;
- the token fixes the asked-for names, not the stored ones: a document renamed between the two steps leaves under
  its new name;
- an asked-for name is limited to 200 characters, not bytes: 200 characters outside the basic plane pass 255 bytes
  in UTF-8, more than some file systems keep for one name, so the application that saves the file may have to
  shorten it;
- not verified with real clients: several files attached to one reply; not measured: the time of 25 files that are
  made.

## Connected apps (MCP v2, layer 2: a batch of edits over several documents) (2026-12-25)

**Open:**

- `withdraw_document_batch` is refused whole when the batch's first document by id is in the Papelera or out of the
  person's reach, even with nothing pending there: the others are withdrawn one at a time. A document of the batch
  with pending changes that is in the Papelera, held or not Word refuses the whole call too;
- its reply does not say whether a new version is held for a mentor's approval (`training_held`), as the
  withdrawal of one document does;
- the `mcp.document_batch_withdrawn` event is written after the transaction, best effort, like the applied one;
- a process that dies between storing the files and the transaction leaves objects no row references, as the
  single-document edit does; nothing sweeps them;
- no cap on the bytes of a batch: 20 large documents are built and stored in one call (one `sync` heavy slot);
- `prepare_document_batch` runs the engine once per document on the read lane, with no heavy slot;
- the `mcp.document_batch_applied` event is written after the transaction, best effort: if it fails, the rows'
  `batch_id` and the strict row of the call remain.

## Search (connected apps) (2026-12-24)

**Open:**

- searching by pattern (regular expressions) is not offered. It needs its own design: the time an expression a
  person writes may take has to be bounded before it runs over stored text;
- the internal report of a failed tool call does not name the tool or the cause: the report line carries the
  operation `mcp.tool` and, when a service failed, the kind `mcp.service_failed`, nothing more.

## Pending-changes panel (MCP Apps) (2026-12-25)

`review_document_changes` shows the pending changes of a document in a panel, where the person accepts and rejects
them ([`mcp-server.md`](mcp-server.md), «The panel of pending changes»).

**Limits:**

- this panel has been seen only in a browser, with a test host: not yet inside the desktop application (where the
  retired panel test did render), nor in ChatGPT or on a phone;
- not established: what each application admits besides calling tools (the panel's diagnostics line says what it
  declares);
- neither has it been seen deciding inside a real application;
- not known: whether an application asks for its own confirmation when the panel calls a tool marked destructive
  (both steps call it); one that takes more than 60 s to let the second step through leaves the panel saying it does
  not know whether the decision was saved;
- a clipped change is not decided in the panel;
- «all» is up to 20 per click, and each click makes a version;
- where the application does not take the notice to the model, its model does not know of a decision until it lists
  the changes again;
- withdrawing a proposal of the connection's own is not in the panel;
- an application that gave `_meta` to its model would give it the changes' text, with its untrusted-data notice
  but outside `content`;
- the server cannot tell whether an application shows panels before it sends the panel's data;
- a whole paragraph or a whole table row inserted or deleted shows without text around it;
- the text around a change is read with the other pending proposals applied, as if they had been accepted;
- a change that only adds or removes spaces shows without marks (runs of spaces are joined when painted, as on the
  web's card);
- the page of changes is cut to a budget that is taken to be larger than a change's reason. It is today (a
  reason is at most 2,000 characters and the budget does not go under 10,000), and nothing where the cut is
  made holds it to that.

## Connected apps (MCP v2, layer 2: withdrawing its own proposals) (2026-12-25)

**Open:**

- a change is known in the file by its `w:id` alone. A pending row whose mark left the file (an older version made
  current, a change decided by hand in the editor) keeps its number, which a later revision can take. A decision or a
  withdrawal then acts on that revision: a withdrawal is refused when the revision is another pending change LiTT
  recorded, and cannot tell when LiTT did not record it (another author's redline in a file uploaded later);
- `all: true` writes nothing while one of the connection's own pending rows is no longer in the file: the others are
  withdrawn by `edit_ids`;
- `document_edits.origin_grant_id` has no index: deleting an old grant row reads the table.

## Rejecting an insertion that has changes made on it (2026-12-25)

**Open** (the rules are in [document-editing.md](document-editing.md), «Rejecting an insertion that has changes made
on it» and «Accepting a change made on a pending insertion»):

- a document where a change made on a still pending insertion was already accepted is not repaired: its words read
  as text of their own and stay if the insertion is rejected;
- accepting a deletion that covers the words of an insertion with no record in LiTT (another person's, made in
  Word) leaves that insertion in the file with a space;
- an insertion typed right at the edge of another one does not depend on it (it is not closed with it, and
  accepting it does not wait): by its marks it cannot be told from an unrelated one;
- when the insertion to decide first has no card on screen (a connected application or another conversation
  proposed it), the person decides it in the document or through the connected application; the card's sentence
  does not say which change it is, though the answer carries its `edit_ids` (there can be several);
- the sentence on a card whose accept was refused is of that action: after the page is loaded again the card is
  pending, with no sentence;
- of two changes each made on the other, the one that is a substitution with its deletion inside the other's
  insertion still waits for it (only in a file another editor saved; accepting the other first works);
- no test bounds the time of an accept against a pending insertion of tens of thousands of parts (measured: under
  half a second over the same accept with no other pending change, on a file of 7.5 MB, near the size limit);
- a decision taken inside the viewer (right-click) and one taken by the Word add-in do not go through these rules,
  of rejecting and of accepting;
- rows left half done before the rule are not repaired (counted on 2026-12-25, after deploy `20261225h`: of 78
  pending changes, 1 with one of its two marks and 1 with none);
- a deletion written **beside** the parts of an insertion instead of inside it is not taken as made on the
  insertion: by its marks it cannot be told from a deletion of the document's own text. An insertion inside such a
  deletion is taken. Word nests the deletion, which is the form covered; another editor may save it the other way;
- the note on a closed card lasts until the page is loaded again; the card stays rejected;
- a tracked change that has no record in LiTT (made in Word by someone else) on an insertion is not closed with
  it: what of it sat inside the insertion leaves with it, and what sat outside stays in the file as that person's
  tracked change;
- no column tells «closed with another» from «rejected»: such a row counts as rejected in the supervision signals
  and makes its batch count as decided;
- `resolve_document_changes` confirms no decision that would close more than 101 other changes.

## Table rows (MCP v2, layer 1d) (2026-12-24)

**Open:**

- an export with reasons does not put a row change's reason in the margin (measured: counted in
  `reasons_not_added`);
- with two pending deletions, a row and one inside it, rejecting the inner one first reads its text as live again
  while the outer row is still pending deletion (the end result after deciding both is right);
- text for a merged column is refused below the last row of a merged block too, although the engine would give
  the new row a cell of its own there;
- two `insert_after` of the same row (or of the same paragraph) in one call land in the reverse order of the
  call;
- the ids a row or paragraph is looked for in the editor by still include the same author's other pending changes
  inside it;
- a decision that removes a table leaves the cell (or the body) it was in with no paragraph when the table was
  the only block there. Word always writes a paragraph after a table, so this needs a file from another
  producer; the engine opens the result and the package check accepts it. To do: add an empty paragraph when the
  parent is left without a block, with its test;
- the list of ids a decision reports as removed also carries the inner marks, not recorded as changes, of a
  pending row nested in the one decided. Its one reader matches them against the recorded changes, so nothing is
  closed by them;
- no test pins, for a row, that the ids it is looked for by leave out another author's marks (the paragraph case
  has one; the function is shared).

**Out of scope:** columns; merging and splitting cells; new tables; deleting a whole table; rows in headers,
footers and notes; naming a row by its text; a new row with no text; rows from LiTT's assistant; operating on a
row that is already a pending inserted or deleted row; deciding row marks LiTT did not record; a format for the
new row other than that of the row it goes next to.

## Deciding a proposed paragraph that holds other changes (2026-12-24)

**Open:**

- a mark of the same kind and author that LiTT did not record (made in Word under the same name, for example)
  cannot be told apart from the paragraph's own and leaves with its mark when the paragraph stays;
- a decision taken inside the viewer (right-click) is the editor's own: it closes no other change;
- moved-text and format marks are outside the rule, and nothing is decided for marks LiTT did not record.

## Connected apps (MCP v2, layer 1c: new versions, labels, the matter's index) (2026-12-24)

**Open:**

- `append_ai_review_export` inserts versions with no author;
- completing an already completed file upload again does not ask for the matter's index;
- the web does not show a version's label, who made it or the connected application (a design pass when layer 1
  closes);
- `via_client_id` is recorded only for uploaded files and for the notes a connected application writes: what else
  LiTT writes during a connected application's call (edits, conversions, comparisons) carries none, the version
  itself included (the changes `edit_document` proposes do keep their connection, in
  `document_edits.origin_grant_id`, since `withdraw_document_changes`);
- no label at upload time in the web (a connected application gives one), no structured «sent to» or «sent on» fields (layer 4, counterparty version), no count of
  changes and comments when an upload ends, no replacement of a version, no filling of older rows;
- a replacement of a version's file keeps the `created_by` and `via_client_id` recorded when the version was created;
- the matter's index is not rewritten for a document that arrives by e-mail or WhatsApp, is made by LiTT's assistant
  or by a web action other than an upload (a note, a conversion, a comparison, a split);
- refreshes started by uploads are put in turn inside one worker process only: two processes, or an upload and a tool,
  ending at the same moment on a matter that has no index yet can each create one;
- the index is written in the uploader's name, so a pasante's upload makes a sealed index version, and later rewrites
  made from it stay held until a mentor approves one (organizing already did this; uploads now reach it too).

## Connected apps (MCP v2, layer 1b: paragraphs, outline, comparing versions) (2026-12-24)

**Open:**

- the edit matcher does not see text tracked as moved, nor text inside a link, an inline content control, a simple
  field or any other element that wraps runs: it is not in the `final` view of a paragraph reading and `find`
  cannot change it. The stored text, search and LiTT's assistant do read it (moved-from text excepted);
- the text of equations and text boxes is in no view of the reading by paragraph (read in the code, not measured);
- an `original` export for a narrower reader keeps the stored file name, with no suffix (goes with the firm's file
  names; the caller may now name it);
- a deleted paragraph keeps its whole text in `document_edits.deleted_text`, with no bound of its own;
- list numbers in a reading by paragraph are the engine's for the file with its tracked changes, the same in every
  view;
- the outline reads every `word/header*.xml` and `word/footer*.xml` of the package, also one that no section
  refers to;
- in the `marked` view, stretches of one kind of change that come next to each other once a replacement is put
  old first are not joined into one mark (`{++A++}{++D++}`), and a `w:del` inside another `w:del` reads as inside
  a link or control, like a `w:ins` inside another;
- a paragraph cut by `limit_chars` can pass the limit by its `[n] ` head when the limit is smaller than that head;
- a format change, which only LiTT's assistant can ask for, can name a paragraph of a footnote by its text and
  the engine applies it (measured on the op; older than this slice and not looked into).

**Out of scope of this slice:** who made each tracked change and when; editing headers and footers; detecting
clauses, parties or signature blocks by their wording; format over the connection; table rows and the rest of
slice 1c.

## Connected apps (MCP v2, layer 1a: Word comments and exports) (2026-12-24)

**Open:**

- the engine reports consecutive inserted (or deleted) paragraphs as ONE revision, so their reasons are not added
  to an export with reasons (they are counted in `reasons_not_added`);
- paragraphs deleted before this change keep the cut text the engine's preview gave them (80 characters), so
  their reasons are not added either;
- `list_document_comments` and `read_document` read `word/comments.xml` by name: a file whose comments part has
  another name lists none (an export for a narrower audience still removes them, through the engine).

**Out of scope of this slice:** format changes over the connection; withdrawing one's own comments or proposals;
panels; replying and resolving from LiTT's assistant; the connected-apps guide in the app, which does not yet
mention comments or export variants; uploading a new version, version labels and table rows (later slices of
layer 1). Exporting several files and naming them came with layer 2 (above).

## Connected apps (MCP v2, layer 0) (2026-12-24)

**Closed:**

- `list_document_changes` pages by the last change shown, not by position, so deciding changes between two pages
  skips none (#675; noted in the review of #673).
- A mentor's review is drafted with the chat's changes counted by status; the three counts were always 0 (#675).
- Tests for the change limit of `occurrence: "all"`, a list cut by its text budget, an edit that names another
  document's version, the place of a tab in a rewritten run and the decision on a change past the first hundred
  of a Word file (#675; asked for in the review of #673).

**Open:**

- no test exercises the 2,000-character check of `document_edits.reason`, CI's database jobs included (#673;
  this line said before that they did);
- `findAnchors` collects every match even without `occurrence`; measure before changing (#673);
- the withheld-fields text for an answer of unknown source says «or no longer exist» while a deleted document
  reports `content_outside_connection` (#673; wording);
- **(unverified)** the audit log pages with a counted range (`backend/src/lib/auditExport.ts`): a page after the
  last one should answer an error instead of an empty page; read in the code, not run;
- versions written by an edit before `20261224c` may have lost a footnote reference that shared a run with the
  edited text (reproduced with the engine of `d0299c3a5`; tabs, breaks and images go through the same code and
  were only read). Whether to compare counts in production is the owner's decision.

## Tracked substitutions and text the reader does not see (2026-12-24)

**Open:**

- LiTT's own playbook review reads only the editable text of a Word document (`extractDocxBodyText`,
  `lib/docxTrackedChanges.ts`), so it does not review what is inside a link, a content control, a simple field, a
  smart tag, custom XML or moved text;
- equations are not read;
- paragraphs inside block-level custom XML are not read, by either reading of the body (`PARAGRAPH_CONTAINERS`,
  `lib/docxTrackedChanges.ts`);
- a `find` with one space also matches two spaces that a link stands between; the change then takes the space
  after the link with it, marked as deleted like the rest;
- each new change of a paragraph is compared with the ones already planned there (`applyTrackedEdits`,
  `existing.some`), so thousands of changes in one paragraph take time that grows with their square. The isolated
  parser's limits bound it, and nothing is written when they are reached.

## A retainer's requests from a connected application (2026-12-24)

**Open:**

- an analysis cut by a restart of the server leaves no trace: the card stays as it was.

**Closed:** the web's card serves Donna's drafts only to who can open the versions her analysis read
(`read_version_ids`, which the card now gives), and the connected application judges by the same versions instead of
the request's rounds and events.

**Out of scope:** linking a document to a request as a round; the team's load in figures; a person's capacity;
the firm's request types; marking a matter as a retainer.

## Summary and large files (2026-12-23)

**Closed:**

- Size limits: every accepted scanned PDF is read (#645) and the limits for documents, WhatsApp and e-mail were
  raised (#646), with one large file or conversion at a time (#652, #654).
- «Resumen» steps 3 and 4 (LandingAI Extract for deeds, the summary as a PDF): #647.
- The firm-key limit questions and the second-factor decisions of 2026-12-22 (#648; «Monthly limit on the firm's
  key» and «Access» below).
- Conversions take their turn before they read the source: the preview, Word → PDF (also when the stored PDF is
  gone), Markdown → PDF, a new version's rendition and the queued job (#656 and the change that adds this section).
- Summary review (#644): the waiting state of a scan nobody is reading, the firm-key limit and the second access
  check (in #644); a scan too large to read has its own card, an earlier version replaced in place lends no summary,
  `.ppt` is summarized like `.pptx`, and the token figure in the documentation follows the code's constant.
- The reading on upload no longer has a page limit (#625).
- `read_tabular_cells` and the account export name no page for a file without pages, in stored cells too.
- A tracked edit, a decision on changes, a clean copy, a Markdown conversion and a playbook's reading of a source
  over 25 MiB wait for their turn before they download it, and the assistant's files get their PDF view from the queue.
- A summary runs on the model and the key of the moment it was requested, and a row left `generating` without its
  job ends as a start that failed ([`document-summary.md`](document-summary.md)).
- The installation's key never pays a summary: without the person's or the firm's key the tab asks for one.

**Still open:**

- `retainerCreate.supabase.test.ts` failed once on `main` (2026-12-24, `3e5e0eaa8`: `setMatterTeam` returned `ok: false`) and
  passed on a second run of the same commit. The cause is not known: the test did not print the answer, and now it does.
  The stack test files run at the same time against one database.
- A playbook import keeps its file (up to 50 MiB) in memory until its rules are compiled, to store it then
  ([`document-conversion.md`](document-conversion.md)).

## Current open items (2026-12-01)

Checked against `origin/main` plus the branches of pull requests #405 to #411, on 2026-12-01.
It replaces the 2026-11-30 list for the areas it names. Items of the older sections that it does not name were
not re-checked.

**Closed since the 2026-11-30 list** (each read against the code of that tree; #416 is merged and deployed as `20261201b`):

- #405: a reference is cut on a whole character and a shortened one comes back unchanged
  (`boundedReference`, `backend/src/modules/chat/engine/contextBuilders.ts`); `replicate_document` stores a
  requested name within 200 characters and treats a name with nothing before its extension as no name
  (`replicatedFilename` and `requestedFilename`, `backend/src/modules/chat/engine/tools/toolDispatcher.ts`);
  the stored memory text is bounded when it is read for the prompt (`boundedMemory`,
  `backend/src/lib/memory/prompt.ts`). The «has no readable text» branch of `readSourceForReview`, the per-tag
  maximum of the column-prompt draft, the `await` of `buildBackingPrompt` and the document-tool output of
  `toolDispatcherSpotlight.test.ts` each have a test.
- #406: a document copy is always made inside the object store (`backend/src/modules/documents/documents.copyFiles.ts`);
  `POST /tabular-review/prompt` cuts its tags, title and document name before it walks them
  (`backend/src/modules/tabular/tabular.routes.ts`); a workflow title and a library folder name have a maximum
  of 200 code points where they are written (`backend/src/lib/nameLimit.ts`, `workflows.crud.ts`,
  `library.service.ts`; the forms carry the same `maxLength`). The folder-upload segments keep their own maximum
  of 255 and are not a gap.
- #407: every server writer of document bytes named in the 2026-11-30 list asks the storage limit through
  `requireStorageRoom` (`backend/src/lib/storageQuota.ts`): generated documents, assistant edits, tracked-edit
  accept and reject, Markdown save, derived documents, review publication and the approved review report export.
  One read of a document through `read_document` returns at most `OCR_READING_MAX_BYTES` characters and says
  how many were not read (`boundedReadText`, `documentOps.ts`). A plain read has no pages, so the per-page bound
  does not apply to it. A guard test, `backend/src/__tests__/storedBytesAsk.test.ts`, fails when a production
  file creates stored document bytes and neither asks nor is listed with a reason.
- #408: CI runs the deployment script tests (job `deploy-scripts`, `.github/workflows/ci.yml`); the three
  Dockerfiles take `node:22-slim` by digest (since 2026-12-21, `node:22-trixie-slim`) and the load test takes `grafana/k6:2.4.0` by digest;
  `deploy/prod/README.md` and `deploy/prod/.env.example` were corrected (the services that have no healthcheck
  or that exit, and the registered-clients cap that also counts metadata-document clients).
- #409: `activate_document_version` takes the version the caller started from and refuses a stale one with
  `document_version_conflict` (`backend/schema.sql`; two-session test
  `backend/scripts/test-document-activation-concurrency.mjs`); the job claim reads in proportion to what it
  claims (`db_jobs_parser_pending_owner_idx`, `claim_db_jobs`), and a claim of a kind that is not parser-bound
  skips the parser part.
- #410: the allow-list of the dependency gate, `scripts/audit-allowlist.json`, is empty (`[]`), and each test of
  `scripts/audit-gate.test.mjs` states the allow-list it runs with; the picomatch entry the status document
  once named no longer exists.
- #498: `word-addin` forces `tar` 8 with an override, and tar 8 is incompatible with teamsfx-core's
  `nodeInstaller.extractTar` (`extract()` returns a Promise there, not a stream). That copy never runs: the `atk`
  CLI is a webpack bundle with its own fx-core and its own tar 7.5.19, so it never loads `node_modules/tar`, and
  `npm audit` cannot see inside the bundle. If `atk` stops shipping bundled, or something requires
  `node_modules/@microsoft/teamsfx-core` (for example a major bump of `office-addin-debugging`), review this
  override before trusting it.
- #411: the API process and the standalone worker end on an uncaught exception or an unhandled rejection: a
  sanitized report line, the error itself in the local log, a wind-down with a deadline and exit code 1, also
  when a termination signal arrives during the wind-down (`installUnexpectedErrorHandlers`,
  `backend/src/lib/processLifecycle.ts`; `backend/src/__tests__/unexpectedErrorEntrypoints.test.ts` starts the
  real entry points). The HTTP servers take `HTTP_HEADERS_TIMEOUT_MS`, `HTTP_REQUEST_TIMEOUT_MS`,
  `HTTP_KEEP_ALIVE_TIMEOUT_MS` and `HTTP_MAX_CONNECTIONS` and refuse at start a value that is not a whole number
  from 1 to 2147483647 (`backend/src/lib/runtimeConfig.ts`, `word-addin/server.mjs`). An answer that goes through
  `requireAuth` carries `Cache-Control: no-store` unless the route sets its own header, and so do the JSON
  answers of the connected-applications endpoint. A failed read of a person's role in a firm fails instead of
  answering «no role» (`getOrgRole`, `backend/src/lib/access.ts`), and an id that is not a uuid answers «not
  found» in the organization routes.
- #414 (merged in #416): the open updater proposals of 2026-11-30 are partly taken. The versions of the three
  workspaces' manifests and lockfiles and of the `codeql` and `scorecard` workflow action pins were taken; the
  other proposals stay open until the updater recalculates them. `docxodus` stayed at 15.1.0 then because newer versions
  change the tracked-change counts that `backend/src/lib/__tests__/docxCompare.test.ts` holds; it moved to 17.1.0
  on 2026-12-12 (see `docs/document-compare.md`, «Moving the engine»).
- #415 (merged in #416): the proxy block (`deploy/prod/Caddyfile.litt`) removes the client-address headers that
  nothing in LiTT reads and keeps one `X-Forwarded-For`; `deploy/prod/proxy-block.test.sh` checks it with a real
  Caddy.
- #415 (merged in #416): `deploy/prod/compose.yaml` passes every `RATE_LIMIT_*`, `HTTP_*`, `LITT_MCP_*`,
  `STORAGE_QUOTA_*` and `DONNA_*` setting the backend reads, an empty value meaning the code's default;
  `backend/src/__tests__/deploymentSettings.test.ts` fails when a setting is read and not passed.
- #415 (merged in #416): the proxy block sets no connection cap and no read or write timeout, on purpose (a cap
  would queue every later request behind whoever fills it; timeouts would cut event streams). The servers bound
  their own connections with `HTTP_MAX_CONNECTIONS`. What stays open is the shared proxy's own options, under
  «Deployment and proxy (operator)» below.
- #417 (merged in #426, deployed as `20261201c`): changes to who can reach a matter, a conversation, a tabular
  review or a workflow (access, shares, visibility), and to mentors and pupils, ask the second factor
  (`requireMfaIfEnrolled`); the three body-field routes ask when the body carries the field (`requireMfaIfBodyCarries`,
  `backend/src/middleware/mfaIfBodyCarries.ts`), including moving a review out of a matter. The web callers of these
  routes ask through `useMfaStepUp` (see the open list).
- #425 (merged in #426, deployed as `20261201c`): a member's monthly limit on jobs run with the firm's key. It
  counts the four kinds of job a member starts on the firm's key: an assistant answer, a workflow run, a playbook
  review run and a tabular run. The firm's owner and administrators set it; the owner's own limit only the owner
  (`setMemberFirmKeyLimit`, `backend/src/modules/orgs/orgs.firmKeyLimit.ts`). A refused job answers 409
  `firm_key_monthly_limit` and stores nothing: the chat turn is refused before its conversation's key and model
  are pinned (`backend/src/modules/chat/chat.prepare.ts`). The screen is in the firm's settings, «Llaves del
  despacho», under «Límite mensual por miembro» (`OrganizationMemberKeyLimits.tsx`).
- #428: the two copies that read a whole source ask the store for its size first and do not read one larger
  than an uploaded document may be (`MAX_DOCUMENT_UPLOAD_BYTES`): `replicate_document`
  (`backend/src/modules/chat/engine/tools/toolDispatcher.ts`) and the import of a workflow add-on
  (`backend/src/modules/workflows/workflows.addons.ts`). A source within that maximum is read whole, as
  before, and so is its rendition.
- #428: `libreoffice-convert` is no longer a dependency of the backend (nothing imported it; the conversion
  starts `soffice` itself, `backend/src/lib/convert.ts`).
- #428: five test files no longer take elapsed time against a fixed bound as their proof
  (`toolCallParsing.growth.test.ts`, `boundedJsonRepair.test.ts`, `workerEntrypoint.test.ts`,
  `buildExport.streaming.test.ts`, the seeded random-text cases of `backend/src/lib/promptFence.test.ts`); see
  TD-050.
- An empty error reply of the database gateway is an error, not «no rows» (`failNonObjectErrorReplies`,
  `backend/src/lib/supabase.ts`, #378); the earlier «unverified» line is removed.
- Decided on 2026-12-01: the general limit of an authenticated JSON body stays at 50 MB (`JSON_BODY_LIMIT`,
  `backend/src/app.ts`), the value upstream ships and the clients are built against
  (`packages/client/src/requestLimits.ts`). A route that takes a list bounds it in the route before it walks
  it, as `POST /tabular-review/prompt` does.


**Closed on 2026-12-23** (#660: security debts that needed no owner decision; TD-034 and TD-037, and part of TD-039,
whose rest closed the same day by owner decision, in [`TECHNICAL_DEBT.md`](TECHNICAL_DEBT.md)):

- The `[http/internal-error]` line and the local line of a rejection that is not an `Error` carry the redacted form
  (`redactedError`, `backend/src/lib/safeError.ts`).
- A connection that sends no headers is closed soon after the header timeout: both HTTP hosts check their
  connections at a quarter of it, at most every 5 s, instead of every 30 s (`connectionsCheckingIntervalMs`,
  `backend/src/lib/processLifecycle.ts`; `word-addin/server.mjs`).
- The two copies of #428 refuse a source whose size the store does not state (`sizeStated`,
  `backend/src/lib/storage/s3.ts`).

**Storage and documents**

- A document restored from the Papelera has its pending text or rendition job picked up within 10 minutes
  (`PAPELERA_RECHECK_MS`, `documents.jobStanding.ts`), not at once. With `DB_JOBS_ENABLED=false` there is no
  runner: the job stays pending until the text backfill runs.
- The storage limit is asked with the margin for work already in the product by `requireStorageRoom`
  (`storageQuota.ts:110`); the copy helper asks on its own (`requireRoom` in
  `backend/src/modules/documents/documents.copyFiles.ts`) with the same steps, and a copy that creates a new
  document asks without the margin (`margin` is null unless the purpose is `document_version_create`), as an
  upload does. Exit: the copy helper asks through `requireStorageRoom`, and the decision whether a copy into a
  new document gets the margin is written in `docs/deployment.md`, with a test at the limit.
- The stored-bytes guard test reads text. A scan of text cannot see: SQL written in another
  case or without the schema prefix, a typed `.rpc<T>(` call, an aliased or namespace import of the version
  functions, a new writer added inside a file that is already exempt, and a database function that grows a
  version by update. Its header states only some of these. Exit: the header states them all, or a test catches them.
- A save that rewrites the current version in place and then loses its activation leaves the bytes and edit rows
  it wrote on that older version (`documents.trackedEdits.ts`; the version this save made is removed, a reused
  one never is). Exit: the rewrite is made under the document lock together with the check that the version is
  still current, with a two-session test.
- `discard_unactivated_document_version` (`backend/schema.sql`) removes any version of the document that is not
  its current one, not only one that was never current; its only caller passes the version its own save made.
  Exit: the rule is narrowed to a version that never became current, or the comment on the function says plainly
  that any non-current version of the document may be removed; a test names the choice.
- Tests of that removal: no repository test fails if the function's row lock is dropped (a two-session case in
  `test-document-activation-concurrency.mjs` would); the unit test «never removes the reused version…» in
  `documentOps.edits.test.ts` asserts that no table delete happens, and the removal is no longer a table delete;
  `documents.lifecycle.test.ts` has no test that the inline cleanup runs only when the function returned true.
  Exit: one test for each.
- `db_jobs_parser_pending_idx` (`backend/schema.sql`) has the same predicate as the new
  `db_jobs_parser_pending_owner_idx` and may no longer be read. Exit: measure which index each claim path
  reads, and drop the one that is not.
- The parser pick of `claim_db_jobs` reads in proportion to the number of accounts that have due parser work,
  not to the rows queued. Left as it is; revisit if one deployment has thousands of accounts with due work.

**Prompts and fences**

- `neutralizeFence` called directly takes a text of any length (`backend/src/lib/memory/prompt.ts`,
  `backend/src/modules/chat/engine/contextBuilders.ts`, `backend/src/modules/memory/memory.curator.ts`,
  `backend/src/modules/playbooks/playbooks.draft.ts`); the builders refuse one longer than a slice. The review
  of #404 read the inputs of these callers as bounded on 2026-11-30. Exit: each goes through a builder that
  refuses, or a test holds its bound.
- The naming tests of `replicate_document` were seen, when that change was checked, not to cover more than one
  copy with a long name; not re-run since.
- The number of citations one answer carries has no maximum in the chat engine (only the connected-applications
  chat tool cuts at 50, `backend/src/modules/mcp/mcp.tools.chat.ts`). The training check fences the list in the
  asynchronous form, so the size is handled; a maximum is a product decision.
- Two helpers count a name in code points: `tooLongFolderName` (`backend/src/modules/projects/projects.folders.ts`)
  and `exceedsCodePoints` (`backend/src/lib/nameLimit.ts`). Exit: one remains, with the tests of both kept.
- `exceedsCodePoints` returns early when the value has more than twice the maximum in units; no test of its own
  covers `lib/nameLimit.ts` (the route tests reach it). Exit: a unit test with a value over twice the maximum,
  with one at the maximum and one over it.
- Updating a workflow accepts a title of only whitespace and stores it empty
  (`workflows.crud.ts`, test «stores a title of only whitespace as an empty one»), while creating one is refused
  (`workflows.routes.ts`: «metadata.title is required»). Exit: both refuse, with a test for each.
- The file name of an imported playbook has no maximum: the route trims it and checks only its type
  (`backend/src/modules/playbooks/playbooks.routes.ts`), and it becomes the playbook's name when no name is
  given (`fallbackName`, `playbooks.operations.ts`), while a name a person gives a new playbook is refused over
  200 characters in the same file. Exit: the route refuses a file name over `NAME_MAX_CODE_POINTS`, with a test.
- `replicate_document` strips the last extension of a requested name and uses the name only if a character other
  than whitespace and a dot is left (`requestedFilename`, `toolDispatcher.ts:1496`; the forms with nothing before
  the extension are in `replicateRenditionQueue.test.ts`). A name that is a leading dot and letters, for example
  `.notes`, reads as an extension with nothing before it, and the copy is named as if no name had been given.
  What should hold: a name is used whenever it has a character that is not whitespace or a dot. Exit: decide
  whether a leading-dot name is a name, and pin the answer with a test.
- After #401, no test yet refuses a new single-line field interpolated into a prompt outside a delimited
  block; `promptLine` is applied by hand at each use. Exit: a guard test, or one prompt builder that takes
  labelled fields and applies it.
- The column-prompt draft (`backend/src/modules/tabular/tabular.prompt.ts`) keeps a column title up to 8,000
  characters and reads the first 200 tags. Nothing else in the product limits a column's title or its tags;
  the two numbers are safety bounds, not product limits. The tags in `formatPromptSuffix` and the column name in
  `tabular.extract.ts` are still placed as written, next to the column's own instruction text by the same
  author.
- `backend/src/modules/radar/` keeps its own `oneLine` helpers (`radar.proposals.shared.ts`,
  `radar.suggest.shared.ts`, `radar.suggest.all.shared.ts`) next to `backend/src/lib/promptLine.ts`; only
  catalog text shipped with the product reaches them. Exit: one helper remains.

**Scripts, CI and dependencies**

- After #402, the guard for shell pipelines (`scriptsDecideOnWholeListing.test.ts`) reads `backend/scripts`,
  `docker/`, `deploy/prod`, `scripts` (with `scripts/lib`) and `word-addin/scripts`. It does not see
  `backend/docker-entrypoint.sh`, the inline command of `deploy/prod/compose.yaml`, the `run:` blocks of the
  workflows, a reader such as `read`, `sed q` or `awk exit`, or `pipefail` enabled in a less usual spelling (its
  header lists them). Value captures of the form `… | head -1` remain in `scripts/stack.sh` and
  `deploy/prod/auth-edge.test.sh`.
- Tests that compare elapsed time with a fixed bound can fail on a busy machine. Other test files still do; the
  two with the tightest budgets are named in TD-050 (`backend/src/lib/legalReferences.redos.test.ts`,
  `frontend/src/app/components/assistant/message/markdownBlocks.test.tsx`). Exit: each compares a ratio with a
  measured baseline (`backend/src/__tests__/helpers/linearCost.ts`) or uses a ceiling that is not the proof.
  `backend/src/modules/chat/engine/__tests__/boundedReference.test.ts` also fixes a bound of 50 ms (line 117).
- After #428 the repair tests assert the deadline each repair is given and its refusal, not how late the
  refusal comes, and the growth test's limit per entry point is thirty times the budget of one reading; a
  repair that honours its deadline seconds late is not caught. Exit: a comparison with the budget observed.
- The updater's pull requests follow the rule #414 used: a version is taken once it has been published for seven days.
- Watch on the next dependency update: `@eloqnt/extractor` and `@eloqnt/messages` (0.1.0 each) arrived as
  dependencies of `next-intl` 4.16.0 in the internationalization update, and the development package
  `@testing-library/jest-dom` moved from 7.0.1 to 8.0.0 (`frontend/package-lock.json`).

**Deployment and proxy (operator)**

- The shared proxy's global options (timeouts, header size, connections per client) belong to the server operator
  and were not read on 2026-12-01; `deploy/prod/README.md` does not record their values.

**Access**

- Every web caller of a guarded sharing or mentor route asks the second factor and then repeats the action: the access
  dialogs (`AccessModal.tsx`), the matter details save (`ProjectDetailsModal.tsx`), new matter
  (`NewProjectModal.tsx`), new workflow (`NewWorkflowModal.tsx`), the tabular review pages and
  `TabularReviewView.tsx`, the playbook autosave (`usePlaybookAutosave.ts`), and the two mentor and pupil screens
  (`OrganizationTraining.tsx`, `TrainingSettings.tsx`). The backend tests do not read the web callers; a new screen
  that calls one of these routes must do the same.
- Creating a matter or a workflow with `visibility` in the body (`POST /projects`, `POST /workflows`, and the
  connected-application tool that creates a matter) does not ask for the second factor: it adds an item, and no
  existing item changes.
- Closed by the owner's decision of 2026-12-22 («no se pide»), no code change: none of these asks for the second
  factor. Adding one's own standalone document to a matter (`POST /projects/:projectId/documents/:documentId`) and
  uploading into a matter; approving a trainee's sealed version
  (`POST /single-documents/:documentId/versions/:versionId/training-approval`); and pupil urgency passes
  (`POST` and `DELETE /orgs/:orgId/training/pupils/:userId/passes…`).
- Revoking a connected application's grant (`DELETE /grants/:grantId`, `backend/src/modules/mcp/mcp.routes.ts`) does
  not ask for the second factor: it only removes reach.
- The body-field guard counts a field the request body carries (a value that is not `null`, or any presence for
  `project_id`). The review's handler reads `project_id` with `!== undefined`
  (`backend/src/modules/tabular/tabular.reviews.ts`). The two are written differently; one shared expression would
  remove the question.
- The structural test of the conditional routes (`membershipStepUp.test.ts`) runs the guard with a body that carries
  the field and one that does not; it does not run `null` for the review's `project_id`. Only the route test «review
  move out of a matter» (`sharingStepUp.routes.test.ts`) catches a guard that ignores `null`.
- The in-memory database double in `sharingStepUp.routes.test.ts` answers its `upsert` with every row of the table,
  not the rows written. The workflow share code reads only the `error` of that upsert
  (`backend/src/modules/workflows/workflows.sharing.ts`), so no assertion depends on the answer today.
- An enrolled account that has not verified in the session is refused a review `PATCH` that carries an unchanged,
  empty or invalid `project_id`. The web client sends the field only when it changes
  (`frontend/src/app/(pages)/tabular-reviews/page.tsx`, `TabularReviewView.tsx`).

**Monthly limit on the firm's key (#425)**

Owner decisions of 2026-12-22, answered:

- Regenerating one cell of a review counts as one job (stored as `tabular_run`), like the other jobs.
- When the firm removes its last key the stored limits are kept (the section is hidden until a key is saved
  again, and they apply again then). No code change.
- A retry after a server error is not counted twice: a job that fails before any model is called gives its place
  back (`release_firm_key_job`, migration `20261222_05_litt_firm_key_job_release.sql`). A place a second start of
  the same job took (the worker of a queued job, a retry) is never given back
  (`20261222_07_litt_firm_key_job_release_lock.sql`).

Still open:

- A job that reached the model counts, even when its answer was lost (a provider error, a failure while saving).
  A queued job (a background tabular run or cell) that fails for good before the model keeps its place, and so
  does a chat answer that fails after its stream started and before the model is called. So does a job whose
  backend process restarted between taking its place and giving it back (the places taken are held in memory),
  and a job started a second time under the same reference that then fails before the model.
- A queued run refused by the limit ends its cells in error (`markExtractionFailed`, `tabular.extraction.ts`). Where
  run progress is published (the Redis queue) the grid shows the server's sentence as it was sent: Spanish,
  whatever the reader's language (`FIRM_KEY_LIMIT_DETAIL`, `backend/src/lib/firmKeyJobs.ts`). On the database
  queue nothing is published and the cells carry no text.

**Owner decisions**

- Whether the release gate of `docs/RELEASE_GATES.md` for new untrusted inputs needs a recorded checklist per
  release.
- Connected applications that ask before writing (`docs/connectors.md`): whether reconnecting a connector with
  another account asks again (today the earlier choice is kept); whether the tabular review and the Word add-in
  show the person the reason of a refusal (today the model and the client receive it and the client does not
  display it); whether an approval nobody answers expires (today it does not).

**Added 2026-12-01 after the review of #413**

- When an edit reuses a version that turns out to be sealed, the storage question for the whole file is asked
  after the object has been uploaded; the object is removed on refusal and nothing stays counted. The wanted
  order is to ask before uploading there too.
- `activate_document_version` reports a conflict before it checks that the version named exists and belongs to
  the document; an unknown version with a stale base reads as «the document changed». The wanted order is to
  check the version first and report an unknown one as such.
- A failed read of a person's role now answers an error on every caller that does not handle it (before, the
  same failure gave no access). The wanted behaviour is that each caller handles it on purpose; watch for it
  after deployments.
- #416 is merged and deployed as `20261201b`; the items it answers are in the closed list above.

## Open items as of 2026-11-30 (history)

Superseded by «Current open items (2026-12-01)» above; kept for the record of what was open on that date.


Checked against `origin/main` at `39c7d803a` plus pull requests #400 to #403 (merged together as #404), on
2026-11-30. It replaces the 2026-11-17 list for the areas it names. Items of the older
sections that it does not name were not re-checked.

**Storage and documents**

- The storage limit is asked on uploads and on copies (`fitsInSpace`, `resolveUploadSpace` in
  `backend/src/lib/storageQuota.ts`). The other writers of stored bytes are still to go through the same
  check: `persistGeneratedFile` (generated documents, `backend/src/modules/chat/engine/tools/documentOps.ts`),
  Markdown save (`documents.markdown.ts`), assistant edits (`documents.trackedEdits.ts`), review publish
  (`documents.reviewPublication.ts`) and in-place replace (`documents.edits.ts`). The derived-document
  writers were not read. Exit: each asks the same check, with one test per writer.
- A document copy that cannot be done inside the store reads the whole source into memory
  (`downloadFile` in `backend/src/modules/documents/documents.copyFiles.ts`). Exit: the copy streams, or the
  size is capped first, with a test that copies a large file without buffering it.
- Overlapping saves of one document: `activate_document_version` (`backend/schema.sql`) locks the document
  row; it should also take the expected current version, so the later of two overlapping saves is refused
  and can be retried. Exit: the function takes the expected current version, with a two-session test.
- The stored text of a scan is bounded per page and per reading (`OCR_PAGE_MAX_BYTES`,
  `OCR_READING_MAX_BYTES`, `OCR_READING_MAX_PAGES` in `backend/src/lib/ocr/pages.ts`). The assistant's
  `read_document` tool still gives the model the whole extracted text of a document, up to
  `EXTRACTION_MAX_TEXT_BYTES` (16 MiB, `backend/src/lib/extraction/limits.ts`); `readDocumentContent` applies no
  smaller cap. Open: decide a cap or paging for one read, with a test at the limit.

**Backend process**

- The backend installs no `uncaughtException` or `unhandledRejection` handler outside tests. Exit: a handler
  that logs through the redacting logger and exits so the container restarts, with a test.
- An authenticated JSON body may be up to 50 MB (`backend/src/app.ts`), and a route that takes a list (for
  example the tags of `POST /tabular-review/prompt`) walks the whole list before its own bounds. Exit: a
  smaller body limit per route, or the bound applied in the route.
- **(unverified)** An empty 404 from the database gateway may be read as «no rows». Check, and if so treat it
  as an error, with a test.
- **(unverified)** Each job-claim path (per-kind claim, analyzer branch) may read more rows than it claims.
  Check, with a test over a long pending queue.

**Prompts and fences**

- After #400 every synchronous fence site has a bound (a reference is shortened to `MAX_REFERENCE_CHARS`; the
  synchronous builders refuse a text longer than `FENCE_SLICE_UNITS`). The writers behind some references still
  have no maximum of their own: a workflow's title when it is created (`backend/src/modules/workflows/workflows.crud.ts`),
  library folder names, and the folder names made by a folder upload. Exit: each writer has a maximum, with a test.
- The number of citations one answer carries has no maximum. The training check fences the list in the
  asynchronous form, so the size is handled; a maximum is a product decision.
- `replicate_document` cuts a long requested name by UTF-16 units, so a cut can fall inside a surrogate pair,
  and a source extension of 196 characters or more makes the stored name longer than 200. Its tests do not
  cover a long name with `count` above 1. Exit: cut on a code point, as `boundedReference` does, with the
  whole name within the limit and a test for each case.
- `boundedReference` is not yet idempotent in one case: a reference whose cut falls on a surrogate pair
  changes once more when it is shortened a second time (a client resends a shortened title). Exit: a value
  that already ends with the mark comes back unchanged.
- Not pinned by a test: the «has no readable text» branch of `readSourceForReview`
  (`backend/src/modules/playbooks/playbooks.operations.ts`) and the per-tag maximum of the column-prompt
  draft; the `await` of `buildBackingPrompt` is held by the type check only; the document-tool case of
  `toolDispatcherSpotlight.test.ts` checks the fenced body, not the lines around it.
- After #401, no test yet refuses a new single-line field interpolated into a prompt outside a delimited
  block; `promptLine` is applied by hand at each use. Exit: a guard test, or one prompt builder that takes
  labelled fields and applies it.
- The column-prompt draft (`backend/src/modules/tabular/tabular.prompt.ts`) keeps a column title up to 8,000
  characters and reads the first 200 tags. Nothing else in the product limits a column's title or its tags;
  the two numbers are safety bounds, not product limits. The tags in `formatPromptSuffix` and the column name in
  `tabular.extract.ts` are still placed as written, next to the column's own instruction text by the same
  author.
- `backend/src/modules/radar/` keeps its own `oneLine` helpers (`radar.proposals.shared.ts`,
  `radar.suggest.shared.ts`, `radar.suggest.all.shared.ts`) next to `backend/src/lib/promptLine.ts`; only
  catalog text shipped with the product reaches them. Exit: one helper remains.

**Scripts, CI and dependencies**

- The shell tests `deploy/prod/*.test.sh` are not run by any workflow under `.github/workflows`. Exit: CI runs
  them and fails the build when one fails.
- `.github/workflows/loadtest.yml` runs `grafana/k6:latest`. Exit: the image is pinned by digest.
- `libreoffice-convert` is in `backend/package.json` and no file under `backend/src` imports it. Exit: the
  dependency is removed.
- After #402, the guard for shell pipelines reads `backend/scripts`, `docker/`, `deploy/prod`, `scripts`
  (with `scripts/lib`) and `word-addin/scripts`. It does not see `backend/docker-entrypoint.sh`, the inline
  command of `deploy/prod/compose.yaml`, the `run:` blocks of the workflows, a reader such as `read`, `sed q`
  or `awk exit`, or `pipefail` enabled in a less usual spelling (its header lists them). Value captures of the
  form `… | head -1` remain in `scripts/stack.sh` and `deploy/prod/auth-edge.test.sh`.
- Dependabot pull requests open on 2026-11-30: #298, #300 and #394 to #399. (2026-12-12: no Dependabot pull request is open; these were taken or closed. What is open are three alerts, see «Dependency alerts (2026-12-12)» at the end.)

**Deployment and proxy (operator)**

- `deploy/prod/compose.yaml` passes `LITT_MCP_SERVER`, `LITT_MCP_PUBLIC_URL`, `LITT_MCP_ALLOWED_ORIGINS` and
  `LITT_MCP_UNAPPROVED_CLIENTS_MAX` and not `LITT_MCP_GRANT_MAX_DAYS`, which
  `backend/src/modules/mcp/mcp.config.ts` reads. Exit: compose passes every setting the backend reads, or
  `docs/deployment.md` says which are fixed in production.
- Check on the server that the proxy drops client-supplied address headers other than the one it sets, and
  record the result in `deploy/prod/README.md`.
- Check on the server that the proxy has a maximum number of connections and a read timeout, and record the
  values in `deploy/prod/README.md`.
- TD-048: the re-measure of `litt-rest` due 2026-11-22 was not done; see the debt ledger.

**Access**

- **(unverified)** Whether the routes that change who can open a matter's content (tabular review access,
  workflow sharing, training) should ask for the second factor like the project access route.
  `AGENTS.md`, security rule 1, states the present scope; widening it is an owner decision.

**Owner decisions**

- A monthly per-member limit on use of the firm's key.
- Whether the release gate of `docs/RELEASE_GATES.md` for new untrusted inputs needs a recorded checklist per
  release.

## Open items as of 2026-11-17 (history)

Checked against `origin/main` at `8f25fc8e0` (production deploy `20261117i`, tag `prod-20261117i`),
2026-11-17, from the reviewer notes of PRs #193 to #245 and the 2026-11-17 review triage
(`artifacts/notas-menores-20261117/`, local, not versioned).

- **Closed since the last list:** #242 (`20261117h`): the Anthropic `event: ping` counts as
  stream liveness, including Vertex-Anthropic; a notice in the selector when the previously
  chosen model is unavailable; GLM 5.3 FlashX Legal reasoning levels low, high and max as Z.ai
  states them. #243 (`20261117i`): `litt-deploy.sh` checks the web image before it touches the
  tree and aborts if it contains `@parcel/watcher`, `micromatch` or `@opennextjs`. #244: «Continuar»
  on a new project uploads the pending files and retries the failed ones; a send without a model
  is queued while the keys load; the key labels read «Clave de cliente/asunto»; the Sonnet
  recommendation text is restored to the verified wording. #245: flaky tests fixed at their
  root (TD-050), a Word production build step in CI, `use-intl` 4.15.1 and `intl-messageformat`
  12.2.0 pinned.
- **Closed earlier (`20261117e` to `20261117g`):** OpenRouter streams cut by the 60 s chunk timeout while the
  model sent only SSE keep-alive comments: the AI SDK dropped them, so they were not counted as
  activity (#238, deploy `20261117f`; production `STREAM_CHUNK_TIMEOUT_MS=180000`; reproduced by the
  reviewer with real OpenRouter); a model must be chosen before a chat starts, and the model and
  reasoning guide in the selector (#240, `20261117g`); new-project and saved-documents UX (#239);
  upstream cycle 13 merged (#234, `20261117e`; Legal Data Hunter deferred, see ledger §33);
  MCP tables missing `service_role` grants (PR #229; the
  two MCP migrations had no grant and production's `public` schema has no default
  privileges, so registration failed with `42501` right after the flag was enabled;
  guard test `littTableGrants.test.ts`; lesson: every new table needs its grants in the
  same migration); radar paging and item order (#224, `ad7f318df`);
  MCP `origin_label` fencing and test doubles (#226); tabular review and playbook
  drafts are connected to the citation support check (#202); the flaky frontend tests
  named in TD-046 (`17edecc62`).
- **Open: real Claude/ChatGPT test pending.** MCP is on in production (`20261117c`) and
  the live checks pass, but no owner account has yet logged in from Claude or ChatGPT and
  run a tool call. Close it when that works and is recorded here.
- **Closed: model guide (#240).** The owner questioned the first draft of the Fable 5.2 entry on
  2026-11-17; the guide shipped the same day (#240, `20261117g`) with the text checked line by line
  against Anthropic's model page, which is the text in the catalog today. The Anthropic ping liveness,
  the previous-model notice, the GLM reasoning fix and the legal GLM guide text are closed (#242, #244).
- **Open, in the debt ledger** (TD-047 closed on 2026-12-23): TD-048 (PostgREST memory), TD-049 (MCP mode B run record), TD-050
  (flaky tests; the root fixes are in #245, the row stays open until CI confirms them).
- **Open, not yet in the ledger** (reviewer reservations written on `cca74bf67`; fix status **(unverified)**;
  items that #243 to #245 may have fixed are not removed here until re-checked line by line):
  - Scan reading (#175): a reading can stay `processing` if the enqueue fails; a
    re-read clears the stored pages before the new call; the cost estimate after a
    partial reading counts fewer pages than it resends; a LibreOffice failure after the
    deadline is labelled a timeout.
  - Split (#182): the Split button shows on documents of the flow and library, where
    the server answers `split_not_supported`; `document.split_sent` is recorded only on success.
  - Markdown diff (#187): `splitMarkdownBlocks` is quadratic on long runs of blank
    lines (16k lines took 1.4 s); the one-line fix is `i = next - 1`.
  - Settings and i18n (#193, #194, #197): an unescaped RegExp in `tabForPath`; a
    prototype walk in `field in PROFILE_FIELD_KEYS` (use `Object.hasOwn`); the live
    region for labels remounts instead of staying mounted; the audit label for
    `training.pupil_ended_by_role` is missing.
  - Theme (#195, #204): «Automático» does not follow the Office theme live in Word;
    the saved theme is not applied before the first paint, so the footer pill animates
    for about 0.3 s.
  - Radar (#223): `isIsoDate` accepts years 0000 to 0999.
  - Tabular (#202, #203): clearing cells does not delete their verifications; citation
    references for tabular need a lighter endpoint (the tabular chat loads them whole).
- **Open, from the 2026-11-17 review triage (documented here; the code change is not in this PR):**
  - No Docker image build per pull request in CI (R234-R3; TD-024: it costs run time, not minutes). The
    VPS deploy checks the image instead. Not decided.
  - The «Ninguno» label on Sonnet 5.5 sends `between_tools`, and the same label is shared with
    GPT-6 Luna; the label is kept (R240-W3) until a wording covering both is agreed.
  - OpenRouter's keep-alive cadence is not a contract; watch it in production (R238-W1). The
    mitigation is `STREAM_CHUNK_TIMEOUT_MS=180000`. No code change.
  - The ping detector does not count `event: ping` with a trailing space (R242-W2). The SSE
    framing does not produce that form; a comment in the detector belongs to a code change.
  - `deploy/prod/Caddyfile.litt` says the public `Host` and `X-Forwarded-Host` are kept; the
    gateway rewrites them (P-227-W3, unverified in this pass). Comment change pending.
  - Migration `20261116_70_litt_matter_radar_events.sql` says its constraints are dropped before
    they are created; its CHECK and foreign-key constraints are not dropped (P-223-W1). The
    applied migration is not rewritten; this note is the record.
  - The window in which an older frontend talks to the new backend for `allow_personal_keys`
    (#193) is not yet in `deployment.md` (P-193-CONTRACT, unverified in this pass).
  - ~~The picomatch allowlist expiry (2026-12-17) has no test that fails after the date~~
    (R233-R3; R234-R4). Obsolete since 2026-12-12: the allow-list is empty (`scripts/audit-allowlist.json` is `[]`),
    so there is no expiry to test.
  - ~~Dependabot pull requests #235, #236, #237 and #207 are open and not merged.~~ They are closed without merging
    (checked 2026-12-12).
- **Owner-only checks:** a real iPhone test of the mobile menu (Safari and Chrome iOS);
  a Word desktop and web host matrix; Word add-in install on Microsoft 365.
- **Owner or legal decisions:** legal review of the English names of the obligation rules; the
  1,400-character context cap of the citation check (`citation-support-check.md`).
- **Not built:** Google connectors (no OAuth client; postponed by the owner);
  Microsoft 365 and Dropbox connectors (in design).

## Reviewer reservations and older items

Checked against `main` at `cf84ddd1`, 2026-11-08; the section «Markdown, version compare and web search (#150–#155)» against `3752c539`, 2026-11-11. Items closed by later pull
requests (including #132–#134 and the legal-reference rewrite in #134, which
removed the `lawReferences`/`lawNamedAt` logic) are not listed.

## Training: supervision and criterion (server)

- `listOwnReviews` runs one `workPlace` lookup per work, and `loadReviews` has no
  row limit. Batch the lookups and bound the query. (#107, #120)
- `listOwnReviews` checks access per row for the mentor view; batch it in one set
  read, as `grantableProjects` now does. (#101/#104)
- `training_can_approve` is computed for every version, so the cost grows with the
  number of versions. (#120) **(unverified)**
- Read-only mentors receive 403 instead of 404 on a playbook they can view but not
  edit, through the shared `editablePlaybook` contract. Decide the contract and
  align the routes. (#119)
- `locateQuote` accepts a quote cut in the middle of a word or number and reports it
  as verified. This affects every citation check, not only training. (#118)
  **(unverified)**
- A reading whose document or version disappears after the findings are submitted
  stays `sent`, and the open reading index blocks starting a new one. (#118)
  **(unverified)**
- A re-claim that loses the race returns 500 instead of the compared row. (#118)
  **(unverified)**
- Methodology review: `verifyBasis` compares article numbers only, so the same
  number in two laws matches. Add the cross-law test and compare by law and number
  (`lawReferences` no longer exists; use `legalReferences`). (#117)
- Methodology annex: «dato dado por la persona» is not
  checked against the message; the verified excerpt has no spotlight; the disclaimer
  text contradicts «Sin fuente». Also: the `isSubagent` guard has no test, and
  `allowDocumentMutation` is optional and fails open. (#117) **(unverified)**
- Word and tabular views do not render `doc_created`. (#117) **(unverified)**
- Subagent route ownership: the returned `project_id` is not re-checked against the
  person's current access. A lost access leaves a dead link; nothing leaks to
  third parties. (#128) **(unverified)**
- Subagent route N+1: up to 100 sequential `workPlace` queries. (#128)
  **(unverified)**
- The note «one route only» also appears when two routes are configured and only one
  works. (#128) **(unverified)**
- Missing tests: the HTTP case where every route is unusable; the third subagent with
  one route. (#128) **(unverified)**
- `orgIds` passed to `in()` is not split into batches, and the ownerless RPC makes a
  single unbounded read. (#107) **(unverified)**
- Name recall: names longer than ten words, names cut at a comma, and lowercase names
  are dropped or shortened to a shorter identity; the search fails closed. (#115)
  **(unverified)**
- Recall test: `trainingEgress` has no route-level test that its four exits use
  `recordChatEgressOrThrow`. (#115) **(unverified)**
- Deployment risk: a Word add-in pinned to an old image keeps getting 400 on the new
  confidence field until it reloads. The add-in is served from the VPS, so a reload
  picks up the new bundle. (#113)

## Training: verdicts, notes and contrast

- The contrast trailer is lost when a fence or a rule follows it, and the verdict
  becomes null. (#113) **(unverified)**
- A contrast that settles while in flight can overwrite a mentor's correction on a
  `pending` note. (#113) **(unverified)**
- `answer_unverified` is always false in tabular, because its annotations do not
  carry `verified`. (#113) **(unverified)**
- Missing tests: the HTTP path for a mentor correction, and the 400 on confidence
  must check that nothing was inserted. (#113) **(unverified)**
- An aborted mode turn leaves its note `pending` forever, and the UI shows it as a
  failed contrast. It should read as «hint not delivered» or be cleaned up. (#123)
  **(unverified)**
- Aborting turns on purpose until the 24-note window fills can restart the hint
  ladder. (#123) **(unverified)**
- A pending hint or counterpart note is not re-read after the turn ends, so a
  delivered hint shows as «not delivered» until reload. Keep polling for a few
  seconds while a note is `pending` after its turn ends. (#127)
- A round closed by an abort stays on «Generating contrast…». (#127)
  **(unverified)**
- The margin of 10 s uses `max(created_at, turnEndedAt)`, so an older pending note is
  hidden 10 s after any turn ends. (#132) **(unverified)**
- Reloading after the server deadline shows a pending mode or closing note as
  «failed contrast» instead of «not delivered». Only reloads are affected. (#132)
  **(unverified)**
- Test «keeps a mark already given through a hint» does not send a hint. (#127)
  **(unverified)**
- `docs/training.md` says two turns with the same approach differ only in the
  contrast; that is no longer always true. (#127) **(unverified)**
- The supervision loader for notes is duplicated to avoid an import cycle; move it
  to `lib/`. (#131)
- Missing test: a review done outside a matter. (#131) **(unverified)**

## Training: criterion map (web)

- The map shows «sin retomas» when `retakes_without_access` is above zero. (#125)
  **(unverified)**
- `docs/training.md` lacks the fifth section (criteria contrast) of the map. (#125)
  **(unverified)**
- After `source_gone`, the failed label says «no se pudo generar la pregunta» even
  when the retake has its question. (#125) **(unverified)**
- The skeleton has three blocks; the loaded screen has four sections. (#125)
  **(unverified)**

## Training: supervision screens and layout (web)

- The «Aprobada» marker in the Works tab keys on the version id, so it survives reload
  and regeneration. If the bytes change in place, the row still says «Aprobada» and
  hides the button until the component remounts. (#104)
- The skeleton of the supervision list has no switches, so rows move on narrow screens
  when the list arrives. Measure CLS at 390 px. (#104) **(unverified)**
- Missing test: the org-equality condition for a project from another organization
  that the mentor can open. (#104)

## Playbooks

- A playbook copy keeps `sourceIds` (origin and legal references) that point to
  documents the copy does not carry. (#98) **(unverified)**
- A copy of a playbook whose source is absent should set `verified: true` back to
  `unverified` and move the origin to `ai_general` with a «Sugerencia sin respaldo,
  revisar» note, since the source is not in the copy. (#98) **(unverified)**
- The copy should drop the `quote` of attachment clauses whose attachment it does not
  carry. (#98)
- If the questionnaire load fails, it should retry inline instead of using
  `describeError`/`notifyError`. (#98) **(unverified)**
- The counts in the «Mark as ready» confirmation are computed on the client and can
  differ from the audit when another editor saves first. (#98)
- In en-US, the 4xx `detail` of the training endpoints (`lib/training.ts`,
  `lib/trainingTurn/confidence.ts`) is written in Spanish and shown as is.
  Other 4xx details are English. (#98)

## Chat and composer (web)

- The side chat closes on its own when the Explorer expands, and the unsent draft in
  `ChatInput` is lost. Keep the draft in the parent or per chat, or do not close the
  side chat while it has text. (#106)
- The comment near the side-chat wiring in the project chat page is outdated (it says
  the side chat stays open off screen). (#106) **(unverified)**
- `ModelToggleUI`: the empty state uses `w-auto`, which is not pinned for non-compact
  hosts that pass square icon widths. (#106) **(unverified)**
- The model label in the composer is cut to «N.» at 390 px. Also affects #101.
  (#105, #101)
- Explorer rows are `<li onClick>`, so they cannot take focus from the keyboard; a
  click leaves focus on `body`. Predates the PR. (#105) **(unverified)**
- Layout: the side chat needs about 1418 px of window width when the sidebar is open,
  and the availability check ignores whether the Explorer is collapsed. (#105)
  **(unverified)**
- A side chat that stops fitting stays open but hidden and cannot be closed until
  there is room again. (#105) **(unverified)**
- When the space value is `null`, the fallback is the layout from before the fix.
  (#105) **(unverified)**
- Login page: at 1280×640 the layout fits with no margin when providers are active.
  Recover about 8 px of vertical spacing in `AuthPageShell`. (#103) **(unverified)**
- Login page overflows between 1280×701 and 727 px (27 px at 701, 8 px at 720), with
  or without the fix. (#103) **(unverified)**
- The e2e spec comment describes a loading skeleton that does not exist, and one
  selector in the spec does nothing. (#103) **(unverified)**
- Orange badge in `ProjectPageParts` and raw orange in `EditCard` are outside the
  warning-token guard. (#104)

## Word add-in and interface languages

- `GET /user/profile` may be requested twice, once for the theme and once for the
  locale. Unify them. (#102) **(unverified)**
- Race: a profile GET already in flight can re-apply the old language after the user
  changes it. (#102) **(unverified)**
- The literal detector skips lone lowercase words in a ternary
  (`n === 1 ? "folder" : "folders"`) and the `supportNote` diagnostics (English
  on purpose: they go to support). Only a hand review finds the first kind.

## i18n structure and tests

- `frontend/src/__tests__/i18n-literal-baseline.json` is one nested JSON file, so
  parallel i18n pull requests conflict on it (#98, #101, #103). Split it into one
  file per entry, or one sorted line per entry with `merge=union` in
  `.gitattributes`.
- The message catalogs are single files per locale. Split them by namespace, one file
  per area, so parallel cards do not touch the same file.
- Flaky (existing): `TabularReviewView.generation.test.tsx` «hides unsafe server error
  details» fails on «Stop generation» in some runs. (#107 CI, #131) **(unverified)**
- Flaky (existing): `settings/byok/page.test.tsx` reported an unhandled
  `ReferenceError: window is not defined` after jsdom teardown. Vitest counts it as a
  failure even when all tests pass. (#132 CI) **(unverified)**
- The ReDoS guard test in `legalReferences.redos.test.ts` uses an absolute 200 ms
  limit that can fail on a loaded runner. (#124)
- Test-only: the `skipped` value in `contrast_status` is documented; check the
  documentation list matches the enum. (#113) **(unverified)**

## Markdown, version compare and web search (#150–#155)

- The version diff has no button to expand the context around a change. (#155)
- UTF-8 validation of an uploaded or saved `.md` reads the whole file. (#155)
- The playbook diff changed from LCS to Myers (jsdiff) when the text diff was
  unified; check that playbook changes still read the same. (#155)
- `saveMarkdownEdit` does not set `archived_at`, as the upload path does not
  either. (#155)
- `read_webpage` shares its URL with the search service. (#150–#155)
- Search may use a firm's key or the platform's, depending on how it is
  configured. (#150–#155)
- There is no test of the search wiring in the project chat. (#150–#155)
- There is no test that `chatId` reaches the four auxiliary calls. (#150–#155)
- The «overloaded» message, like the other provider failure sentences in
  `backend/src/lib/llm/providerErrors.ts`, is written in English by the backend,
  so a person using es-MX reads it in English. The BYOK modal is translated. (#152)
- The SDK warns that it does not know `claude-fable-5-2`. (#154)
- Search: Brave answers 429 when several searches run in parallel. (#150–#155)

## Structural (merge conflicts across parallel cards)

Each merge to `main` conflicted every open training pull request in the same files:

- the `schema_migrations` list and the body of `schema.sql`: store the ledger as one
  insert per line, or generate it;
- `app.ts`: an index of routers that can be extended without editing `app.ts`;
- `buildJsonExport.ts`: a column added to an exported table is not exported, and
  nothing reports it; add a guard;
- the message catalogs and the literal baseline (see above);
- the supervision fixture;
- `docs/training.md`.

Also: the plural guard covers only «times», «veces» and «marked turns» (#133).

## Review feedback still to decide

- PR #114 (bulk review designer) left four documentation, UI and test reservations
  (W1–W4). They were recorded in the review thread, not in this file; re-raise them
  there or open a card. (#114)

## Scan reading (layer 6)

- The wording in `settings.scanReading.*`, the Terms and the Privacy Notice is
  the **final** legal text (socium-legal, task t_c639f00f), not a draft. Its own
  open points: whether a firm key shared by several members meets LandingAI's
  terms (2(c)(vi), 2(d)), and confirming that production holds no platform keys
  for AI or search (the Privacy Notice says LiTT has none).
- EU region (`api.ade.eu-west-1.landing.ai`) is not supported; the legal text
  says "Estados Unidos".
- `read_document`'s fallback path (text index not ready) extracts from the bytes
  and does not include the reading.
- A reading of other bytes of the same version (replace file) is ignored, not
  deleted; it is replaced by the next reading or removed with the version.
- The real LandingAI API was run once, with a **synthetic page** generated by the
  test script (not a real document). A real scanned document, the migrations
  against a database (`backend/src/__tests__/sql`) and the browser flow were not
  run here.

## Split a case file (layer 7)

- The wording in `documents.split.*`, Terms 6.13 and the Privacy Notice (§6, §13) is
  the **final** legal text (socium-legal, task t_a4651c51), not a draft. Its own
  open points: confirming that LandingAI's zero data retention covers Split (its
  page names only Parse and Extract), and updating the working versions of the texts
  in the private companion repository.
- Who may use Split with the firm's key: Terms 6.13.4 puts that use on the firm
  without naming roles, so Split follows the scan reading: whoever can edit the
  document and resolves a usable key (the firm's, then the member's own where the
  firm allows it). If the firm wants fewer people to spend its key, that is a new
  rule for both features.
- The firm audit records every send to LandingAI (`document.split_sent`: document,
  version, characters, credits; never the text or the key). It has no screen of its
  own yet.
- A page that has no text layer and no reading blocks Split (`split_needs_scan_reading`);
  an unreadable page that LandingAI failed on during the scan reading blocks it too.
  A "read the scan and then split" shortcut would save one click.
- The proposal is not stored: closing the dialog loses a paid proposal. Keeping it
  for a few minutes (a table with the proposal, deleted after use) was left out to
  keep the first version simple.
- The preview moves pages with selects, not drag and drop.
- The type of a created document is only used for its proposed name; no column keeps it.
- Real LandingAI Split smoke: done (3.7 s, 0.0948 credits, four groups; see
  `PROJECT_STATUS.md`). Not run: a browser flow with a real case file.

## Citation support check (Jev) and tests (2026-11-16)

- Live in production for chat, project chat, Word cloud chat, tabular cells and tabular
  chat, and playbook drafts (`#199`, `#202`). Still outside it: playbook rules built from
  corrections or proposals, Word chats kept only on the device, and quotes the server
  cannot place in a text. See [`citation-support-check.md`](citation-support-check.md).
- Showing the check's result to the lawyer needs its own legal text; until then it is
  stored for the beta statistics only (TD-047).
- Flaky tests under load: the `ApiKeyField` timer and the `i18nLiterals` timeout are
  closed (TD-046); later flaky tests are TD-050.
- PostgREST memory growth is contained by the 256 MiB limit with no swap; the root cause
  is upstream (TD-048).

## Password change and the second factor (2026-12-03)

- The reset screen now asks for the verification code (ledger §35). Two neighbours are still
  as before: Settings > Set password (a Google account adding its first password) shows the
  auth server's message instead of the code prompt when the session is first-level, and
  `PATCH /auth/password` has no `requireMfaIfEnrolled` of its own; it relies on the auth
  server refusing a first-level session for an account with a verified authenticator. Both
  are small and can go in one change if the owner wants them.

## Held-back dependencies (2026-12-10)

- `docxodus` is at 17.2.0 (2026-12-23; same redlines as 17.1.0, `document-compare.md`, «Moving the engine»).
  17.3.0 (2026-12-20) is not seven days old yet.
- `baileys` stays at 7.1.0 in `backend` (2026-12-23): 7.2 changes what the saved session holds. It writes a
  `message-secret` record to the key store for every message it sees (chat, sender and message id), and removes them
  only through `listIds`, which our one-JSON session (`whatsapp.baileys.ts`) does not have, so the session would grow
  with every message of every group. Taking it means deciding what to keep and for how long, then trying it on a
  linked phone. Its release notes ask for no new link. 7.1.0 is outside GHSA-gr39-hf76-ppfv (7.1.1 to 7.2.1), so a
  version taken later must be 7.2.2 or newer.

## Dependency alerts (2026-12-12)

Three Dependabot alerts were open (all «medium»; `gh api repos/IvanJS17/litt/dependabot/alerts`, 2026-12-12), with no
pull request open for them. The allow-list of the dependency gate stays empty. What the change that closes them did
(every version taken is older than 7 days: terser 5.51.4 is from 2026-11-20, css-what 8.1.0 from 2026-12-02):

- `terser` in `frontend/package-lock.json`: 5.46.0 to 5.51.4. `@node-minify/terser@10.5.0` pins `terser` exactly at
  5.46.0 and its newer major does not satisfy `@opennextjs/aws` (`^10.5.0`), so there is no parent to update: an
  override `"terser": "^5.51.3"` in `frontend/package.json` (same major; the other users, `vite` as an optional peer
  `^5.16.0`, accept it). Lift it when `@node-minify/terser` 10.x no longer pins `terser`.
- `glob` in `frontend/package-lock.json`: the two nested copies of 7.2.3 (under `archiver-utils` 2.1.0 and 3.0.4,
  through `exceljs` 4.4.0, `archiver` 5.3.2 and `zip-stream` 4.1.1) are gone; both use the top 14.0.6 through an
  override `"archiver-utils": {"glob": "14.0.6"}`. `exceljs` 4.4.0 is the latest release and pins `archiver` `^5`, so
  no parent update exists. The override is safe here because `exceljs` only writes a zip with `archiver('zip')` and
  never calls the `glob`-using helpers of `archiver-utils` (`file.js`); a write and a read of a workbook with the
  override was run in a scratch directory. The vulnerable path of the advisory (an absolute `ignore` pattern with a
  brace in `root`/`cwd`) was not reachable anyway.
- `css-what` in `word-addin/package-lock.json`: the copy under `linkedom`'s `css-select@7.0.0` (8.0.0, which accepts
  `^8.0.0`) is now 8.1.0 by a lockfile update, no override. The other copy, 6.2.2, stays: it is under `css-select@4.3.0`
  (`^6.0.1`), from `renderkid@3.0.0` (its latest), `pretty-error@4.0.0` (its latest) and `html-webpack-plugin@5.6.8` (its
  latest). `css-what` 8 is ESM-only and `css-select@4` loads it with `require`, so an override would break the
  build tool; there is no fix inside 6.x. It is a build-time dev dependency (error pretty-printing of webpack) that
  parses no untrusted selector and emits none into a stylesheet, which is what the advisory needs. Lift it when
  `html-webpack-plugin` or `pretty-error` moves to `css-select` 5 or later. `npm audit` of the workspace still lists
  it (moderate, dev); the gate (high and critical) passes.

## Dependency advisories (2026-12-22)

Three new «high» advisories turned the dependency gate red. The allow-list stays empty.

- `axios` (GHSA-6746-99mh-37fc) in `word-addin`: 1.20.0 to 1.22.0, lockfile only.
- `domutils` (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr) in `backend` and `word-addin`: only 4.1.0 and newer are
  fixed, and `htmlparser2` 10.1.0 and 6.1.0 ask for 3.x and 2.x, so both manifests carry an override
  `"domutils": "^4.1.2"`. `htmlparser2` uses it for `getFeed` and `DomUtils`, which LiTT does not call; parsing
  (`html-to-text`, `linkedom`) is unchanged. Lift it when both parents ask for 4.1 or newer.
- `word-addin` also overrides `"renderkid": {"css-select": "^7.0.0"}`: `css-select` 4 does not work with `domutils`
  4 (`adapter.isTag is not a function`). `renderkid` only calls `compile` and `is`, and its output for a
  pretty-printed error was the same as before. It is the build-time error printer of `html-webpack-plugin`. This
  also removes `css-what` 6.2.2 (the copy that the entry of 2026-12-12 left in place). Lift it when
  `pretty-error` or `html-webpack-plugin` moves off `renderkid` 3.
