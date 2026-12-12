# LiTT Project Status

> Canonical operational status for this fork. Kanban cards are execution receipts,
> not the project roadmap or source of truth. Dated history up to 2026-11-19 (deploy `20261119c`) is in
> [`PROJECT_STATUS_HISTORY.md`](PROJECT_STATUS_HISTORY.md).

**Last reconciled:** 2026-12-01<br>
**Repository:** `IvanJS17/litt` (standalone since 2026-10-23; previously the GitHub fork `IvanJS17/mike`)<br>
**Upstream:** `Open-Legal-Products/mike` (fetch-only; pin and intake in [`UPSTREAM_POLICY.md`](UPSTREAM_POLICY.md))

## In production

- **Service:** <https://litt.asteroitt.com>, closed beta by invitation.
- **Deploy:** `20261201d`, tag `prod-20261201d`, commit `e741d46f9` (full SHA
  `e741d46f93877af991043066d05d4fbce4b803b9`, the merge of #428). Previous deploys:
  `20261201c` (`c5c42213c`, the merge of #426), `20261201b` (`f2f062dee`, the merge of #416),
  `20261201a` (`93add770a`, the merge of #413),
  `20261130a` (`3daffbbab`, the merge of #404) and `20261128g` (`7dc1454bd`, the merge of #392).
  Among earlier deploys: `prod-20261128a` to `prod-20261128f` (`20261128f` is `ae9a4424f`),
  `prod-20261127a` and `prod-20261127b`, `prod-20261126a` to
  `prod-20261126e`, `prod-20261119a` and `prod-20261119b`,
  `prod-20261118a` to `prod-20261118e`, and `prod-20261117a` to `prod-20261117i` (see
  [`PROJECT_STATUS_HISTORY.md`](PROJECT_STATUS_HISTORY.md)). Each deploy is tagged
  `prod-YYYYMMDDx`.
- **Contents:** every merged pull request up to #428 is in a deploy. #258 and #259 shipped in
  `20261119b` and `20261119c`. Shipped since `20261119c`:
  - `20261119e` (`27b776f7b`): #257, review notes for #249 to #253; #260, the Word add-in
    chooses a model before a chat, with a guide; #261, AI proposals of new obligation rules
    from a law text ([`obligation-rules.md`](obligation-rules.md)); #262, MCP tools for scanned
    reading and case-file split; #263, review notes for #258, #259 and #262; #264, MCP prompts,
    resources and matter and review chats; #265, status documents and an export escaping note;
    #266, a cap on heavy MCP jobs (2 per person, 4 overall); #267, review notes and rollback
    documentation.
  - `20261119f` (`2be682e76`): #268, the deploy keeps the previous image, the space check uses
    the real footprint, LibreOffice runs without a GUI; #269, trainees do not request or decide
    AI rule suggestions and proposals.
  - `20261119g` (`1c796cce0`): #270, ready playbooks linked to request types; #271, rule
    suggestions from all documents, with yes/no questions.
  - `20261119h` (`1e266ac75`): #272, review notes for #269 to #271; #273, AI tokens, engine and
    cost per call; #274, Terms and Notice of 2026-11-20 (Donna classifies with Jev); #275, every
    new request is classified by Jev and the firm's AI drafts ([`request-triage.md`](request-triage.md)).
  - `20261124a` (`462972364`): #276 and #277, the home, privacy and terms pages are indexable
    and the render assets of public pages can be fetched; #278, one trusted source for the
    client address used by rate limits; #279, the managed-account restriction holds regardless
    of the accepted legal version; #280, organization changes require the second factor; #281,
    what is read and counted before sign-in is bounded; #282, the identity service's longest
    e-mail code; #285, signing out everywhere ends connected applications; #286, a connection's
    chat turns use only what the connection holds; #287, a connector's credentials and OAuth
    sign-in are bound to its server; #288, derived copies are judged by the documents they were
    built from; #290, a tool call's audit entry names only what the call may act on; #293, model
    answers and stored text are read in linear time behind size caps; #294, integration of the
    reviewed fixes #278 to #293; #295, dependencies updated where advisories were open; #303,
    the reader's access is re-checked when stored answers, runs and training views are read;
    #304, the end of the last answer is clear of the fade above the message box; #305, playbook
    work runs on the key the person chose.
  - `20261124b` (`da2af74e0`): #306, a playbook dialog waits for the key list before it
    submits; #307, images from other sites are drawn as links in every Markdown renderer; #308,
    the assistant's playbook review runs on the conversation's key; #309, sign-in, invitation and
    confirmation flows are consistent; #310, work a connected app starts runs on the workspace's key.
  - `20261124c` (`3c056c1e2`): #312, workflow actions are pinned by commit and the load-test
    workflow's token is limited; #313, the document viewers compile WebAssembly under the page policy.
  - `20261124d` (`bc808726a`): #314, tests and written rules keep the corrections in place; #315,
    the PDF viewer reads its standard fonts from the app.
  - `20261124e` (`8a11028c1`): #316, scanned PDF pages are drawn; decoders, character maps and
    colour profile are served by the app.
  - `20261125a` (`adc92a4bb`): #311, one request has bounded memory and work in the shared
    process; #319, a Donna run takes its place before anything is sent, with a daily cap per
    person and an audit record for the switch.
  - `20261125b` (`4c3103bf4`): #317, child processes receive an allowlisted environment; #318,
    uploaded PDFs, playbook sources and web PDFs are read in the parser process; #320,
    invitations and playbook shares follow or end when an account changes its address; #321,
    closed-client follow-ups.
  - `20261125c` (`db836c373`): #323, in a firm's workspace, «delete all» removes only what the
    person could delete one item at a time.
  - `20261125d` (`f924d7baa`): #322, a running turn asks again, at each document it reads or
    creates, whether the person may; #324, Office XML is read once, forward only.
  - `20261125e` (`046c6488e`): #325, the training approach block folds while the answer is read.
  - `20261125f` (`d36871158`): #326, the firm's rules on keys, models and playbooks hold where
    the work runs; #327, work that runs on stops for an erased account, and readers are checked
    when they read; #328, one request does not hold the shared API process or the shared job queue.
  - `20261126a` (`159454459`): #330, a workflow or playbook shared by another account is
    delivered as shared.
  - `20261126b` (`18d9a8871`): #333, a poll of the job queue does not run its kind-scoped arm; #334,
    queue tests count only their own rows; #335, a citation is stored under the document it cites.
  - `20261126c` (`e78c241f6`): #329, a component's timers end with it; #331, a turn in progress
    and the training screens are read only by who can open the sources; #332, only the attempt
    that ends an upload job queues the cleanup of its objects; #336, status documents.
  - `20261126d` (`fd197fc5e`): #337, account erasure removes unfinished-upload objects, and AI
    review records are read behind the project gate; #341, upload claims are fair across
    accounts; #342, connectors ask the person before they write, by default; #339, a new upload
    is refused when the storage space is full (storage quota, part 1).
  - `20261126e` (`7fc92edfc`): #338, stored document text is read in bounded slices and searched
    within a time budget; #340, provider errors stay out of the log, with four small privacy
    and verification ports from upstream.
  - `20261127a` (`a6e5ad4cc`): #344, Word chats are judged when read, and one function decides
    which training works a reader sees; #343, anonymous password-reset and sign-up mails are
    capped per address and per hour; #345 and #346, the processes that open uploaded files run
    as their own unprivileged user, and a conversion whose PDF could not be written fails (the
    backend container now runs under an init, with three capabilities: the API and the
    readers run without root, and the init, the container's first process, stays root to
    pass the stop signal;
    [`deployment.md`](deployment.md)); #347, in invitation-only mode a recovery mail goes only
    to a finished account or a current invitation; #348, a running table generation asks, for
    each row, whether its person can still open the documents; #349, status documents.
  - `20261127b` (`9c4f9782b`): #351, the backup script keeps the database dump private to its
    account (a deploy does not install that script; the operator installed it on the
    production server with this deploy, [`deploy/prod/README.md`](../deploy/prod/README.md),
    §7); #352, a watcher's refusal that throws is contained, and the reader helpers act only
    for an accepted reader identity; #353, a password set through LiTT (the invitation's
    password step, a recovery or Settings) is recorded on the account; #355, the deploy
    procedure stages the script and the release tree in a directory made for that deploy and
    private to the account, and the deploy script checks what it was given before it changes
    anything on the host (the seven-argument invocation,
    [`deploy/prod/README.md`](../deploy/prod/README.md), §1); #356, text from outside is
    trimmed and scanned at a cost proportional to its length; #357, a person's citation
    checks on the platform's key have a daily number (2,000 by default;
    [`citation-support-check.md`](citation-support-check.md)); #358 and #363, client rows for
    connected applications that no connection refers to have a number (10,000 by default)
    and a clean-up, `GET /oauth/authorize` has its own limit per address, and the token
    endpoints never create a client ([`mcp-server.md`](mcp-server.md)); #359, a person can
    read the use of their personal storage space, and a firm's owners and administrators
    the firm's; #360, vector images of a Word file are shown from an inert source in the
    Word viewer and editor ([`docx-preview-engines.md`](docx-preview-engines.md)); #361, the
    numeric settings of the connected-applications server are taken only when written as a
    whole number in plain digits, and the background citation check never throws; #364,
    `deploy/prod/compose.yaml` passes `LITT_CITATION_CHECK_DAILY_MAX_PER_PERSON` and
    `LITT_MCP_UNAPPROVED_CLIENTS_MAX` to the backend with their defaults (2000 and 10000);
    #350, #354 and #362, status documents.
  - `20261128a` (`0577c9b89`): #365, the numeric settings read by `envInt` and the MCP server
    are taken only when written as a whole number in plain digits; anything else uses the
    setting's default
    ([`deployment.md`](deployment.md)); #366, the clean-up of unapproved
    connected-application clients keeps a client whose approval screen a signed-in person
    has open; #368, a client is marked in use only by a successful token exchange, and
    rate-limit windows have a ceiling; #367, Settings show the use of the storage space, each
    person their own and a firm's owners and administrators the firm's; #374, opening an
    upload says when the space the files go to is almost full, from 80 % of its limit, to
    the person whose space it is; #369, a person whose password sign-in is being refused has
    a way in through the password-reset mail; #370, the current Terms are required by the
    server at every entry, not only by a screen (`AGENTS.md`, Security rules, 12); #371 and
    #373, withdrawing an invitation blocks, without deleting it, the unfinished account that
    invitation created, inviting the address again lifts the block, and a withdrawal looks
    at the account again once its invitation is gone
    ([`organization-offboarding.md`](organization-offboarding.md)); #372, the repairs of one
    playbook operation share one time budget.
  - `20261128b` (`d735cad31`): #376, the wording of the storage notices and tests that
    were missing; #378, a sign-up value does not open a session for an account an
    invitation created while sign-up is by invitation only, a global sign-out the
    identity service refuses is an error, and a database gateway error without an error
    object is an error ([`deployment.md`](deployment.md)); #377, the stored content of a
    sealed version is never rewritten: accepting or rejecting a change, replacing its
    file and the assistant's later edit within a turn write a new version that keeps the
    seal ([`training.md`](training.md)); #375, status document.
  - `20261128c` (`f8cb094b6`): #380, a copy of a stored document asks the destination
    storage space before anything is written, as an upload does: the copy into a project
    or into workflow assets, a new version taken from another document, the assistant's
    copies and the import of a workflow add-on ([`deployment.md`](deployment.md)).
  - `20261128d` (`247428857`): #379, the chat engine asks again during a turn: the chat
    of a table review checks the review at every read of its cells, a turn a connected
    application starts does not feed the memory, and when the connection that started a
    turn has ended the turn stops with its subagents and is stored as stopped
    ([`mcp-server.md`](mcp-server.md)).
  - `20261128e` (`7e77bcfa4`): #382, a new version made from a held version stays held,
    whoever makes it, in the application's editors and the assistant's first edit of a
    turn ([`training.md`](training.md)); #381, a data download says when something was
    left out because the holder cannot open it today, with a count per kind, and the
    operator guide says what changes when a private matter is made public
    ([`backend-architecture.md`](backend-architecture.md),
    [`organization-offboarding.md`](organization-offboarding.md)).
  - `20261128f` (`ae9a4424f`): #383, review follow-ups of #377 to #382 and the status document;
    #384, an upload attempt writes its document version only while it holds its job (migration
    `20261128_01_litt_upload_version_holds_job.sql`, [`deployment.md`](deployment.md)); #385, a
    message a connected app writes carries a mark, for the person and for the assistant (migration
    `20261128_02_litt_message_origin.sql`, [`mcp-server.md`](mcp-server.md)); #386, a regression
    test for the upload job's version write (no production change); #387, conversation reads do
    not return the id of the connection a conversation or a message came from
    ([`mcp-server.md`](mcp-server.md)).
  - `20261128g` (`7dc1454bd`): #388, text placed inside a nonce fence for a model cannot carry the
    nonce or a reserved fence tag in any written form; #389, the migration runner's filename check
    reads the whole listing before it answers; #390, fencing a long text gives other requests
    their turn; #391, the local ledger adoption check reads its list without a pipeline; #392, the
    memory fences use the shared neutralization.
  - `20261130a` (`3daffbbab`): #404, the merge of #400 to #403 (bounded references and a ceiling in the
    synchronous fence, single-line fields in prompts, shell scripts under `pipefail`, three tests made
    independent of host load); no migration.
  - `20261201a` (`93add770a`): #413, the merge of #405 to #411 and a documents commit (described under
    open items); migrations `20261130_01_litt_activation_checks_base.sql` and
    `20261130_02_litt_db_jobs_claim_reads_what_it_claims.sql`.
  - `20261201b` (`f2f062dee`): #416, the merge of #412, #414 and #415. #412, the upload job's cleanup keys are
    computed from its rows, and the table test double answers like the database client; #414, dependency
    versions of the three workspaces and two workflow action pins; #415, the LiTT proxy block removes the other
    client-address headers and keeps one `X-Forwarded-For`, sets no connection cap, and `compose.yaml` passes
    the settings the servers read. No migration.
  - `20261201c` (`c5c42213c`): #426, the merge of #417 and #425 and a documents commit. #417, changes to who can
    reach a matter, a conversation, a tabular review or a workflow, and to mentors and pupils, ask the second
    factor; #425, a member's monthly limit on jobs run with the firm's key. One migration,
    `20261201_01_litt_firm_key_member_limit.sql` (306 before, 307 after).
  - `20261201d` (`e741d46f9`): #427, documents; #428, the assistant's document copy and the import of a workflow
    add-on ask the store for the source's size before they read it, the backend no longer depends on
    `libreoffice-convert`, and five test files stop depending on how busy the machine is. No migration.
