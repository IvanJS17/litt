# Repository Instructions

## Scope

These instructions apply to the entire repository. Keep changes focused,
preserve unrelated work in the tree, and follow the more detailed guidance in
`CONTRIBUTING.md` and `docs/` when working in a documented subsystem.

The repository requires Node.js 22.19 or newer and contains three applications:

- `frontend/`: Next.js web application.
- `backend/`: Express API, document processing, database access, and LLM
  integration.
- `word-addin/`: Microsoft Word task-pane add-in.

The root `e2e/` directory contains the web application's Playwright tests.

## UI and Design

Read `docs/design-system.md` before making a non-trivial UI change. It is the
source of truth for tokens, spacing, surfaces, primitives, and accessibility.

Informational labels and statuses should normally be plain text rather than
decorative pill badges unless a pill is specifically requested. This does not
apply to established interactive pill controls such as `PillButton`,
`TabPillButton`, and `OptionPill`.

Keep ordinary account identifiers and their permission/status text fully visible.
Do not truncate a normal-length email or hide its status to make a compact card
fit. Put independent information on separate lines, allow long unbroken values
to wrap, and let controls or cards reflow based on available container width.
Verify both realistic and unusually long content at narrow widths; match loading
states to the same layout. See the content-fitting rules in `docs/design-system.md`.

Before creating UI markup, search these locations in order:

1. `frontend/src/app/components/ui/` contains reusable web primitives such as
   buttons, inputs, dropdowns, search, empty states, and liquid-glass surfaces.
2. `packages/ui/` (imported as `@mike/ui`) contains framework-light
   components rendered by both the web app and Word add-in. Files use the
   `XxxUI.tsx` convention and are exported from `packages/ui/src/index.ts`,
   with thin web adapters or re-exports in `frontend/src/app/components/ui/`
   where appropriate. Code here may import `@mike/client` but never an
   application (`frontend/src/app/`, `word-addin/src/`).
3. `frontend/src/app/components/shared/` contains web-app building blocks that
   understand the application shell, including `PageHeader`,
   `TablePrimitive`, `TableToolbar`, `FileDirectory`, and side panels.
4. `frontend/src/app/components/modals/` and
   `frontend/src/app/components/popups/` contain the established modal,
   confirmation, and warning patterns.
5. `frontend/src/app/components/<feature>/` contains feature-specific web
   components. Keep one-off feature behavior here instead of turning it into a
   primitive prematurely.

For add-in-only work, low-level controls live in `word-addin/src/shared/ui/`
and reusable task-pane compositions live in
`word-addin/src/taskpane/components/primitives/`. If a component must render in
both the web app and add-in, prefer `packages/ui/`. Export a new file from
`packages/ui/src/index.ts`; both targets already scan the package for Tailwind
classes.

The web app is configured for shadcn's `new-york` style in
`frontend/components.json`. If no existing primitive fits a non-trivial
interaction, add the shadcn component from the `frontend/` directory so it
lands in `src/app/components/ui/`. Do not add a new UI dependency when an
existing primitive or Tailwind can solve the problem.

Design changes should follow the existing liquid-glass theme, use borders
sparingly, and use Lucide icons. Prefer the tokens and shared class constants
in `frontend/src/app/globals.css` and
`frontend/src/app/components/ui/liquid-surface.ts` over raw palette values,
custom hex colors, or copied shadow strings.

When changing layout or spacing, update the corresponding loading state at the
same time. Table skeleton helpers (`SkeletonLine` and `SkeletonDot`) live in
`frontend/src/app/components/shared/TablePrimitive.tsx`; the shared full-screen
gate is `frontend/src/app/components/shared/FullScreenLoader.tsx`. Many feature
loading states are colocated with their component, so search for
`animate-pulse`, `SkeletonLine`, and `SkeletonDot` in the affected feature.

Preserve the accessibility baseline:

- Every interactive element needs a visible focus indicator.
- Icon-only buttons need an accessible name, normally `aria-label`.
- Non-submit buttons inside forms need `type="button"`.
- Selection and toggle state must be represented with the appropriate ARIA
  attribute, not color alone.
