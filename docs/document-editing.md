# Editing Word documents

How the assistant (and a person, through «Copia limpia») changes a stored
Word file. This replaces upstream's T18 engine: see
`UPSTREAM_COMPATIBILITY_LEDGER.md` §34.1, «rejected engine; LiTT option B».

## One rule: the file is never opened in the API

Every change to a stored `.docx` runs in the isolated parser process, as one
op, `docxEdit` (`backend/src/lib/docxEdit.ts`, registered in
`lib/extraction/ops.ts`). It gets the stored bytes and a validated request and
returns new bytes plus a summary of what was applied and what was skipped. It
has the parser's limits (150 MB in, 64 MB out, time and memory per
`EXTRACTION_*`), and its process ends with the request's slot (rule 5).

| Piece | Where | Runs in |
|---|---|---|
| Request types, validation of a format edit, the packed answer | `lib/docxEditInput.ts` | API and parser (no engine) |
| Client: `applyTrackedEdits`, `resolveTrackedChange`, `cleanCopyBytes` | `lib/docxEditClient.ts` | API |
| The op body | `lib/docxEdit.ts` | parser only |
| Tracked substitutions and accept/reject of one change (the XML rewriter) | `lib/docxTrackedChanges.ts`, called by the op | parser only |
| Format changes and clean copy (`docxodus`, WebAssembly) | `lib/docxEdit.ts` via `lib/docxCompare.ts` `loadEngine` | parser only |

The XML rewriter stayed as the engine of substitutions, so today's behaviour
is byte for byte the same; it simply no longer runs in the API.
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
- **Clean copy** (`POST /single-documents/:id/clean-copy`, body
  `{comments: "keep" | "remove"}`): a NEW document (version 1, source
  `converted`, `… (copia limpia).docx`) from the current version with every
  tracked change accepted. The original does not change.

## What is refused, and why it is said

The engine silently ignores a field it does not know (`fontSize` instead of
`fontSizePts` changed nothing), and records changes only in tracked mode 1
(modes 0 and 2 write directly). So the op checks every field itself and fixes
the mode, and a format edit is refused, with a reason the model reads, when it:
has an unknown field (the supported ones are listed), a size outside 1–200 or a
non-boolean flag, finds no paragraph or more than one, would change nothing,
asks to «format like» itself, or combines `like` with `find`. A body that
inflates past 8 MB, or a package that lies about its size, is refused by the
parser's limits; `acceptAllRevisions` fails closed, so a clean copy is never half clean.

## Consistency harness

`lib/__tests__/docxEdit.test.ts` applies each kind of change through the real
op in the real parser process and checks that the result reopens with the
readers the app uses (`extractDocxBodyText`, the package XML, `docxodus`
again), that the expected `w:ins`, `w:del`, `w:rPrChange`, `w:pPrChange` exist
(or, for a clean copy, none), and that the accepted text is what the editor
shows. Method limit: it does not run `@docx-editor.dev/core` headless (a
frontend dependency, not installed in the backend), so how the web editor
draws a format change is not asserted here.

## Unsaved edits

When a new version of the open document arrives (the assistant saved one) and
the person has edits not yet saved, `DocxView` saves them first; if they cannot
be saved (the document moved on) it warns and keeps the person's edits on screen
until they choose «Cargar la versión nueva». A different document opens at once.

## Not yet (stage 2)

Insert and delete clauses keeping numbering, assistant comments, going back to
the previous version, and upstream's editor-only improvements (bubble finds its
change, accept/reject by right click in read mode, a chat card that records the
decision). Ctrl+Z live replay is out.
