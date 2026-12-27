# LiTT MCP server — authorization server and `/mcp`

**Status:** On in production since 2026-11-17 (release `20261117c`, `LITT_MCP_SERVER=enabled`, `LITT_MCP_PUBLIC_URL=https://mcp.litt.asteroitt.com`). Live checks pass (metadata, `401` with `resource_metadata`, registration `201`, authorize `302` to consent). Registration first failed with `42501` (the MCP tables had no `service_role` grant), fixed by PR #229. In real use from Claude since 2026-11-18 ([`PROJECT_STATUS.md`](PROJECT_STATUS.md)); no ChatGPT account has connected, so that login and tool call are still pending.

LiTT can be connected to an AI app that speaks the Model Context Protocol
(Claude, ChatGPT, Codex, Hermes). This page describes what the backend serves
today: the OAuth authorization server and the `/mcp` endpoint with its
per-call gate (live revalidation, scopes, per-connection limits, audit) and
the real tools: workspaces, matters, documents, uploads, playbooks, tabular
review, the assistant's chat, skills and quick actions, and compare and
convert (see [Tools](#tools)).

Everything is behind `LITT_MCP_SERVER`. With the default (`disabled`) no MCP
route answers: the requests fall through to the normal 404.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `LITT_MCP_SERVER` | `disabled` | `enabled` turns the whole surface on. |
| `LITT_MCP_PUBLIC_URL` | `http://127.0.0.1:$PORT` outside production | Origin of the MCP host. It is the OAuth issuer; the resource clients name is `<origin>/mcp`. Required in production, and must be https there; without it the server stays off and the backend logs why. |
| `LITT_MCP_CONSENT_URL` | `FRONTEND_URL` | Origin of the web app whose `/connect/authorize` page asks the person to approve. |
| `LITT_MCP_ALLOWED_ORIGINS` | none | Browser origins that may call `/mcp` (comma separated). Callers without an `Origin` header (Claude, ChatGPT, Hermes) need nothing. |
| `LITT_MCP_CIMD` | enabled | `disabled` stops advertising and fetching client metadata documents, so clients register dynamically. |
| `LITT_MCP_RUN_WAIT_MS` / `LITT_MCP_RUN_POLL_MS` | 45000 / 1000 | How long `run_*` tools wait for their work before answering `running`, and how often they look (wait is capped at 120 000). |
| `LITT_MCP_ACCESS_TTL_SECONDS` | 3600 | Access-token lifetime. |
| `LITT_MCP_REFRESH_TTL_DAYS` | 30 | Refresh-token lifetime (each refresh issues a new one). |
| `LITT_MCP_GRANT_MAX_DAYS` | 90 | Absolute life of a connection; after it the person connects again. |
| `LITT_MCP_MFA_MAX_AGE_HOURS` | 168 | How long after the two-step check at connection the actions the web guards with it (sharing) stay enabled; then the person reconnects. |
| `RATE_LIMIT_MCP_GRANT_READ_MAX` / `RATE_LIMIT_MCP_GRANT_READ_WINDOW_SECONDS` | 120 / 60 | Read budget of one connection. |
| `LITT_MCP_HEAVY_PER_USER` / `LITT_MCP_HEAVY_GLOBAL` | 2 / 4 | Heavy jobs started from MCP that may run at once per person and in the whole process (design §9.4; see «Heavy-job cap»). |
| `RATE_LIMIT_MCP_GRANT_WRITE_MAX` / `RATE_LIMIT_MCP_GRANT_WRITE_WINDOW_MINUTES` | 30 / 15 | Budget of one connection for calls that write, run an engine, spend or chat. |
| `LITT_MCP_UNAPPROVED_CLIENTS_MAX` | 10000 | Cap on client rows (registered or metadata-document) that no connection refers to now (nobody approved them, or their last connection expired or was revoked more than 30 days ago and the clean-up removed it). See «Limits on unapproved clients». |
| `RATE_LIMIT_MCP_REGISTER_MAX` / `RATE_LIMIT_MCP_REGISTER_WINDOW_HOURS` | 60 / 1 | Registrations from one address. |
| `RATE_LIMIT_MCP_AUTHORIZE_MAX` / `RATE_LIMIT_MCP_AUTHORIZE_WINDOW_HOURS` | 120 / 1 | `GET /oauth/authorize` requests from one address. The consent page and the token endpoints are not counted. |

Every numeric setting above (and every `RATE_LIMIT_*` setting of the backend) is taken only when written
as a whole number in plain digits, from 1 up (from 0 for `LITT_MCP_RUN_WAIT_MS` and `LITT_MCP_RUN_POLL_MS`),
with at most 15 digits and no leading zero (`10000`, not `10,000`, `10k`, `1e4` or `010`; spaces around
the number are ignored); any other value uses the default and the backend writes one line naming the setting
(never its value) the first time it is read. `LITT_MCP_ACCESS_TTL_SECONDS` has a ceiling of 31 536 000
(one year) and `LITT_MCP_REFRESH_TTL_DAYS` and `LITT_MCP_GRANT_MAX_DAYS` of 36 500: a larger value is the
ceiling, and the same line says so.

The proxy that makes the backend reachable at the MCP host, its DNS name and
its Caddy block are infrastructure and are not part of the backend.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /.well-known/oauth-protected-resource` and `…/mcp` | Protected resource metadata (RFC 9728). |
| `GET /.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414): PKCE `S256` only, public clients (`none`), `client_id_metadata_document_supported`, `authorization_response_iss_parameter_supported`. |
| `POST /oauth/register` | Dynamic client registration (RFC 7591), public clients only. Unused registrations are purged. |
| `GET /oauth/authorize` | Validates client, `redirect_uri`, PKCE and `resource`, stores the request and redirects to the web consent page. Every answer to the client carries `iss` (RFC 9207), errors included. |
| `POST /oauth/token` | `authorization_code` with PKCE, and `refresh_token` with rotation. |
| `POST /oauth/revoke` | RFC 7009. Revoking any token of a connection revokes the connection. |
| `ALL /mcp` | Streamable HTTP MCP endpoint (both 2025-11-25 and 2026-07-28 revisions, stateless). |
| `GET /.well-known/oauth-protected-resource/client-mcp` | Protected resource metadata of the client's resource (C7-6), scopes `litt.client.read`, `litt.client.send`. |
| `ALL /client-mcp` | The client's own MCP endpoint (C7-6): same transport, the client's token and the client's five tools. See «The client's resource». |
| `GET/POST /client/connect/authorizations/:id[/decision]` | What the CLIENT portal's consent page calls, under the client's session (C7-6). |
| `GET /client/connections`, `DELETE /client/connections/:id` | The client's «Apps conectadas»: list and revoke (C7-6). |
| `GET/POST /mcp-connect/authorizations/:id[/decision]` | What the consent page calls, under the person's web session. |
| `GET /mcp-connect/grants`, `DELETE /mcp-connect/grants/:id` | The person's connected apps: list and revoke. Each grant carries `app` (`claude`, `chatgpt` or `null`), derived only from the host of its OAuth `client_id` (exact host `claude.ai`/`anthropic.com` or `openai.com`/`chatgpt.com`, https), never from the self-declared `client_name`; the screen shows a brand logo only for a non-null `app`. |

### Clients

* **Client metadata documents (CIMD).** A `client_id` that is an https URL is
  fetched. The fetch goes through the same guarded egress as MCP connectors
  (public https only, addresses validated at connect time, nothing internal or
  link-local), follows **no** redirect, and is capped at 5 s and 64 KB. The
  document must name the same `client_id`, must not carry a secret and must list
  valid redirect URIs. It is cached for an hour.
* **Dynamic registration.** Redirect URIs must be https, or http on
  `localhost` / `127.0.0.1` / `[::1]`, without fragments.
* **Limits on unapproved clients.** Registration and the first sight of a
  metadata-document client create a client row without any person's consent.
  When the clients that no connection refers to reach
  `LITT_MCP_UNAPPROVED_CLIENTS_MAX`, a request that would create another one is
  refused before anything is fetched or written: registration answers `429`
  `temporarily_unavailable`, and `/oauth/authorize` shows the same error on the
  page. A client that already has a row (approved or not, including the refresh
  of an expired metadata document) keeps working, approving a client takes it
  out of the count, and nothing is deleted by the cap. While the count stays at
  the number no new client can be created: it goes down when a client is
  approved, when the existing clean-up removes unapproved clients idle for
  seven days (it runs at every registration and, at most once a minute per
  process, when a first-seen metadata-document client meets the number; the
  request is refused only if the number is still met afterwards), or when the
  operator raises the
  number. A signed-in person opening the approval screen of a request marks
  its client as in use, which keeps the client, and so its open request, from
  the clean-up. So does a token exchange that succeeds (a code or a refresh
  token that was accepted); a refused one does not, and neither does
  `GET /oauth/authorize` for a client that already has a row, nor the refresh
  of a client's expired metadata document. The refusal is written
  to the server log once per process and kind, without the client or the
  address. The token endpoints never create a client: a first-seen client
  there is unknown (`invalid_client`), with nothing fetched or written. So per
  address and hour, at the defaults, registration writes at most 60
  `client_registered` audit rows and `/oauth/authorize` at most 240 audit rows
  (`cimd_rejected`, or `cimd_fetched` plus `authorization_requested`), and
  those are the only paths that create a client.
* **Redirect matching.** Exact, except a loopback redirect may use any port
  (RFC 8252 §7.3), with host and path still exact.

### Consent

`/oauth/authorize` sends the browser to `/connect/authorize?request=<id>` in the
web app. The person must be signed in (the login page returns to the request)
and, when they have two-step verification enrolled, must have verified it
(`aal2`); the consent records that in the connection (`mcp_grants.mfa_verified_at`, set only when they had a factor and passed it), which is what «Second factor» below reads. The page shows the app, the address it will
return to (with a warning when the app runs on the person's own machine), the
permissions asked and the workspaces the person may choose (Personal, unless
their firm manages the account, and each firm they belong to). One connection
may cover several workspaces.

### Tokens

Opaque 256-bit values; the database holds only SHA-256. An access token lasts an
hour. A refresh token is single use: the response to a refresh carries the new
one, and presenting a used one revokes the whole connection (as does replaying an
authorization code). A token works only at this server's resource, for a live
connection, for an account that is not being deleted; the check reads the
database on every call, so revoking takes effect on the next one.

Signing out everywhere (`POST /auth/logout` with `scope: "global"`) and setting a
new password with the sign-out option (the account-recovery page) also end the
person's connections: `user_profiles.sessions_ended_at` is stamped once the
sessions are revoked (if it cannot be written the sessions still end and the request answers `500`), and a connection made at or before it is refused as
`401 invalid_token` / `invalid_grant` at the token check, the refresh, the code
exchange and the per-call gate, so its access and refresh tokens and any
unredeemed code stop working; the connections are then also revoked in the
records (`revoked_reason` `signed_out_everywhere` or `password_recovery_sign_out`, one `grant_revoked` audit event
each), best effort: the stamp is what ends them. A connection is dated from the arrival of its approval request, so one whose request arrived before the sign-out is ended by it; one approved afterwards works. A sign-out
on one device, or a password change without the sign-out option, does not end them.

`/mcp` without a token answers `401` with
`WWW-Authenticate: Bearer resource_metadata="…", scope="litt.read litt.run litt.write litt.chat"`.

Two properties of the token paths worth knowing:

* **Claim, then validate.** An authorization code and a refresh token are marked
  used *before* the checks that can still refuse them (client, redirect, PKCE,
  expiry). A request that fails those checks has therefore already spent the
  credential. That is deliberate: it makes a replayed credential impossible to
  race, and a spent one is only ever presented again by someone who holds a
  copy, which is what revokes the connection. The cost is that a legitimate
  client that sends a wrong `code_verifier` must start the authorization again.
* **`/oauth/authorize` writes before a session exists.** It stores the pending
  request (short-lived, hash of its id only) before the person has signed in; the
  consent page, under the person's own session, is what turns it into a
  connection. Abandoned requests are purged by the registration housekeeping.

### The gate on every call to `/mcp`

Each request to `/mcp` is judged on the database as it is now, not on what the
connection said when it was approved (`mcp.principal.ts`, `mcp.endpoint.ts`):

| Check | Refusal |
| --- | --- |
| Token is a live access token bound to this resource | `401 invalid_token` |
| Connection not revoked, not past its absolute life (read again) | `401 invalid_token` |
| Account not being deleted | `401 invalid_token` |
| Firm-managed account: `personal` is dropped from the workspaces; if that leaves none | `403 personal_workspace_disabled` |
| Active membership (firm not deleted) in each firm of the grant: workspaces the person left are dropped; if none is left | `403 workspace_not_found` |
| Each firm's authorization epoch read for the call (`McpWorkspace.authorizationEpoch`; queued work carries it) | read failure → sanitized `500`, never an open workspace |
| Training stage: any stage in a firm makes that workspace mode **A**; the principal's `mode` is `A` if any live workspace is | tools that run the client's own AI (`mode: "B"`) answer `mode_not_available` there |
| The tool's scope is in the grant | `403 insufficient_scope` with `WWW-Authenticate … scope="<missing>"`; tools the grant has no scope for are not listed |
| The connection's budget for the tool's lane | `429 rate_limited` with `Retry-After` |

The result is a typed principal `{ userId, grantId, clientId, scopes,
workspaces (live), defaultWorkspace, mode, personalWorkspaceDisabled }`. The
email is **not** part of it yet (email-keyed grants match nothing); tools that
need it will read it confirmed. The request also binds the managed-account
principal that the rest of the backend asks (`bindRequestPrincipal`).

Tools are declared with `defineMcpTool` (`mcp.tools.ts`, listed in
`mcp.catalog.ts`): the scope they need, their lane (`read` or `write`), whether
they take a `workspace`, the mode they run in, and whether the call is audited
`strict`ly. The wrapper then gives every tool the scope re-check, the live
workspace check, the mode rule, the audit and sanitized errors. A tool throws
`McpToolError(code, detail, suggestedAction)` for an expected failure; anything
else reaches the client only as `internal_error`.

**Rate limits.** Per connection, not per IP (all of a vendor's clients share a
few addresses). Two lanes: `read` (120 per minute; also the protocol's own
requests) and `write` (30 per 15 minutes: writes, engine runs, spending, chat).
In-memory, per process, like the API's other limiters. `/mcp` also passes the
generous IP lane in `app.ts`.

**Heavy-job cap** (`mcp.heavy.ts`; design §9.4). The host has 2 CPU and 3.7 GB, so
the risk is not the call rate but several heavy jobs at once. A person may have
**2** heavy jobs started from MCP running, and the process **4**
(`LITT_MCP_HEAVY_PER_USER` / `LITT_MCP_HEAVY_GLOBAL`). The call that would pass
either is refused with `heavy_jobs_busy` (`retryable: true`,
`retry_after_seconds: 30`, a `suggested_action` naming the tools that follow the
running jobs, «Nothing was started»). The check runs in `runTool`
(`mcp.tools.ts`) after the scope, workspace, mode and cost-confirmation checks
and **before** the strict audit row and the handler, so a refused call writes no
`audit_events` row and starts nothing; `mcp_tool_calls` records it as
`rate_limited` / `heavy_jobs_busy`. The code is in `CODE_KINDS` (`rate_limited`
kind, so clients offer Retry) with en-US and es-MX sentences.

Every tool that writes declares whether it is heavy (a catalog test fails for a
new write tool that is neither heavy nor listed as a light write):

| Class | Tools |
| --- | --- |
| `background` (the work outlives the call; the slot stays until it ends) | `run_playbook_review`, `run_tabular_review`, `start_chat`, `send_chat_message`, `start_project_chat`, `send_project_chat_message`, `send_tabular_chat_message`, `run_skill`, `run_quick_action`, `read_scanned_document`, `create_playbook_draft`, `import_playbook` |
| `sync` (the work is the call; the slot is released when the handler settles, whether it succeeds, fails or aborts) | `compare_documents`, `convert_document`, `propose_case_file_split`, `create_split_documents`, `apply_document_batch`, `withdraw_document_batch`, `export_documents` (up to 25 Word files opened in one call) |
| light (no slot) | every read, and `create_matter`, `create_note_document`, `update_note_document`, `edit_document`, `resolve_document_changes`, `withdraw_document_changes`, `set_document_version_label`, `create_folder`, `move_documents`, `rename_document`, `apply_organization`, `undo_last_organization`, `request_document_upload`, `complete_document_upload` (extraction has its own worker, concurrency 3), `submit_playbook_review`, `create_tabular_review` (only sets the grid up), `stop_*` |

A background tool tells the wrapper its job is running with
`call.heavy.hold(probe)`; the probe reads state that already exists: the chat,
project-chat, review-chat or tabular run's `finished` flag, `playbook_runs.status`
(`running`), `document_version_ocr.status` (`processing`). A probe that fails
counts as running until 4 hours (the longest run), so a database blip never
frees capacity by mistake. Acquisition is atomic (count and insert with no
`await` between), so concurrent calls cannot both take the last slot.

**Limits of the mechanism.** (1) It assumes **one backend replica**, as the
design does: the table of slots is in memory like the grant budgets, so two
replicas would each cap on their own. (2) It counts only what MCP started: web
UI work is **not** capped here and does not take or wait for slots (out of scope;
the web has its own guards: one turn per chat, `review_running`, the queue's
concurrency, the worker pools). (3) After a restart the table is empty: a job
the queue resumes is not counted until a new call. (4) The `run_*` tools still
wait up to 45 s for their job, so one call can hold a request for that long.
Memory is not measured by this mechanism; that stays an operations task.

### Audit

`mcp_tool_calls` is insert-only too: one row per call with the tool, connection,
person, client, workspace, mode, outcome (`ok`, `error`, `denied`,
`rate_limited`), error code and latency. It has no column for arguments or
results, so no document text, key or token can reach it; refusals (scope, rate,
workspace, revalidation) are recorded as well. A tool declared `audit: "strict"`
(it writes, spends or takes document text out; `get_matter_brief` does none of
the three and is strict because its row is what the next brief counts from, and `get_matter_timeline` does none
of them and is strict because it reads the record of what other members did in the Papelera) first writes an `audit_events`
row with `surface = 'mcp'` and does not run if that insert fails. The row is
filed under the workspace the call runs in and names a matter, a document or a
conversation only when the person may open it, the connection covers its
workspace and it lies in that workspace (`authoriseAuditRefs`, mcp.auditRefs.ts);
any other reference is left out of the row, which notes only its kind
(`refs_dropped`), never its id. Like
`mcp_oauth_audit` it keeps no foreign key, so the history outlives the account.

`mcp_oauth_audit` is insert-only (the database refuses UPDATE and DELETE). It
records registrations, rejected metadata documents (with the reason), consent
granted and denied, token issue and refresh, reuse detection and revocation. It
never stores a token, code, PKCE value or state. Consent fails closed: with no
way to write the record there is no connection.

## Tools

All tools are declared with `defineMcpTool` in `backend/src/modules/mcp/mcp.tools.<topic>.ts`
and listed in `mcp.catalog.ts`. A connection sees only the tools its scopes allow.
Names are at most 64 characters; reads and writes are separate tools.

| Tool | Scope | Annotations | What it does |
| --- | --- | --- | --- |
| `whoami` | `litt.read` | read-only | Who the connection is, its workspaces and modes. |
| `list_workspaces` | `litt.read` | read-only | The workspaces of the connection with name, the person's role and mode. |
| `find_matters` | `litt.read` | read-only | Lists or searches matters in one workspace (default: the connection's), newest activity first, with `match_score` and `ambiguous` when a query is given. Cursor pagination. |
| `get_matter` | `litt.read` | read-only | One matter: details, role, folders, document count (the matter's index is not counted, as in `list_matter_tree`), `index` (`document_id`, `up_to_date`), participants (display name and role only, no addresses). |
| `get_matter_brief` | `litt.read` | read-only, strict audit | The brief to start working on a matter: the state of each document (100 per page), what changed since the person's previous brief, the file name convention and which tool serves what comes next. No document text. See «The matter's brief». |
| `get_matter_timeline` | `litt.read` | read-only, strict audit | What happened in a matter between two instants, newest first (100 events per page), and what the person themself took out of LiTT in that time. No document text. See «The matter's timeline». |
| `check_documents` | `litt.read` | read-only, strict audit | What is left to fill in, decide or read in a matter's documents (20 per call): markers, bracketed text, dates, pending changes, open comments, tracked changes LiTT did not propose (counted), held drafts, unread text and company names written in more than one way. Fragments of the documents, as untrusted data, with an egress record each. See «What is left in a matter's documents». |
| `list_matter_documents` | `litt.read` | read-only | Documents and sub-folders of one folder level, with current version, status, `has_scan_pages`, `training_held`. Cursor pagination. |
| `search_documents` | `litt.read` | read-only, strict audit | Literal search of 1 to 5 phrases in the stored text of a matter (all of it or some folders), one document or the person's library; located excerpts (version id and character offsets), grouped by phrase. See «Searching document text». |
| `read_document` | `litt.read` | read-only, strict audit | A window of a version's stored text (`offset`, `limit_chars` ≤ 60 000, default 30 000) with `next_offset` and `total_chars`. With `view` (`final`, `original`, `marked`), `from_paragraph` or `to_paragraph`, a Word version by numbered paragraph; see «Reading by paragraph». |
| `list_document_versions` | `litt.read` | read-only | Versions of a document: number, source, size, `training_held`, `label`, `created_by` (the person's name, as on their tracked changes) and `via_app` (the connected application the uploaded file or note arrived through). See «Uploading a new version and labelling versions». |
| `create_matter` | `litt.write` | additive (`destructiveHint: false`), strict audit | Creates an empty matter with `createProject`, the service behind `POST /projects`: `name` (required, ≤ 300), optional `workspace` (default: the connection's), `matter_number` (the web's `cm_number`, ≤ 100), `practice` (≤ 100) and `visibility` (`private` default, or `organization`, firms only). Returns `id`, `name`, `matter_number`, `practice`, `workspace`, `visibility` and `url` to open it. Membership of the firm, Personal closed to managed accounts and who may open a matter to the firm are the web's rules. |
| `create_note_document` | `litt.write` | additive, strict audit | Creates a NEW Markdown document (`.md`, version 1, `source = 'mcp_client'`, with the connection's `client_id` in `via_client_id`) in a matter (its top level, or `folder_id`) from `title` (≤ 120 characters, becomes the file name; a taken name gets ` (2)`…) and `markdown` (≤ 100 000 characters, stored byte for byte). `createNoteDocument` in the documents module: same permission as opening an upload into the matter (edit rights; a viewer gets `forbidden`, anyone who cannot open the matter or whose connection does not cover it gets `not_found`); a pasante's note is sealed like any of their versions. Never changes or deletes a document. Returns `document_id`, `version_id`, `filename`, `matter_id` and `url` (the matter). The matter's index is rewritten after it ([organize-matter.md](organize-matter.md)). |
| `update_note_document` | `litt.write` | additive (`destructiveHint: false`), strict audit | Rewrites a note a connected application created, as a new version: `document_id`, `base_version_id`, `markdown` (the whole text, ≤ 100 000 characters). See «A living note». |
| `get_upload_status` | `litt.read` | read-only | State of an upload; once a file is processed, its `document_id`, and `version_id` when it added a version, with its `version_label` when the upload gave one. When the document had changes LiTT proposed still to decide, also `changes_found` (still pending) and `changes_gone` (closed, not found in the new file). |
| `request_document_upload` | `litt.write` | additive (`destructiveHint: false`), strict audit | Opens the web's upload session for one file and returns a one-time signed `PUT` URL: a new document (`matter_id`, `folder_id?`) or a new version of a document (`document_id` and `base_version_id`, `version_label?`). A new version keeps the document's name: of `filename` only the extension is taken. Over changes LiTT proposed that are still to decide it opens nothing (`changes_still_to_decide`) unless `over_pending_changes` is true: LiTT then looks for each in the new file and closes the ones it does not find there. |
| `complete_document_upload` | `litt.write` | additive, strict audit | After the `PUT`, asks LiTT to seal, verify and process the file, of either kind of upload. Safe to repeat. When an upload of new documents into a matter ends, the matter's index is rewritten ([organize-matter.md](organize-matter.md)). |
| `set_document_version_label` | `litt.write` | additive (`destructiveHint: false`), idempotent, strict audit | Puts or removes (`label: null`) the one-line label of a version. No new version, no file changed. |
| `find_playbooks` | `litt.read` | read-only | Ready playbooks the person can use in one workspace (drafts are left out), with `match_score` and `ambiguous`. Cursor pagination. |
| `get_playbook` | `litt.read` | read-only, strict audit | A playbook's rules (ids and names) and its content, a window at a time, as untrusted data. `origin` is `own`, `firm` or `shared`; for `shared` (another account's playbook shared with the person) `shared_by` is that account's display name, cut to one short line, or null. |
| `run_playbook_review` | `litt.run` | additive, strict audit | **Mode A.** LiTT reviews one document against one ready playbook with the person's own governed AI route (`queuePlaybookReview`, the web's engine). Waits up to ~45 s (`LITT_MCP_RUN_WAIT_MS`), else answers `status: running` + `poll_after_s`. Tracked changes only with `apply_tracked_changes: true` (Word files). |
| `get_playbook_run` | `litt.read` | read-only, strict audit | Status, summary and findings of one of the person's runs, a page at a time; the quote, analysis and suggested wording come as untrusted data. |
| `list_playbook_runs` | `litt.read` | read-only | The person's runs in a workspace (optionally one playbook), without findings. |
| `prepare_playbook_review` | `litt.read` | read-only, strict audit, mode B | **Mode B.** The engine's review instructions with the playbook, the rule ids, a window of the document's text (untrusted, egress recorded) and a signed ticket valid for 2 h. Refused with `mode_not_available` in an apprentice's firm. |
| `submit_playbook_review` | `litt.write` | additive, strict audit, mode B | **Mode B.** Takes the client's findings with the ticket, checks rule ids and looks each quote up in the document text (`quote_verified`), and records a completed run with `model = "client_ai"`. Changes no document. |
| `list_tabular_reviews` | `litt.read` | read-only | Tabular reviews of a workspace or matter with columns, document count, `is_running`. Cursor pagination. |
| `create_tabular_review` | `litt.write` | additive, strict audit | `createTabularReview`, the web's service: title, documents, columns `{name, prompt, format?}`, optional matter. Model: the one named or the person's saved tabular model; with neither, `model_required` (nothing picks one). Fills nothing. |
| `get_tabular_review` | `litt.read` | read-only | Columns, rows (a page), progress, `is_running`, `active_generation`. |
| `read_tabular_cells` | `litt.read` | read-only, strict audit | Cells a page at a time with answer, reasoning, citations and their checks as untrusted data; egress recorded per document. A citation marker names a page only for a file that has pages (PDF, `.doc`, `.ppt`), in cells already stored too. |
| `run_tabular_review` | `litt.run` | additive, strict audit | **Mode A.** `startTabularGeneration` (shared with `POST /tabular-review/:id/generate`) on the review's own model and the person's keys; waits ~45 s, else `running`. A second start answers `review_running`. |
| `get_tabular_run_status` | `litt.read` | read-only | Cells done / failed / pending and whether a run is in progress. |
| `stop_tabular_run` | `litt.run` | additive, strict audit | `stopTabularGeneration`, shared with `POST …/generate/stop`. |
| `start_chat` | `litt.chat` | additive, strict audit | Starts a conversation with LiTT's own assistant (optionally in a matter, else in a workspace) and sends its first message. The model and key are governed BYOK and pinned for the conversation: no fallback, `missing_api_key` refuses the call before anything is created. The conversation is marked as coming from the app (`origin = 'mcp'`). Apprentices pass `attempt`/`confidence` ("Tu turno primero"). Waits ~45 s, else `status: generating`. |
| `send_chat_message` | `litt.chat` | additive, strict audit | A message in an existing conversation, continuing from its stored history on its pinned route; `turn_in_progress` (409) while an answer is being written. Same waiting rule. |
| `get_chat_turn` | `litt.chat` | read-only | Polls an answer: `status` (`generating`, `completed`, `needs_input`, `stopped`, `failed`, `interrupted`), the text a window at a time as untrusted data, citations (quotes as untrusted data) and a count of what the assistant did. `wait: true` waits a short while. |
| `stop_chat_turn` | `litt.chat` | additive, strict audit | Stops an answer being written (same standing as sending); what was written is kept. |
| `list_chats` | `litt.chat` | read-only | The person's conversations in a workspace (the web's list), with `origin` / `origin_label`; filter by matter or origin. |
| `get_chat` | `litt.chat` | read-only | A conversation's details and a page of messages (newest page first, cursor for older), as untrusted data; `active_turn` when an answer is being written. An answer with stored edits carries `edited_documents` (`document_id`, `version_id` after its last edit, `changes` as counted by its edit cards; a subagent's edits included), even when its text is withheld: the same ids `list_document_versions` gives, never text. A document the person cannot open, one outside the connection's workspaces, a held version and anything past 50 documents is only counted in `edited_documents_withheld`. |
| `list_retainer_requests` | `litt.read` | read-only | Donna. The requests of one retainer matter (`listMatterRequests`, the web's service), newest received first: title, type, complexity, status, `assignee_level`, dates, `round_count` (never hours), `version`, and `assignee_user_id` for who can write. With them the firm's open `types`, `can_write`, `can_assign`, `can_add_member` and, only for who can write, `assignees` (suggested level and `capacity` `within`/`near`/null, never a number). Optional `status` (or `open`), cursor pagination (≤ 50 per page), `total`, `url`. |
| `get_retainer_request` | `litt.read` | read-only, strict audit | Donna. One request with its `version`, rounds and Donna's card (`getMatterRequest`, `getTriageCard`): proposals, decisions and, for who decides, up to three suggested people with reasons in words. No confidence, load, capacity, history or usage figure; of the training suggestion only `training_suggestion_in_litt`; no events. Titles, drafts, the client's question and file names are untrusted data. Drafts are withheld (`text_withheld`) when a document the analysis read may not leave; see «A retainer's requests». |
| `create_retainer_request` | `litt.write` | additive, not idempotent, strict audit, `mfa: aal2` | `createMatterRequest`. Where Donna is on she analyses the new request in the background, on a model key. |
| `update_retainer_request` | `litt.write` | strict audit, `mfa: aal2` | `updateMatterRequest`, with the `version` read: title, type, complexity, status, dates, assignee. |
| `decide_triage_item` | `litt.write` | strict audit, `mfa: aal2` | `decideTriageItem`: accept, edit or discard one proposal. Answers the request as it is now (new `version`) with the card. Never assigns. |
| `run_request_triage` | `litt.write` | strict audit, `mfa: aal2`, `background` | `runTriageNow`, the web's «Analizar ahora»: spends a model key and counts against Donna's caps. Waits up to ~45 s, else `pending`. |
| `add_matter_member` | `litt.write` | destructive hint, strict audit, `mfa: aal2` | `addMatterMember`: one member of the firm, by email, to the matter as `editor`. Two steps with a confirmation token. |
| `get_client_profile` | `litt.read` | read-only, strict audit | Donna. The client profile (`getClientProfile`): **only facts a lawyer confirmed and whose source text is unchanged**, each with its citation (document, version, offsets, quote as untrusted data). Pending, rejected and stale facts are only counted (`pending_count`, `stale_count`): the web lists them all, but a proposal is not yet a fact, and the radar and the report use confirmed facts alone. ≤ 100 facts (`truncated`). Quotes of a held pasante version are withheld; the quotes leaving are recorded as `mcp.client_ai_egress`. |
| `get_deadline_radar` | `litt.read` | read-only | Donna. With `matter_id`: the open radar items of that matter (`getMatterRadar`): overdue, within `window_days` (1–90, default 30) or to review. Without it: the person's «Hoy» (`getRadarToday`, the web's `/orgs/:orgId/radar/today`) over every firm workspace of the connection (or one `workspace`), at most 30 days ahead like the web. ≤ 100 items (`truncated`). Citations are pointers (document, version, offsets), not text. |
| `get_retainer_report` | `litt.read` | read-only | Donna. The 30/60/90-day report as the web's JSON preview (`getRetainerReport`, default 90, `locale` es-MX/en-US); lists capped at 50 rows with complete counts. Owner or editor of the matter only (a viewer gets `forbidden`, as the web's 403). Downloads no Word file and marks nothing as sent. |
| `list_skills` | `litt.read` | read-only | The skills the person can use in one workspace (the web's Skills list): title, type (`assistant`/`tabular`), practice, language, role, `url`. Filters `type` and `query`; cursor pagination. |
| `get_skill` | `litt.read` | read-only, strict audit | One skill (`getSkillDetail`, the web's `GET /skills/:id`): its instructions a window at a time as untrusted data (the text leaves LiTT, so the audit is strict), and for a tabular skill its columns; for an assistant skill the files it carries. The same text is also an MCP prompt (`skill:<id>`), a resource (`litt://skills/{id}`) and, for Claude, an MCP skill: see «Prompts and resources» and «The skills the person can use, as MCP skills». |
| `run_skill` | `litt.run` (+ `litt.chat` for an assistant skill, `litt.write` for a tabular one) | additive, strict audit | **Mode A.** An assistant skill opens a conversation of LiTT's assistant with the skill picked on the message (`lastUser.skill`) and the documents attached, through the chat tools' own turn (`runTurn`): the governed BYOK route is pinned, no fallback, "Tu turno primero" for apprentices; returns `chat_id` / `turn_id`, waits ~45 s, else `status: generating` (follow with `get_chat_turn`). A tabular skill creates a review from the skill's columns over `document_ids` (`createTabularReview`, with the `skill_id`) and starts it (`startTabularGeneration`); returns the review and its progress. Needs the skill usable in the workspace it runs in (`canUseSkillInWorkspace`, as the web's pickers). |
| `list_quick_actions` | `litt.read` | read-only | The person's own quick actions (`listQuickActions`, the web's `GET /quick-actions`): name, skill, `enabled`, `expects_document`, surface `app` or `word`; the request text as untrusted data. |
| `run_quick_action` | `litt.run` (+ `litt.chat`) | additive, strict audit | **Mode A.** Runs one of the person's quick actions as `run_skill` does for an assistant skill: the action's own request (plus optional `inputs`) with its skill and an optional `document_id`. An action that is turned off answers `quick_action_disabled`. |
| `compare_documents` | `litt.write` | additive, strict audit | `compareDocuments`, behind `POST /single-documents/:id/compare`: a NEW Word document with the differences as tracked changes (`source = 'compared'`) next to the original. The original is `document_id` (its current version, or `version_id`); the other side is exactly one of `against_document_id` (another document) or `against_version_id` (another version of the same document, which the web route does not offer; the result is named `<name> v2 vs v5 (cambios).docx`, without the numbers when a version has none). A version of another document is `not_found`, a version against itself `compare_not_supported`. Both sides must be downloadable by the person (a pasante's unapproved draft is `training_approval_required`), edit rights where the original lives (`forbidden` for a viewer), both Word files in the same matter (`compare_not_supported` otherwise). The result is read with `read_document` in view `marked`, where a passage the comparison marks as moved reads as `{moved from here: …}` and `{moved to here: …}`; the `final` and `original` views and the stored text leave it out. No model. The matter's index is rewritten after it ([organize-matter.md](organize-matter.md)). |
| `preview_document_conversion` | `litt.read` | read-only | `previewDocumentConversion` (`GET …/convert/preview`): what converting to `markdown`, `docx` or `pdf` would lose (a code and a sentence each), the counts inside a Word file and the new name. Creates nothing. |
| `convert_document` | `litt.write` | additive, strict audit | `convertDocument` (`POST …/convert`): a NEW document in the original's matter and folder (`source = 'converted'`); the original does not change. A retained pasante version is `training_approval_required` (409 on the web). No model. The matter's index is rewritten after it ([organize-matter.md](organize-matter.md)). |
| `get_scan_reading_state` | `litt.read` | read-only | `getScanReadingState` (`GET /single-documents/:id/ocr`): whether a PDF has pages without text, the reading's status (`none`, `processing`, `ready`, `failed`), the **estimated cost in USD**, `key_available`, `can_edit`. Sends nothing. Same access as opening the document. |
| `read_scanned_document` | `litt.write` | additive, strict audit | `requestScanReading` (`POST …/ocr`, 202): queues the background reading of the scanned pages with LandingAI and answers `status: processing`; follow it with `get_scan_reading_state`. **Needs `acknowledge_cost: true`.** Edit rights (`forbidden`), key (`ocr_key_missing`), a PDF with scans (`ocr_not_supported`; there is no size cap on the request: a file LandingAI later refuses ends the reading as `ocr_too_large`), a version held for training (`training_approval_required`). |
| `get_case_file_split_state` | `litt.read` | read-only | `getSplitState` (`GET …/split`): pages, characters, **estimated cost**, unread scanned pages, `too_large`, `key_available`, the document types (names). Computed inside LiTT: nothing is sent to LandingAI. A held pasante version is `training_approval_required`, as on the web. |
| `propose_case_file_split` | `litt.write` | additive, strict audit | `proposeSplit` (`POST …/split`): **sends the document's text to LandingAI** with the person's key and returns the proposed groups `{pages, type, identifier}` (identifier as untrusted data). Stores and creates nothing. **Needs `acknowledge_cost: true`.** `split_needs_scan_reading` while scanned pages are unread; LandingAI's refusals as `ocr_key_invalid` / `ocr_no_credits` / `ocr_unavailable`. One synchronous call (≈9 s for 34 pages, 120 s timeout). |
| `create_split_documents` | `litt.write` | additive, strict audit | `createSplitDocuments` (`POST …/split/create`, 201): one NEW PDF per confirmed group `{pages, name, type}` in the original's folder (`source = 'split'`, version 1); the original does not change; any reading already paid for is copied at no cost. `version_id` must be the one proposed on: otherwise `document_version_conflict`. `split_invalid_groups` for bad pages, names or types. Nothing is sent. The matter's index is rewritten after it ([organize-matter.md](organize-matter.md)). |
| `edit_document` | `litt.write` | additive (`destructiveHint: false`), strict audit | `applyTrackedEditsToDocument` (the engine of the chat's `edit_document`), one NEW version of a Word document; the previous version stays. A call brings at least one item of four lists: `edits` (substitutions `{find, replace, context_before, context_after, reason?, occurrence?, paragraph?}`, ≤ 50, tracked over whole words and figures), `paragraph_edits` (≤ 50: `insert_after` / `insert_before` with `anchor`, `text`, `like?`, or `delete` with `paragraph`; `anchor`, `like` and `paragraph` are text or a paragraph number; tracked, each a pending change with its `reason`; a paragraph holding a pending insertion of the same author is not deleted), `row_edits` (≤ 50: `delete` with `paragraph`, or `insert_after` / `insert_before` with `paragraph` and `cells`; `paragraph` is the number of a paragraph in the row; tracked, each a pending change with its `reason`) and `comment_edits` (≤ 30: `add` with `anchor`, `text`, `audience`, `paragraph?`; `reply` with `comment_id`, `text`, `audience`; `resolve` with `comment_id`). `occurrence` (a number from 1, or `"all"`) picks among several appearances; `paragraph` names one paragraph by number (see «Reading by paragraph»). **All or nothing**: one item that cannot be applied stops the call (`edit_not_applied`, naming every one that failed with its list and position, as `comment_edits[1]`) and nothing is written. `dry_run: true` writes nothing and answers for each item. **Needs `base_version_id`** (the version read): another current version is `document_version_conflict`. A pasante's unapproved version is `training_approval_required`, for a write as for `dry_run`. Edit rights (`forbidden`), a stranger or another firm `not_found`, a person in any training stage (pasante or junior) `training_stage_refused`. No document text in the answer (except the text of `dry_run` (substitutions, paragraphs and rows), as untrusted data). See «Proposing changes» and «Word comments». |
| `list_document_changes` | `litt.read` | read-only, strict audit | The pending changes LiTT recorded for the document (`document_edits`; never the revisions another author left in the Word file): `edit_id`, and the whole deleted and inserted text with the reason of each as one untrusted block, oldest first, at most 50 changes and 40,000 characters of change text (deleted, inserted and reason) per reply, with `can_resolve`. A change larger than that comes alone, cut, with `clipped: true` and `total_chars`. `pending_count` is every pending change of the document, with or without cursor. The cursor names the last change shown (its time and id) and how many were shown, not a position: the next page is the pending changes that follow it, so deciding changes between two pages skips none, and `number` continues across pages. Each change says `withdrawable`: this connection proposed it and the person may still take it back with `withdraw_document_changes`. A change proposed in a batch carries its `batch_id`. `next_cursor` is given only when a pending change is left after the last one shown. A cursor with nothing left after it answers `shown: 0`, `next_cursor: null` and, while changes are still pending, a `next_step` that says how many and to list again without cursor. A cursor of any other shape is `invalid_cursor`. The text that leaves is recorded as egress; a pasante's unapproved version is not listed. |
| `review_document_changes` | `litt.read` | read-only, strict audit | Shows the person the pending changes of a document in a LiTT panel, where they can accept and reject them. `content` carries no document text; the changes, their reasons and the text around them travel in `_meta` for the panel, and are recorded as egress. See «The panel of pending changes». |
| `list_document_comments` | `litt.read` | read-only, strict audit | The Word comments of a version (the current one by default) in document order: id, author, date, commented text, text, `audience` (`internal`, `client` or null), resolved, and replies; with `since_version_id`, which of them are new since that version and counts of what changed; see «Word comments». |
| `get_document_outline` | `litt.read` | read-only, strict audit | The index of a Word version: `paragraph_count`, tables, comments and tracked changes of the file, one line per paragraph with text (number, list number, heading level, in a table, with changes, first 80 characters) and, in the first reply, the text of its headers and footers; see «Reading by paragraph». |
| `resolve_document_changes` | `litt.write` | `destructiveHint: true`, `idempotentHint: true`, strict audit | Accepts or rejects up to 20 pending changes (`edit_ids` or `all: true`) in two steps, asked for in the conversation or from the panel of pending changes. Deciding a paragraph decides only what is its own. A decision can close other changes too, as rejected (those inside a removed paragraph or row and, when rejecting an insertion, those made on its words): the first step lists them in `also_closed` and the answer in `closed_edit_ids`. Accepting a change made on the text of another change still pending answers `decide_first`, with no confirmation. See «Accepting and rejecting changes». |
| `withdraw_document_changes` | `litt.write` | `destructiveHint: false`, `idempotentHint: true`, strict audit | Takes back pending changes this connection proposed with `edit_document` or `apply_document_batch` (`edit_ids`, up to 100, or `all: true`), with no confirmation, as a new version. All or nothing; `base_version_id` is required. See «Withdrawing its own proposals». |
| `prepare_document_batch` | `litt.read` | read-only, strict audit | Simulates the edits of 1 to 20 Word documents of one matter (`edits`, `paragraph_edits`, `row_edits`; no `comment_edits`) and writes nothing: every change per document, as untrusted data, and a `confirm_token` when the whole batch can be confirmed. See «A batch of edits over several documents». |
| `apply_document_batch` | `litt.write` | `destructiveHint: true`, `idempotentHint: true`, strict audit, `sync` | Applies what was prepared to every document or to none, with the same `documents` and the token. See «A batch of edits over several documents». |
| `withdraw_document_batch` | `litt.write` | `destructiveHint: false`, `idempotentHint: true`, strict audit, `sync` | Takes back everything pending that a batch of this connection proposed (`batch_id`), in every document or in none, with no confirmation and while nobody has decided any of it. See «Taking a whole batch back». |
| `list_matter_tree` | `litt.read` | read-only | The matter's folders (id, name, parent, `por_clasificar`) and its documents, 100 per page, with `index` (`document_id`, `up_to_date`); see «Organizing a matter's files». |
| `create_folder` | `litt.write` | additive, strict audit | `createProjectFolder`, the web's rule (`docs.organize`); updates the matter's index. |
| `move_documents` | `litt.write` | `destructiveHint: false`, strict audit | Up to 20 documents to a folder through the web's move; recorded in the ledger. |
| `rename_document` | `litt.write` | `destructiveHint: false`, strict audit | One document's name through the web's rename; recorded in the ledger. |
| `propose_organization` | `litt.read` | read-only | A plan (new folders, moves, renames) by file name or the client's own `operations`, a numbered text and a `confirm_token`. Writes nothing. |
| `apply_organization` | `litt.write` | `destructiveHint: true`, strict audit | Applies the confirmed plan: same operations, the token, an unchanged matter. |
| `undo_last_organization` | `litt.write` | `destructiveHint: true`, strict audit | Reverts the last applied change by its ledger row; an item changed since is left. |
| `export_documents` | `litt.write` | `destructiveHint: false`, `idempotentHint: true`, strict audit, `sync` | Takes the files of 1 to 25 chosen documents out of LiTT into the conversation, with one confirmation and a record per file, in two steps inside the chat. Each file may be given a name. For Word files: `variant` (`original`, `with_reasons`, `clean`) and `audience` (`internal`, `client`, `counterparty`); see «Exporting chosen documents». |
| `share_matter` | `litt.write` | `destructiveHint: true`, strict audit, `mfa: aal2` | Gives (`add`, with a `role`) or takes away (`remove`) one firm member's access to a matter through `grantProjectAccess` / `revokeProjectAccess`, the services behind `POST` and `DELETE /projects/:id/access`. Only owners of the matter; only firm workspaces; the person must be a member of the same firm, otherwise `not_found` (a stranger and an unknown address answer the same). See «Second factor». |
| `share_chat` | `litt.write` | `destructiveHint: true`, strict audit, `mfa: aal2` | The same for a conversation (`grantChatAccess` / `revokeChatAccess`); a conversation of a matter answers `access_inherited` (use `share_matter`). |
| `create_playbook` | `litt.write` | additive (`destructiveHint: false`), strict audit, `mfa: aal2` | `createPlaybook`, the service behind `POST /playbooks`: a playbook with one blank rule, private unless `visibility: organization` (firms only). Returns `id`, `content_hash`, `url`. Firm playbooks are refused to a person in training. |
| `update_playbook` | `litt.write` | `idempotentHint: true`, strict audit, `mfa: aal2` | `updatePlaybookContent` (`PUT /playbooks/:id`): edits name, details, rules and topics as a patch: a rule is matched by id and a field the edit leaves out keeps its value; text that exists is never emptied (`would_empty_rules`); source references are the server's. Needs `base_hash` = the `content_hash` that `get_playbook` returned (else `playbook_changed`, nothing written) and every existing rule and topic with its id (else `would_remove_rules`: Claude never deletes). Does not change readiness or who can open it. |
| `create_playbook_draft` | `litt.write` | additive, strict audit, `mfa: aal2`, `background` | `queuePlaybookDraft`, the service behind `POST /playbooks/drafts` (the questionnaire draft, docs/playbooks.md «Starting a playbook with questions»). Takes `answers` (`q1`…`q10`, each ≤ 4,000 characters, all optional), `name`, `visibility`, `model`, `credential_ref`, `workspace`. **Spends a model key** (see below); creates a **draft** playbook that cannot be used in a review until a person marks it ready in LiTT. Waits up to ~45 s (`LITT_MCP_RUN_WAIT_MS`) and answers `import_id`, `status`, and `playbook_id` + `url` when done; otherwise `running` + `poll_after_s` (the draft shows in LiTT's playbooks). Refused to a person in training in a firm (`training_stage_refused`). |
| `import_playbook` | `litt.write` | additive, strict audit, `mfa: aal2`, `background` | `queuePlaybookImport` with a `documentId`, the service behind `POST /playbooks/import`: LiTT's model writes a **draft** playbook from one Word or PDF document of the person's (always a new playbook, in the document's workspace; replacing one stays in LiTT). The document is read with the download rule (`ensureDocumentAccess`, which refuses what is in the matter's Papelera) before any row is recorded: unreadable, outside the connection, in the Papelera → `not_found`; not .docx/.pdf → `invalid_request`. Spends a model key as `create_playbook_draft` does. Same answer shape. |
| `remove_document` | `litt.write` | `destructiveHint: true`, strict audit | «Removes» ONE document of a matter by moving it to the matter's Papelera (`documents.trash.ts`). Deletes nothing: the row, versions and file stay, hidden from every read until restored. Needs the right to delete the document in LiTT; the matter's index document cannot be removed. |
| `restore_document` | `litt.write` | `destructiveHint: false`, strict audit | Brings it back to the folder it was in (top level if that folder is gone), within 30 days. |
| `list_matter_trash` | `litt.read` | read-only | The matter's Papelera: id, name, when and from where, until when it can be undone. File names are untrusted data. |

**Skills, quick actions, compare and convert** (`mcp.tools.skills.ts`, `mcp.tools.documentOps.ts`; design §4.6, layer 2a). Same permission rules as the web, through the same facades: `skills.service`, `quickActions.service`, `documents.service` (`compareDocuments`, `previewDocumentConversion`, `convertDocument`), `chat.turn` (via the chat tools' `runTurn`) and the tabular tools' `createReviewFor` / `runReviewFor`. `modules/mcp` queries no table. Only the connection's fence is added: a skill, document or matter outside the workspaces the connection covers is `not_found`. Scopes: running is `litt.run`, like the playbook and tabular runs; because a run also does what a chat or a review creation does, an assistant skill also needs `litt.chat` and a tabular one `litt.write`, so `run_skill` never reaches what `start_chat` or `create_tabular_review` could not (`insufficient_scope` as a tool error, nothing created). Compare and convert write a new document: `litt.write`, write lane, strict audit before running. None of the eight has a mode B, so apprentices may use them: the runs go through "Tu turno primero" (`attempt`, `confidence`) and the sealed-draft rules like any chat. None sits on a route with `requireMfaIfEnrolled` (checked in the catalog test), so no tool of this slice is withheld for MFA. OCR and split are layer 2b, below.

**Scanned pages and case-file split** (`mcp.tools.scans.ts`; design §4.6, layer 2b). Neither has a mode (no model is involved), so apprentices may use all five: the web has no rule of its own for them beyond the training hold, and the tools mirror it (a pasante's unapproved version is `training_approval_required` for the split state, read, propose and create tools alike, to the owner too (`get_scan_reading_state` is not held, as `GET …/ocr` is not on the web); a released one is open to them with edit rights). Same facades as the web (`documents.service`: `getScanReadingState`, `requestScanReading`, `getSplitState`, `proposeSplit`, `createSplitDocuments`) and the same key (`resolveScanKey`: the firm's, then the person's own where the firm allows it; there is no platform key). **Cost confirmation (design §6.4 rule 3).** `read_scanned_document` and `propose_case_file_split` send pages or text to LandingAI and spend the person's credits, so they refuse unless the call says `acknowledge_cost: true`: `cost_not_acknowledged` is answered from `resolveWorkspace`, before the strict audit row, the key lookup, the queue or LandingAI are touched, so nothing is recorded as an action and nothing is sent. The client's AI is told (tool description and error) to say `true` only after showing the person the `estimated_cost_usd` of the matching `get_*_state` and having their go-ahead. It may also pass that `estimated_cost_usd`: if the current estimate is higher by more than half a cent, the call is refused as `cost_changed` and nothing is sent. It is optional on purpose: a client that omits it still has to say `acknowledge_cost: true`, and the check only protects those that pass it; making it mandatory is left to the owner as a product decision. Scope: all three that act are `litt.write` (write lane, strict audit before running), like `compare_documents` and `convert_document`: reading a scan merges text into the document, the split creates documents, and the proposal is the step of that flow that spends; `litt.run` is left for LiTT's own engines (playbook, tabular and chat runs); a `litt.write`-only connection can therefore start spending on the firm's LandingAI key, and `acknowledge_cost` is the control for that, not the scope. The two state tools are `litt.read` (counts, a status and the names of the person's own document types; no document text leaves). Long work: the reading is a durable job (`document_version_ocr.status`), polled with `get_scan_reading_state`; the split is one synchronous call. `read_scanned_document` (background) and `propose_case_file_split` / `create_split_documents` (sync) take a heavy-job slot (see «Heavy-job cap»); besides it, the job's `dedupeKey` (one live reading per version) and the isolated parser's own busy answer (`ocr_unavailable`, "try again") bound the work. None of the five sits on a route with `requireMfaIfEnrolled` (checked in the catalog test).

**Donna tools** (`mcp.tools.donna.ts`). `matter_id` is the id `find_matters` returns; the matter row's id the facades also need comes from the project detail the web page reads. Same rules as the web routes: project access (private matters closed to non-members), an **active matter membership** (an organization owner or admin without one gets `not_found`), a matter outside the connection's workspaces is `not_found`, a viewer reads requests, profile and radar, and only an owner or editor reads the report (`forbidden`). A public or non-retainer matter answers `matter_not_retainer` (the web answers an empty `retainer: false`, or 404 for the report). Apprentices (pasantes) may call them: they are read tools and need no mode B; quotes of their held versions are withheld. Results carry LiTT `url`s, cap their lists and mark titles and labels as data.

**A retainer's requests** (`get_retainer_request` in `mcp.tools.donna.ts`; the five that write in `mcp.tools.requests.ts`). No tool queries a table and no rule is decided here: the services of `modules/requests` say who may do what, and a refusal keeps their code, with the next step in `suggested_action` (`assign_trainee`, `triage_trainee`, `request_version_conflict`, `assignee_not_eligible`, `request_type_not_available`, `triage_item_decided`, `triage_item_obsolete`, `triage_drafts_withheld`, `already_member`, `cannot_add_self`, `add_member_forbidden`, `donna_disabled`, `donna_daily_cap`, `donna_monthly_cap`, `triage_in_progress`, …). A file of its own holds the writes, because every tool of a file that may call a guarded service must declare `aal2`.

* **What the card leaves out.** One function builds it for `get_retainer_request`, `decide_triage_item` and `run_request_triage`. No confidence (only `low_confidence`), no count behind «has closed requests of this type in this matter», no usage figures, no events, and of the training route (a pupil's stage and mentor) only `training_suggestion_in_litt: true`.
* **Drafts.** Strategy, questions and documents to draft are written from the documents the analysis read (`read_version_ids`). They, and the lawyer's edits of them, are withheld (`text_withheld`) when the card itself holds them back (`drafts_withheld`: the person cannot open one of those documents now, the Papelera included, or a version is gone; AGENTS rule 2) or when one of those versions is a trainee's draft a mentor has not approved. Type, complexity, urgency and candidate still go.
* **Saved, not read back.** If a decision or an analysis is stored and reading it back fails, `decide_triage_item` and `run_request_triage` answer `saved: true` and ask to read it with `get_retainer_request`, not an error.
* **Assignee ids.** A reader who cannot assign gets `assigned` and `assignee_level`, not the user id.
* **Adding a person** takes an email, never a list: the firm's members are not listed to the application. Somebody outside the firm and somebody who does not exist answer the same `not_found`, and a caller the service would refuse is refused before the address is looked up. Without `confirm` nothing is written: the answer says who would be added, that they will see the whole matter, and gives a signed token (10 minutes; person, connection, workspace, matter, request and the person added; `mcp.tickets.ts`). With it, `addMatterMember` writes and `mcp.matter_access_granted` is recorded.
* **Long analysis.** `run_request_triage` waits `LITT_MCP_RUN_WAIT_MS`, else answers `pending: true`; the run goes on, holds its heavy-job slot until it ends and reports its own failure. A run that ends just as the wait runs out is answered, its failure included. A client that declares Tasks gets a task followed by `get_retainer_request`.
* **Key.** `run_request_triage`, and the analysis `create_retainer_request` starts, use the route of the web's own run (`resolveExtractionRoute`): the person's own key where the firm allows personal keys, else the firm's, never the deployment's; the classification uses the platform's Jev key ([request-triage.md](request-triage.md)). Class `triage-route` in the key classes table.

**What the assistant may do in a turn a connection starts.** `litt.chat` lets an application talk to LiTT's assistant; it does not hand the assistant more than the connection holds. Every turn started or continued from a connection (`start_chat`, `send_chat_message`, `start_project_chat`, `send_project_chat_message`, `send_tabular_chat_message`, and the conversations `run_skill` and `run_quick_action` open) carries the connection's capabilities into the engine, and the assistant's tools are decided there, once, for the turn and for the subagents it spawns: it can always read and search the person's documents, write documents and versions (`edit_document`, `replicate_document`, `generate_docx`, `generate_excel`, `generate_ppt`) only with `litt.write`, run a playbook review (`run_playbook`) only with `litt.run` and `litt.write`, and never use the person's connected third-party services (remote MCP servers, Google tools): no scope names them. A tool the connection may not use is not offered to the model and is refused if the model names it anyway ("Tool is not available"); nothing is written or called. Each tool declares what it does in `toolCapabilities.ts`, and a tool nobody declared is refused for these turns by default. A turn started in LiTT's web app or the Word add-in is not narrowed. The assistant does not ask the person questions (`ask_inputs`) in these turns, so a turn a connection starts never ends as `needs_input`; `needs_input` is the state of a turn the person started in the web app, which the application may still poll, and it is answered there. A turn a connection starts never feeds the person's or the matter's lasting memory, however it ends. At the start of each round of tool calls, before anything of the round starts (a subagent the model announces while it is still writing waits for the round, so none starts before the connection was asked), and again before each server tool and each firm-criteria call (the web search and read and client tools of a round are covered by the question at the start of the round), the engine asks the question the endpoint asks of every request (is the connection still live, not past its expiry and not made before the person's last sign-out everywhere); once the answer is no, or cannot be found, the call does not run and the turn ends as a stopped turn, keeping what it already wrote.

**Chat tools need `litt.chat`, reads included.** `list_chats`, `get_chat` and `get_chat_turn` also require `litt.chat`, not `litt.read`: a read-only connection must not expose chat history. A chat's `origin_label` (the app's registered name, free text) is returned as untrusted data like titles; `origin_grant_id` is never returned.

**Same permissions as the web.** A tool calls the service functions the web
routes call (`getProjectsOverview`, `getProjectDetail`, `getProjectDirectoryLevel`,
`getDocument`, `listVersions`, `readStoredDocumentText`, `findDocumentText`,
`openUploadSession`, ...), with the person's id and confirmed address, so project
roles, private-matter membership, training locks and managed accounts are decided
by the same code; `modules/mcp` never queries a table (a test enforces it). The
connection adds one fence: a matter or document outside the workspaces the
connection covers (and the person can open right now) does not exist for it. Every
refusal reads as `not_found`, except a viewer asking to upload (`forbidden`, as the
web's 403). `backend/src/__tests__/integration/mcp.tools.routes.test.ts` runs a
matrix (owner, editor, viewer, admin outside a private matter, apprentice, other
firm, a person whose connection does not cover the firm) over a public and a
private matter and compares every tool with its web route.

The fence also applies to what a result is built from. A tabular review made
through `create_tabular_review` holds only documents of its own workspace, and a
document outside the workspaces the connection covers answers `not_found` (a
covered document of another workspace, `document_workspace_mismatch`). When a
review built in the web holds files of a workspace the connection does not
cover, or a single-document row whose document no longer exists,
`get_tabular_review`,
`read_tabular_cells`, `get_tabular_run_status` and the review's other tools leave
those rows out. `get_playbook_run` and `list_playbook_runs` do not name a run's
document (id, file name, edit version, error text, finding counts) when it lies
outside the connection's workspaces or is gone; the run answers
`document_withheld: true`.

A conversation's answers are text derived from the documents the assistant read,
found, cited, edited, created or copied, and from those of every earlier message
of the same conversation, because a later answer can repeat an earlier one. An
answer, its citations and the names of its documents leave through a connection
only if all of those documents lie inside the workspaces it covers; otherwise
the turn (or the message in a transcript) comes back with
`code: content_outside_connection` and `withheld_outside_connection: true`, and
no text, citation or file name. An answer whose documents cannot be identified is
withheld too, with its own reason: `code: content_source_unknown` and
`withheld_source_unknown: true` (so is a turn whose stored message cannot be
found). `content_outside_connection` is for a named document that the
connection does not cover. This applies to `start_chat`, `send_chat_message`,
`get_chat_turn`, `get_chat`, the project chat tools, `run_skill` and
`run_quick_action`. What the person typed is not withheld. The documents a
search returned are recorded with the answer, so a search counts like a read. A
read that names no document cannot be placed and is unknown; so is a search
stored before its documents were recorded (unless it found nothing or failed):
the answer that holds one, and every later answer of that conversation, is
withheld. A skill's own file is a document of its skill, judged where the
skill lives; a read of one stored before its document was recorded names no
document and is withheld the same way. When the connection itself lets an answer
out but the person can no longer read it, the reason is its own:
`code: content_no_access` (`withheld_no_access: true`) when they lost access to
a document that still exists, and `code: content_source_unknown`
(`withheld_source_unknown: true`) when the documents it was built from can no
longer be identified or no longer exist. The conversations a connection reads are
the assistant's own; the live document of the Word pane is never stored in them.

A conversation's title is written from what the person typed (or renamed it
to) and the names of the files attached to their messages; it never carries an
answer or a document's text. `list_chats` and `get_chat` therefore return it
only when every file attached to a person's message in that conversation (in a
shared conversation, any participant's) may leave: inside the connection's workspaces, not an unapproved trainee draft,
and naming a document (an attachment with no document is withheld too).
Otherwise it is `null`. Only those attachments are read, in batches of
conversations and without any message text, so the cost of a page of
`list_chats` does not grow with the length of the conversations. What an answer
drew on does not hold the title.

Every decision about an answer reads the conversation completely (past the
database's row limit) and an error while reading is an error for the caller,
never a release. A turn is reported from its stored message and judged with that
message's own sources; a message the complete read does not find is withheld as
unknown provenance.

A tabular review's conversation is answered from every row the person can read,
not from what the connection covers. So a review that holds any document outside
the connection's workspaces, or a single-document row whose document is gone, is
not chatted with
through that connection: `send_tabular_chat_message` and `list_tabular_chats`
answer `content_outside_connection` before anything starts, and
`get_tabular_chat_turn` withholds the stored answer. The hold below is judged on
all the documents of the review, not on the rows the connection covers. A stored
answer is judged by both what the review holds now and what the answer itself was
built from: the thread records the documents behind each message, cumulative over
the thread, so removing a row or replacing a draft afterwards does not release an
answer written over it, and an answer whose sources are unknown is withheld.

**Text from documents is data.** `read_document`, the excerpts of
`search_documents` and the fragments of `check_documents` are wrapped in `<<<LITT_UNTRUSTED_DOCUMENT_TEXT token>>> … <<<END_… token>>>`
with a random token per call and a fixed notice that the text is not instructions.
A pasante's draft that a mentor has not approved is not returned
(`training_approval_required`, withheld from search results; `check_documents` says only that it is held). What is built
from it is withheld too, within the limits stated below: the findings of a
playbook run, the cells of a tabular review and the answers of a conversation
come back as `withheld_until_approved: true` (a turn also carries
`code: training_approval_required`) until the mentor approves it. For a
conversation that covers every document its answer drew on, including those it
only searched in, edited, created or copied, and those of earlier messages of the
conversation.

A review's cell records when it was made but not the version it was made from. It
can be made again later (keeping that date) from whichever version is current
then, and a replaced version can become current again when the later one is
deleted. So no version is inferred: a cell is withheld when any version of its
document that was not deleted before the cell's date (not deleted, or deleted at
or after it; versions made later included) is an unapproved draft. A stored
answer of a review's conversation is composed from the cells as they were when
it was written, which may since have been replaced, so no date is knowable: it
is withheld when any version its documents have ever had, deleted or not, is an
unapproved draft (besides what the review holds now and the workspaces the
connection covers). A cell with no date, a document with no versions or no row,
an unreadable date and a failed read are withheld.

What this costs a firm: while a trainee's unapproved draft remains in a
document's history, the cells of that document (those made before the draft
existed included, unless the draft was deleted before the cell was made) and the
answers of review conversations about that document do not leave through a
connection.
They come back when a mentor approves that draft. A draft that is not the
current version can still be approved: the approval accepts any version of the
document that is not deleted, and the version list offers it to a lawyer of the
matter or the trainee's mentor. A deleted draft cannot be approved. For cells,
deleting the draft and then removing and adding the document again to the review
makes its cells anew, dated after the deletion, and they leave. A review
conversation's answers about the document stay withheld after the draft is
deleted (deleted versions count), the new ones too; approve the draft before
deleting it.

Limits of the hold on cells and review answers. A cell and a review answer do
not record the documents, versions or bytes they were made from, so two cases
are judged by what exists now rather than by what the text was made from: a
cell of a row that groups several documents is judged by the documents the row
holds now, and a version whose content was changed in place is judged by its
current content and approval. Recording what each cell and answer was made from
is the planned change that makes the hold exact and removes the cost above.

`get_playbook_run` and `list_playbook_runs` label a run over text the person
pasted (no document and no name) `document_source: "pasted_text"`; a run that
lost its document but kept a name is still `document_withheld: true`. Both
review tools (`run_playbook_review`, `prepare_playbook_review`) need a stored
document, so a connection never starts a run over pasted text; such a run is one
the person made in the web, and it never carried findings or a summary here.
Offsets count Unicode characters, the unit of the database's search offsets, so a
passage is cited as `version_id` + `start_char`/`end_char`.

**Size.** Listings page by cursor (≤ 50 rows; opaque `next_cursor`). No result may
exceed 100 000 characters (`result_too_large` otherwise), under Claude Code's
25 000-token ceiling. The whole reply counts: the text of `content` plus `structuredContent`
and `_meta` as serialized. The files of `export_documents` have their own limit in bytes.

**Which key work started by a connected app runs on.** When an app asks LiTT to run
model work (`start_chat`, `start_project_chat`, `send_tabular_chat_message` for a new
thread, `run_skill`, `run_quick_action`, `run_playbook_review`) and names no
`credential_ref`, LiTT chooses one in `mcp.defaultKey.ts`, from the keys the web's key
selector lists for that person, model and workspace (`listChatCredentialOptions`, so
membership, the firm's personal-keys setting, managed accounts and key versions decide
what is usable at all). In a firm's workspace or a firm's matter the firm's key runs
the work; if the firm has none for that provider, the person's own key (listed only
where the firm allows personal keys); then the deployment's. In the personal workspace:
the person's own key, then the deployment's. Donna's analysis of a request is not one of these tools: it takes the route of the web's own run (the person's own key where the firm allows it, else the firm's, never the deployment's; see «A retainer's requests»). The reference is handed to the service
exactly as a named one would be, so every check on it still runs (a firm's key runs
only that firm's content, the model rule, one route per conversation). With no usable
key nothing is chosen and the call is refused as before. A `credential_ref` the app
names always wins, and a conversation that already exists keeps its own key. The
organization asked about is the one the work belongs to (the matter's, the review's,
otherwise the call's workspace). `run_playbook_review` asks about the playbook's
organization only when the document's workspace is that organization (a firm's playbook
on that firm's document runs on the firm's key); a playbook on a document of another
workspace names no reference, and the document's firm decides which keys may run it: the
person's own key only where that firm allows personal keys, otherwise the deployment's. A
document an app attaches to a conversation or a run must belong to the workspace of the
call, otherwise the call is refused. `run_tabular_review` and the tabular
skill take no reference: generation uses the web's key bag, which already prefers the
firm's key. Scanned-page reading and the case-file split use the saved LandingAI key
(the firm's first). The web screens' own preselection is unchanged.

**Playbooks and tabular: who runs the work.** *Mode A* (`run_*`) is LiTT's engine
with the person's governed BYOK route: the model is the one named or the person's
default, the route is pinned when the run is recorded, and a missing key or default
refuses the call (`byok_not_configured`, `missing_api_key`; the answer says LiTT does
not switch models). Apprentices (Formación) may use mode A only: `prepare_playbook_review` and
`submit_playbook_review` answer `mode_not_available` in their firm. *Mode B*
(`prepare_*` + `submit_*`) lets the client's AI reason: the document text and the
playbook leave LiTT as untrusted data with an egress record, and what comes back is
validated with the engine's own rules (`normalizeFindings`: rule ids must exist,
quotes must be found in the text; a quote that is not found is dropped and reported as
`quote_verified: false`). A ticket is an HMAC-signed claim (user, connection,
workspace, playbook hash, document version and its content hash) derived from
`DOWNLOAD_SIGNING_SECRET`; `submit_*` re-checks every permission as a new request, and a
changed playbook (`playbook_changed`) refuses it. A document is refused with
`document_changed` only when the prepared version's `content_sha256` changed; a newer
version does not refuse it, and the findings are checked against the ticket's version
(the run does not store which version it reviewed). A saved run also writes the same
`playbook.run` audit row the engine's own reviews write, with `executor` `client_ai`
and counts per status, never text.
Long work is start + poll: `run_*` waits `LITT_MCP_RUN_WAIT_MS` (default 45 000),
then answers `running`; `get_playbook_run` / `get_tabular_run_status` follow it.
Findings and cells are paged by cursor with a text budget per page.

**Shared services.** `startTabularGeneration` / `runTabularGeneration` /
`stopTabularGeneration` (`modules/tabular/tabular.generation.ts`) were extracted
from the generate route, which now calls them for the synchronous path (the async
queue path keeps its handler); `getPlaybookRun`, `preparePlaybookClientReview` and
`savePlaybookClientReview` are new playbook services; `PlaybookReviewRequest.applyEdits`
(default true, the web's behaviour) lets a caller review without tracked changes.

**A living note.** To keep one note up to date (the state of a matter, say) the application calls
`update_note_document` instead of creating another note. `updateNoteDocument` (documents module) saves the text as a
new version (`source = 'mcp_client'`, `via_client_id`) through the writer of the web's Markdown editor, so edit rights,
the current `base_version_id`, the size and the storage limit are asked the same way; the title, folder and file name
do not change and the earlier text stays in the history. Only a note a connected application created in a matter can be
rewritten: the FIRST version of the document (deleted versions included) is `mcp_client` and names an application.
Anything else (an uploaded file, the matter's index, the draft a firm's client sent) is `not_a_connected_app_note`,
asked after access, so a person who cannot open the document gets `not_found`. Notes created before this tool existed
do not carry the application and cannot be rewritten. A base that is no longer current is
`document_version_conflict` and nothing is written. Returns `document_id`, `version_id`, `version_number`,
`previous_version_id`, `matter_id` and `url` (the matter).

**Uploads.** An MCP call cannot carry file bytes. `request_document_upload` runs the
web's own manifest validation (types, size by type: PDF 200 MB, Word, Excel, PowerPoint and Markdown 50 MB, pictures
20 MB, recordings 25 MB; destination authorization) and returns
the signed storage URL; the client sends the file with `PUT` (from its code
sandbox, or the person's browser), then `complete_document_upload`; the upload
worker creates the document or the version through the documents module. Claude needs «code
execution» enabled and the LiTT domain allowed in its capabilities (not yet tried
with a real Claude). No base64 upload yet.

**Audit.** Each call writes `mcp_tool_calls` (no arguments, no content). Tools that
take document text out (`read_document`, `get_document_outline`, `search_documents`, `check_documents`) or add content (the
upload tools, `set_document_version_label`, `create_matter`, `create_note_document`, `update_note_document`) also write `audit_events` (`surface = 'mcp'`, with the matter or
document id the call was authorised to act on, never a name or text) before running; so do `get_matter_brief` and
`get_matter_timeline`, with the matter. `create_matter` writes a second row,
`mcp.create_matter.created`, with the new matter's id (best effort: the matter already exists). Document text additionally
writes `mcp.client_ai_egress` (document, version, characters, client) before it is
returned; if that cannot be written the text is not returned.

**Chat with the assistant (always mode A).** The reply is LiTT's assistant's, not the
client's own reasoning. A tool starts the web's own turn (`startChatTurn` / `runChatTurn`
in `modules/chat/chat.turn.ts`), so access, the pinned BYOK route, the citation checks,
memory, training rules and audit are the web's. Nobody holds a socket: the turn runs on its
server-owned run, writes its frames to an MCP sink (`mcp.chatSink.ts`, which only keeps the
reason of an error that was not saved) and saves the answer to the conversation; the tools
read the stored message. The answer and the quotes it cites are returned as untrusted data
and recorded as `mcp.chat_egress` (chat, message, characters) before they go out.
Conversations live in the person's history like any other; the web list shows "Desde <app>"
from `chats.origin` / `origin_label` (migration `20261117_10_litt_chat_origin.sql`).

Every message a connected app writes into a conversation, a new one or one that already exists,
carries a mark of its own (`origin = 'mcp'`, `origin_grant_id`, `origin_label` on `chat_messages`
and on `tabular_review_chat_messages`, the threads of a table review; migration
`20261128_02_litt_message_origin.sql`). The mark is set only by the tools that write the message,
never from a request body, and it stays after the connection is removed. The person sees one line
of plain text under the message, "Desde <app>" ("From <app>"), or "Desde una app conectada" when
the name is not known; the conversation reads and the downloads never return the id of the
connection a conversation or a message came from (a person's own connections list,
`GET /mcp-connect/grants`, and their own activity record name their own connections). The firm's audit
record of connected-app calls is the exception, by decision of the owner (2026-11-28): it keeps the
connection's id (`detail.grant_id` of the `mcp.*` events in `audit_events`), in the firm's audit view and
in the audit trail of a person's own account download, as the firm's record of which connection acted. The firm's
event log does not show the detail of events about private content to an administrator who cannot open that
content, so the id kept there is not shown to that administrator. The assistant
reads the message after one fixed line saying it was sent through an app the person connected, on
their behalf, and not typed by them in LiTT, with the text inside an `<app-message nonce>` fence of
its own: it treats it as the person's request, subject to the system rules (the same limits as a
skill's instructions; documents and fetched text stay data), and the text cannot open or close
the fence. The line never names the app. The mark is information: it changes no permission and asks
for no confirmation. If the mark cannot be read, the turn fails rather than presenting an app's
text as the person's own. A message of the history carries the mark when its text equals the stored
text of a message an app wrote in that conversation (no position is involved; a message the person
typed with exactly that text carries it too, and a message whose text changed after it was stored
does not). Messages written before the migration are not marked (they cannot be told apart). A
restart of the backend turns a running answer into `interrupted`.

**Sessions.** `GET /mcp-connect/grants/:id/activity` (the «Aplicaciones conectadas» tab)
lists a connection's recent calls (tool, time, workspace, outcome: `mcp_tool_calls` holds
nothing else) and the conversations it started that the person can still open, with links.

**Server identity.** The `initialize` result carries `serverInfo` `{ name: "litt", title: "LiTT",
websiteUrl: <LITT_MCP_PUBLIC_URL>, icons }` so Claude shows the LiTT mark instead of a letter tile
(Claude's «Declare an app icon» guideline). `icons` holds one inline `data:image/png;base64,…`
128×128 (about 150 bytes; Claude never fetches icon URLs, and requires PNG/JPEG under 10 KB):
LiTT's small-size mark, the 16 px variant (`#u16`, the one the SVG shows below 32 px) of `frontend/src/app/icon.svg`. It lives in
`backend/src/modules/mcp/mcp.icon.ts` (a module, so the build needs no extra file; how to regenerate
it is in the file's header; `assets/litt-icon-128.png` is the same image). No other mechanism is used.

### The panel of pending changes (`mcp.panel.ts`, `mcp.panel.changes.view.ts`)

`review_document_changes` is for the person to **see and decide** the pending changes of a document inside their
application, with **MCP Apps** (extension `io.modelcontextprotocol/ui`). `list_document_changes` stays
the way the client's AI reads them. The panel accepts and rejects with `resolve_document_changes` and has no rule
of its own about a decision: see «Deciding in the panel» below.

* **Input and access** are those of `list_document_changes`: `{ document_id, cursor? }`, the same cursor,
  reading the document, a strict audit row, and a pasante's unapproved version is not shown. Both tools
  take their page from one function: which changes go, in what order, how many characters of change text,
  and the cursor that follows. For the panel the text around each change counts in that budget too, so a
  page of one tool need not hold the same changes as a page of the other.
* **`content` has no document text**: `document_id`, `version_id`, `version_number`, `filename`,
  `can_resolve`, `pending_count`, `shown`, `next_cursor` and a `next_step` (the person sees the changes in
  the panel; where there is no panel, `list_document_changes`; `resolve_document_changes` to decide, only
  when `can_resolve`). No change ids, reasons or context. There is no `structuredContent`.
* **`_meta["litt/changes"]`** is what the panel draws: the untrusted-data `notice`; `locale` (the person's
  language in LiTT, `es-MX` or `en-US`); `document`; `can_resolve`; `pending_count`; `first_number`;
  `changes` (`number`, `edit_id`, `deleted_text`, `inserted_text`, `reason`, `context_before`,
  `context_after`, `withdrawable`, and `batch_id`, `clipped`, `total_chars` where they apply); and
  `next_cursor`.
* **The text around a change** (`context_before`, `context_after`) is that of the paragraph where the
  change's marks are in the current file, read with every pending change applied (what others insert shows,
  what others delete does not), at most 160 characters a side, cut at the end away from the change with `…`.
  A tab or a line break inside the paragraph is kept; the panel paints a tab as a space.
  It is read in the isolated process from one download of the file, for this tool only. A change goes
  without it when its marks are not all in one paragraph or none is left in the file, and when it inserts or
  deletes a whole paragraph or a whole table row (its mark is on the paragraph or the row, not on words);
  every change does when the file cannot be read or its body is past the editable size. The call does not fail. The context
  recorded with a change (`document_edits.context_before`, `context_after`: the words the proposal gave to
  place it) is never sent by this tool.
* **`can_resolve`** is false for a person who may not edit the document, for a file that is not Word and
  in a workspace where the person is in a training stage.
* **Egress** is recorded before the reply, as for the list: every character of deleted and inserted text,
  reason and context that leaves. With nothing to show, nothing is recorded. A page that would outgrow the
  reply limit once serialized is made smaller before it is recorded.
* **The view** is the resource `ui://litt/document-changes.html` (`text/html;profile=mcp-app`,
  `_meta.ui.prefersBorder`): one self-contained HTML document with no network and no dependency, which
  speaks MCP Apps over `postMessage`. It draws each change in its line with its reason, in the person's
  language, light or dark, from 320 px. It asks for the next page itself, with the same tool, where the
  application declares `serverTools`; otherwise it says to ask the application. A folded diagnostics line
  says what the application is, what it declares and which channels reached the panel, with no document
  text. Every text it receives is written as text, never as markup.
* **The tool** carries `_meta.ui.resourceUri` (and the older flat `ui/resourceUri`, as the official helper
  writes both). The resource is listed on the first page of `resources/list` and read by `resources/read`
  with no tool behind it: it is the same fixed text for everyone. It needs the same token, Terms and read
  budget as any request.
* **Which clients show it** is not established until it has been tried with them.

#### Deciding in the panel

The panel calls `resolve_document_changes` through the application (`tools/call`) with its two steps, and draws what
the server answers. The confirmation token is that tool's, unchanged: it lives only in the view's memory while the
decision lasts, is never drawn (the diagnostics line included) or stored, and is dropped when the person cancels,
when the decision ends and when the list is loaded again.

* **Who has buttons.** Only where `can_resolve` is true **and** the application declares `serverTools`. Without the
  first the panel says the person may see the changes but not decide them here; without the second, that they ask
  their application.
* **Only what is shown whole is decided.** A `clipped` change has no buttons and is left out of a decision of
  several: its card says it shows and is decided whole in LiTT.
* **One change** (the last row of its card, «Aceptar» and «Rechazar»). The click sends step 1 with that `edit_id`.
  When the answer names no `also_closed`, the panel sends step 2 at once: the click was the person's decision about
  a change in front of them. When it does, step 2 waits: the card says which other changes would close, by their
  card numbers, marks them, and offers «Confirmar» and «Cancelar».
* **Several** (above the list). What one click would decide: the loaded changes shown whole, in order, **at most 20**;
  offered from two. Always two clicks: the first sends step 1 with those `edit_ids`, then the panel says how many and
  which, what would close too, and offers «Confirmar» and «Cancelar».
* **Everything that would close is in sight.** When `also_closed` names a change that is not loaded, or is clipped,
  there is no «Confirmar»: the panel says so and offers to load more, or to decide it in LiTT.
* **One decision at a time.** While one is on its way every decision button is disabled, the card or row that asked
  says so, and a double click sends one call. A confirmation that is open is answered («Confirmar» or «Cancelar»)
  before another decision is asked for: until then the decision buttons of every card and of the row of several are
  disabled.
* **After deciding, the server says what is pending.** After a successful step 2 the panel asks for the first page
  again (`review_document_changes` without cursor) and says in one line (`role="status"`, which takes the focus) how
  many were accepted or rejected, how many more closed and the new version. When that page cannot be loaded, no card
  is left on screen and it offers to try again.
* **Refusals, by code**, in the panel's own words (never the server's message):

  | Code | What the panel does |
  | --- | --- |
  | `decide_first` | The change stays pending with its buttons; the panel names, by card number, what goes first (`edit_ids`), and offers to load more when one is not loaded. |
  | `document_version_conflict`, `changes_changed`, `no_pending_changes`, `not_found`, `no_version`, `confirmation_invalid` | Loads the list again and says it changed. |
  | `confirmation_expired` | Says so; the person chooses again. |
  | `forbidden`, `insufficient_scope`, `training_stage_refused`, `training_approval_required`, `not_a_word_document`, `personal_workspace_disabled`, `storage_quota_exceeded` | Says why and takes the buttons away. |
  | any other | A general sentence with a retry; the code goes to the diagnostics line. |

* **No answer.** Step 1 not answered in 60 s: an error with a retry (it changes nothing). Step 2 not answered, or
  answered without a code of LiTT: the decision is **never sent again**; the panel loads the list and says it is not
  known whether it was saved.
* **Notice to the model.** After each successful decision, and only where the application declares
  `updateModelContext`, the view sends `ui/update-model-context`: what the person decided in that panel (accepted,
  rejected, closed with them, counted since it was opened, since each notice replaces the one before), the document
  (`document_id` and file name), the new version, how many are pending, and to read them with
  `list_document_changes`. No text of the document and no reason.

### Searching document text (`mcp.tools.documents.ts`)

`search_documents` looks only at the current version of each document. The match is literal and
case-insensitive.

| Argument | Meaning |
| --- | --- |
| `queries` | 1 to 5 phrases of 2 to 500 characters. A phrase given twice, whatever its case, is searched once. |
| `scope` | `matter` (with `matter_id`), `document` (with `document_id`) or `library` (with `workspace`, default: the connection's). |
| `folder_ids`, `exclude_folder_ids` | Only with `scope: "matter"`, at most 20 ids each, and no id in both. Search only these folders, or leave these out; each folder includes its sub-folders. With `folder_ids`, documents at the matter's top level are left out. An id that is not a folder of the matter answers `not_found` and names it. |
| `limit` | Matches per phrase, 1 to 20 (default 10). |
| `cursor` | The `next_cursor` of one phrase's results; `queries` then holds that phrase alone. Send the same scope and folders again. |

A matter that keeps old copies as separate documents in a folder, searched without them:

```json
{ "queries": ["Parte A", "fecha por definir"], "scope": "matter", "matter_id": "<matter id>",
  "exclude_folder_ids": ["<id of «Carpeta vieja»>"] }
```

The answer has one element per phrase, in the order asked:

```json
{ "results": [
    { "query": "Parte A",
      "matches": [ { "document_id": "…", "version_id": "…", "version_number": 2, "filename": "Alfa.docx",
                     "file_type": "docx", "start_char": 120, "end_char": 127, "excerpt_start_char": 0,
                     "excerpt": "<<<LITT_UNTRUSTED_DOCUMENT_TEXT …>>>\n…\n<<<END_…>>>" } ],
      "withheld_until_approved": 0,
      "coverage": { "total_versions": 4, "indexed_versions": 4, "pending_versions": 0, "failed_versions": 0,
                    "versions_needing_ocr": 0, "search_incomplete": false },
      "next_cursor": null },
    { "query": "fecha por definir", "matches": [], "…": "…" } ],
  "phrases_not_returned": [],
  "notice": "…" }
```

`coverage` counts what is inside the folder filter. The phrases are searched one after another, so
one call holds one of the person's search places at a time. A phrase that runs out of its time
budget says so in its own `coverage` (`search_incomplete`, `incomplete_notice`) and the others are
answered; any other failure of one phrase fails the call. The call writes one audit row, and what
leaves is recorded once per version, over all the phrases answered, before anything is returned.

One reply carries at most 100 000 characters. When the results of every phrase do not fit, the last
phrases are named in `phrases_not_returned` instead of answered, their excerpts do not leave and are
not recorded as having left, and the client searches them in another call. The first phrase is always
answered; with ordinary text, one phrase at the highest `limit` takes under half of that size.

### Proposing changes (`mcp.tools.documentChanges.ts`)

* **Whole words and figures.** A tracked change never starts or ends inside a word or a figure: the engine
  widens the minimal difference (`30 de noviembre` → `23 de diciembre`, `proyecto` → `proyectos`), and the
  file, the stored texts and the card say the same. A figure includes its currency sign and «%». Inserting or deleting whole words stays a pure insertion
  or deletion. A run longer than 60 characters is not a word and is left as it is.
* **`occurrence`.** Without it the appearance of `find` (with its context) must be the only one; an ambiguous
  one says how many there are. With a number from 1 it is that appearance in document order, counting with the
  context exactly as given; with `"all"` each appearance is its own change, with its own `edit_id` and the same
  reason. A call that would make more than 200 changes writes nothing and says how many.
* **Text inside a link, a control, a field or moved text** can be read but not changed. A substitution that points
  to it is refused, and so is a number counted over an appearance there, or `"all"` that includes one (see
  «What a tracked substitution leaves as it was» in [document-editing.md](document-editing.md)).
* **All or nothing**, over the four lists. When any item cannot be applied (a substitution that is not located
  or overlaps another in the same word, a paragraph or anchor that is not found once, a row that cannot be
  changed, a `comment_id` the version does not have), nothing is written (no version, no rows, no stored bytes) and `edit_not_applied` lists every
  failed item by its list and zero-based index with its reason (each reason cut at 300 characters). There is no
  option to apply a part. The assistant in LiTT and in Word still apply what they find.
* **Paragraphs.** A paragraph inserted or deleted is a pending change like a substitution: it has its reason,
  appears in `list_document_changes` and is decided with `resolve_document_changes`
  (see [document-editing.md](document-editing.md)). A paragraph that holds a pending insertion of the same
  author is not deleted: that change is decided first. Format changes are not offered: they leave no row and no
  reason, so they could not be listed or decided here.
* **Table rows.** `row_edits` deletes a row, or inserts one next to it, naming it by the number of a paragraph
  in it. Each is one pending change: `list_document_changes` shows the row's cells joined by ` | ` as the text
  deleted or inserted, and `resolve_document_changes` decides it. Changing the text of a cell is a substitution
  with the paragraph's number. The numbers are those of `base_version_id` also when the same call inserts
  paragraphs or rows. A new row takes no text in a column merged downwards (Word would not show it), except
  above the row where the merge starts: that position is sent as `""`. What else is refused and how a row is decided: «Table rows» in
  [document-editing.md](document-editing.md).
* **`dry_run`.** Writes nothing. Per substitution: `located`, `matches`, the number of changes and, as untrusted
  data, the text that would be struck and inserted (at most 40,000 characters; `changes_not_shown` counts the
  rest). That text leaves LiTT, so it is recorded as egress first. A paragraph or row item answers `applicable` or
  the reason, and the paragraph or row it would add or remove is listed with the substitutions: the same untrusted
  block, the same 40,000 characters and the same egress record. A comment item answers only `applicable` or the
  reason: no document text.
* **Held versions.** A pasante's unapproved version is refused (`training_approval_required`) before anything is
  tried, for a write as for `dry_run`: even how many places match says something about its text.
* **The reason is kept** with each change (`document_edits.reason`, at most 2000 characters, migration
  `20261224_01_litt_document_edit_reason.sql`), for every caller of `applyTrackedEditsToDocument`. A
  playbook review publishes through its own database function and does not store it there.

### Withdrawing its own proposals (`mcp.tools.documentChanges.ts`, `withdraw_document_changes`)

An application that proposed a change with `edit_document` or `apply_document_batch` can take it back while nobody
has accepted or rejected it: document by document here, or a whole batch in one call (see «Taking a whole batch back»).
This is the one decision on a change that asks nobody: an exception, by decision of the owner, to the rule that
rejecting a change needs the person's confirmation. The tool takes no `confirm` and is `destructiveHint: false`, so
the client does not ask on its own account either.

* **Only its own.** Each change keeps the connection that proposed it (`document_edits.origin_grant_id`, migration
  `20261225_02_litt_document_edits_proposer.sql`). The connection is the authorization (`mcp_grants.id`), not the
  application: after the person disconnects and connects again, the new connection cannot withdraw what the old one
  proposed. Another connection of the same person or of somebody else, LiTT's assistant (also when a connected
  application asked it to), playbook reviews and Word record none. Changes proposed before this feature have no
  connection. Deleting an old grant row (30 days after it expires or is revoked, or with the account) empties the
  column and leaves the change. For any of these the answer is `not_your_change`, and the way is
  `resolve_document_changes`, which the person confirms.
* **Only pending ones, on the version it read.** `base_version_id` must be the current version
  (`document_version_conflict` otherwise). A change already decided or no longer in the file is `changes_changed`.
* **All or nothing.** One id that cannot be withdrawn and nothing is written.
* **It never takes another's change with it.** When removing what was asked would also remove a pending change this
  connection did not propose, or part of one (inside a paragraph or table row it takes back, or made on the words
  it inserted), nothing is written and the answer is `would_close_other_changes`, with the same way out. Its own
  changes inside a paragraph or row it takes back are closed with the same record and named in `closed_edit_ids`.
  A later change of its own made on the words it takes back is never closed unasked: the two are withdrawn in one
  call or nothing is written (`withdraw_together`, which names the ids to add; `all: true` takes them together).
  LiTT knows a change in the file by its `w:id` alone: a revision LiTT did not record that carries the same number as
  the change being withdrawn cannot be told apart, here or in `resolve_document_changes`.
* **What it writes.** A NEW version with the original text back; the version with the tracked changes stays in the
  history. Each row is `rejected` with `resolved_via = 'mcp_withdrawal'`, `resolved_by` (the person of the
  connection) and `resolved_version_id`, which tells a withdrawal from a rejection the person confirmed. The strict
  audit row of the call is written first, and the `mcp.document_changes_resolved` event carries
  `decision: "withdraw"`.
* **Who.** The person needs the permission to edit the document, as to propose and to decide; the connection needs
  `litt.write`; a person in a training stage is refused (`training_stage_refused`).
* **`all: true`** takes this connection's pending changes, oldest first, at most 100 per call; the answer says how
  many of its own are still pending. With none, it answers `withdrawn: 0` and writes no version. The answer carries
  ids, counts and versions, never document text.
* **Not changes.** Format changes and Word comments have no id and are not withdrawn here.
* **Held versions.** As `edit_document` and `resolve_document_changes`, it does nothing on a version held for a
  mentor's approval (`training_approval_required`).

### Word comments (`mcp.tools.documentComments.ts`, `edit_document.comment_edits`)

* **Who a comment is for.** `audience` is required on every comment and reply a connection writes: `internal` (the
  firm), `client` (firm and client) or `counterparty` (anyone who receives the file). The mark is part of the
  comment: its text starts with `[Interno]` or `[Cliente]` (`[Internal]`, `[Client]`), in the language of the
  person's profile, as the clean copy's name; `counterparty` writes none. It counts within the 2,000 characters.
  Reading recognizes both languages in any case, only at the start of the text, so a comment a person typed that
  way in Word counts the same. `lib/docxAudience.ts` is the one place that writes and reads it. LiTT's own
  assistant still writes comments without a mark, which go out to any reader.
* **Writing.** The author is the person and «(LiTT)»; the text is plain text, never markdown. A reply to a reply
  joins the thread. Resolving marks the whole thread. Comments are not changes: no row, nothing to accept or
  reject. `comment_id` is the id `list_document_comments` gives for `base_version_id`. With `paragraph`, an added
  comment's `anchor` is looked for only in that paragraph and has to occur once there.
* **Reading.** `list_document_comments` asks the documents module, which opens the file in the isolated parser
  with the reader `read_document` uses (`lib/docxNotes.ts`, at most 500 comments; `truncated` when there are
  more, or when `word/document.xml` is past the reading limit, so the commented text and the order in the
  document could not be read). A comment whose Word id is not a number comes with `id` null and cannot be
  replied to; `resolved` is that of each entry. Every word a person wrote, names included, comes in one untrusted block of at most 40,000 characters
  (and 100 comments) per reply, continued with a cursor bound to the version. What leaves is recorded as egress
  first. A pasante's unapproved version is not listed.
* **New since a version.** With `since_version_id`, another live version of the same document (one that is not, the
  listed one included, is answered as a version that does not exist), each comment says `new: true` or `false` and
  `since` is `{ version_id, version_number, new_threads, new_replies, resolved_since, gone }`: the threads and replies
  that were not in that version, the threads that were open there and are resolved here, and how many comments of that
  version are not in this one. Two comments are the same when they have the same author, date and time to the minute,
  and words (white space read as the reader reads it); a reply also has to hang from the same comment. To the minute,
  because Word keeps no seconds in the date of a comment when it saves. Never by the comment's number in the file,
  which Word may give anew. Identical comments are paired one to one, in order. Nothing of the
  earlier version is answered but counts, and what leaves is recorded for the listed version. That version passes the
  same rule for held drafts as the listed one, and a held one refuses the call. Both files are opened in the isolated
  parser, one after the other, each in its turn. When the earlier one cannot be opened, the list comes without `new`
  and `since` is `{ compared: false, reason }` (`busy`, `too_large`, `not_a_word_document`, `no_file`, `unreadable`);
  when one of the two was not read whole, `since.incomplete` is true. The cursor carries `since_version_id`, so a
  next page compares with the same version, and a cursor given with another one is refused.

### Reading by paragraph (`mcp.tools.documents.ts`, `mcp.tools.documentOutline.ts`)

* **The number.** A paragraph of a Word file is named by its position, from 1, in the walk of the body that the
  text reader and the edit matcher already share (`bodyParagraphs`, into tables and content controls). It belongs
  to ONE version: every answer that gives numbers says which, and every call that takes them reads them on
  `base_version_id`. For the engine, a number is turned into its anchor by the paragraph's element path when the
  session opens, before the first operation, so what a call inserts or deletes does not move its other numbers.
* **Lines.** `[n] text`, or `[n · label] text` when the engine gives the list number Word shows; the label is not
  part of the text. A wholly inserted or deleted paragraph says `[n inserted]` / `[n deleted]`. Empty paragraphs
  are not written and keep their numbers.
* **Zones.** The text of a paragraph is either **body** (what the edit matcher reads: the paragraph's own runs
  and those directly in `w:ins` or `w:del`), **moved from here** (`w:moveFrom`), **moved to here** (`w:moveTo`) or
  **inside a link or control** (any other element of the paragraph that wraps runs: a link, an inline content
  control, a simple field, a smart tag, custom XML). `paragraphPieces` (`lib/docxTrackedChanges.ts`) tells them
  apart; it does not enter runs.
* **Views.** `final` (default) is the editable text of today, character for character (what `find` searches), and
  `original` has the deletions and not the insertions: both are the body zone only. The stored text, which a
  reading without paragraph arguments and the search return, also has moved-to-here and inside-a-link-or-control
  text. `marked` has every zone in
  file order: `{--deleted--}` and `{++inserted++}`, and around the other zones `{moved from here: …}`,
  `{moved to here: …}` and `{inside a link or control: …}`, with the changes marked inside. A replacement is
  written old first. Removing the other zones and the deletions from `marked` gives `final`; removing them and the
  insertions gives `original`. Document text is not escaped in `marked`, which is for reading. Comments and notes
  are not part of a numbered reading; the text of equations and text boxes is in no view.
* **Marked-only text.** When the version has text outside the body zone (white space alone does not count), every
  numbered answer of `read_document` (in any view) and every outline says, outside the untrusted block:
  `marked_only_paragraphs` (how many paragraphs of the whole document), `marked_only_paragraph_numbers` (the
  first 50) and `marked_only_notice` (read by paragraph, that text is only in `marked`; a reading without paragraph
  arguments has it, except moved-from text; and a substitution cannot change it). The notice
  says nothing about other operations: each one answers with its own reason. Without such text the three fields
  are absent.
* **Paging.** By paragraph: `limit_chars` as in the plain reading, `from_paragraph` / `to_paragraph`, and
  `next_paragraph` (null at the end). A paragraph longer than the limit is cut and named in `cut_paragraph`.
  `offset` is refused here. A range that does not exist is `invalid_arguments` with the one there is; another file
  type is `not_a_word_document`.
* **The outline** carries at most 40,000 characters per reply (headers and footers at most 10,000 of them,
  `headers_and_footers_cut` when more), paged the same way. A heading level is the `w:outlineLvl` of the
  paragraph or of its style (not followed through `w:basedOn`). A line shows the start of the `final` text; a
  paragraph with marked-only text says so and is listed even when its `final` text is empty. Headers and footers
  have no number and cannot be edited from a connection, so they come with all their text that is not deleted, of
  every zone and without marks.
* **Same treatment as the plain reading.** Access, the connection's fence, a pasante's unapproved version, one
  marked block of untrusted data for everything that comes from the file (list numbers included) and egress
  recorded before anything is returned. The documents module opens the file only in the isolated parser process
  (`docxEdit`, kind `paragraphs`), with the size an edit has (`file_too_large` past it).

### Accepting and rejecting changes (`mcp.tools.documentChanges.ts`)

`edit_document`, `list_document_changes`, `resolve_document_changes` and `withdraw_document_changes` let the person work on a Word
document from the connected application as they do in LiTT: propose changes as tracked changes, see them,
accept or reject them. All four work on the changes LiTT recorded in `document_edits` and nothing else: the
revisions another author left inside the file (a counterparty's redline) are never listed or decided here, and
"all" means all the pending changes of LiTT in the current version. `withdraw_document_batch` is the same
withdrawal over every document of a batch (see «Taking a whole batch back»). `review_document_changes`
shows the person the same pending changes in a panel, where they accept and reject them with
`resolve_document_changes` (see «The panel of pending changes»).

* **Nothing is deleted or overwritten.** `edit_document` and every decision write a NEW version (source
  `user_edit`, `base_version_id` = the version they were made on). The version that carried the tracked changes
  keeps its bytes and its changes, so the two can be compared and a decision undone. No tool of the catalog
  deletes a document, a version or a folder (catalog test). `remove_document` moves a document to the matter's Papelera and deletes nothing (see [matter-papelera.md](matter-papelera.md)).
* **Two steps, inside the chat.** (The one exception is a connection taking back its own proposals: see
  «Withdrawing its own proposals».) `resolve_document_changes` called without `confirm` changes nothing: it
  returns the changes it would decide (text clipped to 200 characters, as an untrusted block, up to 20 asked for:
  `all: true` over more pending changes is refused as `too_many_changes`, and more than 20 `edit_ids` as
  `invalid_arguments`, so that the person is shown every one; what the decision would close besides them is listed
  apart, see below) and a `confirm_token`. `edit_ids` may
  name any pending change of the document, on whichever page `list_document_changes` showed it, and `all: true`
  counts every pending change, not a page of them. The tool's
  description and `next_step` tell the client's AI to show the changes and ask the person; the second call
  carries the token. The panel of pending changes makes the same two calls, and there the person's click is what
  stands for the yes («Deciding in the panel»). The token is signed (`mcp.tickets.ts`, kind `edit_resolution`), valid 10 minutes, and bound to
  the person, the connection (grant), the workspace, the document, the version it was current on, the decision
  (accept or reject) and the exact set of change ids. A different person, connection, workspace, document or decision is
  `confirmation_invalid`; an old one `confirmation_expired`; another set of changes `changes_changed`; a document
  that has a new current version `document_version_conflict` (the HTTP-409 case). In each, nothing is written and
  the client is told to list the changes again. Once applied, the same token is stale (the document moved on), so
  a repeat is refused; hence `idempotentHint: true`.
* **Limit, stated plainly.** `confirm` can be written by the model, not only by a person, and a person may
  be able to tell the client not to ask again. The server's own guarantees are what hold in that case: the exact set
  is fixed by the token, the version that carried the changes is kept, and every decision is attributed.
  `destructiveHint: true` on `resolve_document_changes` makes the client ask for its own confirmation as well.
* **Who.** Editors of the document only (the facade checks `content.edit`: a viewer is `forbidden`, a person who
  cannot open the document or whose connection does not cover its workspace gets `not_found`, which includes a
  private matter they are not a member of). In a workspace where the person is a pasante (mode A) the tools that write
  are refused as `training_stage_refused` before the audit row; listing is allowed. A version sealed for
  training keeps its seal in the result, whoever decides, and its text is not listed until approved
  (`training_approval_required`).
* **Who decided, and from where.** Each decided `document_edits` row records `resolved_by`, `resolved_via`
  (`web`, `word`, `mcp`, or `mcp_withdrawal` for a connection taking back its own proposal), `resolved_at` and `resolved_version_id` (migration
  `20261204_08_litt_edit_resolution_record.sql`; `word_document_edits` records `resolved_by` and `resolved_via`).
  The web card's accept and reject now do the same and also write a new version, as the connected tools do (they
  used to rewrite the version in place). A decision through `/mcp` also inserts an `audit_events` row
  (`mcp.document_changes_resolved`, `surface = 'mcp'`): grant, client, decision (`accept`, `reject` or `withdraw`), the version it was made on and
  the one it made, the change ids and their count, and the ids of the changes it closed (`closed_edit_ids`);
  never text. The strict row of the call itself is written
  before, as for every writing tool.
* **MFA.** None of these tools is on a route that asks for the second factor, and none calls a service behind
  one (catalog test); accepting a change is not a change of who can reach something (AGENTS rule 1). `keepReadableDerived`
  does not apply: these tools read the document's own tracked changes at the moment of the call, not content
  computed from documents.
* **A paragraph or row with changes inside.** Deciding a proposed paragraph or table row leaves the other
  pending changes in it as they were. When it is removed, the pending changes wholly inside it are closed as
  `rejected` with the same decision (if closing them fails in the database, the decision still answers, names
  none and reports the failure); the answer of the second step names them in `closed_edit_ids` and says why in `summary`,
  and `remaining_pending` is counted after them. See «Deciding a paragraph that holds other changes» in
  [document-editing.md](document-editing.md).
* **What else a decision closes.** Rejecting an insertion also rejects the pending changes made on its words
  («Rejecting an insertion that has changes made on it», same document). The first step works the decision out
  without writing and, when it would close changes that were not asked for, lists them in `also_closed` (`number`,
  `edit_id`), with their text in the same untrusted block under a line of its own, and says so in `consequence` and
  `next_step`; that text is recorded as egress too. The confirmation is bound to that set as well: the second step
  writes nothing when the decision would close a different one (`changes_changed`). A first step that cannot work
  the decision out (busy, too large, a change no longer in the file) answers that error and gives no confirmation.
* **What has to be decided first.** A change made on the words of another pending change's insertion is accepted
  after it or together with it («Accepting a change made on a pending insertion», same document). Asked before it,
  the first step answers `decide_first`: the message names the changes to decide first (at most 20),
  the refusal's `edit_ids` names all of them as data,
  `suggested_action` says to show them to the person and add their `edit_id`s to the call, or decide them first,
  and no confirmation is given. The second step works the decision out again and answers the same, writing
  nothing, if it comes to that. `all: true` is never refused this way, and rejecting never is.
* **Tests.** `mcp.tools.documentChanges.test.ts` (the tools: confirmation, binding, expiry, stale version, roles,
  apprentice, annotations, audit), `documents.editResolution.test.ts` (the batch: one version, stale version,
  changes no longer pending or in the file, viewer, stranger), `documents.edits.test.ts` (the web accept: new
  version, old one untouched, `resolved_by` / `resolved_via`), `wordChat.routes.test.ts` (Word records who and
  where), `mcp.catalog.test.ts` (classification, the tool count, no delete or download tool, only three tools decide
  changes: the confirmed accept or reject and the two withdrawals), `mcp.tools.routes.test.ts` (withdrawal over `/mcp` with the real Word engine).

### A batch of edits over several documents (`mcp.tools.documentBatch.ts`)

One delivery over several documents, confirmed once: `prepare_document_batch` simulates, `apply_document_batch`
writes, and `withdraw_document_batch` takes the whole of it back. The changes are proposals like `edit_document`'s: they stay pending until a person accepts or rejects them.

* **What a batch takes.** 1 to 20 documents, each once (`duplicate_document`), Word `.docx` only
  (`not_a_word_document`), all of one workspace (`mixed_workspace`) and of one matter, or all in none
  (`mixed_matter`). Each brings `base_version_id` and `edits` (up to 50), `paragraph_edits` or `row_edits` with the
  shapes of `edit_document`. No `comment_edits`: a comment has no row and could not be withdrawn.
* **Preparing** (`litt.read`, writes nothing). Per document, in the call's order: access to it, with its workspace and
  the person's training stage; one matter; `base_version_id` still current; that version released; a Word file;
  permission to edit (asked by the builder); simulation. The first check that fails is the refusal, and any document
  refused refuses the whole call, named as `documents[k] (id)`, with the code `edit_document` would give. The reply lists, per document,
  its title, base version and every change (deleted and inserted text, each cut at 200 characters, as an untrusted
  block; paragraphs and rows included).
* **When there is no token.** An item that cannot be applied (`edit_not_applied`, with `not_applied` naming document,
  list and position; up to 50 named); more than 100 changes, counted after the simulation (`too_many_changes`, no text
  is sent); or a list that does not fit in one reply (`list_too_long`: the documents that fit are shown and the rest
  named in `documents_not_shown`). A confirmation is never paged: split the batch.
* **The token** (`mcp.tickets.ts`, kind `document_batch`) is valid 10 minutes, bound to the person, the connection and
  the workspace, and holds the batch id and two hashes: of the validated arguments, and of each document's current
  version and stored object as the server read them.
* **Applying** (`litt.write`, `destructiveHint: true`, so the client asks the person too). Another person, connection
  or workspace: `confirmation_invalid`; an old token `confirmation_expired`; other arguments `batch_changed`; a
  document whose current version or stored object is another one `batch_stale`. Files are built and stored first,
  asking the storage limit for everything the batch adds to each space; then one transaction writes every version,
  change row and activation (see «Several documents at once» in [document-editing.md](document-editing.md)). A
  refusal by the database (`batch_stale`, `batch_not_written`) names the document and removes the stored files. When
  the reply of the database is lost the versions are read back: present means success; otherwise
  `batch_unconfirmed`, and the files are kept. The answer carries `batch_id` and, per document, the new version and
  each change's `edit_id` and reason, never document text. A used token is stale, hence `idempotentHint: true`.
* **Limit, stated plainly.** As with `resolve_document_changes`, the model can write `confirm`; what holds then is
  that only the exact prepared batch is applied, as pending changes the connection can withdraw.
* **Recorded.** Each call writes its strict `audit_events` row, which names no single document. `prepare_document_batch`
  records `mcp.client_ai_egress` per document and version, only for the documents shown, before returning. Applying adds
  one `mcp.document_batch_applied` event: the batch id and, per document, the version it was made on, the new one and
  the change ids; never text.
* **Tests.** `mcp.tools.routes.test.ts` (the three tools over `/mcp` with the real Word engine),
  `documents.editBatch.test.ts` (parity with `edit_document`, storage, lost replies),
  `documentEditBatch.postgres.test.ts` (the transaction), `documentEditBatch.supabase.test.ts` (the rows the
  backend builds, through the real REST layer: what the database answers, and that its refusal arrives with the
  code, the message and the document it names).

#### Taking a whole batch back (`withdraw_document_batch`)

While nobody has accepted or rejected anything of a batch, the connection that proposed it can take all of it back
in one call: `{ batch_id }`, the id `apply_document_batch` answered and `list_document_changes` shows. Like
`withdraw_document_changes` it takes no `confirm` and is `destructiveHint: false`. The server reads each document's
current version; the caller names none.

* **Whose batch.** Only the changes of that batch that this connection proposed count. A batch that does not exist
  and another connection's (of the same person or not) are the same `not_found`. A connection whose grant row was
  deleted can no longer be matched.
* **Where and who.** The batch's first document, by id, places the call in its workspace; every document to be
  written must be of that workspace (`mixed_workspace`). The connection needs `litt.write`, the person the
  permission to edit each document written, and a person in a training stage is refused
  (`training_stage_refused`).
* **Nothing decided.** If a person accepted or rejected any change of the batch, in any document, nothing is
  written: `batch_partly_decided` names those documents, and what is still pending is withdrawn document by
  document with `withdraw_document_changes`. What this connection already withdrew is not a decision.
* **What it takes.** Every pending change of the batch, in every document. Documents with none left are skipped and
  named in `nothing_pending`; when no document has any, the answer is `withdrawn: 0` and nothing is written.
* **Per document, the rules of «Withdrawing its own proposals»**, by the same code: not in the Papelera
  (`not_found`), releasable current version (`training_approval_required`), Word (`not_a_word_document`), every
  change still in the file (`changes_changed`), no pending change of another's taken with it
  (`would_close_other_changes`), and no later change of its own, outside the batch, made on the same words
  (`withdraw_together`, which names them: withdraw those first). Its own changes that leave whole with a paragraph or
  row are closed and named in `closed_edit_ids`. A refusal about one document refuses the whole call and names it by
  its id (`Document <id>: …`): the call carries no list of documents to give a place in.
* **All or none.** Each document's result is built and stored first, asking the storage limit for everything the
  call adds to each space; then one transaction writes every version, closes the changes and activates them (see
  «Several documents at once» in [document-editing.md](document-editing.md)). It checks again, itself, that nothing
  of the batch was decided, that no pending change of it is left out and that each document is still on the version
  and object the result was built from. A document that moved on meanwhile is `document_version_conflict`; the
  stored files are removed. A lost reply is settled by reading the new versions back, else `batch_unconfirmed` and
  the files are kept.
* **The answer** carries `batch_id`, `withdrawn` (total) and, per document written, `previous_version_id`,
  `version_id`, `version_number`, `withdrawn_edit_ids`, `closed_edit_ids` and `remaining_pending`; never document
  text.
* **Recorded.** The strict row of the call, which names no single document, and one `mcp.document_batch_withdrawn`
  event: the batch id and, per document, the version it was on, the new one and the ids withdrawn and closed. The
  rows are `rejected` / `mcp_withdrawal`, as after `withdraw_document_changes`.
* **Limits.** A batch holds at most 100 changes, so no document of it can pass the 100 one decision covers. Word
  comments and format changes are not part of a batch. A new connection of the same person does not withdraw the
  batch of the old one. If the batch's first document by id is in the Papelera or out of the person's reach, the
  call is refused even when that document has nothing pending: withdraw the others one at a time.
* **Tests.** `mcp.tools.routes.test.ts` (over `/mcp` with the real Word engine), `documents.batchWithdrawal.test.ts`
  (same rows as a withdrawal of one document, storage, lost replies),
  `documentBatchWithdrawal.postgres.test.ts` (the transaction), `documentEditBatch.supabase.test.ts` (the rows the
  backend builds, through the real REST layer: what the database answers, and that its refusal arrives with the
  code, the message and the document it names), `mcp.catalog.test.ts`.

### Uploading a new version and labelling versions

`request_document_upload` takes `matter_id` (a new document, `folder_id` optional) or `document_id` with
`base_version_id` (a new version); anything else is `invalid_arguments`. For a new version the workspace is resolved
with `edit_document`'s function (`editorWorkspace`: outside the connection, not openable or in the Papelera is
`not_found`; a person in any training stage is `training_stage_refused`), the base must be able to leave LiTT
(`requireReleasable`, also `edit_document`'s: `training_approval_required`), and the uploads module then asks edit
rights (`forbidden`) and that the base is the current version (`document_version_conflict`, no session). The base is
asked again when the version is written, under the document lock: a document that changed meanwhile ends the file in
`document_changed` and writes nothing.

The new version keeps the document's name: of the `filename` given only the extension is taken, as for an upload in
the web ([file name convention](download-naming.md)). `filename` still decides whether the type is accepted.

`version_label` (only with `document_id`; with `matter_id` it is `invalid_arguments`) is the label of the new version.
It follows the rule of `set_document_version_label`, checked by the upload manifest before a session opens, travels in
the session's destination and is written by `create_document_version` with the version; a retry of the processing
finds the version already there and changes nothing. `complete_document_upload` and `get_upload_status` give it beside
the `version_id` (the label the upload gave, whatever was set afterwards).

With `document_id`, when the document has changes LiTT proposed that are still to decide, no session is opened and the
answer is `changes_still_to_decide`, which says how many they are: when a file saved in another program becomes the
current version, LiTT looks for each of those changes again in it and closes the ones it does not find there, counted
neither as accepted nor as rejected ([document-editing.md](document-editing.md), «A file another program saved»). The
application asks the person: the changes are decided or withdrawn first, or the upload is asked again with
`over_pending_changes: true`. The answer then carries `pending_changes: <n>` and `pending_changes_notice`, LiTT's own
sentence, and once the file is processed `get_upload_status` says how many were found again (`changes_found`, still
pending and decided as before) and how many were closed (`changes_gone`). The count is read before a session opens, so
a refusal leaves none behind to hold the document's next upload.

The version is an ordinary upload (`source = 'user_upload'`, any type a new version takes in the web app, sealed by the
existing rules). In the uploads module `base_version_id` means a save of the web editor (`user_edit`, Word only) only
when no connected application opened the session (`isEditorSave`). The application is the connection's `client_id`,
given by the server (never a field of the manifest), kept on the session (`upload_sessions.via_client_id`) and copied
to the version (`document_versions.via_client_id`), for new documents and new versions alike. The two note tools record
it on the versions they write; other documents LiTT itself writes during a call record none. `complete_document_upload` and `get_upload_status` find a new version's session
through its document.

`set_document_version_label` resolves the workspace like `edit_document` and asks `content.edit` (`setVersionLabel`,
documents module). A label is one line of 1 to 120 characters without spaces at either end or control characters, on
any version that is not deleted.

`list_document_versions` gives per version `label`, `created_by` (the author's name from their profile, else their
e-mail address; null when not recorded or the account is gone; recorded for authored versions, not for copies) and
`via_app` (the name the application is registered with; «a connected application» once the registration was removed;
null when the version did not come through one). Versions older than migration `20261224_02` have all three empty.

### What the other side sent back

A document that was sent to the other side and came back worked on in Word, from a connected application:

1. When the document has changes LiTT proposed that are still to decide, `request_document_upload` opens nothing and
   says how many they are (`changes_still_to_decide`): the ones LiTT does not find again in the returned file are
   closed. The person chooses: decide or withdraw them first (`resolve_document_changes`,
   `withdraw_document_changes`), which makes a new version, or upload over them (`over_pending_changes: true`).
2. `request_document_upload` with `document_id`, `base_version_id` (the current version: after step 1 that changed
   anything it is no longer the one that was sent) and `version_label` (for example «Devuelta por la Parte B»), the `PUT`, and `complete_document_upload`;
   `get_upload_status` gives the new `version_id` and, over pending changes, `changes_found` and `changes_gone`.
   `set_document_version_label` changes the label afterwards.
3. `list_document_comments` with `since_version_id` set to the version that was sent: which comments are new, which
   threads were resolved and how many comments are gone.
4. `check_documents` says how many tracked changes of the returned file LiTT did not propose, and by whom;
   `review_document_changes` shows the person LiTT's own changes still to decide.

What it does not do: list the other side's tracked changes or show their text, accept or reject them, count
formatting changes, or compare the text of the two versions.

### Exporting chosen documents (`mcp.tools.exportDocuments.ts`)

`export_documents` puts the files of 1 to 25 documents the person chose, each in its own format (Word, PDF…), into
the conversation, with **one** confirmation that lists them. Reading a document already sends its text to the
client's AI; what is new is the file, so it has its own confirmation and its own record (decision Q4 of the plan
«Claude como LiTT»).

* **Chosen documents, never the case file.** The arguments are `documents` (1 to 25 of `{ document_id, version_id?,
  filename? }`), `variant`, `audience`, `confirm` and `only`; an unknown key is refused. There is no matter or folder
  argument and no archive: the files leave loose, one by one, and `mcp.catalog.test.ts` pins the arguments. The same
  document twice is `duplicate_document`. All are of one workspace, the first document's: one of another answers
  `mixed_workspace` and is exported in a call of its own. The web's zip download is not reachable from a tool.
* **All or nothing.** A document of the list that cannot leave refuses the whole call with the code it would get
  alone, and the message starts with `documents[k] (id): …` (`k` is its place in the call's list): `not_found`
  (unknown, not openable, in the Papelera, no file in storage), `mixed_workspace`, `no_version`,
  `training_approval_required`, `not_a_word_document`, `file_too_large`, `clean_copy_unreadable`,
  `document_version_conflict` (reasons asked for an older version), `invalid_filename`.
* **File names** (`lib/exportFilename.ts`). Without `filename`, the name the web's download gives the file, built by
  the workspace's [file name convention](download-naming.md) (a variant
  has its own). With it, the name the person wants for that file: trimmed, 1 to 200 characters; refused, never
  corrected (`invalid_filename`), when it carries `/ \ : * ? " < > |`, a control character, an invisible one (such as
  a text-direction mark or a zero-width space) or half a surrogate pair,
  is `.` or `..`, ends in a dot, or its part before the first dot is a reserved Windows name (`CON`, `PRN`, `AUX`,
  `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`). The server adds the extension of the file that leaves unless the name already
  ends in it; no variant suffix is added to an asked-for name. Names that repeat within the list get ` (2)`, ` (3)`…
  (`uniqueArchiveFilename`, which also turns a path separator in a stored name into `_`). The final name is in both
  answers and in the resource's `uri`, never in the audit.
* **Variants (Word only), for the whole list.** With `variant: original` and `audience: internal`, the defaults, the
  stored file leaves as it is, never opened. Otherwise `documents.download.ts` makes the file in memory, in the
  isolated parser; it is stored nowhere and makes no version. Another file type is `not_a_word_document`.
  * `audience: client` removes the comments marked `[Interno]`, `counterparty` those marked `[Interno]` or
    `[Cliente]`; a thread whose first comment is marked goes whole. A marked comment that cannot be removed, or
    comments that cannot all be read, stop the export.
  * `variant: with_reasons` (current version only) adds one comment per pending change that has a reason, on its
    insertion (on its deletion when nothing was inserted), by the author of that change and «(LiTT)». A reason
    that starts with a mark follows the audience rule. A reason is added only when the revision carrying the
    change's `w:id` has exactly the recorded text; otherwise it is counted in `reasons_not_added`. That is the
    case of consecutive inserted or deleted paragraphs, which the engine reports as one revision.
  * `variant: clean` accepts every change and removes every comment (`… (copia limpia).docx`, or `(clean copy)`);
    what the engine cannot resolve stops the export. The reasons file is named `… (con motivos).docx`.
  * Every file made passes `validateDocxPackage` and the export's size limit.
* **Step 1, without `confirm`: sends nothing.** It answers `count`, `total_bytes` and, per document, the version, the
  final name, the type, the size and, for a file that is made, `contents` (comments kept and removed, reasons added,
  withheld and not added, pending changes marked and without reason), plus a `confirm_token`. The file names are
  text people wrote, so the answer carries the untrusted-data notice. No export is recorded. The tool's description
  and `next_step` tell the client's AI to show the person the whole list and ask once.
* **The token** (`mcp.tickets.ts`, kind `document_export_list`) is valid 10 minutes and bound to the person, the
  connection (grant), the workspace, the variant, the audience and two digests: the list as asked (ids, order,
  versions named and file names) and, per document, its id, version and content hash. It is not single-use:
  repeating a call inside the 10 minutes sends the same files again and records them again (same person, connection
  and versions). Known limit; single use would need a nonce stored server-side.
* **Step 2, with `confirm`.** Before any file is read it checks the signature and age (`confirmation_invalid`,
  `confirmation_expired`), then the person, connection, workspace, variant, audience and list
  (`confirmation_invalid`), then resolves the **whole** list again under the download rule and compares the versions
  (`document_version_conflict` when any document moved on or its content changed, also one not being sent). If a
  file to be sent cannot be read or made, the call is refused naming it and nothing of that call leaves.
* **What one reply carries.** The documents of the list, or those of `only` (ids that must be in `documents`; only
  with `confirm`), in the list's order, while their bytes add up to 5 MB at most (`DOCUMENT_EXPORT_MAX_BYTES`, what
  one file may weigh, so the first always goes). The first that does not fit and all after it are neither sent nor
  recorded: they come back in `not_sent`, and the client calls again with the same `documents` and `confirm` plus
  `only`. A stored file that does not fit is not read; a file that is made is measured once made. `only` also asks
  again for a file that did not reach the conversation. The answer is `sent` (per file: version, final name, type,
  size, SHA-256, `contents`), `not_sent`, and the files as embedded MCP resources (`blob` in base64) after the text
  part, in the order of `sent`. [VERIFICAR] with a real Claude and ChatGPT how each presents several embedded files.
* **Limit, stated plainly.** `confirm` can be written by the model; the server's guarantees are the exact versions
  and content hashes the token fixes, the records, and the web's access rules below. `destructiveHint` is `false`
  (nothing in LiTT changes), so the client's own prompt is not guaranteed. A stored file renamed between the two
  steps, with the same version and content, leaves under its new name: the token fixes the asked-for names, not the
  stored ones.
* **Same rule as the web's download.** `describeDocumentExport`, `locateDocumentExport` and `readDocumentExport`
  (`documents.download.ts`) share one check with the signed download link (`getDownloadUrl`): the person must be able
  to open the document and the version must be live and not a pasante's draft a mentor has not approved
  (`training_approval_required`, sealed bytes never leave). A person in training may export what the web lets them
  download. The permission is `litt.write` (write lane): a connection that only reads cannot export.
* **Size.** At most 5 MB per file, checked at step 1 and before and after the read (`file_too_large`: download it in
  LiTT). The call takes a `sync` heavy-job slot: it may open up to 25 Word files in the isolated process.
* **Recorded.** Every call writes the strict `mcp.export_documents` audit row before running, naming no single
  document. Step 2 also inserts, for each file that leaves, one `audit_events` row `mcp.document_exported`
  (`surface = 'mcp'`, `exported_via: 'mcp'`): grant, client, document, version, variant, audience, byte count and
  SHA-256 of the bytes that leave, and the file's extension; never the name or the bytes. All are written before the
  reply is returned; if one cannot be, no file leaves (`audit_unavailable`) and the rows already written stay, so
  there can be more on record than left, never less.
* **No stored bytes.** The bytes are read from storage (or made in memory) and returned; nothing is written to
  storage, so the storage limit (AGENTS rule 15) is not asked for. `keepReadableDerived` (rule 2) does not apply: each
  file is the stored document, or that document with its own recorded reasons, not content computed from other
  documents.
* **MFA.** The tool is on no route that asks for the second factor and calls none of the guarded services; exporting a
  file does not change who can reach something (AGENTS rule 1).
* **Tests.** `mcp.tools.exportDocuments.test.ts` (arguments, two steps, all or nothing, binding, expiry, stale version
  and hash, what one reply carries, record before return, training stage, wire shape), `exportFilename.test.ts`,
  `documents.exportFile.test.ts` (the seal and access rule shared with the web's download, size),
  `documents.exportTrash.test.ts`, `mcp.catalog.test.ts`, `mcp.tools.routes.test.ts`.

### Organizing a matter's files (`mcp.tools.organize.ts`)

`get_matter.document_count` and `list_matter_tree.total_documents` are the same count: the matter's index
document is not one of them. Both return `index: { document_id, up_to_date }`, where `up_to_date` says whether
the index was written from the tree as it is now. Reading never rewrites the index.

The same operations the assistant has in a project chat (`chat/engine/tools/organizeTools.ts`), through one
service (`projects.organize.ts`), so the web chat and a connected application produce the same plan for the same
matter. The full description, the ledger and the index are in [organize-matter.md](organize-matter.md).

* **Two steps, inside the chat.** `propose_organization` writes nothing and returns the plan, its operations and a
  `confirm_token` (`lib/organizeConfirm.ts`, built on the shared signed ticket of `lib/confirmTicket.ts`, which
  `mcp.tickets.ts` also uses): valid 10 minutes, bound to the person, the connection (grant), the matter, the
  operations by hash and the matter's tree by hash. `apply_organization` takes the same operations and the token.
  Another person, connection or matter is `confirmation_invalid`; an old one `confirmation_expired`; other
  operations `plan_changed`; a matter whose folders or documents changed `plan_stale` (a 409 on the web). In each,
  nothing is written and the client is told to propose again.
* **Nothing is deleted.** There is no delete operation or tool (catalog test); a folder is never removed, not even
  by undo. Moving a folder into itself is refused (`folder_cycle`), as is leaving the matter.
* **Who.** Editors and above (`docs.organize`); a viewer is `forbidden`, a person who cannot open the matter, or
  whose connection does not cover its workspace, gets `not_found` (a private matter included). A pasante
  (mode A) is refused every writing tool and the proposal as `training_stage_refused`; reading the tree is open.
  No second factor: moving a folder is outside AGENTS rule 1 (`mcp.catalog.test.ts` checks no tool calls a
  service behind a guarded route).
* **Tests.** `mcp.tools.organize.test.ts` (the tools), `projects/__tests__/organize.test.ts` and
  `organizePlan.test.ts` (plan, apply, ledger, undo, index, landing folder), `organizeTools.test.ts` (chat),
  `mcp.catalog.test.ts` (classification, no delete tool, no bulk download).

### The matter's brief (`get_matter_brief`)

One call to start working on a matter (`matter_id`, `since?`, `cursor?`). Who can open the matter can ask for it;
anyone else, or a connection that does not cover its workspace, gets `not_found`. It carries names, counts, dates
and states, never document text, the text of a change or a comment. One function assembles it
(`projects/projects.brief.ts`); the state of the documents comes from the documents module in batches
(`documents.states.ts`), and a failed read fails the brief. It writes nothing but its audit row.

* **Since.** Without `since`, the instant is the person's previous brief of that matter, through any connection: the
  strict `mcp.get_matter_brief` rows of `audit_events` for that person and matter, the one before the row of the call
  being answered. With none, `since.source` is `first_brief`, `changed_since` is null and no document has new
  versions. A given `since` rules (`source: given`): a date and time in ISO 8601 with its zone
  (`2026-12-20T00:00:00-06:00`), not in the future; anything else is `invalid_arguments`, refused before the audit
  row. The first page decides the instant and `next_cursor` carries it, so later pages count from the same one (a
  `since` sent along with a cursor does not move it).
* **What changed** (`changed_since`, first page): documents added, live versions created, changes proposed, changes
  decided (`changes_accepted`, `changes_rejected`; rejected includes those LiTT closed itself), documents moved by
  the assistant or a connected application (the dated ledger of [organize-matter.md](organize-matter.md)) and
  documents moved to the Papelera. All but the last count the documents the brief lists.
* **Each document**: `current_version` (id, number, label, date), `pending_changes` (those
  `review_document_changes` would show), `training_held`, `text` (`ready`, `not_ready` or `failed`, the rule of the
  stored text readers) and `new_versions`. Of a held draft it says what `list_matter_documents` says and no more:
  `current_version` is id and number only, `pending_changes`, `text` and `new_versions` are null, and its versions
  and changes are not counted anywhere. The index LiTT writes and what is archived or in the Papelera are not listed.
  Order and page size are those of `list_matter_tree`. `totals` are the sums of these states over the whole matter.
* **File names** (`file_names`): elements, separator, date format, `custom` (the workspace saved its own) and
  `belongs_to` (`firm` or `person`), for the workspace of the matter, decided as the download namer decides it
  ([download-naming.md](download-naming.md)).
* **Next steps** are a fixed table of condition, tool and sentence (`review_document_changes` when changes are
  pending; always `check_documents`, `search_documents`, `get_document_outline`, `read_document`, `export_documents`), and `warnings`
  count the documents whose text is not ready and the held drafts. Neither says anything about the matter itself.
* **It does not look at** what LiTT keeps no date for: a document moved in LiTT, a version's label changed, Word
  comments (a comment the assistant or an application writes arrives as a new version, which is counted), an earlier
  version brought back, a document restored from the Papelera, a document moved into the matter from elsewhere
  (its creation date is the original one).
* **Tests:** `projects.brief.test.ts` (the instant and the counts), `mcp.tools.matterBrief.test.ts` (no document
  text in the whole reply, the second page, the firm's convention), `mcp.tools.routes.test.ts` (through `/mcp`: the
  strict row and the next brief counting from it), `mcp.catalog.test.ts` (the next steps name offered tools) and
  `matterBrief.supabase.test.ts` (every read through the real REST layer, counting from the date as the database
  wrote it; it runs in the stack job).

### The matter's timeline (`get_matter_timeline`)

It answers «what happened in this matter between these two dates?» (`matter_id`, `since?`, `until?`, `cursor?`). Who
can open the matter can ask; anyone else, or a connection that does not cover its workspace, gets `not_found`. It
shows what a member of the matter can already see and the asker's own outputs; the firm's activity log, which only
owners and admins read, is not opened. No document text, text of a change or reason of a change. One function
assembles it (`projects/projects.timeline.ts`), and a failed read fails the call. It writes nothing but its audit row.

* **Window.** `since` and `until` are dates and times in ISO 8601 with their zone, not in the future. `until` is now
  by default, `since` 30 days before `until`; `since` is earlier than `until` and the window is 366 days at most.
  Anything else, and a cursor that is not one of these, is `invalid_arguments`, refused before the audit row.
* **Events** (`events`, newest first), about the matter's documents that are not archived, those in the Papelera
  included (`in_trash`), the matter's index left out:

| `kind` | What it is | Besides `at` |
| --- | --- | --- |
| `document_added` | the first version of a document created in the window | `document`, `origin`, `by`, `via_app` |
| `version_added` | a later version | `document`, `version` (id, number, label), `origin`, `by`, `via_app` |
| `version_deleted` | a version deleted | `document`, `version` (id, number) |
| `changes_proposed` | tracked changes, per document and version; `at` is the latest | `document`, `version_id`, `count`, `from_connected_app` (only when it is known: a connection's record is removed 30 days after it ends, and a change proposed before the record existed has none, so its absence is not «from the web») |
| `changes_decided` | changes decided or closed, per document, resulting version, outcome, channel and whether the asker decided | `document`, `count`, `outcome` (`accepted`, `rejected`, `withdrawn`, `no_longer_found`), `via` (`web`, `word`, `connected_app`, null), `by_you`, `resulting_version_id` |
| `organized` | one batch of the organize tools ([organize-matter.md](organize-matter.md)) | `documents_moved`, `documents_renamed`, `undo`, `via` (`assistant`, `connected_app`), `by_you` |
| `trashed`, `restored`, `deleted_for_good` | the [Papelera](matter-papelera.md) | `document` (the name it had then), `via` (`web`, `connected_app`), `by_you` |

* **Who.** `by` and `via_app` are those of `list_document_versions`. Everything else says only `by_you`: the
  timeline does not say who decided a change or moved a document to the Papelera. No person's id or email leaves.
* **Held drafts.** A document whose current version is held for approval is left out of the events and the outputs;
  `held_documents_left_out` says how many are.
* **Reading others' rows.** The three Papelera kinds come from this matter's `audit_events`, three fixed actions
  (`matterPapeleraEvents`, `lib/audit.ts`): only the date, document, name, channel and whether it was the asker leave.
* **`your_outputs`** (first page) is what the asker's own rows say left LiTT in the window, for this matter's
  documents: `text_to_connected_apps` (times, characters), `exported_files` (version, variant, bytes, hash, times)
  and `web_downloads` (times and how, [document-export.md](document-export.md); a ZIP counts for each document it
  lists). Nobody else's outputs are read.
* **Pages and limits.** 100 events per page; the cursor keeps the window and the position. Each source is read up to
  1,000 rows: the first page names in `incomplete` those that reached it (and `your_outputs` when it had to be
  shortened to fit the reply) and asks for a shorter window. The first page also carries `not_recorded` (renames and
  moves made by hand on the web, label changes and Word comments leave no record) and `next_steps`.
* **Tests:** `mcp.tools.matterTimeline.test.ts` and `mcp.catalog.test.ts`.

### What is left in a matter's documents (`check_documents`)

It answers «what is left before this can be signed?» (`matter_id`, `document_ids?`, `cursor?`). Who can open the
matter can ask; anyone else, or a connection that does not cover its workspace, gets `not_found`. It reads stored text,
rows, and the comments and tracked changes of Word files: **no model is asked, nothing is judged** and nothing is written
but the audit rows. One function of the documents module assembles the findings of a document (`documents.checks.ts`).

* **Which documents.** Without `document_ids`, the matter's live documents in the order of `list_matter_tree`, 20 per
  call, continued with `next_cursor`. The index LiTT writes for the matter, what is archived and what is in the
  Papelera are not checked. With `document_ids` (1 to 20, each once, without `cursor`), those, in that order; one that
  is not among the matter's live documents refuses the whole call as `document_not_in_matter`, naming
  `document_ids[k] (id)`, with the same message for an unknown id, another matter's and one in the Papelera.
* **From the stored text of the current version**, line by line. What LiTT itself writes into a stored text is left
  out: the `[Page N]` lines of a PDF, `.doc` or `.ppt`, and the list of comments after a Word body (footnotes and
  endnotes are read, without the numbers written before them).

| Class | Definition | What is given |
| --- | --- | --- |
| Unfilled marker | A bracket pair on one line with 1 to 40 characters inside, none a letter or a digit (`[•]`, `[●]`, `[*]`, `[ ]`, `[__________]`, `[…]`) | Grouped by its exact text: the text, how many times it appears and, per appearance, its context |
| Bracketed text | A bracket pair on one line with 1 to 200 characters inside and at least one letter | Grouped by exact text, with its count |
| Bracketed number | The same with at least one digit and no letter (`[1]`, `[12, 13]`) | Counted only |
| Underscore run | Three or more underscores in a row, outside the pairs above | Counted only |
| Complete date | Day, month and year as `15 de marzo de 2027` (also `1o`, `1º`, `1°` and «del 2027»), `15/03/2027`, `15-03-2027` or `2027-03-15`, outside the pairs above | Grouped by date (ISO), with each written form and its count. One that cannot be read with certainty (day and month that could be swapped, an impossible day) is listed apart, as written |

A bracket pair is a `[` and the next `]` with no bracket between them: of nested brackets only the innermost count, and
a piece of text is in one class only. A letter or a digit is what Unicode calls one (`º` is a letter).

* **From LiTT's records and the file:** `pending_changes` (the changes `review_document_changes` would show), open
  comment threads of a `.docx` file (how many, and per author of the thread how many and the date of the latest one opened; their
  words stay with `list_document_comments`), `training_held`, `text` (`searched`, `not_ready`, `failed`, `too_long`,
  `no_version`) and `textless_pages`. Comments are read one file after another; when the reader is busy, or the file
  is too large to open, the document says `comments.not_read` (`busy` or `too_large`), the rest of it is given and
  the call goes on. A file that was not read whole says `comments.not_all_read: true`, and `comments.authors_not_shown`
  counts the authors of open threads its list leaves out. Any other failure to read the comments fails the call: a
  refusal names the document; an internal failure is answered as a generic error, and when it is the reading of the
  file that failed, the server's report of it carries the document's id.
* **Tracked changes LiTT did not propose.** Each Word file says `other_tracked_changes: { insertions, deletions }`,
  both 0 when there are none. It counts the tracked insertions and deletions of the body (headers, footers and notes
  are not read) as Word keeps them, so one change a person sees may be several marks; the origin of a move is a
  deletion and its destination an insertion, and formatting changes are not counted. A mark is LiTT's when it is one a
  pending change of that document is known by: its `w:id` (`ins_w_id`, `del_w_id`), and for a whole paragraph or row
  the marks inside it of the same kind and author. A change LiTT no longer holds as pending is not one. When a file
  another program saved becomes current, the changes found in it keep their new numbers and the others are closed
  ([document-editing.md](document-editing.md), «A file another program saved»), so their marks count here. Their authors are
  inside the document's block as `tracked_change_authors: [{ author, marks, latest }]` (at most 10;
  `other_tracked_changes.authors_not_shown` counts the rest); the text they insert or delete is not given. The marks
  are read in the same opening of the file as its comments; when it could not be opened, or its body is too large to
  read them, `other_tracked_changes.not_read` says `busy` or `too_large`. When a document answered has some,
  `tracked_changes_notice` says how many do, that they are counted and not listed, and that the connection cannot
  accept or reject them.
* **Held drafts.** A pasante's unapproved version (`lib/trainingRelease`, the rule of `read_document`) gives its id,
  name, version and `training_held: true`: none of its text, counts, comments or names, and no egress record.
* **Filling a marker.** Each appearance carries `context_before` and `context_after`: up to 40 characters of its own
  line, as stored. With the marker as `find` they go into `edit_document` or `prepare_document_batch`. When the same
  marker with that context is found more than once, the appearance says `occurrence` and `of`, counted as the edit
  engine counts them (in document order, a context compared as the engine compares it, so an appearance with no text
  before it counts every other one with the same text after). No paragraph number is given: a stored text does not
  show which extraction made it, so its lines are not promised to be the engine's paragraphs. An appearance in a note
  says `in_note` and cannot be edited through the connection, nor can a PDF or any other file that is not Word; a
  marker inside a link, a control or moved text is refused by the engine.
* **Company names written in more than one way**, among the documents answered in this reply. A name ends in a
  corporate ending: `S.A. de C.V.`, `S.A.P.I. de C.V.`, `S.A.B. de C.V.` or `S. de R.L.` (with or without `de C.V.`),
  whose dots and spaces between letters are optional, or `S.A.P.I.`, `S.A.S.`, `S.A.`, `S.C.`, `A.C.` with their dots.
  The name is the words before the ending on its line (the comma between them apart): a word belongs while it starts
  with a capital or a digit or is one of `de`, `del`, `la`, `las`, `los`, `el`, `y`, `e`, `&`, up to 12 words and 160
  characters; it stops at any other word or one with a parenthesis, `;` or `:`, and does not start with a connector.
  So a capitalised word right before a name (the first of a sentence, a heading) is read as part of it, and that
  form is not grouped with the others: a group may be missed.
  Double quotes around it are not part of the written form, and a run of white space is one space. Two written forms are
  one name when they are equal without accents, capitals, punctuation and spaces (`ñ` is its own letter). A group says
  in what its forms differ (`accents`, `capitals`, `punctuation`, `spaces`) and, per form, in which documents and how
  often; groups that differ in more than capitals come first. `compared_documents` says among how many it looked: a
  matter of more than 20 documents is compared page by page.
* **Bounds.** A stored text over 1,000,000 characters is not searched (`text: too_long`, with its length), and one call
  searches at most 3,000,000: the documents after that are left for the next. Per document, at most 30 distinct
  markers, 10 appearances with context per marker and 60 per document, 40 distinct bracketed texts, 40 dates (10
  written forms of each), 40 unreadable dates, 10 comment authors and 10 authors of tracked changes; of names, 30 groups and 6 forms per group. What a
  list leaves out is counted (`distinct_not_shown`, `occurrences_without_context`, `not_shown`…).
* **Reply size.** Whole documents are left out from the last one back until the reply fits (100,000 characters); the
  first is always answered, with the lists halved while it alone does not fit. What was not answered is asked again:
  `documents_not_answered` with `document_ids`, else `next_cursor`.
* **What leaves.** The fragments of a document are one marked block of untrusted data holding JSON (the same token in
  the whole reply); the company names are one more. Outside them are ids, numbers, states, file names and LiTT's words.
  Each answered document with text in the reply (its own block, or a written name of it in the block of company names,
  also when it has no block of its own) gets an `mcp.client_ai_egress` row (version, characters of its block and of its
  written names) before the reply; if one cannot be written, nothing is returned. The call itself is strict.
* **Next steps** are a fixed table: markers or bracketed text in a Word file → `prepare_document_batch`,
  `edit_document`; pending changes → `review_document_changes`; open comments → `list_document_comments`; anything
  found → `read_document`. Tracked changes LiTT did not propose are not one of these findings: a document whose only
  finding is those marks gives no next step.
* **It does not look at** dates whose day or year is written out in words, month and year without a day or dates in English; the text of
  comments or of pending changes; a date between brackets that holds no letter (it is a bracketed number); the text
  of tracked changes LiTT did not propose, and their formatting changes (they are only counted); signature blocks, deadlines, or whether amounts
  and definitions agree; text of an image (pages without text are only counted). A filled field of a PDF form is stored
  between brackets and is listed as bracketed text, and so is the line LiTT writes for a picture or a recording it did
  not read.
* **Tests:** `documents.textFindings.test.ts` (each definition and the cost of each search),
  `documents.checks.test.ts` (a seeded matter), `mcp.tools.documentChecks.test.ts` (a held draft, a reply that does
  not fit), `mcp.tools.routes.test.ts` (through `/mcp`, and one appearance of a marker changed by the real engine) and
  `mcp.catalog.test.ts`.

### Second factor, answered by the connection (`mcp.mfaGate.ts`)

The web guards some routes with `requireMfaIfEnrolled` (AGENTS rule 1): a person with a second factor enrolled must
have passed it in the session; a person with none is not asked. A tool call is not a web request and cannot answer
that prompt, and a code is never asked for in the conversation. So the question is put **once, when the application is
connected**: the consent route already requires `aal2` of whoever has a factor, and the grant records it
(`mcp_grants.mfa_verified_at`; no new column or migration).

* **The rule, on every call, live** (tools that declare `mfa: "aal2"`, run by the tool runner before the audit row and
  before any work): the connection was made with the factor and not longer ago than `LITT_MCP_MFA_MAX_AGE_HOURS`
  (default 168, one week) → enabled; otherwise, if the person has a verified factor **now** → refused with
  `mfa_connection_required` and a `suggested_action` that asks them to reconnect the app (it asks for the code once);
  otherwise (no factor, which the web does not ask about either) → enabled. A factor the person turns on after
  connecting makes the next call refuse until they reconnect. If the factors cannot be read the call fails (closed).
* **Short life.** The access token lasts one hour (`LITT_MCP_ACCESS_TTL_SECONDS`, 3600) and the refresh token 30
  days; the second-factor window above is the cap for these actions.
* **Which actions: one list.** `MCP_AAL2_ACTIONS` names each tool and the web route(s) it stands for. `mcp.catalog.test.ts`
  reads those routes' guard from the live routers (a tool cannot stand on a route that stopped asking for the factor),
  requires every tool of a file that may call a guarded service to declare `mfa: "aal2"`, and keeps every other file off
  the guarded service functions. This is the one deliberate exception to «no tool calls a service behind a guarded
  route»; among them `share_matter`, `share_chat`, the playbook writes and the five that write a retainer's requests.
* `whoami` says `two_step_verified`.

### Sharing a matter or a conversation (`mcp.tools.sharing.ts`)

The «Personas» dialog of LiTT, from the connected app. Same services and rules as the web: only an owner can change
who has access; only inside a firm workspace (a personal matter or chat is `not_in_firm`); the person must belong to
the same firm (`findOrgMemberByEmail`: not a member and no such address are the same `not_found`); a conversation of a
matter follows the matter (`access_inherited`). A pasante or junior in any stage is `training_stage_refused`. Removing
access applies on that person's next call: access is read on every request, nothing is cached. The web sends the
recipient no message when it shares, so neither does the tool. Nothing is deleted: `remove` takes away one person's
access. The audit is the strict `mcp.share_*` row before the call and an insert-only `mcp.matter_access_granted|revoked`
or `mcp.chat_access_granted|revoked` row after it, with `channel: mcp`, the grant, the other person's user id (not the
address) and the role. Tests: `mcp.tools.sharing.routes.test.ts`, `mcp.mfaGate.test.ts`, `mcp.catalog.test.ts`.

### Writing playbooks (`mcp.tools.playbookWrites.ts`)

`create_playbook` and `update_playbook` do what the playbook editor saves, through the same services; both routes ask
the second factor in the web, so both declare `mfa: "aal2"` (see «Second factor»). `get_playbook` now returns
`content_hash`, the hash of the rules (`playbookContentHash`, the one mode B prepares a review on and checks again when
the review is saved): an edit changes it, so a review prepared on the old rules answers `playbook_changed` when
submitted, and an edit made on a stale read is refused before writing. An edit that would leave out a rule or topic
is `would_remove_rules`. The edit is a patch (rules matched by id; a field left out keeps its value; source references stay), and text that exists is never emptied (`would_empty_rules`); a ready playbook that could no longer run a review is refused (`would_break_playbook`). A pasante or junior in any stage is `training_stage_refused` for a firm's playbook; the
service's own rule (`playbooks_firm_trainee`, `isTrainingMember`) stays behind it. Audit: the strict `mcp.*` row and
an insert-only `mcp.playbook_created|updated` row with `channel: mcp` and the hash before and after, never the rules.
Tests: `mcp.tools.playbookWrites.routes.test.ts`, `mcp.catalog.test.ts`.

### Drafting and importing playbooks (`mcp.tools.playbookDraft.ts`)

`create_playbook_draft` (the web's draft by questions) and `import_playbook` (the web's import from a saved document)
call `queuePlaybookDraft` / `queuePlaybookImport`, the services the two routes call, and add nothing else. Both routes
ask the second factor, so both declare `mfa: "aal2"` and are listed in `MCP_AAL2_ACTIONS`.

* **They spend a key.** LiTT's model writes the rules, so both are writes (lane write, `litt.write`, strict audit,
  `background` in the heavy-job cap, `default-key` in the key classes table). The key is the one the web selector
  defaults to (`defaultKeyFor`: the firm's, then the person's own where the firm allows personal keys, then the
  deployment's), or the `credential_ref` the app names, which the service checks as for the web. **With no key the
  workspace allows the call is refused (`no_allowed_key`, with a suggested action) before the document's file or text is read and before any attempt is recorded or queued**: no fallback to another key or model. A model nobody names is the person's usual one for the workspace
  (`playbookConfiguration`); with none, `byok_not_configured`.
* **What they create.** A draft (`status: draft`): a draft cannot be used in a review until a person reads it in LiTT
  and marks it ready; neither tool can mark it ready. The tool descriptions say so, and that the firm's key is spent.
* **Who may.** The workspace's training rule is the playbook write rule: a pasante or junior in a firm is
  `training_stage_refused` before anything is recorded (the service's `playbooks_firm_trainee` stays behind).
* **Import's document.** `resolveWorkspace` loads it with the person's access and the connection's fence (`not_found`
  for a document the person cannot open now, one of another firm or outside the connection, or one in its matter's
  Papelera); the service then reads it again with the download rule (`playbookImportDocument`) and does so before
  `beginPlaybookImport` inserts the attempt, so a refusal leaves no row. The job reads it once more when it runs.
  The document's text reaches the model only inside the service's fenced block (`playbook-source`, `fencedAsync` of `lib/promptFence`, AGENTS rule 13), the same prompt the web's import uses: a text that carries the delimiter cannot close it, and the requested name goes through `promptLine`.
  `import_playbook` passes `status: "draft"` to the shared service, so the playbook is saved as a draft (a review refuses it with `playbook_draft` until a person marks it ready in LiTT); the web's import names no status and still creates a ready playbook.
* **Audit.** The strict `mcp.*` row, and an insert-only `mcp.playbook_draft_started` / `mcp.playbook_import_started`
  row with `channel: mcp`, the attempt's `import_id` (and the `document_id` for an import): never an answer, the
  document's name or the rules.
* Tests: `mcp.tools.playbookDraftImport.routes.test.ts` (draft on the allowed key, no allowed key → refused with
  nothing recorded or spent, pupil refused, second factor, import from a readable document, unreadable / another
  firm / Papelera document → `not_found` with no insert), `mcp.tools.defaultKey.routes.test.ts` (both probed in the
  five key situations), `mcp.catalog.test.ts`.

## Long work as MCP tasks (`mcp.tasks.ts`)

A tool that starts work which goes on after the call (the tools declared `heavy: "background"`, `mcp.heavy.ts`) answers, as always, with the work's first look: `generating`, `running` or `processing`, and the client follows it with a `get_*` tool. A client that **declares the Tasks extension** (`io.modelcontextprotocol/tasks`, spec 2026-07-28) gets a task instead, so it can wait on a handle rather than poll tools by hand.

* **Support.** `server/discover` advertises `capabilities.extensions["io.modelcontextprotocol/tasks"]` on `/mcp` only; `/client-mcp` never does. The server uses the SDK's experimental extension hook (`McpServer` option `extensions`, `@modelcontextprotocol/server` 2.5.0: `ServerExtension`, `ctx.use`, `ctx.setRequestHandler`); the SDK ships no ready-made server side for Tasks (its Tasks schemas are the older 2025-11-25 shape), so the three methods are LiTT's own, written to the extension's specification (`ext-tasks`, `specification/2026-07-28/tasks.md`). `@modelcontextprotocol/node` stays on 2.1.x. It is installed only for 2026-07-28 requests (`ctx.era === "modern"`): a 2025-11-25 client's handshake, tool list and answers are exactly what they were.
* **When a task is returned.** Only when the request itself carries the extension in `_meta["io.modelcontextprotocol/clientCapabilities"].extensions` (never from an earlier request, never from the 2025-11-25 handshake), the tool did not fail, and its answer says the work is still going. Otherwise the tool's own answer is returned untouched: a client without the extension (ChatGPT, older clients) gets what it got before, and a run that already finished is the tool's own answer. The result is a `CreateTaskResult`: `resultType: "task"`, `taskId`, `status: "working"`, `createdAt`, `lastUpdatedAt`, `ttlMs: null`, `pollIntervalMs` (10 s, the same as `poll_after_seconds`).
* **Which tools.** `start_chat`, `send_chat_message`, `start_project_chat`, `send_project_chat_message`, `run_quick_action`, `run_skill` (assistant or tabular), `send_tabular_chat_message`, `run_tabular_review`, `run_playbook_review`, `read_scanned_document`, `create_playbook_draft`, `import_playbook` and `run_request_triage`. A catalog test keeps this list equal to the tools declared `heavy: "background"`.
* **No task table.** A task is a handle onto a run that already lives in the database (`TASK_FOLLOWS` and `READERS` in `mcp.tasks.ts`): the id says which reader follows it and with which ids (`litt1.` plus base64url of the grant id, the reader, its arguments and the creation time). A run is durable before the tool answers, so the task is durable: it survives a restart and a new session, and it lasts as long as the run's own record (`ttlMs: null`). The exception is `run_request_triage`: the analysis is stored when it ends, so one cut by a restart is lost and its task ends with the card as it was. The reader of a request's analysis is `get_retainer_request`, of a chat turn `get_chat_turn`, of a review thread `get_tabular_chat_turn`, of a tabular run `get_tabular_run_status`, of a playbook review `get_playbook_run`, of a scan reading `get_scan_reading_state`. A draft or an import of a playbook has no `get_*` tool, so a reader that is not offered in `tools/list` (`task_read_playbook_import`, in `mcp.tasks.readers.ts`) reads the attempt through the same toolkit.
* **`tasks/get`** runs that reader through `runMcpTool` for the connection that asks: the reader's permission, the live workspace fence, the release of text computed from documents (`keepReadableDerived`, rules 2 and 3 of `AGENTS.md`) and the call record are the reader's own, and no content is read anywhere else. While the run goes on the answer is `status: "working"`; when it ends, `status: "completed"` and `result` is exactly what that tool answers for the run (a run that failed or was stopped is a `completed` task whose result says so, as the spec has it: `failed` is for a JSON-RPC error). A reader that answers an error (the item is gone, the person can no longer open it) is `-32602` "That task was not found."; one that could not tell is `-32603`.
* **Whose task.** The id names the connection (grant) that made it. Another connection of the same person, another person, a different workspace and an id LiTT did not make are all "not found" (`-32602`). A revoked connection never reaches the methods: the bearer gate answers `401` first, so its tasks are unreadable at once. An id a caller invents can only read what the caller could read by calling the `get_*` tool, so it carries no signature.
* **`tasks/cancel`** stops the work where LiTT already can, through the same tool and path a client would use, run for this connection: a chat turn (`stop_chat_turn`), a review thread's answer (`stop_tabular_chat_turn`) and a tabular run (`stop_tabular_run`) — with that tool's permission (a stop is a write; a connection that does not hold it is refused by the toolkit and the cancel is just acknowledged), its standing check and its strict audit row. For playbook reviews, playbook drafts and imports, scan readings and a request's analysis LiTT has no stop, so the cancel is acknowledged and the run ends by itself (the spec allows cooperative cancellation); a stop that finds the work already over is acknowledged too. **`tasks/update`** is acknowledged (no LiTT task asks for input). Both first judge ownership with a probe that uses the reader's own permission and workspace check but reads no content, so neither records text as having left LiTT. `notifications/tasks` and `tasks/list` are not offered; clients poll.
* **Budget.** Every task method spends the connection's per-grant budget in the gate, as any other call: `tasks/get` and `tasks/update` on the read lane, `tasks/cancel` on the write lane (it can stop work); over it the answer is the same `429` with `Retry-After` as a direct `get_*` call.
* **Terms.** The three methods are refused, like `tools/call`, prompts and resources, for a person who has not accepted the current Terms (`INVALID_REQUEST` with the same sentence); a task made before the Terms changed stops being readable until they accept.
* **Clients (2026-12).** Claude (web and Claude Code) supports the extension; ChatGPT does not and keeps the `get_*` tools. The Claude path has not been exercised here with a real Claude account: the behaviour is tested with a client that sends the specification's requests.

## The skills the person can use, as MCP skills (`mcp.skills.ts`)

Claude can load the skills the person can use in LiTT (their own, the firm's, and those another account shared with them) the way it loads its own: LiTT serves them through the **MCP Skills extension** (`io.modelcontextprotocol/skills`, SEP-2640). It is what Claude sees on the lawyers' connection, in addition to the `list_skills` / `get_skill` tools, which stay as they are.

* **What Claude sees.** A list of skills (each with a name and a one-line description) from which it loads one when the work needs it, as a `SKILL.md`: the skill's instructions under a heading with its title and a `Source:` link to the skill in LiTT. A skill that another account shared with the person (`origin: "shared"` in `get_skill`) begins with a line saying so and naming who shared it, so it is not taken for the firm's text. A tabular skill carries its questions. Edit a skill in LiTT and the next read has other bytes, so its digest changes and the client loads the new version; nothing is copied to any disk and nothing is stored. A skill longer than 60,000 characters (the window `get_skill` serves in one read) is cut there and the file says so.
* **Which clients.** Claude on the web and in Claude Code supports the extension (Anthropic, 2026-11-24). ChatGPT does not use this extension (its route is plugins): it keeps `list_skills` / `get_skill` and the `litt://skills/{id}` resource. The Claude path has not been exercised here with a real Claude account: the behaviour is tested with a client that sends the specification's requests.
* **Support.** `server/discover` advertises `capabilities.extensions["io.modelcontextprotocol/skills"]` (without `directoryRead`: a skill is one file) on `/mcp` only, and only for 2026-07-28 requests, like Tasks; `/client-mcp` and the 2025-11-25 handshake never mention it. `@modelcontextprotocol/server` 2.5.0 ships a ready-made server side (`@modelcontextprotocol/server/ext/skills`), but its `SkillsExtension.attach` serves files through `McpServer.registerResource`, which installs the SDK's own `resources/list`, `resources/templates/list` and `resources/read` handlers over the `litt://` resources of `mcp.resources.ts`, and its catalogs are built from files on disk. So `mcp.skills.ts` is a `ServerExtension` of LiTT's (as `mcp.tasks.ts` is): `skills/list` and `skills/get` are its own handlers, `resources/read` is wrapped so a `skill://` uri is answered there and any other goes on to the handler that was there. It uses the SDK's names, types and `skillEntry`, which parses the frontmatter, checks the rules of the specification and takes the digest and size of the exact bytes.
* **The entry.** `uri` `skill://<name>/SKILL.md`; `frontmatter` `name` (equal to the folder `<name>`) and `description` (the skill's description, else its title, collapsed to one quoted line of at most 1,000 characters; never a key, an id of a person or a link with a token); `resources` one file, the `SKILL.md`, with its `sha256:` digest and byte size computed from the bytes served (the same bytes `resources/read` returns); a listed entry is exactly the entry `skills/get` gives for that skill. LiTT never publishes `"dynamic"`: the specification reserves it for content whose digests cannot be published, and a host may decline such a skill. Results carry `resultType: "complete"`, `ttlMs: 0` and `cacheScope: "private"`. Pages hold up to 20 skills, in the order of `list_skills` workspace by workspace, with a `nextCursor` that names the workspace and the `list_skills` page to resume from (a cursor for a workspace the connection does not cover is refused).
* **The name.** `<readable part>-<id without dashes>`: the title lowered, its accents removed, every run of characters other than a-z and 0-9 one dash, the ends trimmed, cut to 27 characters (`skill` when nothing is left), then a dash and the skill's 32-hex id. At most 60 characters, always spec-valid, and unique because the id is part of it, so two skills with the same title never collide and no collision has to be resolved. `skills/get` finds the skill from the id in the name, without listing. A rename gives a new name (the old uri is not found); an edit of the text does not.
* **One authorization path.** `skills/list` runs `list_skills` for the workspaces of the connection, one call per page (two where a workspace ends inside a page), so the same principal, scope, workspace fence, visibility and hidden/shared rules, and then `get_skill` for each skill it lists, because the digest is of the bytes; `skills/get` and `resources/read` run `get_skill`. All through `runMcpTool` for this connection: its permission, the live workspace fence, the person's own access, and the strict audit row that records that the skill's text left LiTT (one row per skill read, as for the tool). The cost of a listing is therefore one audited read per listed skill: a page writes up to 20 strict audit rows and call records, and because the cursor resumes where the last page ended, a full enumeration of n skills is n reads, each skill once, plus about n/20 `list_skills` calls. A skill the connection cannot read, another firm's, one that does not exist and a name that does not match the skill's title are all "not found" (`-32602` for `skills/get`, a resource-not-found error for `resources/read`). A revoked connection never reaches the methods: the bearer gate answers `401` first.
* **The text.** The instructions are written by a person of the firm to be followed by an assistant, and the person who connected the app chose to give them to it, so the file carries them as they are and not fenced as data (the fence of `get_skill` is removed). They are bounded before anything scans them (`AGENTS.md` rule 4): the window of one `get_skill` read, titles and descriptions cut before they are collapsed, each question of a tabular skill cut to 2,000 characters before its fence is taken off; every scan in the file is a loop or a linear pattern over bounded text (`regexShapes.test.ts`).
* **Budget and Terms.** Each of the three methods spends the connection's per-grant read budget in the gate (`preflightMcpRequest` counts every message that is not a tool call as a read), with the same `429` and `Retry-After`. They are refused, like `tools/call`, prompts and resources, for a person who has not accepted the current Terms (`INVALID_REQUEST` with the same sentence), inside the extension (a `resources/read` of a `skill://` uri is answered before the core handler is reached).
* **Not skills.** Playbooks stay as tools (`run_playbook_review`); quick actions and the `litt://` resources and the prompts are as they were.

## The client's resource: `/client-mcp` (C7-6)

The client's own Claude or ChatGPT connects to the client's matter. It is **the same authorization server and the same OAuth code**, parametrized by resource: the resource
(`<LITT_MCP_PUBLIC_URL>/client-mcp`) decides the kind of holder, the scopes, the consent page, the token's audience and the catalog. Nothing of the OAuth logic is copied (`mcp.config.ts`
`resourceKindOf`, `scopesOfResource`; `mcp.authorize.ts`; `mcp.consent.ts` and `mcp.consent.client.ts` share `openRequest`, `claimRequest` and `issueAuthorizationCode`).

- **Holder.** `mcp_grants` has `user_id` (a firm user, `/mcp`) **or** `client_account_id` (a client account, `/client-mcp`): a check makes both or neither impossible
  (`mcp_grants_holder_check`) and another ties the client's resource to the account (`mcp_grants_resource_holder`). Codes and tokens keep pointing at `mcp_grants`, so issuing, refreshing,
  reuse detection, revocation and the purge are the same code. The lawyers' rows are untouched; `mcp_oauth_audit` and `mcp_tool_calls` (insert-only) carry `client_account_id`.
- **One resource per token.** `verifyAccessToken(db, token, resource)` compares the audience of the grant: a client's token at `/mcp` and a lawyer's token at `/client-mcp` are both a 401.
- **Scopes**, apart from the lawyers' four: `litt.client.read` (ask, list and read pieces, state of the requests; every connection holds it) and `litt.client.send` (only «send a draft to the lawyer»).
  A lawyer's scope cannot be asked for at `/client-mcp` and the reverse (`invalid_scope`).
- **Consent**: the client's session, not a firm user's (see [`client-accounts.md`](client-accounts.md)). A request for one resource cannot be decided by the other kind of person.
- **The gate on every call** (`mcp.client.endpoint.ts`, `mcp.client.principal.ts`): the bearer token (live, bound to this resource), the connection not revoked or expired, the **account usable now**
  (`isClientAccountUsable`: the person not removed, the 12 months, the account not closed, the firm's switch on, the matter not archived: 403 `client_access_ended` otherwise), the current client
  terms (without them the handshake and `tools/list` answer and no tool does), `requireClientAccountsEnabled` on the route (the firm comes from the token's account, ahead of the guard), the scope of
  each tool (403 `insufficient_scope`) and the per-connection budget (reads and writes, 429; in memory, per process: production runs one backend replica, so it is exactly the configured number; with two each would count on its own). Signing out of the portal does not end a connection; revoking it, removing the person or closing the account does.
- **Server instructions** tell the client's AI that answers come only from what the firm marked, that what the client writes with it is an **unreviewed draft**, and to use `send_draft_to_lawyer` to hand it over.
- **Tools** (`mcp.client.tools.ts`, a catalog of its own: no tool of the lawyers is reachable, and none of the lawyers' names is used):

| Tool | Scope / lane | What it does |
| --- | --- | --- |
| `ask_donna {question, locale?}` | `litt.client.read` / write (it spends the firm's model) | The portal's core with door `mcp`: the text recorded and its pieces, never the reason, the request, a person of the firm, the model or a provider's error. Shares the matter's monthly cap. The same question the same day is one send. |
| `list_pieces` | `litt.client.read` / read | The portal's list of pieces Donna may cite now. |
| `read_piece {piece_id}` | `litt.client.read` / read | The text of one piece (the text Donna reads), wrapped as untrusted data. |
| `list_requests {before?}` | `litt.client.read` / read | The state of the requests that came in through a door of the client (C7-5b): kind, day received, one of four states. |
| `send_draft_to_lawyer {title, filename, content \| content_base64}` | `litt.client.send` / write | One request of the retainer for a draft. Answers `{ sent: true, request: { id, received_on, state } }`. |

**`send_draft_to_lawyer`.** The signed-URL upload of `mcp.tools.uploads.ts` cannot serve here (the client's AI cannot `PUT`, and it needs a lawyer's session), so the draft travels in the call and is
stored through the path email and WhatsApp use for bytes in memory (`storeClientDraftDocument` → `storeDerivedDocument`: the storage quota is asked first, rule 15; the stored version is read later by the
same isolated extraction as any upload, rule 5). Allowed types are `ALLOWED_DOCUMENT_TYPES` (pdf, docx, doc, xlsx, xlsm, xls, pptx, ppt, md), at most 5 MB, the first bytes must be what the name says
and markdown must be UTF-8 text. It acts for the lawyer who created the account, who must still be able to write in the matter (otherwise nothing is stored and the client is told to contact the firm).
It makes **exactly one** request (type «Consulta del cliente» when the firm has it open, else «Otro») titled «Borrador del cliente (sin revisar): …», links the document as round 1 and does **not** start Donna's
triage. Idempotent: the key is made from the account and the SHA-256 of the bytes (`client_mcp:<sha256>`, at most 100 characters), so the same file sent again, whatever its name or title, is the same request and
nothing is stored twice; a send that died before linking the document is finished by the repeat. Bounded to 10 new drafts a day per account and 30 per matter (in memory, per process, like the budgets above: one replica today; see «Limits of the client's MCP» in [`client-accounts.md`](client-accounts.md)). The file is data: it never enters a prompt and nothing runs it.
Audited without content (`mcp_tool_calls`, an `audit_events` row `client_mcp.send_draft` with ids, type and size, and the request's own history `channel: client_mcp`).

## Tables

`mcp_oauth_clients`, `mcp_oauth_requests`, `mcp_grants`, `mcp_oauth_codes`,
`mcp_oauth_tokens`, `mcp_oauth_audit` (migration
`20261116_20_litt_mcp_oauth.sql`), and `mcp_tool_calls` (migration
`20261116_40_litt_mcp_tool_calls.sql`). `upload_sessions.via_client_id` and `document_versions.label`, `created_by`
and `via_client_id` come with `20261224_02_litt_version_label_and_origin.sql`; `via_client_id` has no foreign key, like
`mcp_tool_calls.client_id`. C7-6 (`20261214_02_litt_client_mcp.sql`) lets `mcp_grants` be held by a client account and adds `client_account_id` to the two insert-only tables. `chats` gets `origin`, `origin_grant_id` and
`origin_label` (migration `20261117_10_litt_chat_origin.sql`; the grant link is
`on delete set null`, so conversations outlive the connection). `document_edits.origin_grant_id` (the connection that proposed a tracked change, `on delete set null`; never in a
download) comes with `20261225_02_litt_document_edits_proposer.sql`, which also lets `resolved_via` be
`mcp_withdrawal`. Row-level security is on with no policy and
anon/authenticated have no privileges: only the backend's service role reaches
them. The audit table has no foreign key to `auth.users`, so deleting an account
removes its connections and tokens and keeps the history.

## Tests

* `backend/src/modules/mcp/__tests__/mcp.heavy.test.ts` — the heavy-job cap: per
  person and global limits, atomic acquisition, release after success, failure and
  abort, background slots held by their probe, read tools untouched, the error
  shape and the `CODE_KINDS` / i18n / diagnostics entries; the catalog test
  classifies every tool.
* `backend/src/modules/mcp/__tests__/mcp.tasks.test.ts` and
  `backend/src/__tests__/integration/mcp.tasks.routes.test.ts` — Tasks: the tools that
  hand out a task equal the background tools, the id, a task for a client that declares
  the extension and today's answer for one that does not, `tasks/get` equal to the
  `get_*` answer, another connection's or person's id not found, a revoked connection
  refused, the Terms gate, acknowledged `tasks/cancel`; the playbook, tabular, draft and
  import tasks in the route tests of those tools, and no extension on `/client-mcp`
  (`clientMcp.routes.test.ts`).
* `backend/src/modules/mcp/__tests__/mcp.skills.test.ts` and
  `backend/src/__tests__/integration/mcp.skills.routes.test.ts` — Skills: the name rule
  and the uri, a `SKILL.md` the SDK accepts with digest and size of its bytes, the same
  skills as `list_skills` for the same fixtures, paging, `skills/get` equal to the listed
  entry, `resources/read` of the file the manifest describes, an edit that changes the
  digest, another firm's, private, personal or unknown skill not found, a connection that
  covers other workspaces, a listing that reads each skill once (one audited `get_skill` per listed skill) and costs one `list_skills` call per page, a listed entry equal to its `skills/get` entry, the provenance line of a shared skill, a revoked connection refused, the Terms gate, the read budget,
  the strict audit row, no extension for a 2025-era client or on `/client-mcp`
  (`clientMcp.routes.test.ts`); the static guards in `mcp.toolkit.test.ts` and
  `mcp.scopeDeclared.test.ts` read `mcp.skills.ts` too.
* `backend/src/__tests__/integration/mcp.oauth.routes.test.ts` — the whole
  flow over HTTP against an in-memory database.
* `backend/src/__tests__/integration/mcp.tools.routes.test.ts` — the real tools
  through `/mcp` JSON-RPC against an in-memory firm (`helpers/mcpToolsWorld.ts`):
  the parity matrix with the web routes, tools/list per scope and annotations,
  pagination, size caps, untrusted wrapping, training locks, audit rows, uploads, reading and editing a Word
  file by paragraph, its outline and comparing two versions.
* `backend/src/__tests__/integration/mcp.tools.playbooksTabular.routes.test.ts` — the playbook
  and tabular tools through `/mcp`: the parity matrix against the playbook and tabular
  routes, mode A start + poll, BYOK fail-closed, mode B tickets and validation,
  apprentices, audit and egress rows.
* `backend/src/__tests__/integration/mcp.tools.chat.routes.test.ts` — the chat tools
  through `/mcp`: the parity matrix against `GET /chat`, `GET /chat/:id` and `POST /chat`,
  start + poll, stop, BYOK fail-closed, untrusted answers, egress and audit rows, origin in
  the web list, and the sessions endpoint. The model itself is stood in for at the
  `startChatTurn` / `runChatTurn` seam; the real turn is pinned by the golden recordings
  of the web route (`chatTurn.golden.routes.test.ts`).
* `backend/src/__tests__/integration/mcp.tools.create.routes.test.ts` — `create_matter`,
  `create_note_document` and `update_note_document` through `/mcp`: the matrix against the web's upload permission
  (owner, editor, viewer, admin outside a private matter, apprentice, outsider, a connection
  that does not cover the firm), managed accounts and Personal, validation, size caps, strict
  audit and fail-closed, sanitized failures, cleanup, and the write lane; for a rewrite, the new version, a stale base
  and which documents may be rewritten (`modules/documents/__tests__/documents.note.test.ts` has the first-version rule).
* `backend/src/__tests__/integration/mcp.tools.donna.routes.test.ts` — the Donna tools through `/mcp`: the matrix against the web routes (owner, editor, viewer, apprentice, firm admin without membership, outsider, workspace not in the grant, private matter non-member), a non-retainer matter, caps, «Hoy», confirmed-only profile, egress and audit; and the request card with the five tools that write (second factor, training, stale version, what the card leaves out, a held round, the confirmation to add a person, pending analysis). 95 tools in all (`mcp.catalog.test.ts`).
* `backend/src/__tests__/integration/mcp.tools.skillsDocuments.routes.test.ts` — the layer 2a tools through `/mcp`: the parity matrices against `GET /skills`, `GET /quick-actions` and the compare and convert routes (owner, editor, viewer, admin, apprentice, outsider, a connection that does not cover the firm), private matter, scopes, apprentice rules, compare across matters, 409 for a retained pasante version, strict audit and fail-closed, write lane (429), sanitized errors. The model, the tabular lease and the isolated parser are stood in for at the seams the web routes use.
* `backend/src/__tests__/integration/mcp.tools.defaultKey.routes.test.ts` — which key each model-running tool uses in a firm workspace (firm key only; own key and firm key; own key only; personal keys off) and in the personal workspace, with real key rows; a named reference wins, no key refuses, a firm's key does not run another firm's document, and documents of another workspace are refused. `modules/mcp/__tests__/mcp.defaultKey.test.ts` fails when a registered tool has no key class in its table, when the table names a tool that is not registered, or when a tool file passes a reference without the helper.
* `backend/src/modules/mcp/__tests__/mcp.toolkit.test.ts` — cursors, text
  windows, the untrusted wrapper, matter matching, and the rule that tool files
  do not query tables.
* `backend/src/__tests__/integration/mcp.principal.routes.test.ts` — the gate:
  revoked membership, managed account, apprentice, erased account, expired or
  revoked connection, scopes, rate limits, the call record, sanitized errors.
* `frontend/src/app/connect/authorize/page.test.tsx` — the consent page.
* `frontend/src/app/components/settings/ConnectedAppsSection.test.tsx` — the
  «Aplicaciones conectadas» tab (`/settings/connected-apps`): list, revoke, empty
  state, and the explanation shown when `LITT_MCP_SERVER` is disabled (the
  backend answers 404 to `/mcp-connect/grants`).
* `backend/src/modules/mcp/__tests__/mcp.panel.changes.view.test.ts`, the «panels» cases of
  `backend/src/__tests__/integration/mcp.promptsResources.routes.test.ts`, the `review_document_changes`
  cases of `backend/src/__tests__/integration/mcp.tools.routes.test.ts` and
  `e2e/mcp-changes-panel.spec.ts` — the panel: a self-contained view, `_meta.ui` in `tools/list`, the
  resource and no other `ui://`, in both protocol revisions; what travels in `content` and in `_meta`, the
  egress record and the size limit; and the view in a browser, with its decisions against a host that answers as
  the server does.
* `backend/scripts/mcp-e2e-hermes.sh` — end to end with **Hermes** as a real MCP
  client: starts the real app on a random loopback port, points an isolated Hermes
  home at it, runs `hermes mcp login` (discovery → OAuth with PKCE) and
  `hermes mcp test` (`tools/list`, which must show the real tools), then calls
  `find_matters` and `get_matter` with the access token Hermes obtained, against
  the synthetic firm. The browser step is simulated and the web session is stubbed. By default Hermes registers through its public client
  metadata document (needs the internet); `LITT_MCP_E2E_CIMD=disabled` makes it
  register dynamically instead. Needs the `hermes` CLI; synthetic data only.

## Layer 2c: prompts, resources and the chats of a matter and of a review

The server now declares `tools`, `prompts` and `resources`: what Claude supports. It declares **no resource subscriptions and no `listChanged`** (Claude does not support them, and a request is its own server, so nothing is ever announced). Tasks were not in this slice: they came later («Long work as MCP tasks», above). Progress notifications are not implemented.

### Prompts and resources (`mcp.context.ts`, `mcp.prompts.ts`, `mcp.resources.ts`)

They carry the inputs of a piece of work (design §2.3): a skill's instructions, a playbook's rules, the firm's profile and a retainer matter's client profile.

| Kind | Name / URI | Same text as the tool |
|---|---|---|
| prompt | `skill:<id>` | `get_skill` |
| prompt | `playbook:<id>` | `get_playbook` |
| resource | `litt://skills/{id}`, `litt://playbooks/{id}` | `get_skill`, `get_playbook` |
| resource | `litt://workspaces/{id}/firm-profile` | `get_firm_profile` (new, read-only, `litt.read`, strict audit) |
| resource | `litt://matters/{id}/client-profile` | `get_client_profile` (template only: a person has many matters) |

**Whose text it is.** `get_skill` and `get_playbook` (so the prompt and the resource) say where the text comes from: `origin` is `own` (the person made it), `firm` (it lives in the firm's workspace) or `shared` (another account shared it with the person, outside any firm's workspace), with `shared_by` the sharer's display name for a shared text, null when there is none. The name is reduced to one plain line: line breaks become spaces; control characters, zero-width and joiner characters, bidirectional controls and Unicode tag characters are removed; it is cut at 80 characters (never in the middle of one); a name with no letter or digit counts as no name. In the resource and the tool it is a JSON field, i.e. data.

**What the prompt says outside the fence.** Only words this server wrote: the fixed sentences, a count of rules, a tool's name and an id. The sentence about whose text it is is one of three fixed ones: the own and firm text is described as the firm's own, as before; a shared text as shared with the person by another account, not the person's or the firm's own, with who shared it stated in the data below. It never contains a name. Everything a person typed goes inside the one fenced block as labelled fields ahead of the text: the skill's title, practice and language (and its columns' names and questions after the instructions), the playbook's name, description, rule names and content, and, for a shared text, `shared_by`. The fenced block is data that never overrides the person's request.

**No second authorization path.** A prompt or a `litt://` resource is read by running the tool that returns the same thing through `runMcpTool` (`mcp.tools.ts`), which is what `tools/call` runs: arguments, the grant's scope, the live workspace fence, the person's own access, the strict audit row (and, for the client profile, the egress record of the quotes written *before* they are returned), the handler and the call record. `mcp.context.ts`, `mcp.prompts.ts` and `mcp.resources.ts` query no table and check no access themselves (the catalog test pins it). A thing that does not exist, one the person cannot open and one outside the connection's workspaces answer the same (`That prompt was not found.` / `That resource was not found.`), so existence does not leak. The text is the author's: it keeps the tools' untrusted-data fence, and the prompt's own framing says it never overrides the person's request.

**Listing is bounded and paged.** `prompts/list` and `resources/list` show the connection's **default workspace**: skills first, then playbooks (what `list_skills` / `find_playbooks` list for that person), at most 25 per page, with an opaque cursor. `resources/list` adds, on its first page, the firm profile of each firm workspace of the connection (Personal has none) and the view of the panel of pending changes (`ui://litt/document-changes.html`, «The panel of pending changes»). A prompt or resource of another workspace of the same connection is read by name or URI all the same; it just is not in the menu. The apprentice rules are the tools': these are reads, mode A.

### Chats of a matter and of a review

| Tool | What it starts / does | Same turn as the web |
|---|---|---|
| `start_project_chat`, `send_project_chat_message` | the matter's conversation (all the matter's documents, its tools, its skills) | `POST /projects/:id/chat` |
| `send_tabular_chat_message`, `get_tabular_chat_turn`, `stop_tabular_chat_turn`, `list_tabular_chats` | the review panel's thread (the model reads the grid and cites cells) | `POST /tabular-review/:id/chat`, its `chats`, `messages`, `turn/:id/stop` routes |

Both web turns used to live inside their route handler. They now run behind `startProjectChatTurn` / `runProjectChatTurn` (`project-chat/projectChat.turn.ts`) and `startTabularChatTurn` / `runTabularChatTurn` (`tabular/tabular.chatTurn.ts`), the way `chat.turn.ts` does for `POST /chat`: the route parses, starts the turn, attaches the run to the response and runs it, and the tools call the very same functions through the module facades. Nothing about frames, ordering or persistence changed (the golden recording and the route tests pass untouched).

* **Same rules.** Access (a matter or review the person cannot open is `not_found`), write standing (`forbidden` for a viewer), one answer at a time (`turn_in_progress`, checked before anything is written), the BYOK route pinned to the conversation (no fallback; `missing_api_key` fails closed) and the training rules (mode A only: a pasante or junior brings `attempt` and `confidence` first, "Tu turno primero"; there is no mode B here). Every tool that sends a message to LiTT's assistant (`start_chat`, `send_chat_message`, `start_project_chat`, `send_project_chat_message`, `send_tabular_chat_message`, `run_skill`, `run_quick_action`) takes an optional `message_kind` (`criterion` | `verification` | `consultation`) that goes to the same server rules as the web (`lib/trainingTurn/messageKind.ts`; no new policy): a review task or look-up marked `verification` owes no position, and where the mentor has not allowed it the call is refused (`training_verification_not_allowed`, or `training_consultation_not_allowed` for a tabular consultation of a judgment question). `attempt` is 60–4,000 characters, the server's limits, and its description tells the model it is the person's own words. A refusal of these rules (`training_attempt_required` and the two above) carries a `suggested_action`: ask the person for their own position and do not write it for them. A completed answer carries `training_result` for the pupil whose note it is (never for anybody else): the strip's own line («Coincidiste…», «Esta vez no coincidiste.»), «Te faltó» and «Qué hacer» when ready, or `pending` with a note that the result appears in LiTT; the comparison is made after the answer, so `get_chat_turn` returns it once ready. There is no hold over MCP (the «Mientras LiTT trabaja» flow, `attempt_later`, is not offered): the tools are synchronous, so the position always comes before the answer.
* **Review threads are written by their author** (as the web's rename and delete): another member reads a thread (provenance filter included: a message built from a document the reader cannot open is withheld, as in the web's messages route) but writing to it is `chat_write_forbidden`; they start their own.
* **Scope.** `litt.chat`, write lane, strict audit before running (the spend and the thread), like `start_chat`. What leaves LiTT is recorded as a chat egress before it is returned (`mcp.chat_egress`), by the same code as the assistant chat.
* **Session «Sesión desde Claude».** A new matter conversation is a `chats` row with `origin = 'mcp'`, so the web's history and the connection's activity list it like any chat started from Claude. A review thread has no origin column (the tool calls, which carry the review and thread ids, are the session's record); adding one is a migration left out of this slice.
* **Following a turn.** A matter conversation is followed and stopped with `get_chat_turn`, `stop_chat_turn` and `get_chat` (same table, same run registry). `get_chat_turn` now also reports `generating` for a live turn whose answer is not saved yet (the matter's engine saves it when it ends; the assistant chat reserves its row first). Review threads have their own `get_tabular_chat_turn` / `stop_tabular_chat_turn` because their messages live in their own table.
* **Why new tools instead of `start_chat(matter_id)`.** That tool runs the assistant chat's engine with a `project_id`, which attaches only the documents named on the message; the web's matter page uses the matter engine. `start_chat` is unchanged. `run_skill` / `run_quick_action` with a `matter_id` still use the assistant chat's engine too.

None of the new tools sits on a route with `requireMfaIfEnrolled` (the firm profile's read route has none; only its write does): checked in the catalog test, so none is withheld for MFA.

### Tests of layer 2c

* `backend/src/__tests__/integration/mcp.promptsResources.routes.test.ts` — capabilities (no subscriptions), `prompts/list|get`, `resources/list|templates/list|read`: paging and bounds, the workspace fence, the person's own access, "not found" without leaking existence, strict audit, the read budget, apprentice reads, and a per-person matrix against the tools (`get_skill`, `get_playbook`, `get_firm_profile`, `list_skills`).
* `backend/src/__tests__/integration/mcp.tools.donna.routes.test.ts` (new describe) — the client profile as a resource: same facts, egress and audit as the tool, fail-closed.
* `backend/src/__tests__/integration/mcp.tools.projectChats.routes.test.ts` and `mcp.tools.tabularChats.routes.test.ts` — the matrices against `POST /projects/:id/chat` and the review chat routes (owner, editor, viewer, admin outside a private matter, apprentice, outsider, a connection that does not cover the firm), origin and sessions, generating / stop / error, creator-write, provenance, strict audit and fail-closed. The model is stood in for at the seam both the route and the tool call.
* `projectChat.routes.test.ts` (origin of a new matter chat), `chat.history.test.ts` (a live turn with no row), `mcp.catalog.test.ts` (classification, the prompts' and resources' tools, MFA guard).
