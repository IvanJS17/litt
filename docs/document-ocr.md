# Scan reading (layer 6)

**Status:** Shipped in production (layer 6), made automatic in `feat/ocr-seamless` (not yet deployed); optional. Uses the person's or the firm's own LandingAI key; no platform key; no flag.

A scanned PDF has pages that are images and no text layer, so LiTT cannot read
them: the assistant, the text search and the Markdown conversion see nothing.
**Scan reading** reads those pages with LandingAI and gives the result to all
three. It is optional, off by default, and works only with a key that the person
or their firm saves themselves (bring your own key, like web search).

LandingAI is a third party the user chooses and pays. LiTT has no key of its own
for it: the environment is never read (`envApiKey("landingai")` is always
`null`), and there is no `LANDINGAI_API_KEY`. It is not an AI model, so it is
absent from the model catalog and from the chat's model picker.

The credits of each reading show in «Uso de llaves de IA» ([`ai-key-usage.md`](ai-key-usage.md)).

## Behavior

Reading is **automatic and always on when a key is available**: as easy as giving a scanned PDF to a chat assistant.

- **No key (or key off):** nothing changes. A scanned PDF keeps today's warning
  (`textLayerWarning`, `textLayerNotice`, "no text layer").
- **Key saved and on:** on upload (`document_create`, new version, replaced
  version), if `extractPdfTextForIndex` finds pages without text, LiTT reads the
  PDF in the background, **whatever its number of pages or size**: any PDF an
  upload accepts (a PDF, up to 200 MiB) is read. The upload is not blocked.
- **Already uploaded and never read:** the first time the document is opened
  (the viewer or the document panel) or read by the assistant (`read_document`
  and the tools that read through it), the reading starts by itself, once. A
  reading already running is never queued again, so opening the same document
  twice, or asking the assistant about it meanwhile, bills once. A reading that
  **failed** is never started again by itself: the person presses **Volver a
  intentar** (also shown when some pages could not be read). There is no
  "Read scan" button and no cost confirmation in the web app.
- **A reading made before word boxes were kept** (see below) is read once more
  the first time its document is opened, so old documents get the selectable
  text layer too. Same rules and the same dedupe; it bills the scanned pages again.
- **No key (or key off):** nothing is read. The existing warning (`textLayerWarning`,
  `textLayerNotice`, "no text layer") stays, and the document panel links to
  Settings > Scan reading, where the key is set.
- **While it reads:** the list row and the viewer say **Leyendo escaneado…**, with
  the percent the service reports (`progress` of the parse job) when it reports one;
  nothing is invented when it does not. Once read there is no special badge.
- **The assistant never says "no text" while a reading runs.** `read_document` waits
  for a reading in `processing` (`awaitScanReading`: polls its state every 3 s, up to
  120 s, until the reading is saved and its text published) and then uses the text.
  If the time runs out it answers that the scan is still being read and the user
  should ask again in a moment. A scan nobody has read yet is started first, as
  opening it would. A reading that only repeats to get word boxes does not make
  the assistant wait: the text already read stays in force. The text **search**
  across many documents does not start readings by itself (it would bill every
  scan it passes); it finds what has been read.
- **Turning the key off or removing it:** new documents are not read; the text
  already read stays.
- **After a reading:** `read_document` and the chat context, the text search and
  PDF to Markdown (layer 4) use the text, and the warning disappears.

Pages that already have a text layer keep their own text; the reading fills only
the pages without one. A page LandingAI failed on stays unread, and **Volver a
intentar** is offered.

**What a reading may store.** One page stores at most **200,000 bytes** of text
(UTF-8), one reading at most **10,000,000 bytes** and at most **20,000 pages**
(`OCR_PAGE_MAX_BYTES`, `OCR_READING_MAX_BYTES`, `OCR_READING_MAX_PAGES`; plain whole
numbers inside a fixed range: 1,000 to 2,000,000; 100,000 to 32,000,000; 1 to 100,000.
A value that is not one, or is outside its range, uses the default).
**What the boxes may store.** At most **3,000 words per page**, **120,000 words per reading** and
**60 characters per word** (`OCR_WORDS_PAGE_MAX`, `OCR_WORDS_READING_MAX`, `OCR_WORD_MAX_CHARS`; fixed
constants). Extra words of a page are dropped; pages are kept in order while they fit and a page
that does not fit whole has no layer (its text is kept). `boundOcrWords` (`lib/ocr/pages.ts`)
decides, and an entry without a usable box or text is dropped on the way in (`readOcrWords`).

