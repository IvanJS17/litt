# Word add-in development and deployment

**Status:** Shipped in production in the Word add-in build; the Microsoft 365 install check is owner-only.

This guide contains the detailed setup, deployment, testing, and troubleshooting
reference for the [LiTT Word add-in](../word-addin/README.md).

## Architecture

The add-in uses the same backend-managed session and LiTT API as the web app:

- Password, Google, refresh, and logout operations go through the LiTT backend.
- Chat, workflows, uploads, profiles, and model discovery use the LiTT API.
- Word conversations use dedicated `word_*` tables and do not appear in the
  web assistant's normal chat history.
- The task pane requires HTTPS, so local development proxies `/api` to LiTT
  through `https://localhost:3200`.

Password and Google sign-in both produce the same HttpOnly cookie session.
Google sign-in uses a non-iframe Office Dialog that starts and finishes at
`https://localhost:3200/oauth-dialog.html`; the intermediate Supabase and
Google pages run outside the task pane. No access or refresh token is available
to task-pane JavaScript or OfficeRuntime storage. The dialog returns only a
request-bound, single-use handoff ticket; the task pane redeems it and receives
its own HttpOnly cookie.

The add-in requires `WordApi 1.6` for tracked-change inspection, acceptance,
and rejection.

## Manual local setup

The recommended path is `bash word-addin/scripts/dev.sh`. To perform the same
steps manually:

1. Install dependencies:

   ```bash
   cd word-addin
   npm install
   ```

2. Copy and edit the environment file:

   ```bash
   cp .env.example .env
   ```

   Local development uses these values:

   ```env
   REACT_APP_API_BASE_URL=https://localhost:3200/api
   REACT_APP_WEB_APP_URL=https://litt.asteroitt.com
   API_PROXY_TARGET=http://localhost:3001
   OBJECT_STORAGE_PROXY_TARGET=http://localhost:9000
   OBJECT_STORAGE_BUCKET_NAME=mike
   ```

   The browser-facing API URL remains on the HTTPS dev server; the proxy target
   points to the backend, whose `.env` contains the Supabase configuration.
   Shell variables override `.env` for CI and deployment.

   When the backend uses local object storage, also set
   `R2_PUBLIC_ENDPOINT_URL=https://localhost:3200` in `backend/.env`. Signed
   upload and download URLs then stay HTTPS in the Word task pane and webpack
   forwards the configured bucket path to `OBJECT_STORAGE_PROXY_TARGET` without changing
   the signed host header.

3. Install the trusted development certificate:

   ```bash
   npx office-addin-dev-certs install
   ```

   Fully quit and reopen Word after installing it.

4. Start the LiTT backend:

   ```bash
   (cd ../backend && npm run dev)
   ```

5. Start and sideload the add-in:

   ```bash
   npm start
   ```

   To start only webpack in the foreground without opening or sideloading Word:

   ```bash
   bun dev
   # or
   npm run dev
   ```

   `WORD_ADDIN_SIDELOAD` applies only to `npm start` and the setup helper.

The task pane appears under **Home → LiTT Legal AI → LiTT**. `npm run
dev:server` is retained as an internal alias for the direct webpack command.

## Manual sideloading

### Word desktop on macOS

```bash
mkdir -p ~/Library/Containers/com.microsoft.Word/Data/Documents/wef
cp manifest.xml ~/Library/Containers/com.microsoft.Word/Data/Documents/wef/
```

Restart Word, then choose **Insert → Add-ins → My Add-ins → LiTT**.

### Word on the web

Choose **Insert → Add-ins → Upload My Add-in**, then select `manifest.xml`.

Chrome's Local Network Access checks can silently block a public Word page from
embedding the localhost task pane. For local Word-on-the-web testing, use the
included persistent browser session:

```bash
npm run live:login
npm run live:word
```

The first command captures a Microsoft login; the second opens Word online and
sideloads the current manifest.

## Production build

Production builds require explicit service endpoints and a public add-in URL:

```bash
cd word-addin
REACT_APP_API_BASE_URL=/api \
REACT_APP_WEB_APP_URL=https://app.example.com \
WORD_ADDIN_PUBLIC_URL=https://word.example.com \
GIT_SHA=$(git rev-parse HEAD) \
npm run build
```

