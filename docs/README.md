# Documentation index

One line per document, grouped by purpose. Start with the first group if you are
an AI agent or a new contributor.

Each feature document states its status (shipped, flag, default) near the top.
Production state is in [PROJECT_STATUS.md](PROJECT_STATUS.md), which is the only
place that says what is on in production today. Machine-readable entry point:
[`../llms.txt`](../llms.txt).

## Start here

- [`../AGENTS.md`](../AGENTS.md) — rules for agents working in this repository
  (scope, UI rules, verification, what not to change)
- [PROJECT_STATUS.md](PROJECT_STATUS.md) — production deploy, what is on and off, open items
- [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) — authoritative open debt with exit criteria
- [followups.md](followups.md) — technical follow-ups by area (its «Current open items» section is current)
- [RELEASE_GATES.md](RELEASE_GATES.md) — the gates a change passes before it reaches production
- [PROJECT_STATUS_HISTORY.md](PROJECT_STATUS_HISTORY.md) — superseded status snapshots (history only)

## Product features

Each line gives the feature and its state. "Flag" names the environment switch.

- [Firm profile](firm-profile.md) — the firm description the assistant reads. Shipped.
- [Settings map](settings-map.md) — which Settings tab holds what, and who sees it. Shipped.
- [File name convention](download-naming.md) — how each workspace names the files that leave LiTT. Built; no flag.
- [Managed accounts](managed-accounts.md) — firm accounts without a personal space. Shipped; firm setting.
- [Organization offboarding](organization-offboarding.md) — member removal, account deletion, shared-work transfer. Shipped (no flag).
- [Training](training.md) — mentors, pupils, supervision and criterion. Shipped.
- [Playbooks](playbooks.md) — negotiation guides turned into reviewable rules. Shipped.
- [Client profile](client-profile.md) — facts of a retainer matter with a verified citation and lawyer confirmation; assisted extraction with the person's or firm's own key. Shipped.
- [Matter requests](matter-requests.md) — a retainer client's requests: type, state, rounds. Shipped.
- [Capacity of a person](person-capacity.md) — open-request capacity and practice areas per person, who sets them. Donna layer 3, slice 1.
- [Request triage](request-triage.md) — Donna proposes type, urgency, candidate lawyer and a starting strategy for each new request. Shipped.
- [Requests mailbox over IMAP](email-intake.md) — a firm's dedicated mailbox read into draft requests for a lawyer to review; nothing is sent back. Donna layer 5, slice 1.
- [WhatsApp link](whatsapp.md) — a firm links its own WhatsApp number (a linked device, scanned from a QR) and assigns each group to one matter; the connection runs in its own process, off by default. LiTT reads the assigned groups and, only when an owner or editor of the matter (or an administrator who is a member of the matter with that seat; never someone in training) turns on «Donna responde en este grupo» for a retainer (iguala) matter, Donna replies there (see the page). Donna layer 5, WhatsApp slice 1; layer 6 group door.
- [Deadline radar](deadline-radar.md) — dates computed in code from confirmed profile facts. Shipped.
- [Obligation rules](obligation-rules.md) — catalog of 20 verified legal obligations counted in code from a confirmed date; the lawyer turns each on per matter. Shipped.
- [Retainer report](retainer-report.md) — Word report (last 30/60/90 days, or a calendar quarter compared with the one before) for the retainer client; results only, never effort; LiTT sends nothing, the lawyer records the send by hand.
- [Retainer panel](retainer-panel.md) — the partner's internal reading of one retainer (series, observations, counts); never sent to the client.
- [Client library](client-library.md) — an owner or editor of a retainer matter (or a firm administrator who is a member with that seat; never a person in training) marks one version of a document as for the client; derived at read time (a newer version, the Papelera or an archived matter stop it counting) and recorded insert-only; plus the client's people authorized to ask the assistant (number kept only as a protected hash, last 4 digits shown; 12-month authorization); Donna replies in the matter's WhatsApp group only when the matter's switch is on, to an authorized person who mentions her or replies to her, and sends the answer approved by someone with that same seat.
- [Client accounts](client-accounts.md) — the firm's switch «Cuentas de cliente» (off by default, owner or administrator, second factor, insert-only record), the one guard of every client route, and the identity of a client's account tied to an authorized person (not a firm user; usable is derived when read). Donna layer 7, built and closed: C7-1 to C7-6 are in production since `prod-20261214c`, behind the switch, which cannot be turned on while the client terms are pending, so nobody can reach anything with it.
- [Document conversion](document-conversion.md) — Markdown, Word and PDF into a new document. Shipped.
- [Document comparison](document-compare.md) — two Word files into a new one with tracked changes. Shipped.
- [DOCX upload validation](docx-validation.md) — checks on DOCX uploads before storage and conversion. Shipped (no flag).
- [Scan reading (OCR)](document-ocr.md) — LandingAI reading with the person's or firm's own key. Shipped; optional, no platform key.
- [Document summary](document-summary.md) — the «Resumen» tab: a cited summary and key data of a document version, on the person's own tabular review model and key. Step 1 of 4.
- [Matter Papelera](matter-papelera.md) — removed documents are kept, restorable, hidden from every read; emptied only by a person, never by time. Shipped with `remove_document`, `restore_document`, `list_matter_trash`.
- [Export chosen documents](document-export.md) — the files of up to 25 chosen documents into Claude or ChatGPT, with one confirmation that lists them and a record of each; never the matter or a zip. Shipped.
- [Split a case file](document-split.md) — one PDF into one file per document (layer 7). Shipped.
- [Document text search](document-text-search.md) — derived text of every document version, used by agent search. Shipped (no flag).
- [Search indexing](search-indexing.md) — the search-engine policy while the beta is closed. Shipped (robots policy, no flag).
- [Memory](memory.md) — app and project Markdown memory: permissions, learning, deletion. Shipped by deploy `20261117a` (no flag).
- [Subagents](subagents.md) — delegated chat tasks on the user's routes. Shipped; flag `LITT_CHAT_SUBAGENTS` (compose default `enabled`).
- [Web search](web-search.md) — provider search and page reading. Shipped; flag `LITT_CHAT_WEB_SEARCH` (compose default `enabled`).
- [Tool-call validation](tool-call-validation.md) — schema checks on the model's tool calls before they run. Shipped (no flag).
- [Citation support check](citation-support-check.md) — TypeSafe Jev in silent mode; per-person opt-out. Shipped; flag `LITT_CITATION_CHECK` (on in production, `disabled` in the repository defaults).
- [AI call usage](ai-call-usage.md) — tokens, engine and (when priced) cost of each retainer AI call in `ai_call_usage`; base for the triage cap. Shipped.
- [Tamper-evident exports](tamper-evident-exports.md) — document hashes and optional signed manifests. Shipped (no flag; signing key `MANIFEST_SIGNING_KEY`).
- [Beta statistics](beta-stats.md) — counts for platform administrators, audited, no export. Shipped.
- [Preset templates](preset-templates.md) — the preset contract catalog (ships empty in LiTT). Shipped, empty.
- [Connectors (MCP)](connectors.md) — hosted presets (Notion, Airtable), custom servers, OAuth. Shipped for presets; no firm-shared connector.
- [LiTT MCP server](mcp-server.md) — OAuth authorization server and `/mcp` for AI apps. On in production since 2026-11-17 (`LITT_MCP_SERVER=enabled`) and in real use from Claude since 2026-11-18; no ChatGPT account has connected.
- [Google Workspace](google-workspace.md) — Drive, Gmail and Calendar connectors. Not enabled: no OAuth client; postponed by the owner.
- [Google Drive](google-drive.md) — pointer to the Drive part of Google Workspace. Not enabled.
- [Microsoft Word add-in (user guide)](../word-addin/README.md) — setup and command reference. Shipped.
- [Word add-in development and deployment](word-addin-development.md) — sideloading, builds, storage, tests. Shipped.

