# Open follow-ups

Technical follow-ups that are not yet done, grouped by area. Each item names the
pull request where it was found. Items marked **(unverified)** were not confirmed
against the current code and need checking before they are scheduled.

**Authority:** the debt with exit criteria is in [`TECHNICAL_DEBT.md`](TECHNICAL_DEBT.md).
This file lists follow-ups by area. Where it and the debt ledger disagree, the ledger wins.
Sections below that say a PR is pending or a test is flaky were written before the
2026-11-16 and 2026-11-17 fixes; the «Current open items (2026-11-30)» section is the up-to-date part.

## Current open items (2026-11-30)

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
- Dependabot pull requests open on 2026-11-30: #298, #300 and #394 to #399.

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
- **Open: model guide (#240).** The owner does not accept the Fable 5.2 entry as written
  (2026-11-17); the correction is open and the verified contents of `20261117h` and `20261117i`
  do not change it. The Anthropic ping liveness, the previous-model notice, the GLM reasoning
  fix and the legal GLM guide text are closed (#242, #244).
- **Open, in the debt ledger:** TD-047 (legal wording of the citation checks), TD-048
  (PostgREST memory, re-measure by 2026-11-22), TD-049 (MCP mode B run record), TD-050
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
  - No Docker image build per pull request in CI (R234-R3; TD-024 usage limits apply). The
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
  - The picomatch allowlist expiry (2026-12-17) has no test that fails after the date
    (R233-R3; R234-R4). The review date is in the Open items above.
  - Dependabot pull requests #235, #236, #237 and #207 are open and not merged.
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
- The automatic reading on upload still uses the whole page count against the
  50-page limit, though only the scanned pages are billed now.

## Split a case file (layer 7)

- The wording in `documents.split.*`, Terms 6.13 and the Privacy Notice (§6, §13) is
  the **final** legal text (socium-legal, task t_a4651c51), not a draft. Its own
  open points: confirming that LandingAI's zero data retention covers Split (its
  page names only Parse and Extract), and updating the working versions of the texts
  in `IvanJS17/legal-ai-mx`.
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
