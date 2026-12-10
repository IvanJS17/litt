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
(`substitution`, `font`, `emphasis`, `like`, `clean`). Regenerate them, from `backend/`:

    GENERATE_EDITOR_FIXTURES=1 npx vitest run src/lib/__tests__/generateEditorFixtures.test.ts

Without the variable that file only checks that the committed fixtures carry the markup of
their kind. Regenerate after changing the op, and commit the new files.

Result (`@docx-editor.dev/core` 2.40.0): every kind offered matches.

| Kind | In the editor |
|---|---|
| Tracked substitution | one replace mark by LiTT (the rewriter marks only the digits that differ: `$8,000.00` → `$9,500.00` is `8,0` → `9,5`); accepted text has the new amount |
| Font family and size | effective Calibri 14 on the paragraph, one `rPrChange` mark listing both; neighbours unchanged |
| Bold and italic of a range | only that word is bold and italic; one `rPrChange` mark listing both |
| «Format like» | effective font, size, bold, alignment and line spacing equal the model's; one `rPrChange` and one `pPrChange` mark |
| Clean copy | no mark of any kind; accepted text; the proposed formatting kept |

Retired because the editor does not show it as saved: nothing so far. One limit, not a
mismatch: the `pPrChange` card summarises the alignment but not the line spacing (the
spacing is shown on the text itself). If a later editor version stops showing a kind as
saved, the test fails, and that kind is removed from `edit_document` (refused with a
reason to the model) and listed here.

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