## Architecture and interfaces

- [Backend architecture](backend-architecture.md) — domain modules over a shared kernel; layering rules and fitness test
- [Service boundaries](service-boundaries.md) — ownership and workflow orchestration
- [Configured models](configured-models.md) — the static model catalog
- [Direct provider models](direct-provider-models.md) — provider routes and BYOK
- [DOCX preview engines](docx-preview-engines.md) — the document viewer and editor engines
- [Design system](design-system.md) — tokens, shared `components/ui` primitives, accessibility baseline
- [Interface languages](i18n.md) — Spanish and English catalogs, key conventions, extraction codemod
- [Brand](brand/README.md) — LiTT wordmark and monogram rules ([design](brand/DESIGN.md), [changelog](brand/CHANGELOG.md))
- [Package READMEs](../packages/) — `@mike/client`, `@mike/contracts`, `@mike/i18n`, `@mike/ui`, `pdf-text-order`, `download-naming` (each `README.md`)

## Operations and deployment

- [Local development](local-development.md) — Docker Compose, local services, first-run setup
- [Manual and production deployment](deployment.md) — managed infrastructure, environment variables, migrations
- [Production deploy and backup](../deploy/prod/README.md) — the production runbook (in Spanish)
- [Word add-in install for production](../deploy/prod/word-addin-install.md) — installing the add-in for firm users
- [Error reporting](observability.md) — the sanitized report line, LiTT's own Sentry project, what is and is never sent
- [Troubleshooting](troubleshooting.md) — common local and production problems
- [Safe local testing](safe-local-testing.md) — disposable resources, synthetic documents, secret handling
- [Security policy](../SECURITY.md) — private vulnerability reporting
- [Incident: assistant update depth](incidents/2026-09-29-assistant-update-depth.md) and [streaming effects audit](incidents/2026-09-29-streaming-effects-audit.md) — dated post-incident notes (2026-09-29)