Nothing is cut: a page over the page bound is not stored and is listed in
`failed_pages` like a page LandingAI failed on, so it stays unread and the
warning for it stays; the other pages are stored whole. When the total would pass
the reading bound, pages are kept in page order while they fit and every later
page is listed. A reading the service returns with more pages than the page-count
bound is not stored at all: the job ends it as `failed` with `ocr_too_large`,
like a file that is too large, and the previous reading, if any, stays in force.
A page LandingAI failed on and still returned text for keeps that text and stays
listed once. A page number is stored once (the first wins), and an entry without a positive
whole page number or a string text is dropped (and listed when its number is
valid). `boundOcrReading` (`lib/ocr/pages.ts`) is the one place that decides,
and the job calls it where the result becomes the stored pages. Reading
again sends the same pages and bills them again, with the same result unless the
bounds were raised.

## Who can use the key

Resolved exactly like the web-search keys (`lib/providerCredentials`): inside a
firm, the firm's key first, then the member's own only if
`organizations.allow_personal_scan_keys` allows it (one switch per kind of key: AI, web search, scan reading); outside a firm, the person's.
Saving, replacing and removing a firm key is done by whoever already manages the
firm's keys (owners and admins, Organization > Keys; unchanged). The switch is the
saved key's own `enabled` flag (same pattern as the other keys).

`resolveScanKey` (`lib/ocr/key.ts`) is the only reader. The same key runs LandingAI Extract for the key data of a deed's summary ([`document-summary.md`](document-summary.md)). The key never enters a
job payload, a log or an error message.

## Where the text is stored

Table `document_version_ocr` (migration `20261112_40_litt_document_ocr.sql`),
one row per version:

| Column | Meaning |
|---|---|
| `version_id` (pk) | The exact version. A new version has no row, so it needs its own reading. |
| `source_revision` | The `text_revision` of the bytes that were read. A reading of other bytes is ignored. |
| `status` | `processing`, `ready` or `failed`; `pages` is always set when `ready`, and is kept while a new reading runs or fails. |
| `pages` | `[{page, text}]`: the text LandingAI read, by **real PDF page number** (from `structure` page nodes: `grounding.page` and `grounding.range` over the Markdown; the `<!-- PAGE BREAK -->` marker if `structure` is absent; a reading that cannot be placed on real pages is rejected, never guessed). The marks of the snapshot (`[stamp: …]`, `[seal: …]`, `[signature]`, `[illegible]`) are part of the page text, so they flow through `fillPagesFromOcr` and the `[Page N]` markers like any other text and citations by page are unchanged. |
| `words` | `[{page, words: [[xmin, ymin, xmax, ymax, text], …]}]` (migration `20261217_01_litt_ocr_words.sql`): every word LandingAI grounded, with its box as a fraction of the page (0 to 1), in reading order. Always a list once a reading is saved (maybe empty); `null` only for a reading made before this column, which is read once more on first open. Bounded (below). Served to the viewer by `GET …/ocr/words`; never read by the assistant, the search or the conversion. A copy made by Split takes the text only (`words` is `[]`). |
| `progress` | The parse job's own estimate while it runs, whole percent (written at most every five points; cleared when it ends). |
| `page_count`, `failed_pages` | LandingAI's page count and the pages it failed on. |
| `provider`, `model`, `credits` | Provenance: `landingai`, the model snapshot, credits charged. |
| `requested_by` | Who asked (provenance only; it is **not** AI evidence). |

RLS is on and every client role is revoked, like `document_version_texts`: only
the server reads it.

**Decision: merge into the existing index instead of adding a fourth reader.**
`document_version_texts` already feeds the assistant (`loadVersionTextState`),
the search (`find_document_text`) and tabular review. The extractor
(`extractAndPublishText`) merges a `ready` reading of the exact revision into
the PDF's own pages (`fillPagesFromOcr`): pdf.js text stays on pages that have it, LandingAI text goes only on the scanned pages, each under its own `[Page N]` marker, so the assistant cites "page N" as with a text PDF, and the warning clears only for the pages read and publishes the combined text with the
remaining textless count. Any re-extraction (revision change, extractor bump,
backfill) repeats the merge, so the reading survives it. The conversion to
Markdown (`extractPdfMarkdown`) merges the same way. After publishing, the job
sets `document_versions.textless_page_count` to the pages still unread, which is
what clears the warning in the list, the panel, conversion and comparison.

## The reading

`document.ocr` job (`documents.ocr.ts`, registered in `jobs/registry.ts`;
`OCR_MAX_ATTEMPTS = 2`, because a retry after a timeout can charge twice).

