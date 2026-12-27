# LiTT Project Status

> Canonical operational status for this fork. Kanban cards are execution receipts,
> not the project roadmap or source of truth. Dated history up to 2026-11-19 (deploy `20261119c`) is in
> [`PROJECT_STATUS_HISTORY.md`](PROJECT_STATUS_HISTORY.md).

**Last reconciled:** 2026-12-27<br>
**Repository:** `IvanJS17/litt` (standalone since 2026-10-23; previously the GitHub fork `IvanJS17/mike`)<br>
**Upstream:** `Open-Legal-Products/mike` (fetch-only; pin and intake in [`UPSTREAM_POLICY.md`](UPSTREAM_POLICY.md))

## In production

- **Service:** <https://litt.asteroitt.com>, closed beta by invitation.
- **Deploy:** `20261227b`, tag `prod-20261227b`, commit `4c21eb768` (full SHA
  `4c21eb768861293c59bdd2a3e9765367dce75116`, the merge of #716), deployed on 2026-12-27, with no migration (395
  migrations, the ones of `20261227a`). It carries two pull requests. From #715: a decision a person takes in the
  document itself no longer writes over a change one of those files closed. From #716, `get_matter_timeline`: what
  happened in a matter between two instants, for connected applications, with names, dates and counts and no document
  text ([`mcp-server.md`](mcp-server.md), «The matter's timeline»). The catalog of connected-apps tools has 95.
  Like every build since `20261225b`, the frontend image was built with the start page's pictures from the private
  repository (`--build-context portada-arte`), checked against `frontend/landing/arte.sha256`
  ([`deploy/prod/README.md`](../deploy/prod/README.md) §1). Previous deploy: `20261227a` (`3b065ff62`, #714), which
  brought: the search of the pending changes in a file another program writes — when a file another program writes becomes the current version of a document — put
  there, uploaded, copied from another document, or the one that comes back when the current version is deleted —
  LiTT looks in it again for every change still pending, keeps the ones it finds with the numbers they have there and
  closes the ones it cannot find, decided by nobody; the card of a closed change says why and offers no decision, the
  web says in a notice how many stayed and how many were closed, and a decision taken in the document names the
  numbers its card had ([`document-editing.md`](document-editing.md), «A file another program saved»). Its images are
  kept on the server for a rollback; a database backup was taken just before (13:24 UTC of the 27th).
  Checked after the deploy: the public health address (`/api/health`), the server's release file and the backend's
  start line give that commit, and the services of the stack that have a health check were healthy (`litt-whatsapp`
  and `litt-rest` have none, so no health was read for them). No error line and no 500 in the backend's log since its
  start; 395 migrations are applied and none was new; the constraint on a change's status carries the closed state;
  the three functions that write a version over pending changes exist (that only the server may run them was read in
  the deploy of `20261227a`); the catalog read in the image has 95 tools, `get_matter_timeline` among them, and no name
  twice; and the matter's changes still to decide are counted, with none closed by a file from outside at that moment.
  Not checked: any signed-in flow, and `get_matter_timeline` asked by a real connected application.
- **Merged and not deployed:** nothing. Every merged pull request is in production.
- **Since `20261214c`, one entry per deploy.** The commit and the date (America/Mexico_City) come from the deploy tag, the
  contents from the merge history of `main` between two tags, and each deploy's own check got its commit back from the
  production health address.
  - `20261214d` (`77ee54834`, 2026-12-14): #597, the closing proof of the client layer (C7-7).
  - `20261214e` (`085db6bc5`, 2026-12-14): #607, group 1 of the 2026-12-14 upstream intake.
  - `20261215a` (`4e9cf7437`, 2026-12-15): #608, weekly Dependabot batches (no running code); #609, LibreOffice with a
    closed profile and the importer chosen by the file's bytes.
  - `20261215b` (`b95800e2c`, 2026-12-15): #612, error reports to LiTT's own Sentry project, off without a DSN.
  - `20261215c` (`ab376cf61`, 2026-12-15): #613, MCP Tasks.
  - `20261215d` (`ed425ced8`, 2026-12-15, with migrations): #614, workflows are now called skills.
  - `20261215e` (`ebfc2598a`, 2026-12-15): #615, MCP Skills.
  - `20261215f` (`7f48bd20b`, 2026-12-15): #616, the onboarding «Agrega un proveedor» step; #617, `AGENTS.md` (no
    running code); #618, Terms and Notice of 2026-12-15, which name Sentry.
  - `20261215g` (`ba8c2e9dd`, 2026-12-15): #619, accessibility fixes (focus ring, menu and composer names).
  - `20261215h` (`51194c795`, 2026-12-15): #620, design review fixes.
  - `20261215i` (`2c7ba369e`, 2026-12-15): #621, review notes and two flaky tests; #622, the Terms and Notice name the
    connected AI apps.
  - `20261215j` (`2d75290ca`, 2026-12-16): #623, pending items (skill display names, the mailbox flag, TD-050).
  - `20261218a` (`502bc65f0`, 2026-12-18, with a migration): #625, automatic scan reading with a selectable text layer;
    #626, a Vite advisory.
  - `20261221a` (`6904024e9`, 2026-12-21, with a migration): from the 2026-12-21 upstream intake, #631, security ports,
    and #632, who may change a firm's published skills; #633, in-viewer search and text selection on scanned pages;
    #630, CI notes.
  - `20261221b` (`76d061c50`, 2026-12-21): from the same intake, #636, screen fixes, #637, a Debian 13 image base and Node
    22.24 as the minimum, and #639, export and delete by function with «Descargar todo»; #635, review notes.
  - `20261221c` (`332ff6c94`, 2026-12-21): #638, PowerPoint read in the browser (same intake).
  - `20261222a` (`6a4328bbe`, 2026-12-22, with a migration): #641, use of AI keys.
  - `20261222b` (`4777c2c72`, 2026-12-22): #642, review notes for #636 and #637.
  - `20261222c` (`845524f45`, 2026-12-22, with migrations): #643, a flaky test; #644, the «Resumen» tab.
  - `20261222d` (`27e416e1f`, 2026-12-22, with a migration): #645, every accepted scanned PDF is read.
  - `20261222e` (`e009959cc`, 2026-12-22, with a migration): #646, PDFs up to 200 MiB and Office/Markdown up to 50 MiB;
    #647, LandingAI Extract for deeds and the summary as a PDF; #649, dependency advisories.
  - `20261222f` (`ba45fd98f`, 2026-12-22, with migrations): #648, the firm-key limit decisions and LandingAI credits in the
    use of AI keys.
  - `20261222g` (`5575e2292`, 2026-12-22): #652, large files take their turn before the download; #653, «Resumen» in the
    IDE and «Editar en el IDE».
  - `20261222h` (`276e20a1f`, 2026-12-22): #655, the phone tab bar, gestures and transitions.
  - `20261223a` (`b80e52ba4`, 2026-12-23): #654, busy sources are «not checked» and one heavy job runs at a time; #656, the
    personal chat's panel edits what the server allows and Office conversions wait before reading the source; #657,
    held-back dependencies, without `baileys` 7.2.
  - `20261223b` (`db4667345`, 2026-12-23): #660, security and operations debts (TD-034, TD-037 and part of TD-039);
    #659, review notes and this file.
  - `20261224a` (`af5851d7a`, 2026-12-24): #661, large files wait before their download and a summary never stays
    «generating»; #662, dependency updates without `baileys` 7.2; #663, review notes for #661; #664, a playbook import
    reads its file in the isolated parser; #665, the phone's back gesture from an add-on pack.
  - `20261224b` (`4a0979d9c`, 2026-12-24): #669, this file; #666, simultaneous searches from a connected application take
    turns and the installation's key never pays a summary; #667, the guide to install the Word add-in, with its file;
    #668, an exported WhatsApp chat imported into a matter, and #671, its size limit; #672, Word and PowerPoint files no
    longer store a PDF; #670, only a source with pages is cited by page.
  - `20261224c` (`2105a61c3`, 2026-12-24, with a migration): #673, connected apps (MCP v2, layer 0):
    tracked changes by whole word in the engine, `edit_document` all or nothing with `dry_run` and `occurrence`,
    whole changes with their stored reason, the documents each chat answer edited, one document count per matter;
    #674, this file.
  - `20261224d` (`b2afb90a2`, 2026-12-24): #675, the cursor of `list_document_changes` goes by key and the mentor's
    review counts the tracked changes of the chat; #676, connected apps (MCP v2, layer 1a): Word comments written,
    read, answered and resolved, each one for the firm, the client or the counterparty; paragraphs inserted and
    deleted; `export_document` with the reasons in the margin or as a clean copy, leaving out what is not for
    that reader.
  - `20261224e` (`53e311870`, 2026-12-24): #677 and #679, a citation is marked where the assistant read it; #678,
    connected apps (MCP v2, layer 1b): a Word document read and edited by numbered paragraph, in its final,
    original or marked view, its outline with headers and footers (`get_document_outline`) and `compare_documents`
    between two versions of one document.
  - `20261224f` (`72dd93677`, 2026-12-24, with a migration): #680, connected apps (MCP v2, layer 1c): a file
    uploaded as a new version of a document, a label on a version (`set_document_version_label`), who made each
    version and the connected application a file arrived through, and a matter's index written again when an
    upload ends or a connected application creates a document.
  - `20261224g` (`bf67311cf`, 2026-12-24): #681, deciding a proposed paragraph that holds other pending changes
    decides only what is its own; the changes inside a removed paragraph are closed with it, and a paragraph that
    holds a pending insertion of the same author is not deleted.
  - `20261224h` (`17fd2d8d4`, 2026-12-24): #682, connected apps (MCP v2, layer 1d, the last of layer 1): a table
    row deleted, or a new one inserted next to it, as a tracked change (`row_edits` in `edit_document`); a row is
    decided as a paragraph is and a table left without rows is removed; a failure to close the changes inside a
    removed paragraph or row is reported, the audit event names them, and a paragraph or row is looked for in the
    editor by its own marks.
  - `20261224i` (`3b87a8400`, 2026-12-24): #683, documents only; #684, connected apps: one request of a retainer
    with Donna's card, and five tools that write (create and change a request, decide on a proposal, ask for an
    analysis, add a person of the firm to the matter with a confirmation).
  - `20261224j` (`ca961075d`, 2026-12-24): #685, a tracked substitution keeps everything it does not change.
  - `20261224k` (`441f300df`, 2026-12-24): #686, the text of a Word file inside links, content controls, simple
    fields and moved text is read, and an edit is located in what was read; #687, minor adjustments to citations,
    table cells and Donna's card (her drafts only for who can open what she read).
  - `20261224l` (`1516e2f3c`, 2026-12-24): #688, two fragile CI steps; #689, a temporary panel test for connected
    apps (MCP Apps): two read-only tools and a `ui://` resource that show a sample panel with invented text, to
    learn with real clients whether a LiTT panel shows inside the conversation. The test was retired in
    `20261225j` (#705), which put the panel of pending changes in its place
    ([`mcp-server.md`](mcp-server.md), «The panel of pending changes»).
  - `20261225a` (`65b1c67ec`, 2026-12-25, with a migration): #691, `search_documents`, the connected-apps search of
    stored text, takes up to five phrases in one call and, inside a matter, searches only some folders or leaves
    some out, sub-folders included ([`mcp-server.md`](mcp-server.md), «Searching document text»).
  - `20261225b` (`1db142779`, 2026-12-25): #692, the new start page and the Terms and the Notice of privacy of
    2026-12-25 (with «Cambios de ley», «Revisar fundamentos» and the pictures kept out of this repository).
  - `20261225c` (`5cd3f13a9`, 2026-12-25, with a migration): #693, this file; #695, the start page runs without its
    pictures and the artwork check also guards the folder root; #694, a new version of a document is numbered
    after every version it has, whatever their source (the matter's index could be rewritten only once), and
    `update_note_document`, with which a connected application rewrites a note it created, as a new version
    ([`mcp-server.md`](mcp-server.md), «A living note»).
  - `20261225d` (`67ec5759b`, 2026-12-25, with a migration): #696, a connected application takes back, with no
    confirmation, the tracked changes it proposed itself and nobody has decided (`withdraw_document_changes`),
    and each tracked change keeps the connection that proposed it
    ([`mcp-server.md`](mcp-server.md), «Withdrawing its own proposals»).
  - `20261225e` (`67bc8e975`, 2026-12-25, with a migration): #697, a connected application edits several Word
    documents of one matter as one delivery, all or none, with one confirmation (`prepare_document_batch`,
    `apply_document_batch`) ([`mcp-server.md`](mcp-server.md), «A batch of edits over several documents»).
  - `20261225f` (`9c44680af`, 2026-12-25, with a migration): #698, a connected application takes back a whole
    batch of its own proposals nobody has decided, in every document or in none, with no confirmation
    (`withdraw_document_batch`) ([`mcp-server.md`](mcp-server.md), «Taking a whole batch back»).
  - `20261225g` (`df694b503`, 2026-12-25): #699, a connected application takes the files of up to 25 chosen
    documents out with one confirmation that lists them, as loose files (`export_documents`, in place of
    `export_document`) ([`mcp-server.md`](mcp-server.md), «Exporting chosen documents»).
  - `20261225h` (`3fe4fb1ca`, 2026-12-25): #701, rejecting a tracked insertion also rejects the pending changes made
    on its words, and every path says which ([`document-editing.md`](document-editing.md), «Rejecting an insertion
    that has changes made on it»); and #700, documents only.
  - `20261225i` (`1746c3846`, 2026-12-25): #703, a change made on the words of a still pending insertion is accepted
    after it or together with it; asked before it, it is refused with `decide_first`
    ([`document-editing.md`](document-editing.md), «Accepting a change made on a pending insertion»); and #702,
    documents only.
  - `20261225j` (`b23532218`, 2026-12-25): #705, a document's pending changes shown to the person in a panel
    inside the connected application, view only (`review_document_changes`), with the text around each change
    read from the file when the file gives it; the panel test is retired and the size limit of a reply counts all
    of it ([`mcp-server.md`](mcp-server.md), «The panel of pending changes»); and #704, documents only.
  - `20261226a` (`e802f2829`, 2026-12-26): #707, the panel of pending changes decides: a person accepts and
    rejects changes from it, one with a click or up to 20 with a confirmation, through the two steps of
    `resolve_document_changes`; a `decide_first` refusal names the changes to decide first as data
    ([`mcp-server.md`](mcp-server.md), «The panel of pending changes»); and #706, documents only.
  - `20261226b` (`3e4810d54`, 2026-12-26, with a migration): #708, this file; #709, a file name convention for each
    workspace: ready-made options or a custom one made of standard elements (the matter's number or name, the
    document, the version, the date, the version's label, initials), set by a firm's owners and administrators for
    the firm's space and by each person for the personal one. The files that leave LiTT are named by it, from the
    web and from a connected application ([`download-naming.md`](download-naming.md)).
  - `20261226c` (`2f19f898d`, 2026-12-26): #710, a file name's extension is a final dot and one to six letters or
    digits with one letter at least: the convention keeps every name within 200 characters and «Renombrar» keeps
    the document's extension ([`download-naming.md`](download-naming.md)).
  - `20261226d` (`f844993c0`, 2026-12-26): #711, `get_matter_brief`, the brief to start working on a matter from a
    connected application: what it holds, the state of each document, what changed since the person's previous
    brief, the file name convention and the tools for what comes next, with no document text
    ([`mcp-server.md`](mcp-server.md), «The matter's brief»).
  - `20261226e` (`3668af83e`, 2026-12-26): #712, `check_documents`, what is left to fill in, decide or read in a
    matter's documents, from a connected application: markers, bracketed text, dates, pending changes, open
    comments, held drafts and company names written in more than one way, with no model
    ([`mcp-server.md`](mcp-server.md), «What is left in a matter's documents»).
  - `20261226f` (`b54e6add4`, 2026-12-27, with a migration): #713, what the other side sent back, for connected
    applications: a new version uploaded with its label, no upload opened over changes still to decide unless the
    caller says to go on, the comments new since a version, and the tracked changes LiTT did not propose, counted.
  - `20261227a` (`3b065ff62`, 2026-12-27, with a migration): #714, the pending changes of a document when a file
    another program saved becomes its current version: LiTT finds them again or closes them, decided by nobody, and
    says so on the card and in a notice.
  - `20261227b` (`4c21eb768`, 2026-12-27): #715, a decision taken in the document never writes over a change one of
    those files closed; and #716, `get_matter_timeline`, the matter's timeline for connected applications.
- **Since `20261201d` (merged and deployed up to `20261214c`; the list below stops at #577: layer 7 is #590 to #596 and has its own row under «What is on and off»):** every merged pull request of #429 to #577 is in
  `main` and in production. By theme: upstream cycle 14 (#441, pin `9e28a807e`) and the cycle 15 ports
  (#528); Donna layers 3 to 5 (capacity, assignment, quarterly review, e-mail rules and IMAP intake, #453 to #471,
  #518); the LiTT MCP server (S1 to S5 and the trash, #463, #472, #473, #512 to #516); Formación (#474 to #511,
  #523 to #534); the WhatsApp channel (link #535, assignment #538, messages to Donna #541, pictures and voice
  notes #546: all merged); the ContextLex MX radar and law alerts (#548 to #555); T17 (#557, #559); T18 option B,
  complete (#558, #562, #564, #565); T20 Word workspaces (#560); design passes and version truth (#566 to #574);
  the owner decisions of 2026-12-12 (#575); `docxodus` 17.1.0 (#576). The detail is in the pull requests and
  the ledgers.
- **Deploys up to `20261201d`:** `20261201d` (`e741d46f9`, the merge of #428), `20261201c` (`c5c42213c`, #426),
  `20261201b` (`f2f062dee`, #416), `20261201a` (`93add770a`, #413), `20261130a` (`3daffbbab`, #404) and
  `20261128g` (`7dc1454bd`, #392).
  Among earlier deploys: `prod-20261128a` to `prod-20261128f` (`20261128f` is `ae9a4424f`),
  `prod-20261127a` and `prod-20261127b`, `prod-20261126a` to
  `prod-20261126e`, `prod-20261119a` and `prod-20261119b`,
  `prod-20261118a` to `prod-20261118e`, and `prod-20261117a` to `prod-20261117i` (see
  [`PROJECT_STATUS_HISTORY.md`](PROJECT_STATUS_HISTORY.md)). Each deploy is tagged
  `prod-YYYYMMDDx`.
- **Contents up to `20261201d`:** every merged pull request up to #428 is in a deploy. #258 and #259 shipped in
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
- **T20 (merged in #560 and deployed; earlier note):** Word add-in chats in a chosen workspace (Personal or a firm), adapted from
  upstream #652 without its organization purge (ledger §38; migration
  `20261210_01_litt_word_chat_workspaces.sql`; owner decision O13, 2026-12-09). The firm purge
  stays a stub that returns 0 and a firm still cannot be deleted (`0A000`).
- **Health, earlier deploys** (the current one is at the top of this section): production verified after `20261212i` (deploy of 2026-12-12 at 14:44 CST): no error line in the
  backend since it started (0); the connected-applications authorization server answers `200` and the
  connected-applications endpoint answers `401` without a token; the other domains of the shared proxy answer as
  before; the WhatsApp container (`litt-whatsapp`) is running; `llms.txt` and the IndexNow key file answer `200`.
  Nothing else was checked after that deployment. Earlier, after `20261201d`: the health endpoint reported that
  commit; the LiTT containers that have a health check were healthy; the public pages answered; the backend image
  had no `libreoffice-convert` and had `soffice`; the live proxy block was byte-identical to the repository's and
  still refused a 70 MB request body with `413`; 307 migrations, none applied; a backup was taken before the
  deployment and its dump was private to its account. Not checked after that deployment: any signed-in flow, a
  copy made by the assistant, the import of a workflow add-on, a conversion. After `20261201c`: the health endpoint reported that commit; the LiTT containers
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
- **Migrations:** 395 files in `backend/migrations` on `main` (the last is
  `20261227_01_litt_pending_changes_after_outside_file.sql`; how many are applied in production: see the server, the ledger table; this file no longer carries it). At `20261201d`: 307 files, 307 applied. `20261201d` carried none. `20261201c` applied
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
| Scan reading (OCR) | on, optional | LandingAI with the person's or the firm's own key; no platform key. Automatic on upload or first opening, with no page limit, a selectable text layer and search inside the viewer (#625, #633, #645). Also an MCP tool, `read_scanned_document`, since `20261119e` (#262). [`document-ocr.md`](document-ocr.md), [`mcp-server.md`](mcp-server.md) |
| Split a case file | on | Layer 7. It has not been used in production yet (2026-12-23). Also MCP tools `propose_case_file_split` and `create_split_documents` since `20261119e` (#262). [`document-split.md`](document-split.md), [`mcp-server.md`](mcp-server.md) |
| Citation support check (TypeSafe Jev, silent) | on (`LITT_CITATION_CHECK=enabled`) | Web chat, project chats, Word cloud chat, tabular cells and tabular chat, playbook drafts. Each person can opt out. The lawyer sees no result. The privacy notice names cells and playbook drafts since the 2026-11-16 version. [`citation-support-check.md`](citation-support-check.md) |
| Client profile (with assisted extraction and batch review), matter requests, deadline radar, obligation rules, retainer report | on (no flag) | Client profile and radar since the 2026-11-16 release; assisted extraction, obligation rules and retainer report in `20261117d`; batch review of proposed facts in `20261118c` (#251). AI rule suggestions since `20261119b` (#258), new-rule proposals from a law text since `20261119e` (#261), and suggestions from all documents with yes/no questions since `20261119g` (#271). [`client-profile.md`](client-profile.md), [`matter-requests.md`](matter-requests.md), [`deadline-radar.md`](deadline-radar.md), [`obligation-rules.md`](obligation-rules.md), [`retainer-report.md`](retainer-report.md) |
| Request triage (Donna triage) | on (no flag) | Jev classifies each new request and the firm's AI drafts, since `20261119h` (#275); playbooks linked to request types since `20261119g` (#270); a daily cap per person and the run reservation since `20261125a` (#319). Per-project switch `donna_enabled`, on by default. [`request-triage.md`](request-triage.md) |
| Model choice before a chat; model and reasoning guide in the selector | on (no flag) | Since `20261117g` (#240). The guide is checked against the providers' official model pages. Anthropic liveness, the previous-model notice and GLM reasoning levels since `20261117h` (#242). The Word add-in chooses a model before a chat since `20261119e` (#260). |
| OpenRouter streams with long pauses | on | `STREAM_CHUNK_TIMEOUT_MS=180000` in production since `20261117f` (#238). |
| Storage space limit and use | on | A new upload is refused when the space is full since `20261126d` (#339). The use can be read since `20261127b` (#359); Settings show it, and opening an upload says when the space is almost full, since `20261128a` (#367, #374). A copy of a stored document asks the same space since `20261128c` (#380). Defaults: 10 GiB per member, shared by the firm, and 2 GiB for a personal space. [`deployment.md`](deployment.md), [`settings-map.md`](settings-map.md) |
| Current Terms required by the server | on | Since `20261128a` (#370): a signed-in request or a connected-application tool call, prompt or resource read from a person who has not accepted the current version is refused (its handshake and tool list still answer), except the routes listed in `backend/src/lib/termsGate.ts`. [`backend-architecture.md`](backend-architecture.md) |
| Firm profile, settings map, managed accounts, text size, Light/Dark/Auto theme | on | [`firm-profile.md`](firm-profile.md), [`settings-map.md`](settings-map.md), [`managed-accounts.md`](managed-accounts.md), [`design-system.md`](design-system.md) |
| Notion and Airtable connectors (per person and per workspace) | on | Suggested one-click MCP presets. No firm-shared connector. [`connectors.md`](connectors.md) |
| LiTT MCP server (`/mcp`, OAuth) | **on** (`LITT_MCP_SERVER=enabled`, since 2026-11-17, release `20261117c`) | Host `https://mcp.litt.asteroitt.com`. Tools `create_matter` and `create_note_document` since `20261118c` (#250); the server icon is in `initialize`. Layer 2a (workflows, quick actions, compare, convert) since `20261119c` (#259); layer 2b (scanned reading and case-file split) and layer 2c (prompts, resources, matter and review chats) since `20261119e` (#262, #264); the cap on heavy jobs since `20261119e` (#266). MCP v2 layer 0 since `20261224c` (#673), layer 1a since `20261224d` (#676), layer 1b since `20261224e` (#678), layer 1c since `20261224f` (#680), layer 1d since `20261224h` (#682) and a retainer's requests since `20261224i` (#684), 86 tools; the two temporary tools of the panel test since `20261224l` (#689), 88 tools; `update_note_document` since `20261225c` (#694), 89 tools; `withdraw_document_changes` since `20261225d` (#696), 90 tools; `prepare_document_batch` and `apply_document_batch` since `20261225e` (#697), 92 tools; `withdraw_document_batch` since `20261225f` (#698), 93 tools; `export_documents` in place of `export_document` since `20261225g` (#699), still 93 tools; `review_document_changes` and its panel in place of the two tools of the panel test since `20261225j` (#705), 92 tools; accepting and rejecting changes from that panel since `20261226a` (#707), still 92 tools; `get_matter_brief` since `20261226d` (#711), 93 tools; `check_documents` since `20261226e` (#712): 95 tools in production (`get_matter_timeline` since `20261227b`, #716). Live checks pass: AS metadata (PKCE S256, CIMD), protected resource metadata, `401` with `resource_metadata` without a token, dynamic registration `201`, authorize `302` to the consent page, bad token `400`, other paths `404`. Registration first failed with `42501` (missing `service_role` grants), fixed by PR #229. **In real use from Claude** since 2026-11-18: by 2026-12-23, 813 successful calls to 23 tools and 11 refused or failed ones (`mcp_tool_calls`). No ChatGPT account has connected. [`mcp-server.md`](mcp-server.md) |
| Chat subagents, web search | on (compose default `enabled`) | [`subagents.md`](subagents.md), [`web-search.md`](web-search.md) |
| Account links (sign-up confirmation, e-mail change, password recovery) | on | Work in any browser since `20261118a` (#247) and `20261118c` (#249). |
| Connected apps (Settings) | on | Redesigned in `20261118d` (#252); review notes in `20261118e` (#254). |
| Public landing | on | Formación (layers 1 to 4, including the gym) and the guides inside the app since `20261118e` (#253). The home, privacy and terms pages are indexable and the other pages are noindex since `20261124a` (#276, #277). The home page is a new one since `20261225b` (#692): a plain HTML document served by `src/app/route.ts` from `frontend/landing/`, in Spanish only ([`design-system.md`](design-system.md), «Public start page»). |
| WhatsApp link (a firm's own number as a linked device; groups assigned to a matter) | merged (#535, #538); **switch state: see the server** (`WHATSAPP_ENABLED` and the compose profile; the repository default is `false`) | Link by QR in Ajustes del despacho › WhatsApp, status and alerts, group list and assignment, in-app guide. On in production: a firm's phone is linked since 2026-12-08 and one group is assigned since 2026-12-09. [`whatsapp.md`](whatsapp.md) |
| WhatsApp → Donna (W-3: messages and files of assigned groups) | merged (#541, #543); on with the link | Untested in production: it waits for the assigned group's first message (2026-12-23). Assigning a group is the acceptance. In an iguala each petition becomes a Donna request (counts toward the cap); in any other matter files are saved as documents. [`whatsapp.md`](whatsapp.md) |
| WhatsApp → Donna, pictures and voice notes (layer 5, point 4) | merged (#546); **switch state: see the server** | Pictures are read by the firm's Donna model on the firm's key when it reads images, else «imagen sin leer»; voice notes are transcribed with the firm's OpenAI, Mistral or Groq key, else «nota de voz sin transcribir». Never a platform key. Audited as `llm.egress`, 200 reads a firm a day; the worker's memory is 768m for HEIC. [`media.md`](media.md) |
| Google Drive, Gmail, Calendar | **off** | No Google OAuth client exists; the owner postponed Google work. [`google-workspace.md`](google-workspace.md) |
| Microsoft 365 and Dropbox connectors | not built | Announced as in design. No code. |
| Word editing with tracked changes (T18 option B, complete) and the change screen | on (no flag) | Whole paragraphs, comments, change bubble, right-click Accept/Reject, «Volver a la versión anterior», in the isolated parser (#558, #562, #564, #565). [`document-editing.md`](document-editing.md) |
| Word add-in chats in a workspace (T20) | on (no flag) | Personal or a firm; a person's firm chats stay with the firm when they leave (owner decisions below). [`word-addin-development.md`](word-addin-development.md) |
| Document comparison engine | `docxodus` 17.2.0 | Since #657 (17.1.0 since #576). [`document-compare.md`](document-compare.md) |
| Client library (marking a document version for the client; the client's people who can ask) | merged and in production (`prod-20261213d`) | An owner or editor of a retainer matter (or a firm administrator who is a member with that seat; never a person in training) marks the current version of a document «para el cliente», sees the list and removes the mark; every mark and removal is recorded insert-only. A mark counts only for the bytes it was made for (a file replaced in place stops it). Second slice (C6-2): the list of the client's people authorized to ask the assistant, per retainer matter: the number is kept only as the hash WhatsApp senders get, expires after 12 months unless reconfirmed, and every addition, removal and reconfirmation is recorded insert-only. Third to fifth slices (C6-3, C6-4, C6-5): the assistant core answers from the marked pieces with citations or hands the question to the lawyer as ONE request; **C6-5 (in production): Donna answers in the matter's WhatsApp group when an authorized person mentions her or replies to her, off by default per matter («Donna responde en este grupo», MFA, insert-only record); it is the first time LiTT sends to WhatsApp, and it also sends the answer a lawyer approved in a «Consulta del cliente» request; everything else from W-3 is unchanged.** [`client-library.md`](client-library.md), [`whatsapp.md`](whatsapp.md) |
| Donna's full record (C6-8: «Conversaciones con Donna») | merged and in production (`prod-20261213i`) | Every question Donna receives and what she answered (or the reason and the fixed phrase of a hand-over) is kept as text, insert-only, with who, door (WhatsApp or «Probar como cliente»), when and the cited pieces with version; what became of a WhatsApp reply is a second insert-only row (`client_assistant_deliveries`). The matter's team reads it in «Para el cliente» (`GET /client-library/conversations`; never a person in training; a cited document the reader cannot open is left out). Rows from before it hold no texts and say so. Nothing deletes it (TD-008). Migration `20261213_07`. [`client-library.md`](client-library.md) |
| Client accounts (layer 7: C7-1 switch «Cuentas de cliente»; C7-2 identity; C7-3 invitation by email; C7-4 access: password, mandatory second factor, client terms, session; C7-5 and C7-5b the portal; C7-6 the client's own AI app) | **C7-1 to C7-6 merged and in production (`prod-20261214c`), behind the switch; C7-7 (the closing proof, #597) in `prod-20261214d`** | The firm's switch is off by default and **cannot be turned on: the client terms are `pending` (legal has not written them), so it refuses with 409 `client_terms_pending`; no client account can exist in production.** Built: a person already authorized gets an account by invitation, signs in with a password, a mandatory TOTP second factor and the acceptance of the client terms, asks Donna in a portal (same core, same monthly cap, same record as WhatsApp), reads their own history, the pieces as text and the state of their requests, and connects their own Claude or ChatGPT (`/client-mcp`, five tools, «Apps conectadas»). Removing the person, closing the account, archiving the matter or turning the switch off ends access at the next call. To turn it on: legal's client terms and notices, `CLIENT_TERMS_VERSION`, then a test firm with a real Claude and ChatGPT. [`client-accounts.md`](client-accounts.md), [`mcp-server.md`](mcp-server.md) |
| ContextLex MX legal source and «Cambios de ley» | built; **state: see the server** | Off by default; nothing has run against the real service as far as this file knows. [`connectors.md`](connectors.md), [`law-alerts.md`](law-alerts.md) |
| Document summary («Resumen» tab; PDF download) | on, optional (no flag) | The person's tabular review model on the key their workspace allows; no platform key. «Datos clave» of a deed come from LandingAI Extract when a LandingAI key is available. Also in the IDE viewer (#644, #647, #653). [`document-summary.md`](document-summary.md) |
| File sizes | on | A PDF up to 200 MiB; Word, Excel, PowerPoint and Markdown up to 50 MiB; pictures 20 MB and recordings 25 MB (a WhatsApp file follows the same per-type limits), an incoming e-mail up to 50 MiB, viewing, converting, comparing and splitting Office files up to 50 MiB. One heavy job at a time in the API process; the backend's limit is 1536 MiB (#646, #652, #654). [`document-conversion.md`](document-conversion.md), [`document-ocr.md`](document-ocr.md) |
| PowerPoint in the browser | on (no flag) | Read in the viewer, with a PDF fallback (#638). |
| File name convention | on (no flag), since `20261226b` | Each workspace says how the files that leave LiTT are named: the firm's space by the firm's convention, the personal one by each person's (#709, #710). [`download-naming.md`](download-naming.md) |
| Use of AI keys; monthly limit on the firm's key | on (no flag) | A person sees their own use; a firm's owners and administrators see the firm's keys. The limit counts five kinds of job, one review cell and summaries included (#641, #648). [`ai-key-usage.md`](ai-key-usage.md) |
| Skills (formerly workflows); MCP Skills and Tasks | on (no flag; the MCP part under `LITT_MCP_SERVER`) | Since #613 to #615 and #632. [`mcp-server.md`](mcp-server.md) |
| Privacy and data: export and delete by function, «Descargar todo» | on (no flag) | Since #639. |
| Phone navigation (tab bar) | on (no flag) | Under 768 px (#655). |
| Error reports to LiTT's own Sentry project | **state: see the server** | Off without a DSN (#612). [`observability.md`](observability.md) |

The repository defaults are `disabled` for `LITT_CITATION_CHECK` and `LITT_MCP_SERVER`, and `false` for `WHATSAPP_ENABLED`,
in `deploy/prod/.env.example` and `deploy/prod/compose.yaml`; production sets them
through its own `.env`.

## Open items

- **Owner decisions 2026-12-12 (merged in #575; the last two added by the next-batch change):**
  (1) «Ver» on an answer's edit card, format card and document chip opens the document's current version
  ([`document-editing.md`](document-editing.md)). (2) Production refuses to start (API and worker, non-zero exit)
  with `EXTRACTION_ISOLATION=off`; development and tests may still turn it off. (3) A person's Word chats in a
  firm stay with the firm when they leave it (`word_chats.archived_at`, migration
  `20261212_01_litt_word_chat_departure.sql`); nothing is deleted. (4) Nobody else reads those chats: a training
  reader of a pupil's work sees neither their title nor their sources (`lib/trainingWork.ts`), the same rule as
  every other reader. (5) A firm administrator does NOT see the Word chats of someone who left the firm (decision
  2026-12-12; no code change, the rule above already gives it). See [`deployment.md`](deployment.md),
  `deploy/prod/README.md` and [`word-addin-development.md`](word-addin-development.md).

- **Done since the last reconciliation:** see «Since `20261214c`» above. What those changes left open is in
  [`followups.md`](followups.md), «Summary and large files (2026-12-23)».

The authoritative list is [`TECHNICAL_DEBT.md`](TECHNICAL_DEBT.md) (debt with exit
criteria) and [`followups.md`](followups.md) (technical follow-ups). The ones that
matter now:

- The connected applications' mode B run record does not name the reviewed version (TD-049).
- Checked on 2026-12-23 against the production database, and no longer open: Claude connected and in use, Word files
  edited and saved in the browser (230 saved versions on 19 documents since 2026-11-18), and sign-up confirmation by
  e-mail. The owner approved the prototype of the phone navigation on an iPhone on 2026-12-17; #655 published it.
- Still to run for the first time in production: a message in an assigned WhatsApp group, the Word add-in inside Word,
  «Separar expediente», and the published phone navigation on an iPhone.
- Legal sources through MCP (experimental, off by default): ContextLex MX is connected since
  2026-12-03/04 as a per-person OAuth connector (each person signs in with their own account,
  each firm pays its own, LiTT holds no key), with a switch per workspace, a closed read-only
  tool list, citations that reopen with the viewer's connection, and «Revisar fundamentos»
  (`review_foundations`); see `docs/connectors.md`. Integrated: «Cambios de ley»
  (`docs/law-alerts.md`): the system tool `list_dof_notices`, the per-iguala switch with its titular,
  the daily 08:00 America/Mexico_City sweep (one fetch per titular), stored notices and alerts, Jev's
  closed «¿le afecta?», the screen with its routes (N4) and the per-iguala counts (N5) are built; off by
  default, and nothing has run against the real service. Legal Data Hunter comes later on the same registry.
- Closed: the latent `waitFor` pattern of `WorkspaceContext.test.tsx` (`:433` in `84c9f044e`; the three neighbouring reads of `latest` in the pending-items PR).
- PostgREST memory grows slowly; contained by a 256 MiB limit with no swap (TD-048). `litt-rest` measured 60 MiB on
  2026-12-12 and 147 MiB on 2026-12-23, 13 days after its start and with no restart in between.
- Dependency advisories: `scripts/audit-allowlist.json` is empty, so the `dependency-audit` job accepts no
  exception (#410; no picomatch entry remains to review).
- Flaky tests (TD-050): #403 (2026-11-30) made `processLimits.test.ts`,
  `isolated.test.ts` and `dependencyCycles.test.ts` independent of host load, and #407 changed
  `uploads.storageLevel.test.ts` so that its search cannot meet a run of digits in an id by chance. TD-050 lists
  what remained: (e) is closed by the pending-items PR (`legalReferences.redos.test.ts` and
  `markdownBlocks.test.tsx` compare cost against input size) and, of (g), only the per-test timeout (the three
  `isolated.test.ts` cases have their own 60 s limit). Still open: the process-limit test that cannot tell a kill
  without escalation from one with it, the single unrecorded failure of `adoptLedgerFailClosedSigpipe.test.ts`, and
  (f), the keyboard case of `guides.test.tsx` and `toolCallParsing.linear.test.ts` (no failure seen).
- Dependabot (2026-12-23): no pull request is open (#662 took #658 and closed the rest) and one alert is, «low» (`koa`,
  `frontend/package-lock.json`). `baileys` stays at 7.1.0 (`followups.md`, «Held-back dependencies»).
- Connector icon in Claude's connector list: it comes from the root domain's favicon, and
  `asteroitt.com` has none there, so a letter is shown. Open.
- Google: postponed by the owner (2026-11-16). It needs an OAuth client and its scopes verified first.
- Open follow-ups from the 2026-11-20 to 2026-12-01 work are in `followups.md`, «Current open items
  (2026-12-01)».
- Upstream: the pin is `9e28a807e` (cycle 14; cycle 15 ported 7 commits by hand and moved no pin,
  [`UPSTREAM_POLICY.md`](UPSTREAM_POLICY.md)). The intakes of 2026-12-14 and 2026-12-21 were taken by topic
  and moved no pin (ledger §39 to §51); the next weekly intake is Monday 2026-12-28. [`upstream-overlap-20261130.md`](upstream-overlap-20261130.md)
  is the file-by-file record of the cycle 14 conflicts.
- Upstream cycle 15 (2026-12-07, merged in #528, ledger [§36](UPSTREAM_COMPATIBILITY_LEDGER.md)): ports of the upload worker's single claim loop, the member-removal grant, the Word workflow no-save-on-open fix and the single rejected-key notice; the narrower second factor, the desktop app and Sentry are rejected, draft-PR CI is deferred; dompurify 3.5.1 was taken after its 7 days (#544, 2026-12-09).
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
- Owner or legal decisions: legal review of the English names of the obligation rules; the
  1,400-character context cap of the citation check ([`citation-support-check.md`](citation-support-check.md)).

## Governance

Release gates: [`RELEASE_GATES.md`](RELEASE_GATES.md). Upstream rules and pin:
[`UPSTREAM_POLICY.md`](UPSTREAM_POLICY.md). Upstream cycle 14 (#441) is merged and deployed (pin `9e28a807e`); Legal Data Hunter is deferred. The next weekly
intake is Monday 2026-12-28, 09:00 (America/Mexico_City). Update this file when integration or production state changes.
