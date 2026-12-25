# Document conversion

**Status:** Shipped in production; no flag.

A person can convert a document between Markdown, Word and PDF. The result is
always a **new document**: the original keeps its bytes, its versions and its
place. Nothing is created until the person has read what the conversion loses
and confirmed.

## What converts to what

| From | To | With | What is lost |
|---|---|---|---|
| Markdown | Word | `marked` (read) + `docx` (write) | Raw HTML and formulas are ignored. The result uses LiTT's style (Times New Roman 11), not a template. Links other than `http(s)` and `mailto` keep their text and lose the link. |
| Markdown | PDF | Markdown → Word, then LibreOffice | The same, and fonts and page breaks can change if a font is missing. |
| Word | Markdown | `mammoth` (HTML) + `turndown` with `turndown-plugin-gfm` | Comments, tracked changes (the final text stays), headers and footers, fine formatting, legal numbering such as 1.1.a (a plain list), pictures (`[img]`), merged cells. Footnotes end as a list. |
| Word | PDF | The version's stored PDF, else LibreOffice | Fonts and page breaks can change; tracked changes appear as LibreOffice shows them. |
| PDF | Markdown | The text layer (`pdfjs-dist`) | Tables, columns, titles, numbering, images and notes: the result is plain text under `## Página N` headings. A PDF with no text needs OCR and is refused (`convert_pdf_without_text`) unless it was read with LandingAI ([`document-ocr.md`](document-ocr.md)), whose text then stands in for the pages with no text layer. |

PDF → Word does not exist: a PDF keeps no paragraphs, tables or styles, so the
Word file would mislead. Do PDF → Markdown, then Markdown → Word. Pandoc is not
used.

**Which files store a PDF.** Only `.doc` and `.ppt`, which the browser cannot
draw: a PDF rendition is made and stored when one is uploaded, copied or
imported with a skill add-on. A `.docx` or `.pptx` is drawn from its own bytes
and stores none, including the ones the assistant generates. A rendition stored
earlier for one is neither deleted nor migrated: it is still served where a PDF
is asked for, and a copy carries it along. Where a PDF is asked for and none is
stored (a preview through `/display`, a conversion or download to PDF),
LibreOffice makes it at that moment.

**One Word → Markdown converter.** `backend/src/lib/docxMarkdown.ts`
(`docxToMarkdown`) serves the person's conversion and `extractDocxMarkdown`
(the `documentMarkdown` op), where it replaced a regex conversion. Tabular
review and the assistant do not use it: they read plain text with offsets
(tabular review the `documentText` op, the assistant the `docxText` op; both
start from `extractDocxBodyText` and then append the comments and notes, see
below), which citations depend on; the body bytes in front of that section are unchanged.

**What the assistant reads of a Word file.** The accepted body as a person reads
it (`extractDocxReadingText`): the text the edit matcher sees
(`extractDocxBodyText`) and, in its place, the text inside links, content
controls, simple fields, smart tags, custom XML and moved-here text, which the
matcher cannot rewrite. Equations are not read. It is followed by one section for
the comments and one for the footnotes and endnotes (`backend/src/lib/docxNotes.ts`):
`--- Comentarios del documento ---` (per comment: author, date, `(Resuelto)`, the
text it is attached to, the comment and its replies), `--- Notas al pie ---` and
`--- Notas finales ---` (numbered by where Word references them). A file with
none gets no section. The `documentText` and `docxText` ops append it, so the
chat, the document search, tabular review, project chat, triage and the
supplementary documents of a playbook all read it; the `docxBodyText` op stays
body-only for what locates and edits text. The playbook review reads the body
as the contract it locates findings in and gives the model the comments and notes
apart (the `docxNotes` op, a separate fenced block, 60,000 characters at most);
a finding must quote the body, and a quote taken from a comment is not located.
A quote of a comment verifies as any quote of the text in the chat. Comments are read on one
pass over `word/comments.xml`, `commentsExtended.xml` (threads, resolved),
`footnotes.xml`, `endnotes.xml` and `document.xml` inside the extraction process;
an anchor is cut at 300 characters, an entry at 4,000 and the section at 200,000.
Migration `20261208_11` marks the text already stored for .docx files as pending
so the sweep extracts it again with the notes; `20261224_03` does the same for
the text inside links, controls, fields and moved text. The Word add-in adds the
comments of the open document (WordApi 1.4) in the same format; a host without that API
sends the body alone. The add-in keeps the comments whole: they have their own
bound (40,000 characters) and, if body and comments together pass what the server
keeps (200,000), the body is cut, not the comments; a failed or partial comment
read sends the body alone. The converter runs inside
the isolated extraction process (`docxMarkdown` op), so its imports stay
parser-only: turndown needs only its DOM library (`@mixmark-io/domino`), which
does no I/O. Its output never carries raw HTML, and a `<` typed in a document is
escaped.