1. Re-checks, as the request did: the authorization epoch of the firm
   (`assertAuthorizationStamp`), edit permission of the requester, and that the
   version is not held for training.
2. Resolves the key, downloads the PDF, finds its pages without a text layer
   (`pdfTextlessPages` op, in the parser process), calls LandingAI for **only
   those pages** (the file is still uploaded whole; `options.pages`, 1-indexed; a PDF scanned throughout goes
   whole, without the option) and saves the reading with its words. While it
   polls, the job's `progress` is saved for the interface.
3. Re-extracts the text with the reading merged and publishes it.
4. If the person opened the document while it was being read, its summary was waiting for this text: the job starts it now (`continueSummaryAfterScan`; [`document-summary.md`](document-summary.md)). A scan nobody opened starts none.

Reading again keeps the previous reading in force (text, search and conversion
keep using it) until the new one is saved; a new one that fails leaves the previous
one in place with the row `failed`. For that, `pages` may be set while `status` is
`processing` or `failed` (migration `20261112_50_litt_ocr_keep_reading.sql`; the new
code needs it applied before it can read again). If the job cannot be queued, the
row is marked `failed` (`ocr_unavailable`) instead of staying `processing`. After
publishing the text, the job (and the upload's extraction) reads the reading again
and publishes once more if it changed, so the last write includes it.

A retry after step 2 only does step 3: it never pays twice. 401, 402, 403,
too-large and not-supported end the job as `failed` without retrying.

### LandingAI client (`lib/ocr/landingai.ts`)

REST v2 Parse Jobs with `fetch`; no new dependency (the official JS SDK was not
needed for three calls). Host `https://api.ade.landing.ai` (Gen2 / DPT-3; `api.va.landing.ai` is Gen1 and is not used), the United States
region the legal text names; the EU region (`api.ade.eu-west-1.landing.ai`) and
EU keys are **not** supported. `POST /v2/parse/jobs` (multipart: `document`,
`model=dpt-3-pro-20261111`, `service_tier=standard`, `options` with
`atomic_grounding: true`), then
`GET /v2/parse/jobs/{id}` until `completed` or `failed`. The key goes only in
the `Authorization` header; redirects are refused; the job id is validated before
it enters a path; total timeout 10 minutes plus 1 s per MiB sent (`totalTimeoutFor`), so a normal send (up to 1 MiB/s) never eats the polling time; on a slower link it does. The request is a streamed
multipart body (`multipartBody`, `lib/ocr/landingai.ts`) over the bytes already in memory, with an exact
`Content-Length`: a `FormData` + `Blob` copied a 90 MiB file about three times (about 375 MiB of extra
memory); streaming adds about 15 MiB. The PDF is not capped at 50 MiB: that is the *synchronous* endpoint's
limit, and LiTT only uses async jobs, which take up to **1 GiB and 6,000 pages per PDF** on the standard tier
(https://docs.landing.ai/dpt3/rate-limits). `LANDINGAI_ASYNC_MAX_BYTES` (1 GiB) is the one guard; a stored
PDF never reaches it because an upload is at most 200 MiB (`MAX_DOCUMENT_UPLOAD_BYTES`).

**One large file or LibreOffice conversion at a time.** A file over 25 MiB (`LARGE_FILE_BYTES`, `lib/extraction/largeFile.ts`) holds its bytes in
the API, and often in a parser child too, while it is read. One claim, shared by the API's threads, covers: the reading of a
scan (taken before the download, given back only when the reading has ended, since the bytes stay referenced while it
polls), the text extraction job, the `.doc`/`.ppt` text precompute, the delivery of a large email, the upload's validation
and page count of a PDF or Word file, the upload's Office → PDF rendition, a comparison of two Word files, the preview of a
Word or presentation file with no stored PDF, the assistant's, the tabular row's and the summary's read of a file with no
stored text, Split, every LibreOffice conversion whatever its size, and every other parse of a large file. A `.md` upload is
validated in pieces and needs no claim.

**Order: the claim comes before the parser admission.** Whoever holds the claim does not queue for one of the request
slots (`withExtractionRequest`), since those holding them may be waiting for the claim. A read that will run LibreOffice
(`.doc`, `.ppt`) takes the claim before its slot and before downloading.

What is held while the claim is taken:

- Nothing is downloaded: a job (scan, search text, text precompute, summary, email) is deferred (`DbJobDeferredError`: no
  attempt used); a comparison, a preview, Split and the assistant's read of a large file answer «busy, try again»; a
  tabular row, and the assistant's read of a `.doc`/`.ppt` of 25 MiB or less, wait for their turn (up to
  `EXTRACTION_TIMEOUT_MS`, 180 s).
- The file stays on disk: an upload is queued again without charging an attempt (its validation waits up to a minute first).
- The file stays in memory: see [document-conversion.md](document-conversion.md) for a conversion of bytes the caller has
  anyway (the assistant's copies and generated files); and a playbook review, a Markdown conversion or a Word edit of a source over 25 MiB and up
  to 50 MiB downloads it before it waits for the claim.

Other small files run in parallel. A large file goes to the parser in pieces and the parser ends after it, so its memory
goes back.

Measured with a synthetic 190 MiB PDF (parent and parser child together, above the process's own baseline): upload
validation ~730 MiB, text extraction ~720 MiB, scan reading ~750 MiB. The production API sits at ~600 MB, so the backend's
`mem_limit` is 1536m (`deploy/prod/compose.yaml`): about 200 MiB to spare before swap. A LibreOffice
conversion (up to ~773 MiB at 47 MiB of pictures) never runs beside a large reading or another conversion. What can still
run beside a large reading or a >25 MiB conversion: the files of up to 25 MiB that need no LibreOffice (each request holds
its own), the small sources that wait for a conversion turn (up to ten previews per thread), and the sources of up to 50 MiB
that wait for the claim in memory (above). That can reach into swap (`memswap_limit` 2048m). LibreOffice's own memory is
measured in
[`document-conversion.md`](document-conversion.md).
**No re-billing:** once LandingAI has accepted the file, a
timeout or a failure while polling ends the reading as `failed` (`OcrError.submitted`) instead of retrying, since the job id is not
stored and a retry would send and pay again; the person's "Volver a intentar" is the deliberate way to pay twice.

The model is **pinned** to the `dpt-3-pro-20261111` snapshot: it is the one that
grounds text **word by word** (`atomic_grounding`, one `{page, range, box}` entry per word;
`-latest` runs a line-level snapshot). The word is the Markdown over the entry's `range`
(code points), the box is normalized (0 to 1). Entries without a valid box or text, and
the bracketed marks that get no entry, are skipped. When LandingAI retires the snapshot,
the pin is changed here and in `LANDINGAI_MODEL`, after checking the new snapshot's grounding.

| Code | When |
|---|---|
| `ocr_key_invalid` | 401/403, or the job failed with `invalid_api_key` |
| `ocr_no_credits` | 402 |
| `ocr_unavailable` | 429, 5xx, timeout, network, malformed answer (retryable) |
| `ocr_too_large` | LandingAI refuses the file (413, too many pages, too large), or the reading has more pages than a reading may store |
| `ocr_not_supported` | 422 (encrypted, corrupt, unreadable) |
| `ocr_key_missing` | 409 on `POST`, no usable key |

All are in `CODE_KINDS` and `errors.code` (en-US and es-MX).

## API

- `GET /single-documents/:id/ocr` : state of the current version
  (`version_id`, `applicable`, `status`, `error_code`, `key_available`, `can_edit`,
  `needs_reading`, `page_count`, `textless_page_count`, `progress`, `has_words`,
  `auto_start`, `estimated_cost_usd`, `credits`). Same access as opening the
  document. `auto_start` says that opening the document starts a reading (none made
  for these bytes, or one without word boxes, and a key, edit rights and no
  training hold).
- `POST /single-documents/:id/ocr` : starts a reading (202). Needs edit rights,
  as for converting and comparing. 409 `training_approval_required` for a version
  held for training; 409 `ocr_key_missing`; 400 `ocr_not_supported`. A file
  LandingAI refuses as too large ends the job as `failed` with `ocr_too_large`. With body `{"auto": true}` (the document was just opened) it
  starts only a reading that was never made and otherwise answers 202 with the
  state, never an error (no key, no edit rights, a training hold or a failed
  reading simply start nothing).
- `GET /single-documents/:id/ocr/words?version_id=` : the words with their boxes
  for a version (default: the current one), `{version_id, pages: [...] | null}`.
  Same access as opening the document.

## The viewer: selectable text and search on a scan

The PDF viewer (`PdfView`, pdf.js) behaves on a scan like on a searchable PDF.

**Selecting and copying.** For each page that has no text of its own, the viewer
draws an invisible text layer from the stored words (`appendScanTextLayer`,
`scanTextLayer.ts`), built the way pdf.js builds the layer of a text PDF:

- The words are grouped into lines (boxes that overlap by half are one line, since a
  "p" hangs lower and an "l" rises higher than their neighbours) and ordered by the
  extractor's own `orderTextItemLines`, so the DOM is in reading order whatever order
  LandingAI returned them in. A drag selects contiguous text, and copying gives the
  words with spaces and a line break at the end of each line (a `<br>` after the last
  word of a line, as pdf.js does).
- Each span has the page's `pdf-text-item` class. Its font size is the median height
  of its line's boxes, its position is the box's, and `--scale-x` stretches the word
  (measured with canvas `measureText` in the layer's font) to the width of its box, so
  the selection highlight covers the word. The space after a word is a nested span of
  font size 0: copy keeps it, and it paints no sliver of highlight over the next word. The
  layer is rebuilt on every zoom redraw.
- The layer ends in pdf.js's `endOfContent` element (`.selecting` while a drag is on),
  so a drag that crosses the gaps between words does not jump.
- A word that LandingAI returns with line breaks inside (the garbled reading of a
  stamp) is placed as one span with its white space collapsed.

**Searching.** Ctrl/Cmd+F while the viewer is open (focus inside it, or it is the
viewer last used and no text field has focus) opens the viewer's own bar instead of the
browser's, which would search the whole app and only the pages already drawn
(`PdfSearchBar`, `pdfSearch.ts`). It searches every page of the document, drawn or
not: pages with text through pdf.js's text content in reading order, scanned pages
through their words. Matching ignores case and accents and treats any run of white space as one space
(a line break included), so "queretaro" finds "Querétaro". Enter, Shift+Enter or
the arrows go to the next or previous match, "3 de 12" shows the position, and Escape
closes the bar. The page of the current match is drawn if it was still lazy and
scrolled to. Matches are painted with the CSS Custom Highlight API
(`::highlight(pdf-search)`, `pdf-search-current` in `globals.css`), so the text layer's DOM, the
selection and a citation's highlight are untouched; a browser without the API still gets the
count and the scrolling but no painted matches.

The words arrive after the pages are drawn if the reading finishes meanwhile;
`useScanWords` starts the reading (first open), polls while it runs and loads the
words. A page with its own text layer is not touched. A narrow margin note is read
line by line with the paragraph beside it when its lines reach the paragraph's
columns (the extractor's column detection tolerates a few such lines); the text stays
selectable and searchable, only the order of those lines is interleaved.

Test data: `frontend/src/app/components/shared/views/__fixtures__/scanned-deed/` is a
synthetic scanned deed (four pages, a margin note, a stamp and a table) with a real
LandingAI reading of it (2.7 credits).

## Cost, limits and privacy

- About **US$0.01 per page** (measured: 5.5 credits for 7 pages and 36.9 credits for 34 pages, about
  1.1 credits per page, at the standard tier; 1 credit = US$0.01). Only the pages without a text layer are sent and billed
  (`options.pages`, documented at https://docs.landing.ai/dpt3/parse-input.md). The
  owner accepted this cost on the person's or the firm's key: no page limit and no
  confirmation. The estimate (`textless_page_count * 0.01`) is still in the state and the
  connected-apps tools, whose explicit "read with confirmed cost" flow is unchanged.
- Size: the upload limit (200 MiB); LandingAI's async jobs take up to 1 GiB and 6,000 pages per PDF. No LiTT cap below that.
- The whole PDF file still goes to LandingAI in the United States (`options.pages` selects what is parsed and billed, not what is uploaded). Without LandingAI's zero
  data retention (Team and Enterprise plans only) it may keep documents and use
  them to improve and train its models. The user's account pays LandingAI
  directly. The wording shown in Settings, the Terms (clauses 2, 6.10-6.12) and
  the Privacy Notice (sections 3-7, 11, 13) is the final legal text; see
  `frontend/src/content/legal/` and `LEGAL_VERSION`.
- The user's alternative without LandingAI: upload the PDF already run through
  OCR (the scanner's searchable-PDF function or a PDF program).
- Only synthetic documents in tests, and `fetch` is mocked: the real API is never
  called from the suite.

## Not done

- No EU region, no spreadsheet or image inputs. Progress is the service's own
  percent estimate, not a count of pages.
- The connected-apps (MCP) tools keep their explicit flow (state, estimated cost,
  `read_scanned_document` with the cost acknowledged): they are not the web app's
  automatic path.
- Text search across documents does not start readings.
- `read_document`'s fallback (index not ready) still extracts from the bytes
  without the reading.