- Use a native checkbox with `TABLE_CHECKBOX_CLASS` from
  `TablePrimitive.tsx` for standalone checkbox inputs. `CheckSquare` is the
  directory/picker row selection visual and is decorative by default.

## Frontend Structure

- Route and page components live in `frontend/src/app/`.
- Shared domain types live in
  `frontend/src/app/components/shared/types.ts`.
- Calls to the Express backend belong in `frontend/src/app/lib/mikeApi.ts` so
  authentication, API error parsing, and request behavior stay consistent.
- Reusable client behavior belongs in `frontend/src/app/hooks/` or
  `frontend/src/app/lib/`, with a colocated `*.test.ts` or `*.test.tsx` file.
  Behavior the Word add-in also needs (error classification and toasts, the
  model catalog, upload sessions, response excerpts, the AGPL source link)
  lives in `packages/client/`, imported as `@mike/client`, and must stay
  framework-free. Its public surface is `packages/client/src/index.ts`; its
  tests are colocated and run with the frontend's Vitest.
- Use the `@/` alias for imports rooted at `frontend/src/`.
- Production frontend code must not import anything outside `frontend/`
  except through a `paths` alias in `frontend/tsconfig.json` whose target
  `frontend/Dockerfile` copies into the image. Test files may import shared
  fixtures and add-in sources because `frontend/tsconfig.build.json` keeps
  them out of `next build`; `frontend/src/__tests__/architecture.test.ts`
  enforces both rules.

Do not expose raw backend, database, provider, or stack errors in the UI.
Classify a thrown value once with `describeError` and show it with
`notifyError` (both from `frontend/src/app/lib/userFacingError.ts`), which
draws a `WarningPopup` that offers "Retry" only when a retry is honest and
"Contact support" only for failures the user cannot fix. Auth sentences come
from the single table in `frontend/src/app/lib/authMessages.ts`. See
"Reporting failures" in `docs/design-system.md` for where each kind of
failure is shown.

## Backend Structure

- Read `docs/backend-architecture.md` before adding or moving backend code.
  It is the source of truth for the module layout, the layering rules, and
  the test that enforces them.
- `backend/src/app.ts` configures Express, middleware, rate limits, and mounts
  one router per module.
- HTTP handlers and their domain logic live in
  `backend/src/modules/<domain>/`. `<name>.routes.ts` is the HTTP layer: it
  parses params/query/body, calls the service, and maps typed results onto
  status codes and JSON; it never queries the database. `<name>.service.ts`
  is the module's facade (named re-exports only, exactly one per module) and,
  for small modules, the implementation. Service code takes an explicit
  `db: Db` (from `backend/src/lib/supabase.ts`) plus request-derived
  primitives, returns typed results (`ServiceResult<T>` from
  `backend/src/lib/serviceResult.ts` for new code), and never touches
  `req`/`res`. SSE streaming loops are the one deliberate exception and stay
  in the routes file.
- Large modules split the service into topic files (`<name>.<topic>.ts`)
  behind the facade. Import a module from outside (another module, a worker,
  a job, `app.ts`) only through that facade. Within a module, import sibling implementations
  directly, never through its own facade.
- `backend/src/application/` owns cross-domain account, purge and export
  workflows. Routes and the job registry may call it; domain implementations
  and facades must not import or re-export it. Application services call
  domain facades, accept explicit inputs and never depend on Express.
- `backend/src/lib/` is the shared kernel: infrastructure and cross-domain
  primitives. It must not import from `backend/src/modules/` or `application/`, and neither may
  `backend/src/middleware/`. There is no `backend/src/routes/` directory; a
  new HTTP surface is a new module.
- `backend/src/__tests__/architecture.test.ts` checks these rules on every
  test run. If it fails, fix the layering rather than the test; allowlist
  entries need a comment explaining why. `dependencyCycles.test.ts` also parses
  imports/re-exports, literal dynamic imports, require calls and type references
  across all three applications, the shared `packages/` sources and every local
  file they reach. All source cycles fail CI.
- Document-version creation, activation, replacement, and deletion belong to
  `backend/src/modules/documents/`. Call its facade instead of writing version
  rows or lifecycle RPCs from another module. Callers authorize destination and
  copy-source scopes independently; the database trigger owns durable cleanup.
