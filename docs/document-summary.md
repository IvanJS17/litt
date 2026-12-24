# Document summary («Resumen» tab)

**Status:** steps 1, 3 and 4 of 4 (owner approval 2026-12-22; step 2 was a measurement). Migration `20261222_01_litt_document_summaries.sql`. No platform key: the summary runs on the person's own tabular review model and the key their workspace allows; with only the installation's key it does not start (`key_required`).

The document panel has two tabs, **Resumen** and **Detalles** (the last one used is remembered in this browser, `litt.documentPanelTab`; at 390 px the selector reads «Documento | Resumen | Detalles»). **Resumen** shows what the document is, **Datos clave** (for a deed or a contract: instrument number, date, notary, parties with RFC, object or property, price or amount) and **Puntos principales**, always in Spanish, every sentence, datum and point tied to a page. In a Mexican deed, **Datos clave** come from LandingAI Extract when a LandingAI key is available (below). The summary can be downloaded as its own PDF.

## When it is generated

- **The first time the document's current version is opened** (the panel mounts): `POST /single-documents/:id/summary {auto: true}`. The server starts it only when no summary was ever started for those bytes (`text_revision`); opening twice, or in two windows, starts one job (the row is claimed with an insert that ignores a duplicate, and the queue dedupes on `document.summary:<version>:<revision>`). A failed summary is never started again by itself.
- **Never on upload**, and never for an older version by opening it (a person can ask for it there).
- **A scanned PDF** (every page without text) is read first: opening it starts the scan reading as usual ([`document-ocr.md`](document-ocr.md)) and the summary row waits (`waiting_scan`). The last step of the reading job (`continueSummaryAfterScan`) starts it. A scan nobody opened has no row, so reading on upload never starts a summary. Without a LandingAI key the tab says so (`scan_key_required`) and links to Settings › Scan reading. The row waits only while a reading is really running (`processing`): if the start attempt leaves none (not supported, no key, no right, a file the reading refuses, whatever the reason), the answer is a typed block (`not_supported`, `scan_key_required`, `no_permission`, `scan_not_started`), no row waits, and the tab stops polling. A reading that failed answers `scan_failed`, or `scan_too_large` when the file or its reading is over what can be read and stored (`ocr_too_large`): the card says so and offers nothing to retry.
- **A new version** has no row: its summary starts when it is opened. Until then the tab shows the newest earlier summary dimmed and labelled with its version (one whose version's bytes were not replaced since it was written), never as the current one.
- **«Volver a generar»** (menu ···) and **«Volver a intentar»** replace the summary (no history): derived content, not evidence.

## Who may generate, who may only read

*Technical detail derived by engineering, not an owner decision.*

- **Read:** anyone who can open the document now. The state and the summary are served only after `keepReadableDerived` (AGENTS rule 2) says so for the document; otherwise 404 with nothing in the body. The job checks again before it saves, so a person who lost the document during the model call leaves nothing behind.
- **Generate (open, retry, regenerate):** whoever may edit the document (`content.edit`, the same right that starts a scan reading). A reader without that right (a viewer of the matter) sees an existing summary but never starts one: opening answers `blocked: no_permission` («Aún no hay resumen de este documento…») and «Volver a generar» is 403. Why: the row is shared by everyone who opens the version, so replacing it is an edit, and generating spends a key.
- **Which key:** the person who opened it. Their tabular review model (`user_profiles.tabular_model`) on the key `validateSelectedModel` resolves for the document's workspace: in a firm, only a key the firm's administrators allow (AGENTS rule 7). Both are settled when the person asks and kept on the row; a review model chosen while the job is queued is not used, and if another key would pay when the job runs, nothing is sent (`summary_unavailable`). No model chosen → `model_required`; no usable key → `key_required` (the tab says «Hace falta una llave de IA» and links to Mis llaves de IA / Preferencias de modelos). Nothing is moved to another model and no model is called.
- A version held for training is not sent to any model (`training_held`).

## How it is made

`document.summary` job (`modules/summaries`, one attempt: a retry after a timeout could bill twice). A row that has said `generating` for over a minute with no live job behind it (the process ended before queuing it) is read as `failed`, and «Volver a intentar» starts it again; so is one whose version could not be read.

1. Re-checks the firm's authorization epoch, the person's edit right and the training hold.
2. Reads the version's text, with its `[Page N]` marks (the text index, or the bounded extraction worker if the index has none yet; a `.docx` or `.pptx` file has no page marks; a `.doc` or `.ppt` is read as its PDF conversion, so its citations carry the page of that conversion). **Bound:** at most **600,000 characters** (about 120,000 tokens at five characters per token) are sent, cut before the page that would pass it. Tabular review sends the whole extracted text (bounded only by extraction, 16 MiB); a longer document's summary covers its first pages and the tab says up to which one (`truncated`).
3. Asks the model (Spanish prompt, `lib/promptFence` around the text, `lib/modelJsonFence` around the answer) for JSON `{about, key_data, points}` where every item carries citations `{page, quote}`.
4. **Checks every quote against the text it sent**, with the matching a tabular cell's citations get (`createTextQuoteCheck`, from `tabular.citationSupport.ts`, over `createQuoteVerifier`). The stored quote is the document's own words, and the page is where the quote really is. A sentence or point left without a verified citation is dropped. A key datum whose quote is not found is kept as `unconfirmed` **without its value**; one the document does not state is `absent` («No aparece en el documento»). If nothing survives the job fails with `summary_unverified` and shows nothing.
5. Saves `content`, the model, whose key paid (`user` or `org`), and the time in `document_version_summaries`.

Usage is recorded by the model call itself under the feature **`document_summary`** («Resúmenes de documentos» in «Uso de mis llaves», [`ai-key-usage.md`](ai-key-usage.md)).

## Deeds: «Datos clave» from LandingAI Extract

*The mapping, the field list and the bounds are technical detail derived by engineering, not owner decisions.*

- **Which documents:** the model that writes the summary also answers `document_kind`: `escritura` (a public deed, acta or póliza before a Mexican notary or corredor) or `otro`. Only `escritura` with page marks goes to Extract: a PDF, or a legacy `.doc` converted to PDF (a legacy `.ppt` is converted the same way). A Word draft (`.docx`) and a `.pptx` presentation have no page marks and keep the model's lines.
- **Which key:** the one that reads scans (`resolveScanKey`: the firm's first, the person's own only if the firm allows it). No key: the model's **Datos clave**, nothing else is said and LandingAI is not called.
- **What is sent** (`summaries.deed.ts`): the same bounded text the model got (600,000 characters), as Markdown with `<!-- PAGE N -->` before each page (format `page-marker-v1`), uploaded as a file part so it arrives byte for byte (a text field would turn its line breaks into CRLF and shift every range), and a schema with Spanish descriptions: number, volume, date, notary and notaría, state, act, object, price, company name, capital, address, folio, and **one row per person with their roles as a list** (rows of the same name are merged). Model pinned: `extract-20260903`. One async job, standard tier (`lib/ocr/landingaiExtract.ts`), 3 minutes at most.
- **Proof:** the range Extract gives for a value says its page; the value itself is then looked up in that page's text with the tabular cell's check, first inside the range (a value under four characters only there), and only as a whole word. A value that is not there, or that Extract wrote without a range, is shown as «No se pudo confirmar en el documento». A person's RFC and the notaría number are added only when they are proved too: on the same page as the name they share its line, on another page they get a line of their own («RFC», «Notaría») with their own page; unproved, or with an unproved name, they are left out. Number, date and notary say «No aparece en el documento» when absent; other absent fields are left out. The answer is read up to 8 MiB and no further.
- **One call per version.** A version whose Extract succeeded is not sent again by «Volver a generar»: its lines are reused. **Never sent again by itself:** the summary is saved as ready with the model's lines and a note; only «Volver a generar» sends it (and may charge) again. A result with nothing proved counts as failed.
- **Record:** `content.extract` on the summary row (`status`, model snapshot, `credits`, `format`; or `status: failed` and a short code), as the scan reading records its credits on its own row; the credits are also filed in the use of AI keys ([`ai-key-usage.md`](ai-key-usage.md)). The footer says «Datos clave: LandingAI Extract». No migration.
- Measured on a 60-page deed (2026-12-22): 49 of 49 values right, 32 credits (about US$0.32), 27 s.

## «Descargar resumen en PDF»

Menu ··· → `GET /single-documents/:id/summary/pdf?version_id=&locale=` (`summaries.pdf.ts`): a separate file, `Resumen - <name>.pdf`, **never appended to the document**. Title, document name, version, date, model (and LandingAI Extract when it wrote the key data), «De qué trata», «Datos clave» and «Puntos principales» with their pages, «Verifica cada dato en la página citada»; every page's footer says it is not part of the document and numbers the page. The text is in Newsreader and the metadata, table and page references in Inter, installed in the backend image from `backend/fonts` (without them LibreOffice substitutes another font). Served after the same read check as the summary (404 otherwise); only a ready summary of the current bytes. Built as Word with `docx` and converted by the isolated LibreOffice conversion; nothing is stored. A busy or unavailable converter answers `convert_unavailable`.

## Table `document_version_summaries`

One row per version (`version_id`, deleted with it): `source_revision`, `status` (`waiting_scan`, `generating`, `ready`, `failed`), `content`, `model`, `key_source`, `error_kind` (a short code, never provider text), `requested_by`, `generated_at`. RLS on and every client role revoked, like `document_version_ocr`: only the server reads it. A row of other bytes (replaced in place) is ignored and replaced on the next open.

## API

- `GET /single-documents/:id/summary?version_id=` — the state (`status`, `blocked`, `can_generate`, `error_kind`, `summary`, `previous`, `scan_progress`). Starts nothing, except a waiting summary whose scan has since been read.
- `POST /single-documents/:id/summary` — `{auto: true}` on open (202, never an error for a missing key or right); without `auto`, «Volver a generar» (needs edit rights, 403 otherwise).

## The firm's key limit

A summary that runs on the firm's key is one job of kind `document_summary` for the member's monthly limit (`reserveIfModelOnFirmKey`, migration `20261222_02_litt_document_summary_firm_limit.sql`), reserved before the model is called. A refused reservation fails the row with `summary_firm_limit`, which the tab shows as the `firm_limit` card (the sentence of `firm_key_monthly_limit`); no model is called. A person's own key and the installation's never reserve.

## Not done

- No Extract for contracts or other documents, no cost shown in the tab. The Privacy Notice and the Settings › Scan reading text describe scan reading and Split, not this use of the key.