## Testing and CI

- [End-to-end tests in CI](e2e-ci.md) — Playwright suites and when they run
- [Backend unit-test coverage](testing-coverage.md) — the coverage ratchet and its scope
- [Frontend unit-test coverage](frontend-testing.md) — frontend test scope and gaps
- [Mutation testing and SSE load harness](test-depth.md) — deeper checks outside the regular suite
- [Streaming regression recordings](test-evidence/streaming-effects-2026-09-29/README.md) — recordings of passing tests (2026-09-29)

## Upstream and governance

- [Upstream policy](UPSTREAM_POLICY.md) — how LiTT takes MikeOSS changes; current pin and next intake
- [Upstream compatibility ledger](UPSTREAM_COMPATIBILITY_LEDGER.md) — per-cycle dispositions of upstream changes (cycle 14, 2026-12-03, is the latest)
- [Upstream overlap on 2026-11-30](upstream-overlap-20261130.md) — what LiTT changed in the files the next upstream merge conflicts on, and the test that protects each change
- [Upstream sync plan](UPSTREAM_SYNC_PLAN.md) — the 2026-10-23 sync plan (completed)
- [Technical debt](TECHNICAL_DEBT.md) and [open follow-ups](followups.md)
- [Release gates](RELEASE_GATES.md) — the gates before production
- [PRD template](templates/PRD.md) — copy into a GitHub issue for a product requirement
- [Contributing](../CONTRIBUTING.md) and [open-source credits](../CREDITS.md)

## History (not current guidance)

These files keep the context of completed work. They are not current setup or
architecture guidance.

- [Project status history](PROJECT_STATUS_HISTORY.md) — dated snapshots up to 2026-11-17
- [Upstream recovery plan](UPSTREAM_RECOVERY_PLAN.md) — historical since the 2026-10-23 sync
- [Phase 3 recovery decision](PHASE3_RECOVERY_DECISION.md) — the recovery decision package
- [Recovery evidence](recovery-evidence/README.md) — evidence from the recovery
- [Recovery upgrade](recovery-upgrade.md) — the legacy Drive upgrade of 2026
- Google test evidence, superseded: [live run 2026-09-22](test-evidence/google-workspace-live-2026-09-22.md), [integrations 2026-09-23](test-evidence/google-integrations-2026-09-23.md), [Discover 2026-09-24](test-evidence/google-discover-2026-09-24.md), [screenshot walkthrough](test-evidence/google-integrations-screenshot-walkthrough.md)
- [Legal workflows design spec](superpowers/specs/2026-06-29-legal-workflows-design.md) — 2026-06 design
- [Word add-in assistant scroll-jump report](word-addin-chat-scroll-report.md) — 2026-08 investigation