- Domain job bodies live in their modules; cross-domain workflow adapters live
  in `application/jobs/`; `backend/src/jobs/registry.ts`
  composes handlers and failure hooks. Keep queue transport in `lib/dbq/` and
  `workers/`, and the assistant engine in `modules/chat/engine/`.
- Shared serialized API/event declarations live in `packages/contracts/` and
  are imported with `import type` from `@mike/contracts`. Keep client display
  state local and update producer/consumer tests when changing a wire payload.
- Authentication and other request middleware live in
  `backend/src/middleware/`.
- LLM provider creation is centralized in
  `backend/src/lib/llm/providers.ts`; shared AI SDK behavior lives alongside it
  in `backend/src/lib/llm/`.
- Backend unit and integration tests live under `backend/src/__tests__/` or
  beside the relevant module as `*.test.ts`.

Keep route handlers thin when logic is reusable. Preserve authorization checks
and ownership/project-sharing boundaries on every new query or mutation. Never
send internal exception messages to clients: use the helpers in
`backend/src/lib/httpError.ts`; logging must use the redaction helpers in
`backend/src/lib/safeError.ts`. Intentional validation and permission failures
should remain explicit 4xx responses, and a `code` a client is expected to act
on must be listed in `CODE_KINDS` in `packages/client/src/userError.ts` (a
drift test keeps that table to codes some server really emits).

## Database Migrations

`backend/schema.sql` is the complete fresh-install schema.
`backend/migrations/` contains incremental changes for existing deployments.

For every new migration:

1. Use the filename `YYYYMMDD_NN_<short_name>.sql`, where the date is the
   current date and `NN` is the next unused two-digit sequence for that date.
   Inspect the directory first; never create two migrations with the same date
   and sequence. Historical filenames do not all follow the current convention.
2. Add `-- Migration date: YYYY-MM-DD` at the top.
3. Make the new migration safe to re-run where possible: use `if exists` / `if
   not exists`, `create or replace` for functions, drop-before-create for
   policies and constraints, and guarded data backfills or type changes.
4. Update `backend/schema.sql` with the migration's final database shape in the
   same change, and add the migration's filename to the `schema_migrations`
   list at the end of that file (`backend/src/__tests__/migrationLedger.test.ts`
   checks the list matches the directory).
5. Preserve RLS, grants, ownership, security-definer settings, and explicit
   `search_path` hardening when changing database objects.

Each database records the migrations it has applied in
`public.schema_migrations`; `backend/scripts/migrate.sh` (also run by Compose's
`db-init`) applies the files it does not list, in filename order, exactly
once, each inside a transaction with its ledger row. Do not write `begin` /
`commit` in a new migration; if it cannot run in a transaction (for example
`create index concurrently`), add a line reading `-- migrate:no-transaction`.
Never edit or rename a migration that has shipped: deployments that ran it
would not run the new version. Do not assume every historical migration is
safely replayable,
and do not apply migrations to a remote or production database unless the user
explicitly requests it and the target has been confirmed. See
`docs/deployment.md` for deployment procedure and `.github/workflows/schema-drift.yml`
for the fresh-versus-upgraded schema check.

## Verification

Choose the smallest verification that can catch the regression, and expand it
for cross-cutting or high-risk changes. A build is not required after every
small edit, but relevant tests are required for risky behavior changes and
when specifically requested.

Common commands from the repository root:

```bash
npm test --prefix backend
npm run build --prefix backend

npm test --prefix frontend
npm run test:coverage --prefix frontend
npm run lint --prefix frontend
npm run typecheck --prefix frontend
npm run build --prefix frontend

npm run typecheck --prefix word-addin
npm run build --prefix word-addin
npm run test:e2e --prefix word-addin

npm run test:e2e
npm run test:e2e:local
npm run test:stack --prefix backend
```

A change to a Dockerfile, a `.dockerignore`, a tsconfig, or an import that
crosses an application boundary must be verified by building the affected
image from the repository root, for example
`docker build -f frontend/Dockerfile --build-arg GIT_SHA="$(git rev-parse HEAD)" .`
(every image build requires `GIT_SHA`, the full commit SHA, and fails without
it; see `deploy/prod/README.md`). The host-side build cannot catch a
missing build-context file because every sibling directory exists on the
host. LiTT does not build images on every pull request (an image build adds
wall-clock time to every run and the VPS deploy checks the image; the minutes
themselves are free, TD-024), so run that build locally before handing off such
a change.