## The result

- A document in the **same project and folder** (or the same library folder),
  version 1, `document_versions.source = 'converted'`
  (`20261112_10_litt_converted_source.sql`).
- Named `<name> (de Word).md`, `(de Markdown).docx`, `(en PDF).pdf` or
  `(de PDF).md` in Spanish, `(from Word).md`, `(from Markdown).docx`,
  `(as PDF).pdf` or `(from PDF).md` in English, by the person's
  `user_profiles.ui_locale`. A name already taken in that folder gets
  `(2)`, `(3)`…
- There is no column that says what it came from; the name does.

## Who may convert

The rules of downloading, plus one:

- Someone who cannot see the document and its project gets **404**.
- A trainee's draft that is not approved for its current bytes gets **409**
  `training_approval_required` (as a download does; the document is not converted, it would leave
  the seal behind).
- Creating the new document needs `content.edit` where the original lives; a
  viewer sees the notice but gets **403** on conversion.
- Skill documents and library templates cannot be converted
  (`convert_not_supported`).

## Routes

- `GET /single-documents/:id/convert/preview?target=md|docx|pdf` returns the
  fixed list of losses for the pair (`losses`, codes the client turns into
  sentences), the counts found in the `.docx` itself (`detected`: comments,
  tracked insertions and deletions, images, footnotes, headers, footers, counted
  with `jszip`), `blocked` (`pdf_without_text`), `textless_page_count` (pages of a PDF with no text, which do not carry over) and the name the new document
  would get.
- `POST /single-documents/:id/convert` with `{ "target": "md" }` creates the
  document (201). Types are in `@mike/contracts`
  (`DocumentConversionPreview`, `DocumentConversionResult`).

Source size is capped (50 MB; 5 MB for Markdown, which is parsed in-process).
Unzipping a Word package (the preview counts, op `docxInventory`) and the Word
and PDF → Markdown conversions run in the isolated parser process, bounded by
its size, time and memory limits. Markdown → Word is abandoned after
`uploadConversionTimeoutMs`, and `docxToPdf` passes the same timeout to
LibreOffice (`execOptions.timeout`, `SIGKILL`), so every caller is bounded.
Codes the client acts on: `convert_not_supported`, `convert_pdf_without_text`,
`convert_source_too_large`, `convert_unreadable`, `convert_unavailable`
(`CODE_KINDS`).

## Memory of the LibreOffice conversion

Measured 2026-12-22 in the deployed backend image (`officeFileToPdf` as the
reader user, `--cpus 2`), on synthetic files full of 12 MP JPEG pictures. Peak
anonymous memory of the whole container above an idle probe (9 MiB):

| Source | Peak (`anon`) | cgroup `memory.peak` (with file cache) | Time |
|---|---|---|---|
| `.docx` 2.6 MiB, 1 picture | 165 MiB | 175 MiB | 3 s |
| `.pptx` 2.6 MiB, 1 picture | 160 MiB | 169 MiB | 3 s |
| `.docx` 23 MiB, 8 pictures | 440 MiB | 481 MiB | 15 s |
| `.pptx` 23 MiB, 8 pictures | 438 MiB | 485 MiB | 19 s |
| `.docx` 47 MiB, 16 pictures | 747–769 MiB | 813–1023 MiB | 26–27 s |
| `.pptx` 47 MiB, 16 pictures | 773 MiB | 861 MiB | 40 s |
| `.docx` 42 MiB, 5 noisy pictures | 388 MiB | 444 MiB | 8 s |
| `.pptx` 42 MiB, 5 noisy pictures | 351 MiB | 419 MiB | 12 s |