`GIT_SHA` is the full commit SHA shown by the task pane's "Código fuente"
link (AGPL §13); the production build fails without it. Build from a clean,
committed tree.

The build writes task-pane assets and a URL-rewritten manifest to `dist/`.
The checked-in `manifest.xml` remains configured for localhost.

The add-in host must reverse-proxy `https://word.example.com/api/*` to the LiTT
backend while preserving `Cookie`, `Origin`, response `Set-Cookie` headers, and
streaming bodies. Keeping `/api` on the task-pane origin avoids third-party
cookie restrictions across Word desktop and Word on the web.

The included production host implements this contract:

```bash
GIT_SHA=$(git rev-parse HEAD) npm run build
WORD_ADDIN_BACKEND_ORIGIN=http://localhost:3001 npm run start:production
```

The Dockerfile packages the same host. It expects TLS to terminate at the
deployment ingress and requires `WORD_ADDIN_BACKEND_ORIGIN` only at runtime.

Identify and allow the deployed task-pane origin in the backend with
`WORD_ADDIN_URL=https://word.example.com`. `ALLOWED_ORIGINS` alone is not
sufficient: the explicit Word setting also selects the partitioned cookie
policy and enables the OAuth handoff. Without it, the backend rejects the
handoff and Word on the web cannot retain its embedded session.
Set `AUTH_HANDOFF_ENCRYPTION_SECRET` and apply
`backend/migrations/20260825_01_auth_handoff_tickets.sql` before enabling Google
sign-in. The backend rejects missing or weak handoff configuration at startup.

For Google sign-in, add
`https://word.example.com/oauth-dialog.html` to the Supabase Auth redirect
allow list. Google's own authorized redirect URI remains the Supabase callback,
for example `https://<project-ref>.supabase.co/auth/v1/callback`.

## Chat and storage behavior

The add-in sends the active Word document to `POST /word-chat` as document
context. The backend adds Word-specific instructions and streams the response.
Suggested edits are rendered as cards and applied as tracked changes for review.