CI runs on GitHub-hosted runners (`ubuntu-latest`). They are free for this
public repository: the billing reports show a net charge of 0 for every Linux minute used
(October, a partial month: 3,782; November: 45,496; December 1 to 19: 44,288). Never add a
self-hosted runner (`runs-on: self-hosted`): in a public repository it can run
code from pull requests opened from forks. If the repository ever becomes
private, CI stops being free (about 45,000 minutes a month at the current
volume); plan that with the owner before changing visibility or any workflow.

Use targeted Vitest files while iterating, for example:

```bash
npm test --prefix backend -- src/__tests__/integration/tabular.routes.test.ts
npm test --prefix frontend -- src/app/components/ui/button.test.tsx
```

The stack and browser suites require their documented local services. Consult
`docs/frontend-testing.md`, `docs/e2e-ci.md`, and `docs/safe-local-testing.md`
before running them. New behavior should normally have a regression test at
the lowest useful layer: unit first, route integration second, and Playwright
only when a real browser flow is necessary.

When changing dependencies, update the `package-lock.json` belonging to the
affected package. Before handing off work, run `git diff --check`, inspect the
diff for unrelated changes, and report which verification commands were run.

## Branch Names

Name branches after the change they contain, using a descriptive prefix such as
`docs/`, `fix/`, `feat/`, `refactor/`, `test/`, or `chore/` (for example,
`docs/shorten-readme-telemetry`). Never use `claude/` as a prefix.

## Pull Requests

Keep a pull request focused on one feature, bug, or cleanup. Write PR
descriptions in Markdown and include:

- Summary.
- What changed.
- Why it changed.
- Testing performed.

Do not commit secrets, API keys, private documents, `.env` files, build output,
or local test artifacts.

## Error reporting principles

- Prefer small reporting helpers and clear ownership at the boundary that knows what happened. Reuse existing mechanisms before adding another policy layer.
- Preserve original exceptions, causes, useful stack locations, operation/stage context, and request/job correlation. Optimize for actionable user failures.
- Mark expected outcomes where they are actually handled. A recognized UI error code, HTTP status, or AbortError name alone does not prove handling or reporting ownership. Keep unowned terminal transport and response-body failures visible.
- Keep the diagnostic allowlist (`backend/src/lib/observability/diagnostics.ts`) protecting customer documents, credentials, and identities. A report is one sanitized `[report]` line in the server log, written by `backend/src/lib/observability/report.ts`, and, when the deployment sets its own Sentry DSN, one event in LiTT's own Sentry project built from the same allowlist by the transport boundary (`backend/src/lib/observability/sentryPrivacy.ts`, mirrored in `packages/client/src`). Reporting is off without a DSN, never goes to the upstream project's account, and never uses Session Replay (`docs/observability.md`).
- Treat console output as a fallback, not a business-policy engine. Prefer an explicit report of the original Error with static context.
- Verify meaningful regressions through the written report line as well as source-level tests. Test diagnostic usefulness, ownership/deduplication, and privacy.
- Prefer focused simplification and root-cause fixes over suppressing symptoms or building new reporting frameworks.

## Security rules

LiTT is public and holds client documents. Where a test is named, a failure
means fix the code, not the test.

1. A route that changes who can reach something requires `requireMfaIfEnrolled`:
   a firm's members, roles, invitations, owners or settings; access to, or
   sharing of, a matter, a conversation, a tabular review, a skill or a
   playbook; and who mentors whom or is a pupil. The test goes by the route's
   own path as registered in its router
   (`backend/src/__tests__/membershipStepUp.test.ts`). Three routes ask only
   when the body carries the field (`requireMfaIfBodyCarries`):
   `PATCH /projects/:projectId` and `PATCH /skills/:skillId` with
   `visibility`, and `PATCH /tabular-review/:reviewId` with `project_id`,
   `null` included
   (`backend/src/__tests__/integration/sharingStepUp.routes.test.ts`). No
   connected-application tool calls the service functions behind the guarded
   routes (`backend/src/modules/mcp/__tests__/mcp.catalog.test.ts`). Adding a
   document to a matter and moving a folder are outside the rule.