Memory follows the pictures' pixels, not only the file's size. The backend has
`mem_limit: 1536m` (`memswap_limit: 2048m`, `deploy/prod/compose.yaml`), the
API sits at about 600 MiB and reading one 190 MiB PDF adds about 750 MiB, which
leaves about 190 MiB: not enough for a conversion with pictures beside that
reading. So the whole API process runs **one heavy job at a time**: every
LibreOffice conversion, whatever its size, holds the large-file claim
(`lib/extraction/largeFile.ts`), so two conversions never run together and none
runs beside a large reading.

- A source over 25 MiB is not kept waiting: `docxToPdf` and `officeFileToPdf`
  answer busy at once when the claim is taken.
- A smaller source waits its turn, up to 30 s in its thread's queue and 30 s for
  the claim, then answers busy: uploads and conversion jobs are retried later,
  and a person is asked to try again. While a long reading runs, Office
  conversions wait for it.
- A caller that still has to read its source takes the claim **first** and then
  downloads (`withClaimBeforeRead`), so it holds nothing while it waits: a
  preview with no stored PDF, Word → PDF (also when the stored PDF it names is
  gone) and Markdown → PDF, the rendition of a new `.doc`/`.ppt` version and the
  queued conversion job.
- A parse that runs LibreOffice inside the parser (`.doc`, `.ppt`) takes the
  same claim before the parser slot and, in the assistant's read and in a
  tabular row, before the download (they wait up to `EXTRACTION_TIMEOUT_MS`,
  180 s, holding no file). The jobs that do it (search text, text precompute,
  summary) are deferred instead.
- A large file that is not converted takes its turn before it is downloaded too
  (`withLargeFileTurn`, same wait): a tracked edit, accepting or rejecting
  changes, a clean copy, a Word or PDF → Markdown conversion, and a playbook's
  review, sources, draft attachments and import.
- The PDF of a `.doc` or `.ppt` the assistant copies without one is the queue's
  work (`enqueueConversion`): the answer does not wait for LibreOffice.
- The claim comes before the request slots: its holder does not queue for one,
  since those holding them may be waiting for the claim.

Worst case from the figures above:

| What runs | Memory |
|---|---|
| API + one large reading | ~600 + ~750 = ~1350 MiB |
| API + one conversion (50 MiB cap; measured at 47 MiB) | ~600 + ~773 = ~1373 MiB |
| `mem_limit` | 1536 MiB (about 160 MiB to spare, no swap) |

What a caller holds while it waits for its turn:

| Who waits | Bytes held in memory |
|---|---|
| Jobs: search text, text precompute, summary, scan, email | none (deferred before downloading) |
| Assistant's read and tabular row of a `.doc`/`.ppt`; tabular row of a large file | none (waits before downloading) |
| Tracked edit, accept or reject, clean copy, Markdown conversion, and playbook reading or import of a large file | none (waits before downloading) |
| Upload's `.doc`/`.ppt` → PDF rendition | none (the file is on disk) |
| Preview with no stored PDF, Word → PDF, Markdown → PDF, a copied `.doc`/`.ppt` version's rendition, the queued conversion job | none (waits before downloading) |

After its turn, a playbook import keeps its file (up to 50 MiB) while the model
compiles the rules, to store it then; it is a background job.

What this does not cover: parses of files of 25 MiB or less that do not run
LibreOffice, a Word comparison of small files (~360–390 MB, `compose.yaml`) and
the sources waiting in the table above still run beside either line above
([document-ocr.md](document-ocr.md)).

## The interface

The document menu (explorer rows and project tabs) shows one entry per valid
target: «Convertir a Word…», «Convertir a PDF…», «Convertir a Markdown…». It
opens a dialog that lists what this document loses, says «Tu documento original
no cambia» and offers «Convertir y crear documento nuevo» or «Cancelar». On
success the document lists refresh; the project assistant chat also opens the
new document in a tab. Texts are in the
`documents.convert.*` and `errors.code.convert_*` catalog keys.

## Pictures

A phone's HEIC picture sent to a WhatsApp group becomes a JPEG in the isolated extraction process before it is stored; see [`media.md`](media.md).