The composer's **+** menu attaches a workflow or a playbook to the next message,
as the web composer does. The playbook travels on the user message as
`playbook: { id, title }`, is stored with it (`word_chat_messages.playbook`,
migration `20261021_04`), and shows as a pill on that message. See
[Playbooks](playbooks.md#in-the-assistant).

Cloud chat storage uses the backend `word_*` tables. Existing deployments need
the `20260809_01_word_addin_chats.sql` migration; fresh databases already
contain those tables.

### Workspaces

A Word chat is born in the workspace the person chooses in Settings (Personal or
a firm they are an active member of) and keeps it (`word_chats.org_id`, null is
Personal, migration `20261210_01_litt_word_chat_workspaces.sql`). The rules are
the web chat's: the route is judged with the chat's firm (a key the firm allows,
fixed for the conversation, no fallback), attachments must be from the same
workspace (`lib/documentWorkspace.ts`, for the stored history too), answers are
judged when read, and the chat learns into the author's memory for that
workspace only while they are a member. When a person leaves a firm (or is removed),
their Word chats of that firm stay with the firm and are marked `archived_at`
(migration `20261212_01_litt_word_chat_departure.sql`, the same rule as their matters): every
read treats them as not theirs, also if they are invited back; nothing is deleted, their Personal
chats are not touched, and deleting the account still removes them. No other member of the firm reads them: not from the Word or web chat surfaces, not a firm
administrator, and not a training reader of a pupil's work, who sees neither the title nor the
sources of such a chat (`lib/trainingWork.ts` treats it as a chat that is gone; owner decision 2026-12-12).
`memory_source_allows_app_memory` (SQL) does not look at `archived_at` on purpose. It is a write and scheduling gate,
not a read path: `write_memory_file`, recording memory activity and scheduling a conversation for memory all use it,
and the memory curator then rereads the chat through `memory.curator.ts`, which does filter it. Its comment («only
its author, while still a member») is short for a Word chat archived on departure that stays archived after the
author is invited back: the SQL alone would still allow the write for that chat. No read path uses that SQL alone,
so there is no exposure and no migration; a new consumer of it must add the `archived_at` test itself. `GET /word-chat?workspace=` narrows the
history; a non-member gets `404 workspace_not_found`. The pane's selection rules
are `@mike/client`'s `workspaceSelection` and `@mike/ui`'s
`useWorkspaceSelection` (the pane keeps the choice in `OfficeRuntime.storage`
under the web app's key). A firm's chat needs cloud storage
(`400 word_org_chat_requires_cloud` otherwise). "Delete all chats" and the
account export work per workspace; the document rows stay, since one document
can hold chats in several workspaces. LiTT does not delete firms (no purge), so
`word_chats.org_id` is `on delete restrict` and never fires.

**Erasing an account** deletes its Word chats in a firm workspace with it (the chat belongs to its
author, and the firm keeps no copy). Owner decision of 2026-12-12; that is the behaviour the code
already had.

**Keys and models follow the active workspace**, as on the web. In Personal the pane reads
`GET /user/api-keys`; in a firm it reads `GET /orgs/:id/api-keys` (`getWorkspaceKeys`): the
`effective` answer is the firm's keys plus the person's own where the firm allows them
(`allow_personal_keys.ai`), already worked out by the server, and `effective_router_models` replaces
the profile's model lists. Nothing is recomputed in the client and Rule 7 is untouched: the server
still governs every chat route. The rule that decides «is there a key» and who can fix it is
`@mike/client`'s `workspaceKeys` (`hasUsableModelKey`, `missingKeyAudience`). The banner appears only
when THAT workspace has no key, is dismissed per workspace, and says: in Personal, the old text and
«Configura tus llaves de API»; in a firm where the person administers, «Configura las llaves del
despacho» (opens the firm's providers page); otherwise «Pide a quien administra el despacho que
agregue una llave» with no button. Switching workspace reads the keys again.

**Citations in the answer** go through the same phases as the web: `citations_recorded_start` opens
«Registrando citas…» (`assistant.eventBlocks.citationsRecording`), `citations_recorded` completes it
(`citationsRecorded`), a turn that ends with the step open keeps it as «Se detuvo el registro de
citas» (`interrupted`), and a short «Citas» list (one row per source, a numbered pill per citation)
follows the answer. The step's frame parsing is `@mike/client`'s `citationsRecorded`, shared with the
web and the table chat. A pill that stands alone (the list) is 24 × 24 (`CitationPillUI size="target"`);
inline pills stay 16 px (WCAG 2.5.8's inline exception). Settings uses one selector style for
«Espacio de trabajo» and «Idioma» (`ModalSelect markCurrent`: check mark and `aria-checked`).

**This device only** storage uses IndexedDB and bypasses server persistence.
Those chats are not encrypted by the add-in and remain in the operating-system
profile after sign-out until deleted from Settings. Switching storage locations
does not copy or delete conversations.

Cloud history is associated with an identifier in the Word document's Office
settings. That identifier travels with copied files, although server access is
still scoped to the signed-in LiTT account. A same-account **Save As** copy can
therefore initially share the source document's chat history.

## Errors and support

The task pane never renders a raw `error.message`. `describeError` (shared
with the web app through `@mike/client`, `packages/client/src/userError.ts`)
classifies a thrown value once, and `word-addin/src/taskpane/lib/notify.ts`
shows the result as a toast with an honest "Retry", built on the toast core it
shares with the web app (`createErrorNotifier` in `@mike/client`). Transport
failures go through
`word-addin/src/taskpane/lib/networkError.ts`, which calls the shared
`networkMessage(origin)` so both clients say the same sentence; the add-in
passes the API origin, because a self-hoster whose own container is down is
not helped by "check your connection". Failures a user cannot fix offer a
support hand-off carrying the request id, code, status, page and time —
enough for support to find the request in the logs without the user quoting
anything from a document. `frontend/src/wordAddin/errorReporting.test.tsx`
exercises these add-in modules through the same `@mike/*` aliases webpack
resolves, so a change on either side of the contract fails that suite.

## Automated tests

The Playwright suite uses a mocked Office.js host and stubbed backend, so it
does not require Word, Supabase, or a live LiTT API:

```bash
cd word-addin
npm run typecheck
npm run build:e2e
npm run test:e2e
```

Before release, also verify a multi-paragraph tracked replacement and its
Accept/Reject actions in a supported Word desktop client, including after the
task pane is closed and reopened.

### Testing without a funded LLM key

The local Anthropic-protocol stub returns scripted streaming responses while
the rest of the stack remains real:

```bash
npm run live:stub &
(cd ../backend && ANTHROPIC_BASE_URL=http://127.0.0.1:4141 npm run dev)
```

Its responses are static; use the document examples described in the constants
at the top of `e2e-live/anthropic-stub.mjs`.

## Shared UI maintenance

The task pane is independently bundled. When the web design system changes,
compare:

- `src/shared/styles/tokens.css` with `frontend/src/app/globals.css`; and
- `src/shared/chat/ChatInput.tsx` and the vendored UI primitives with their web
  counterparts, retaining narrow-pane adaptations.

Design tokens are not compared by hand: both targets import
`packages/ui/styles/DesignTokensUI.css`, and `src/shared/styles/tokens.css`
holds only the add-in's base layer.

Code with no add-in-specific behavior is not vendored at all: it lives in the
two packages the add-in shares with the web app, `@mike/ui` (`packages/ui`,
React primitives) and `@mike/client` (`packages/client`, framework-free client
behavior), each consumed by name through `webpack.config.js` and
`tsconfig.json` and exposing one public `src/index.ts`. There is nothing to
keep in sync. The model catalog is one example: it is exported by
`@mike/client` (`packages/client/src/modelCatalog.ts`), and
`src/taskpane/lib/modelCatalog.ts` only adapts the add-in's key-status shape
to it. The model guide («¿Cuál elijo?», `ModelGuideUI` and `useModelGuide` in
`@mike/ui`) is another: the web's `ModelGuideModal` and the task pane's
`ModelToggle` both render it, so «Usar este», the one-line hints and the
reasoning levels read from one catalog (`modelGuide.*`). As on the web, the
pane has no default model: with none chosen the send arrow is `aria-disabled`
and opens the picker, keeping what was typed. Its tests run with the
frontend's Vitest (`frontend/src/wordAddin/modelGuide.test.tsx`). The packages have no `node_modules` of their own; their dependencies
resolve to the add-in's through the `paths` entries in `tsconfig.json` and the
absolute `resolve.modules` fallback in `webpack.config.js`.

## Troubleshooting

### Word reports an invalid development certificate

Development certificates expire and can be regenerated under a new local CA.
`bash scripts/dev.sh` detects and repairs this trust drift. To repair it
manually on macOS:

```bash
security verify-cert -c ~/.office-addin-dev-certs/localhost.crt -p ssl -s localhost
npx office-addin-dev-certs uninstall
npx office-addin-dev-certs install
security verify-cert -c ~/.office-addin-dev-certs/localhost.crt -p ssl -s localhost
```

If the final check still fails:

```bash
security add-trusted-cert -r trustRoot \
  -k ~/Library/Keychains/login.keychain-db ~/.office-addin-dev-certs/ca.crt
```

Fully quit Word before relaunching with `npm start` because its webview caches
certificate decisions.

### Sideloading reports an existing manifest link

Run `npm run stop`, then retry `npm start`. The `prestart` hook normally clears
stale links left by an interrupted session.

### `office-addin-dev-settings` cannot find `semver`

Run `npm install` inside `word-addin`. `semver` is an intentional direct
development dependency for the Office sideloading tool.

### Port 3200 is already in use

Find and stop the process before restarting:

```bash
lsof -nP -iTCP:3200 -sTCP:LISTEN
```

### The task pane is blank or login fails

Inspect the task pane console, confirm the backend is running, and verify the
Supabase URL and publishable key in `.env` match the frontend configuration.
The URL must not end with a slash.

### Tracked-edit review is unavailable

Confirm the Word host supports `WordApi 1.6`.

### Uploads or workflows fail

Confirm the LiTT API is reachable at the configured URL, the object-storage
bucket exists, and the database contains at least one workflow. Check backend
logs for the underlying request error.