2. Content computed from documents (assistant conversations, tabular-review
   chat messages, playbook runs, the account export) is served only after checking,
   when it is read, that the reader can open the sources now, with
   `keepReadableDerived` in `backend/src/lib/access.ts`. A new reader of content
   computed from documents does the same and writes no check of its own.
3. Every connected-apps (MCP) tool declares its `scope` and `lane`; the toolkit
   checks the scope, never the tool. A tool that writes or spends a key is on
   the write lane (`backend/src/modules/mcp/__tests__/mcp.scopeDeclared.test.ts`).
   A person's global sign-out, and a password recovery that signs out
   everywhere, end their connections.
4. A model's reply is size-bounded through `backend/src/lib/modelJsonFence.ts`
   before it is scanned or parsed. Any other text from outside (a provider's
   error body, a remote server's reply) must be bounded before it is scanned or
   parsed. An expression applied to such text must cost in proportion to its
   length (`backend/src/__tests__/regexShapes.test.ts`).
5. Heavy file processing (conversion, extraction, rendering), including the
   parsing of an uploaded file's content, runs outside the API process with
   limits of size, time and memory; its child processes end with it
   (`backend/src/lib/extraction/isolated.ts`, `limits.ts`). Production refuses to start
   with `EXTRACTION_ISOLATION=off` (`runtimeConfig.ts`); only development and tests may turn it off.
6. The visitor's address comes only from the configured chain of trusted proxies
   (`TRUST_PROXY_HOPS`), never from a header a client can set. Sign-in attempts
   are limited per account and client address, with a higher limit per account
   across addresses.
7. In a firm's workspace or matter, work must run only on a key the firm's
   administrators allow; `docs/mcp-server.md` says which keys those are and
   the order used when none is named. A conversation keeps the model and key it
   started with; if they cannot run, the work is refused and is not moved to
   another model.
8. A restriction on an account does not depend on the terms version accepted.
9. Rendered Markdown does not load images from other sites: wrap `components`
   in `withSafeMarkdownImages` from `@mike/ui` (`frontend/src/__tests__/architecture.test.ts`).
10. An OAuth return is accepted only from the session that started it.
11. Commit messages, PR texts, comments and tests describe the behaviour wanted,
    never how a weakness is used, and name no private paths or identifiers from private material.
12. The current Terms are required by the server, not only by a screen: `requireAuth`
    and the connected-applications endpoint refuse a person who has not accepted
    the current version, except the routes listed in `backend/src/lib/termsGate.ts`.
    A new router authenticates through `requireAuth`, and a new entry in that
    list is a decision (`backend/src/__tests__/termsGate.test.ts`).
13. Text from outside that goes into a model's prompt is delimited by the builders in
    `backend/src/lib/promptFence.ts`, which make sure the text cannot carry its own delimiter in any
    written form; a module writes no neutralization of its own
    (`backend/src/__tests__/promptFenceUse.test.ts`). A text that can be long uses the asynchronous form,
    so other requests get their turn (`backend/src/__tests__/architecture.test.ts`); the synchronous
    builders refuse a text longer than one slice. A reference (a title, a file name, a path) is shortened
    with `boundedReference` before it is fenced. A value written by a person that goes on one labelled
    line of a prompt goes through `promptLine` in `backend/src/lib/promptLine.ts`, with a finite maximum.
14. A shell script that runs under `pipefail` decides on a pipeline only when its last command reads the
    whole input: `grep PATTERN >/dev/null`, never `grep -q` after a pipe
    (`backend/src/__tests__/scriptsDecideOnWholeListing.test.ts`).
    The deployment script tests `deploy/prod/*.test.sh` run in CI (job `deploy-scripts` of
    `.github/workflows/ci.yml`); with `CI=true` a missing Docker fails `auth-edge.test.sh` instead of skipping it.
15. A server writer that adds stored document bytes asks the storage limit before it writes, through
    `requireStorageRoom` in `backend/src/lib/storageQuota.ts` (an upload asks inside `create_upload_session`, a
    copy through the check in `documents.copyFiles.ts`). A production file that creates stored document bytes
    without asking is listed with its reason in `backend/src/__tests__/storedBytesAsk.test.ts`; the header of
    that test says what its text scan checks.

## LiTT fork

This repository is LiTT (`IvanJS17/litt`), derived from MikeOSS
(`open-legal-products/mike`) and maintained for Mexican legal practice. Since
2026-10-23 it is a standalone GitHub repository, outside the upstream fork
network, that shares Git history with upstream. These rules complement the
sections above and win where they conflict.

- **Identity and license.** LiTT is the user-visible product name. Keep
  AGPL-3.0-only, `LICENSE`, upstream copyright notices and the upstream
  attribution in `README.md`. A hosted modified version must offer its
  Corresponding Source (AGPL §13). Every build embeds its commit SHA and the
  app links to that exact source; keep that link working and follow the
  per-deploy source procedure in `deploy/prod/README.md` (TD-016, closed). Do not rename internal identifiers (`mikeApi.ts`,
  `MikeApiError`, file and directory names, the `upstream` remote) for
  branding.
- **Upstream.** Treat `upstream` as read-only input. Since the 2026-10-23
  sync, LiTT shares history with upstream: a cycle is a reviewed merge of a
  pinned `upstream/main` commit, never a rebuild. Follow
  `docs/UPSTREAM_POLICY.md` (weekly intake, full-OID pin,
  adopt/port/reject/defer, stop-the-line thresholds), judge every capability
  against the compatibility matrix (§16 of
  `docs/UPSTREAM_COMPATIBILITY_LEDGER.md`) and record the decisions there. Pass
  `--repo IvanJS17/litt` to `gh` in scripts.
- **Migrations.** LiTT uses upstream's migration runner and ledger (see
  "Database Migrations" above). Name LiTT-owned migrations
  `YYYYMMDD_NN_litt_<name>.sql` on a date/ordinal stem that upstream has not
  used, so an upstream merge never collides with them. The historical
  `*_recovery_*` series and its registry were retired in the sync; their
  documents are kept only as history.
