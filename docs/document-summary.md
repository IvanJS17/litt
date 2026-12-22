# Document summary («Resumen» tab)

**Status:** step 1 of 4 (owner approval 2026-12-22). Migration `20261222_01_litt_document_summaries.sql`. No platform key: the summary runs on the person's own tabular review model and the key their workspace allows.

The document panel has two tabs, **Resumen** and **Detalles** (the last one used is remembered in this browser, `litt.documentPanelTab`; at 390 px the selector reads «Documento | Resumen | Detalles»). **Resumen** shows what the document is, **Datos clave** (for a deed or a contract: instrument number, date, notary, parties with RFC, object or property, price or amount) and **Puntos principales**, always in Spanish, every sentence, datum and point tied to a page. Step 2 (measuring LandingAI Extract), step 3 (Extract as the source of key data in deeds) and step 4 (a separate PDF of the summary) are not built.

## When it is generated

- **The first time the document's current version is opened** (the panel mounts): `POST /single-documents/:id/summary {auto: true}`. The server starts it only when no summary was ever started for those bytes (`text_revision`); opening twice, or in two windows, starts one job (the row is claimed with an insert that ignores a duplicate, and the queue dedupes on `document.summary:<version>:<revision>`). A failed summary is never started again by itself.
- **Never on upload**, and never for an older version by opening it (a person can ask for it there).
- **A scanned PDF** (every page without text) is read first: opening it starts the scan reading as usual ([`document-ocr.md`](document-ocr.md)) and the summary row waits (`waiting_scan`). The last step of the reading job (`continueSummaryAfterScan`) starts it. A scan nobody opened has no row, so reading on upload never starts a summary. Without a LandingAI key the tab says so (`scan_key_required`) and links to Settings › Scan reading. The row waits only while a reading is really running (`processing`): if the start attempt leaves none (not supported, no key, no right, a file the reading refuses, whatever the reason), the answer is a typed block (`not_supported`, `scan_key_required`, `no_permission`, `scan_not_started`), no row waits, and the tab stops polling.
- **A new version** has no row: its summary starts when it is opened. Until then the tab shows the newest earlier summary dimmed and labelled with its version, never as the current one.
- **«Volver a generar»** (menu ···) and **«Volver a intentar»** replace the summary (no history): derived content, not evidence.

## Who may generate, who may only read

*Technical detail derived by engineering, not an owner decision.*

- **Read:** anyone who can open the document now. The state and the summary are served only after `keepReadableDerived` (AGENTS rule 2) says so for the document; otherwise 404 with nothing in the body. The job checks again before it saves, so a person who lost the document during the model call leaves nothing behind.
- **Generate (open, retry, regenerate):** whoever may edit the document (`content.edit`, the same right that starts a scan reading). A reader without that right (a viewer of the matter) sees an existing summary but never starts one: opening answers `blocked: no_permission` («Aún no hay resumen de este documento…») and «Volver a generar» is 403. Why: the row is shared by everyone who opens the version, so replacing it is an edit, and generating spends a key.
- **Which key:** the person who opened it. Their tabular review model (`user_profiles.tabular_model`) on the key `validateSelectedModel` resolves for the document's workspace: in a firm, only a key the firm's administrators allow (AGENTS rule 7). No model chosen → `model_required`; no usable key → `key_required` (the tab says «Hace falta una llave de IA» and links to Mis llaves de IA / Preferencias de modelos). Nothing is moved to another model and no model is called.
- A version held for training is not sent to any model (`training_held`).

## How it is made

`document.summary` job (`modules/summaries`, one attempt: a retry after a timeout could bill twice).

1. Re-checks the firm's authorization epoch, the person's edit right and the training hold.
2. Reads the version's text, with its `[Page N]` marks (the text index, or the bounded extraction worker if the index has none yet; a Word or PowerPoint file has no page marks, so its citations carry no page). **Bound:** at most **600,000 characters** (about 150,000 tokens) are sent, cut before the page that would pass it. Tabular review sends the whole extracted text (bounded only by extraction, 16 MiB); a longer document's summary covers its first pages and the tab says up to which one (`truncated`).
3. Asks the model (Spanish prompt, `lib/promptFence` around the text, `lib/modelJsonFence` around the answer) for JSON `{about, key_data, points}` where every item carries citations `{page, quote}`.
4. **Checks every quote against the text it sent**, with the matching a tabular cell's citations get (`createTextQuoteCheck`, from `tabular.citationSupport.ts`, over `createQuoteVerifier`). The stored quote is the document's own words, and the page is where the quote really is. A sentence or point left without a verified citation is dropped. A key datum whose quote is not found is kept as `unconfirmed` **without its value**; one the document does not state is `absent` («No aparece en el documento»). If nothing survives the job fails with `summary_unverified` and shows nothing.
5. Saves `content`, the model, whose key paid (`user`, `org`, `env`), and the time in `document_version_summaries`.

Usage is recorded by the model call itself under the feature **`document_summary`** («Resúmenes de documentos» in «Uso de mis llaves», [`ai-key-usage.md`](ai-key-usage.md)).

## Table `document_version_summaries`

One row per version (`version_id`, deleted with it): `source_revision`, `status` (`waiting_scan`, `generating`, `ready`, `failed`), `content`, `model`, `key_source`, `error_kind` (a short code, never provider text), `requested_by`, `generated_at`. RLS on and every client role revoked, like `document_version_ocr`: only the server reads it. A row of other bytes (replaced in place) is ignored and replaced on the next open.

## API

- `GET /single-documents/:id/summary?version_id=` — the state (`status`, `blocked`, `can_generate`, `error_kind`, `summary`, `previous`, `scan_progress`). Starts nothing, except a waiting summary whose scan has since been read.
- `POST /single-documents/:id/summary` — `{auto: true}` on open (202, never an error for a missing key or right); without `auto`, «Volver a generar» (needs edit rights, 403 otherwise).

## The firm's key limit

A summary that runs on the firm's key is one job of kind `document_summary` for the member's monthly limit (`reserveIfModelOnFirmKey`, migration `20261222_02_litt_document_summary_firm_limit.sql`), reserved before the model is called. A refused reservation fails the row with `summary_firm_limit`, which the tab shows as the `firm_limit` card (the sentence of `firm_key_monthly_limit`); no model is called. A person's own key and the installation's never reserve.

## Not done

- No LandingAI Extract, no PDF of the summary, no cost shown in the tab.