- **In review:** T20, Word add-in chats in a chosen workspace (Personal or a firm), adapted from
  upstream #652 without its organization purge (ledger §38; migration
  `20261210_01_litt_word_chat_workspaces.sql`; owner decision O13, 2026-12-09). The firm purge
  stays a stub that returns 0 and a firm still cannot be deleted (`0A000`).
- **Merged, not deployed:** nothing up to #428 is undeployed. The current deployment is `20261201d`.
- **Health:** production verified after `20261201d`: the health endpoint reports that commit; the LiTT containers
  that have a health check are healthy; the public pages answer; the connected-applications endpoint answers
  `401` without a token; the other domains of the shared proxy answer as before; the backend image has no
  `libreoffice-convert` and has `soffice`; the live proxy block is byte-identical to the repository's and still
  refuses a 70 MB request body with `413`; 307 migrations, none applied; no error line in the backend since it
  started; a backup was taken before the deployment and its dump is private to its account. Not checked after
  this deployment: any signed-in flow, a copy made by the assistant, the import of a workflow add-on, a
  conversion. After `20261201c`: the health endpoint reported that commit; the LiTT containers
  that have a health check are healthy; the public pages answer; the connected-applications endpoint answers
  `401` without a token; the other domains of the shared proxy answer as before; the migration is recorded; the
  new column exists and no member has a limit; the reservations table has row security, no rows, no access for the
  anonymous or signed-in database roles, and insert without update for the server role; the two functions are
  executable by the server role only; no error line in the backend since it started; a backup was taken before the
  deployment with the release's backup script, and its dump is private to its account. Not checked after this
  deployment: any signed-in flow, setting a limit, a refused job, an upload, a chat, the second-factor prompt on a
  sharing screen. After `20261201b`: the health endpoint reported that commit; the live proxy block was
  byte-identical to the repository's; a 70 MB request body was refused by the proxy with `413` and a small one
  passed; the backend received the optional settings' names. After `20261201a`: the health endpoint reported that
  commit; no backend errors since the backend started; the activation function has its three-argument form only;
  the removal function is executable by the service role only; the claim index exists; the API layer reloaded its
  schema; no document is left without a current version; no version was left behind by the seconds between the
  migration and the new backend; the other
  domains unchanged. The same basic checks held after `20261201a` (containers healthy, public pages, `401` without
  a token, backend under an init with `cap_drop: ALL`, started without a settings or extraction warning, backup
  before the deployment). Not exercised in production: no real save or queued job crossed the new functions at
  verification time (the queue was empty). The owner's check as a user in production is still not run (see the
  open items). After `20261130a`: the health endpoint reported that commit, there were no backend errors, and the
  other domains of the shared proxy were unchanged. The conversion of a synthetic `.docx` inside the container was
  last run after `20261127a`.