- **Invariants to preserve in every change or port:** organization, workspace
  and matter tenancy with explicit membership for private matters; RLS and
  authorization epochs; insert-only audit and AI evidence records; governed
  BYOK (provider, model and credential fixed per conversation, no silent
  fallback; chat subagents run only on the named model routes the user
  configured and sees in Settings > Subagents, or on the conversation's model
  when there are none, and a route that cannot run fails closed instead of
  using another model; a user-configured endpoint never reaches internal
  addresses);
  CourtListener removed; Google Drive publication fail-closed until an
  approved connector exists; errors may go to LiTT's own Sentry project,
  sanitized by the diagnostic allowlist and only when a DSN is set (off
  without one, never the upstream project's account, never Session Replay),
  and no other telemetry or analytics to third parties; no desktop app; the preset template catalog ships empty.
- **User-controlled integrations.** AI provider keys and Google accounts are
  optional and configured by each user inside the app. Never hardcode or commit
  them.
- **Retention.** User account erasure follows the owner decision of 2026-10-24:
  offer a data download first; delete the user's own data outside matters at
  once; backups are left untouched and expire after 30 days, and the erasure
  receipt gives that date; audit and AI evidence are kept and show the person
  as a deleted user; work inside a firm's matters stays with the firm. Every
  other retention period is still undecided (TD-008): destructive operations
  on evidence stay fail-closed, and no other automatic deletion of real data
  is added without an approved, recorded decision.
- **Environments.** Local stacks are disposable and use synthetic documents
  only (`docs/safe-local-testing.md`). Production is defined by
  `deploy/prod/README.md`, not by host names, and is never inferred from CI, a
  merge or a local smoke test.
- **Toolchain.** Use Node 22 locally for parity with CI.
- **Delivery.** Follow `docs/RELEASE_GATES.md`: one independent review of the
  exact snapshot before integration; commit, push, PR, merge and deploy are
  separate authorizations. Update `docs/PROJECT_STATUS.md` when integration or
  deployment state changes.
- **Private material.** Product strategy, commercial documents and Mexican
  legal content live in a private companion repository. Never copy them, client
  data or secrets into this repository.