- **Migrations:** 307 files in the repository, 307 applied in production. `20261201d` carried none. `20261201c` applied
  `20261201_01_litt_firm_key_member_limit.sql` (306 before, 307 after). `20261201b` carried none (306 before and
  after). `20261201a` applied `20261130_01_litt_activation_checks_base.sql` and
  `20261130_02_litt_db_jobs_claim_reads_what_it_claims.sql` (304 before). `20261128f` applied
  `20261128_01_litt_upload_version_holds_job.sql` and `20261128_02_litt_message_origin.sql`; `20261127b`,
  `20261128a` to `20261128e`, `20261128g`, `20261130a` and `20261201b` carried none. The runner applies every file
  the ledger does not list, in name order.
- **Access:** invitations are issued by platform administrators (`PLATFORM_ADMIN_EMAILS`).
  Beta statistics are for platform administrators only, counts only, audited
  ([`beta-stats.md`](beta-stats.md)).
- **Deploy and backup procedure:** [`deploy/prod/README.md`](../deploy/prod/README.md).

## What is on and off

| Capability | Production state | Notes |
| --- | --- | --- |
| Firm tenancy, matters, training, playbooks, document conversion and comparison | on | Layers 1 to 4. See [`training.md`](training.md), [`playbooks.md`](playbooks.md), [`document-conversion.md`](document-conversion.md), [`document-compare.md`](document-compare.md). |
| Scan reading (OCR) | on, optional | LandingAI with the person's or the firm's own key; no platform key. Also an MCP tool, `read_scanned_document`, since `20261119e` (#262). [`document-ocr.md`](document-ocr.md), [`mcp-server.md`](mcp-server.md) |
| Split a case file | on | Layer 7. A browser run with a real case file is not done. Also MCP tools `propose_case_file_split` and `create_split_documents` since `20261119e` (#262). [`document-split.md`](document-split.md), [`mcp-server.md`](mcp-server.md) |
| Citation support check (TypeSafe Jev, silent) | on (`LITT_CITATION_CHECK=enabled`) | Web chat, project chats, Word cloud chat, tabular cells and tabular chat, playbook drafts. Each person can opt out. The lawyer sees no result. Legal wording for cells and drafts is not yet confirmed (TD-047). [`citation-support-check.md`](citation-support-check.md) |
| Client profile (with assisted extraction and batch review), matter requests, deadline radar, obligation rules, retainer report | on (no flag) | Client profile and radar since the 2026-11-16 release; assisted extraction, obligation rules and retainer report in `20261117d`; batch review of proposed facts in `20261118c` (#251). AI rule suggestions since `20261119b` (#258), new-rule proposals from a law text since `20261119e` (#261), and suggestions from all documents with yes/no questions since `20261119g` (#271). [`client-profile.md`](client-profile.md), [`matter-requests.md`](matter-requests.md), [`deadline-radar.md`](deadline-radar.md), [`obligation-rules.md`](obligation-rules.md), [`retainer-report.md`](retainer-report.md) |
| Request triage (Donna triage) | on (no flag) | Jev classifies each new request and the firm's AI drafts, since `20261119h` (#275); playbooks linked to request types since `20261119g` (#270); a daily cap per person and the run reservation since `20261125a` (#319). Per-project switch `donna_enabled`, on by default. [`request-triage.md`](request-triage.md) |
| Model choice before a chat; model and reasoning guide in the selector | on (no flag) | Since `20261117g` (#240). The guide is checked against the providers' official model pages. Anthropic liveness, the previous-model notice and GLM reasoning levels since `20261117h` (#242). The Word add-in chooses a model before a chat since `20261119e` (#260). |
| OpenRouter streams with long pauses | on | `STREAM_CHUNK_TIMEOUT_MS=180000` in production since `20261117f` (#238). |
| Storage space limit and use | on | A new upload is refused when the space is full since `20261126d` (#339). The use can be read since `20261127b` (#359); Settings show it, and opening an upload says when the space is almost full, since `20261128a` (#367, #374). A copy of a stored document asks the same space since `20261128c` (#380). Defaults: 10 GiB per member, shared by the firm, and 2 GiB for a personal space. [`deployment.md`](deployment.md), [`settings-map.md`](settings-map.md) |
| Current Terms required by the server | on | Since `20261128a` (#370): a signed-in request or a connected-application tool call, prompt or resource read from a person who has not accepted the current version is refused (its handshake and tool list still answer), except the routes listed in `backend/src/lib/termsGate.ts`. [`backend-architecture.md`](backend-architecture.md) |
| Firm profile, settings map, managed accounts, text size, Light/Dark/Auto theme | on | [`firm-profile.md`](firm-profile.md), [`settings-map.md`](settings-map.md), [`managed-accounts.md`](managed-accounts.md), [`design-system.md`](design-system.md) |
| Notion and Airtable connectors (per person and per workspace) | on | Suggested one-click MCP presets. No firm-shared connector. [`connectors.md`](connectors.md) |
| LiTT MCP server (`/mcp`, OAuth) | **on** (`LITT_MCP_SERVER=enabled`, since 2026-11-17, release `20261117c`) | Host `https://mcp.litt.asteroitt.com`. Tools `create_matter` and `create_note_document` since `20261118c` (#250); the server icon is in `initialize`. Layer 2a (workflows, quick actions, compare, convert) since `20261119c` (#259); layer 2b (scanned reading and case-file split) and layer 2c (prompts, resources, matter and review chats) since `20261119e` (#262, #264); the cap on heavy jobs since `20261119e` (#266). Live checks pass: AS metadata (PKCE S256, CIMD), protected resource metadata, `401` with `resource_metadata` without a token, dynamic registration `201`, authorize `302` to the consent page, bad token `400`, other paths `404`. Registration first failed with `42501` (missing `service_role` grants), fixed by PR #229. **Real Claude/ChatGPT test pending** (owner account, login and a tool call not yet run). [`mcp-server.md`](mcp-server.md) |
| Chat subagents, web search | on (compose default `enabled`) | [`subagents.md`](subagents.md), [`web-search.md`](web-search.md) |
| Account links (sign-up confirmation, e-mail change, password recovery) | on | Work in any browser since `20261118a` (#247) and `20261118c` (#249). |
| Connected apps (Settings) | on | Redesigned in `20261118d` (#252); review notes in `20261118e` (#254). |
| Public landing | on | Formación (layers 1 to 4, including the gym) and the guides inside the app since `20261118e` (#253). The home, privacy and terms pages are indexable and the other pages are noindex since `20261124a` (#276, #277). |
| WhatsApp link (a firm's own number as a linked device; groups assigned to a matter) | **off** (`WHATSAPP_ENABLED=false` and no Compose profile), built in a pull request not yet merged | Slice 1 of the WhatsApp channel: link by QR in Ajustes del despacho › WhatsApp, status and alerts, group list and assignment, in-app guide. No message content is stored or sent to Donna yet (next slice). The connection runs in its own process (`litt-whatsapp`, profile `whatsapp`). A real phone pairing is an owner test, not yet run. [`whatsapp.md`](whatsapp.md) |
| WhatsApp → Donna (W-3: messages and files of assigned groups) | **off** with the link; built in a pull request not yet merged | Assigning a group is the acceptance. In an iguala each petition becomes a Donna request (email «directo a Donna» intake, counts toward the cap); in any other matter files are saved as documents and the text becomes one document per group per day, no requests. Batches close after 10 quiet minutes. Pictures and voice notes: see the next row. No antivirus (owner decision pending). Nothing is ever sent to the group. [`whatsapp.md`](whatsapp.md) |
| WhatsApp → Donna, pictures and voice notes (layer 5, point 4) | **off** with the link for a group; a matter's own upload works without it; built in a pull request not yet merged | Pictures (jpg, png, webp; HEIC from a group becomes JPEG in the isolated process) are read by the firm's Donna model on the firm's key when it is known to read images, else «imagen sin leer»; voice notes and audio files are transcribed with the firm's OpenAI, Mistral or Groq key (that order), else «nota de voz sin transcribir», and Ajustes del despacho › Notas de voz gives the 3 steps to add Groq. Never a platform key; no other model. Audited as `llm.egress`, counted in `ai_call_usage`, 200 reads a firm a day. The WhatsApp worker's memory is 768m for HEIC. [`media.md`](media.md) |
| Google Drive, Gmail, Calendar | **off** | No Google OAuth client exists; the owner postponed Google work. [`google-workspace.md`](google-workspace.md) |
| Microsoft 365 and Dropbox connectors | not built | Announced as in design. No code. |

The repository defaults are `disabled` for `LITT_CITATION_CHECK` and `LITT_MCP_SERVER`, and `false` for `WHATSAPP_ENABLED`,
in `deploy/prod/.env.example` and `deploy/prod/compose.yaml`; production sets them
through its own `.env`.

## Open items

- **Owner decisions 2026-12-12 (open PR `feat/owner-decisions-20261212`):** (2) production refuses to
  start (API and worker, non-zero exit) with `EXTRACTION_ISOLATION=off`; development and tests may
  still turn it off. (3) A person's Word chats in a firm stay with the firm when they leave it
  (`word_chats.archived_at`, migration `20261212_01_litt_word_chat_departure.sql`; review reserve
  560-R2); nobody else reads them yet, nothing is deleted. (1) «Ver» on an answer's edit card, format card and document chip opens the
  document's current version ([`document-editing.md`](document-editing.md)). See [`deployment.md`](deployment.md) and `deploy/prod/README.md`.

- **Version truth follow-ups (open PR, after #572):** a Word save moves the tab, header and version menu
  to the saved version; «Cargar la versión actual» moves the explorer; a window that learns the turn was
  undone withdraws all its cards (derived from the head). See
  [`document-editing.md`](document-editing.md) «One path for a change of version». The
  conflict-only notice (the save met a conflict and no waiting version is known) names no one.

- **PR `fix/undo-aftermath` (design pass findings N7, N8 and the fold note, card t_f8877d4b), not
  merged yet.** After «Volver a la versión anterior» the whole screen moves to the restored version
  through one client path (`documentVersionChanged`, see [`document-editing.md`](document-editing.md)):
  explorer, tab (keeps «V1»), header, cards («Retirado»), what opens later; the viewer's newer-version
  notice no longer blames the assistant and always offers «Cargar la versión actual»; focus and
  announcement of the confirmation; the explorer's fold protects the centre panel in layout B
  ([`design-system.md`](design-system.md)). No e2e: the e2e stub model has no edit tool.

The authoritative list is [`TECHNICAL_DEBT.md`](TECHNICAL_DEBT.md) (debt with exit
criteria) and [`followups.md`](followups.md) (technical follow-ups). The ones that
matter now:

- Design review t_51eca9a5, Word and citations (branch `fix/design-word-citations`, in review, not deployed): the Word
  pane decides keys and models by its active workspace like the web (B3), citations have the same phases and
  access in web, matter, table and Word (M4), a chat stopped while recording citations keeps that note after a
  reload (m3), one selector style in Word Settings (m5), «Citas» pills of at least 24 × 24 (m6), and the viewer
  fold judged on the panels' current widths, with focus to the rail and Esc closing editor popups first.
- Word editing, T18 option B ([`document-editing.md`](document-editing.md)): stage 1 (font,
  «format like», clean copy) and stage 2 part 1 (insert/delete of whole paragraphs keeping list
  numbering; «Volver a la versión anterior», one version per assistant reply) are in `main`.
  Stage 2 part 2 (comments, #564) is in `main`. Stage 2 part 3 (branch `feat/t18b-change-screen`, in
  review, not deployed): the change bubble and its decision by every revision id, right-click Accept/Reject in
  the viewer's read mode (`content.edit` only), the chat card ↔ document decision sync through the existing
  accept/reject route (no new route), and one XML validator for every kind of edit. With it T18 is complete
  under option B.
- Edit cards after the design review of 2026-12-11 (branch `fix/design-edit-cards`, in review, not
  deployed): the assistant's cards and «Volver a la versión anterior» offer only what the person can
  do (`content.edit`), every failed decision is told on the card, the card shows the whole figure or
  word, the tab follows the version a decision makes, and tracked format changes get a card that says
  where to decide them. Closes B1, M2, M3, M5, m1 (first bullet) and m4; see «The assistant's
  cards» in [`document-editing.md`](document-editing.md).
- Document viewer after the design review of 2026-12-11 (branch `fix/design-viewer`, in review, not
  deployed): a version conflict is one amber notice in the viewer with two ways out (no second error,
  in Spanish); the document opens to be read until «Editar», Esc leaves the editor and Tab never types
  while walking through it; F6 / Shift+F6 and «Saltar al contenido» follow the screen order; the editor
  speaks es-MX; the explorer folds by itself when the viewer would drop under 420px; both rails are
  42px. Closes B2, B4, M1 (viewer and table-read label), M6, m1 (second bullet) and m2. See
  [`design-system.md`](design-system.md) (Notices, Keyboard) and [`document-editing.md`](document-editing.md)
  («Read by default»).
- Design re-review of 2026-12-12 (branch `fix/design-recheck`, in review, not deployed): «Volver a la
  versión anterior» renders again (the React Compiler had frozen `useDocumentState`; hooks and lib now
  run compiled in unit tests, see [`frontend-testing.md`](frontend-testing.md)), the explorer comes
  back in layout B when the window widens (the fold is judged on the widths the person chose), the
  viewer's card follows `canEdit`, the card shows the server-widened figure (`display_deleted`, no
  migration), the stored `doc_edited` keeps `format_changes`, no English server sentence on the
  card's failure line, one notice per failed decision, and focus returns to the viewer after
  «Cargar la versión nueva». Closes N1 to N6, M2, M5 and B1 (viewer card).
- Matter workspace layout (branch `feat/workspace-layout-swap`, in review, not deployed): two buttons at
  the end of the viewer's tab bar put the chat in the center with the viewer on the right, and fold the
  viewer into a rail in its own place; the choice is kept per browser (`litt:workspace-layout`). Frontend
  only; see «IDE» in [`design-system.md`](design-system.md).
- Owner confirmation of the legal wording that covers citation checks on tabular
  cells and playbook drafts (TD-047). Those checks are already live.
- Real end-to-end test of the MCP server with Claude and ChatGPT, run by the owner
  (`LITT_MCP_SERVER=enabled` since 2026-11-17, host `https://mcp.litt.asteroitt.com`):
  login and a tool call not yet run. Mode B's run record does not name the reviewed version (TD-049).
- Legal sources through MCP (experimental, off by default): ContextLex MX is connected since
  2026-12-03/04 as a per-person OAuth connector (each person signs in with their own account,
  each firm pays its own, LiTT holds no key), with a switch per workspace, a closed read-only
  tool list, citations that reopen with the viewer's connection, and «Revisar fundamentos»
  (`review_foundations`); see `docs/connectors.md`. Integrated: «Cambios de ley»
  (`docs/law-alerts.md`): the system tool `list_dof_notices`, the per-iguala switch with its titular,
  the daily 08:00 America/Mexico_City sweep (one fetch per titular), stored notices and alerts, Jev's
  closed «¿le afecta?», the screen with its routes (N4) and the per-iguala counts (N5) are built; off by
  default, and nothing has run against the real service. Legal Data Hunter comes later on the same registry.
- Small follow-up: the latent `waitFor` pattern at `WorkspaceContext.test.tsx:433`.
- PostgREST memory grows slowly; contained by a 256 MiB limit with no swap. The
  re-measure due 2026-11-22 was not done (TD-048).
- Dependency advisories: `scripts/audit-allowlist.json` is empty, so the `dependency-audit` job accepts no
  exception (#410; no picomatch entry remains to review).
- Flaky tests (TD-050): #403 (2026-11-30) made `processLimits.test.ts`,
  `isolated.test.ts` and `dependencyCycles.test.ts` independent of host load, and #407 changed
  `uploads.storageLevel.test.ts` so that its search cannot meet a run of digits in an id by chance. TD-050 lists
  what remains: the tests that compare elapsed time with a fixed bound
  (`toolCallParsing.growth.test.ts`, `boundedJsonRepair.test.ts`, `workerEntrypoint.test.ts`,
  `buildExport.streaming.test.ts`, the random-text cases of `promptFence.test.ts`) and the keyboard case of
  `guides.test.tsx`.
- Dependabot pull requests open and not merged on 2026-11-30: #298, #300 and #394 to #399. #296, #297,
  #299, #301 and #302 were closed by Dependabot on 2026-11-30 (superseded). #207, #235, #236 and #237 are
  closed without a merge.
- `docxodus` 15.1.0 → 17.1.0 (2026-12-12, replaces Dependabot #525, which stays open until this merges): the focused docx
  tests pass unchanged except the two compare counts in `docxCompare.test.ts` (17.1.0 describes the edits better; see
  `document-compare.md`). The editor fixtures regenerate with the same `document.xml`, so none changed. Not deployed.
- Owner check after `20261201d`, not yet run: sign in, upload a Word file, open a chat that reads a long
  document, write into an existing conversation from a connected app, print an open Word file, and open the
  panel inside Word.
- Connector icon in Claude's connector list: it comes from the root domain's favicon, and
  `asteroitt.com` has none there, so a letter is shown. Open.
- Google: create the OAuth client and verify scopes before enabling any Google service.
- Not run yet: a browser flow of «Separar expediente» with a real case file.
- Open follow-ups from the 2026-11-20 to 2026-12-01 work are in `followups.md`, «Current open items
  (2026-12-01)».
- Upstream: `upstream/main` is 133 commits ahead of the last merged commit (`4cbf434e9`, 2026-11-17) on
  2026-11-30; a trial merge of `main` at `39c7d803a` conflicts in 291 files (294 once the branches of #405 to
  #411 are included). [`upstream-overlap-20261130.md`](upstream-overlap-20261130.md)
  lists, file by file, what LiTT changed in the 76 conflicting code files and the test that protects each
  change.
- Upstream cycle 15 (2026-12-07, branch `chore/upstream-cycle-15`, ledger [§36](UPSTREAM_COMPATIBILITY_LEDGER.md)): ports of the upload worker's single claim loop, the member-removal grant, the Word workflow no-save-on-open fix and the single rejected-key notice; the narrower second factor, the desktop app and Sentry are rejected, draft-PR CI is deferred; dompurify 3.5.1 waits for its 7 days (2026-12-09).
- Pull requests #400 to #403 (bounded references and a ceiling in the synchronous fence, single-line fields
  in prompts, shell scripts under `pipefail`, three tests made independent of host load) are merged together as
  #404 and deployed in `20261130a`.
- Pull requests #405 to #411 (hardening after #404), merged together as #413 with a documents commit and
  deployed in `20261201a`, described by the change they make:
  - #405: a reference or a name is cut on a whole character and a shortened reference comes back unchanged; the
    stored memory text is bounded when it is read for the prompt; `replicate_document` always stores a name
    within 200 characters and never an empty one.
  - #406: a document copy is always made inside the object store; `POST /tabular-review/prompt` bounds its
    input before it walks it; a workflow title and a library folder name have a maximum of 200 characters where
    they are written.
  - #407: every server writer that adds document bytes asks the storage limit first
    (`requireStorageRoom`), with the margin that saving existing work gets, and a guard test fails when a new
    writer does not; one `read_document` returns at most the reading limit and says how much was not read.
  - #408: CI runs the deployment script tests; the base images and the load-test image are pinned by digest.
  - #409: activating a document version names the version the save started from, so of two overlapping saves
    only the first becomes current (migration `20261130_01_litt_activation_checks_base.sql`); a job claim reads
    in proportion to what it claims (migration `20261130_02_litt_db_jobs_claim_reads_what_it_claims.sql`).
  - #410: `cross-spawn` 7.1.2 in the three lockfiles and an empty allow-list for the dependency gate.
  - #411: on an unexpected error the API and worker processes write a sanitized report and the error to the
    local log and end with exit code 1; the HTTP servers bound their connections (`HTTP_HEADERS_TIMEOUT_MS`,
    `HTTP_REQUEST_TIMEOUT_MS`, `HTTP_KEEP_ALIVE_TIMEOUT_MS`, `HTTP_MAX_CONNECTIONS`); answers that go through the
    sign-in check carry `Cache-Control: no-store`; a failed read of a firm role fails instead of answering «no
    role», and a malformed id in the organization routes answers «not found».
- Owner-only checks: real iPhone test of the mobile menu; Word add-in install on
  Microsoft 365.
- Owner or legal decisions: legal review of the English names of the obligation rules; the
  1,400-character context cap of the citation check ([`citation-support-check.md`](citation-support-check.md)).

## Governance

Release gates: [`RELEASE_GATES.md`](RELEASE_GATES.md). Upstream rules and pin:
[`UPSTREAM_POLICY.md`](UPSTREAM_POLICY.md). Upstream cycle 13 (PR #234) is merged and deployed
in `20261117e`; Legal Data Hunter is deferred. The next weekly intake is Monday 2026-11-23,
09:00 (America/Mexico_City). Update this file when integration or production state changes.
