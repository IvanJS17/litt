# LiTT Upstream Compatibility Ledger

> **Integrated control artifact.** This file consolidates the four immutable,
> read-only recovery analyses and governs compatibility, interfaces and writer
> ownership together with the five canonical control documents. It does not by
> itself authorize a product writer, staging, external-provider contact or production.

## Current execution reconciliation — 2026-09-14

**Upstream sync window closed; pin advanced.** The bounded window opened against
`1b58c7aa0520ff185c44698cea1a9e0c96af50ab` is closed: all 118 upstream commits
were classified and integrated or explicitly deferred through slices S1–S7
(PRs #22–#44), covering dependency majors (express 5, zod 4, TypeScript 7 /
6-native, vitest 5, react 19.2.8), the upstream upload-sessions / dbq / recovery
core surfaces, scoped memory, and the security/CI hardening batch. The upstream
pin advances to `7e3607e765e199f824808e1598cc44b3f99cd690` (tree
`f29d0ce404dede9e6ec9a2b509f7579f01757306`); the integration result is main
`951c834f7c4dce1e880ade878a795019fb840c2e` (tree
`d0ec077ec361e4a0bc11a3a1910d2ae889ec563f`), with a local G5-style
re-verification receipt in the project forensics archive. Residual items
(transparent tables, curation receipt, attribution fallback) remain
product-phase proposals pending owner authorization. The 2026-09-09 paragraph
below is retained as history.

The 25-row decisions and pinned upstream input below remain authoritative. The
coordinator scaffold, A–F ports and G implementation now exist on the recovery
branch. Final assembly also removes the previously residual CourtListener surface
and materializes the frozen MX playbook in `mike_workflows` through the existing
sync/RPC, preserving its own source commit and pending legal-validation status.
Execution reads the persisted active definition and exact prompt hash; no legacy
runtime registry or missing-row fallback is used.

The current verification/review/publication boundary is the 16-gate
[Phase 3 decision package](PHASE3_RECOVERY_DECISION.md). The former blocker text
and receipts below describe the historical control transition, not a command to
restart A–F or advance the upstream pin. Later lane prompts preserve ownership
contracts; they do not authorize duplicate implementation. Retention, real hosts,
external canaries, performance and release operations remain deferred as specified.

## 1. Historical control gate (2026-08-30)

The Phase 0 control package, reviewed Beta baseline and this compatibility ledger
are integrated in `origin/main`. PR #18 merged the final reviewed Beta head
`192310b6930d430667d729ed943e15e8441a61b1` into commit
`cc497bbf8f2ca7407d19801c4750340636e46548` with tree
`60aba275013aa788bc6d57ddd32b20f5cca03afb`. PR #19 merged the reviewed ledger
head `33ea753368c70bf6b6edbe34d2a0f0f8e0c93b60` into the ledger-acceptance baseline
`0cafb80c85e8a0e75f7f78df744eb4806b7057d6` with tree
`e2d87cd2e9712233c3fe409949986e0feee8f083`.

G4 evidence at that historical transition:

- PR exact-head CI: 8/8 checks succeeded, including Playwright;
- post-merge push workflows on `cc497bb`: CI, Stack tests, CodeQL, Secret scan,
  and Scorecard all succeeded;
- bounded integrated Beta journey: 2/2 passed with fake provider/Drive and a
  disposable Supabase stack;
- the first harness attempt stopped before application execution because
  Turbopack rejected an external `frontend/node_modules` symlink; cleanup was
  complete, a physical dependency copy made the same production build pass,
  and the single corrected retry produced the 2/2 journey result;
- real AI calls: 0; real Google calls: 0;
- attributed cleanup: zero owned containers, volumes, networks, listeners,
  processes, or ignored files; the detached post-merge verification worktree
  and its synthetic failure evidence were removed.
- ledger review `t_15f7252d`: PASS with zero P1/P2 on exact tree `e2d87cd2`;
- PR #19 exact-head CI: 8/8 PASS; post-merge push workflows on `0cafb80`: 5/5 PASS.

At the historical ledger transition, implementation awaited the coordinator
scaffold and migration baseline. That prerequisite was subsequently completed;
see the current execution reconciliation above. The historical control-only
closeout itself changed no product code.

## 2. Immutable evidence set

All four analyses used exactly this tuple. A future upstream intake does not move
this recovery batch; newer upstream commits belong to the next intake.

| Identity | Commit | Tree | Lifecycle meaning |
| --- | --- | --- | --- |
| Ledger-acceptance control/Beta/ledger baseline | `0cafb80c85e8a0e75f7f78df744eb4806b7057d6` | `e2d87cd2e9712233c3fe409949986e0feee8f083` | PR #19 squash; exact-head CI and post-merge workflows passed before the docs-only closeout |
| Integrated Beta G4 baseline | `cc497bbf8f2ca7407d19801c4750340636e46548` | `60aba275013aa788bc6d57ddd32b20f5cca03afb` | PR #18 squash; G4 CI, bounded Beta journey, and cleanup passed |
| Integrated control-package baseline | `d63fdd83dd1ccaaf07a23466b0e2fe540a4d973d` | `ac1a31ec4845ec6a2eedb50f6282297b00fce4a4` | PR #17; exact control tree used by all four analysis cards |
| LiTT/Beta analysis reference | `22cba89fe104b3c9df518762fb5a7170a5b16b03` | `4aba258495698862e5e77268beeefd5ca38ea459` | Original reviewed Beta behavior inspected by all four analysts |
| Final Beta PR head | `192310b6930d430667d729ed943e15e8441a61b1` | `5fbf99682e0e9592bfc53ff7a7cd7cdf3f8144d6` | Original Beta plus reviewed Playwright runner-selection delta (`t_b54d75b3`) |
| MikeOSS upstream core | `1b58c7aa0520ff185c44698cea1a9e0c96af50ab` | `ce8d7e1a6e4b5460258441a5568a353c52180162` | Core target for the recovery reconstruction |
| Common ancestor | `204d2d533a075c74fc69f8b283c70fb4e94ec104` | `0cf7a04ffbe325b005066d6783238ac872ce3b88` | Last shared lineage baseline |

Observed at dispatch:

| Comparison | Left-only commits | Right-only commits | Changed paths from ancestor | Overlap with upstream |
| --- | ---: | ---: | ---: | ---: |
| Beta vs upstream | 28 | 278 | Beta 258 / upstream 718 | 108 |
| Integrated control vs upstream | 17 | 278 | control 252 / upstream 718 | 108 |

Ledger-acceptance baseline against the same pinned upstream batch:

| Comparison | Left-only commits | Right-only commits | Changed paths from ancestor | Overlap with upstream |
| --- | ---: | ---: | ---: | ---: |
| `0cafb80` vs pinned upstream | 19 | 278 | LiTT 265 / upstream 718 | 108 |

The final Beta PR head and ledger-acceptance tree differ on exactly seven paths:
`README.md`, the five canonical control documents and this ledger. Before PR #19,
each of the first six blobs in the integrated Beta tree equaled the PR #17 control
baseline; PR #19 added only this ledger. No Beta product path was lost during
composition.

Canonical authority, in descending order:

1. integrated `docs/PROJECT_STATUS.md`, `docs/UPSTREAM_RECOVERY_PLAN.md`,
   `docs/UPSTREAM_POLICY.md`, `docs/TECHNICAL_DEBT.md`, and
   `docs/RELEASE_GATES.md`;
2. explicit decisions from Iván;
3. executable LiTT/Beta invariants;
4. upstream implementation;
5. analyst or writer recommendation.

## 3. Analysis receipts

| Lane | Kanban task | Status | Scope | Result use |
| --- | --- | --- | --- | --- |
| A | `t_769dd3c6` | `done` | schema, auth, tenancy, audit, deletion | Governs Slice A data/security constraints |
| B | `t_6402b72c` | `done` | providers, routing, credentials, workflows | Governs Slices C and D contracts |
| C | `t_f41446c2` | `done` | web frontend, Word, approved redline | Governs frontend scaffolding, Slices E and F |
| D | `t_06413920` | `done` | CI, schema gates, Beta parity, staging/recovery | Governs verification and Slice G |

All four echoed the same full commits and trees. Lane D decorated its `adopt` and
`port` headings rather than using the literal bare labels; the sections were
complete and unambiguous. No report was stale, silent, timed out, or tied to a
nearby snapshot.

## 4. Consolidated decisions and resolved analysis tensions

| Topic | Apparent tension | Resolution | Authority |
| --- | --- | --- | --- |
| Recovery strategy | Large two-way diff could invite a merge | Build on the pinned upstream core and port LiTT invariants in slices. Never merge Beta and upstream monolithically. | Recovery plan |
| Schema bootstrap | Beta E2E replays migrations fail-tolerantly; upstream supplies schema-fingerprint convergence | `backend/schema.sql` is the sole fresh bootstrap. A unique, ordered migration series must upgrade the supported integrated LiTT baseline to the same fingerprint. Fail-tolerant replay and blanket grants are rejected. | Recovery plan + A + D |
| Migration filenames | Both lines reuse stems such as `20260812_01`, `20260813_01`, `20260818_01`, `20260819_01`, and `20260820_10/11` for different SQL | Coordinator creates a new collision-free recovery series; no writer copies both directories together or renames migrations independently. | A |
| Browser database writes | Beta permits direct authenticated tenancy writes under RLS; upstream mediates through backend/service role | Target backend-mediated mutations with `requireAuth`, origin/MFA/epoch checks, and RLS as defense in depth. No broad browser write grants. | Canonical security invariants + A |
| Auth transport | Upstream is cookie/session-first and temporarily supports Bearer; Word needs a non-browser bridge | Web uses HttpOnly session cookies. Word uses the one-time auth handoff/current add-in contract. Any Bearer compatibility is restricted to named non-browser clients and cannot become a browser fallback. API key, access token, and refresh token remain distinct. | Recovery plan + A + B + C |
| Account/project deletion | Upstream cleanup deletes audit rows; LiTT audit and AI evidence are append-only | Adopt the cleanup orchestration except evidence deletion. Destructive endpoints fail closed until the retention/erasure ADR defines legal behavior and a privileged out-of-band mechanism, if any. | Canonical TD-008 + A |
| Provider runtime | Upstream uses Vercel AI SDK; Beta has governed provider adapters | Adopt upstream AI SDK/router implementation. Port `ModelRoute`, credential references, pinned chat routes, explicit request-path failure, egress provenance, receipts, and fake interception. Retire duplicate legacy provider adapters. | Recovery plan + B |
| Provider fallback | Some upstream preference paths fallback; LiTT forbids silent fallback for explicit routes | Fallback is permitted only when normalizing a stale saved preference and must be observable. An explicit request or pinned chat route fails closed. | Policy invariant + B |
| Real provider tests | Upstream may conditionally exercise LLM specs with a secret; LiTT requires zero real calls in default CI/local E2E | Default G0–G5 recovery gates use fakes/synthetic credentials only. Any real provider exercise moves to a separately authorized G6 canary and is not inferred from CI. | Upstream policy + release gates + D |
| Workflow source | Beta uses generated `systemWorkflows.ts`; upstream uses a DB-backed catalog | `mike_workflows` is the sole target catalog. Port the MX playbook as governed catalog content and retire the legacy generated registry after parity. | Recovery plan + B |
| CourtListener | Upstream still exposes US legal research/provider entries | Reject the surface and key type from LiTT. It remains absent unless a new jurisdiction-specific design and owner decision are reviewed. | Canonical policy + A + B + D |
| Word architecture | Beta has a legacy tabbed add-in; upstream has a document-scoped taskpane | Adopt upstream taskpane/chat/history/edit-card/Direct–Review architecture. Port only the approved-redline contract and UI integration; retire the Beta shell. | Recovery plan + C |
| Two redline modules | Upstream `redline.ts` parses streamed edits; Beta `redline.ts` validates approved bundles | Keep the upstream stream parser. Port the approved-bundle logic under the explicit new module name `approvedRedline.ts`; no parallel legacy add-in implementation and no ambiguous same-purpose module. | Coordinator architecture decision consistent with C |
| Approved bundle storage | Lane C deferred whether bundle state belongs in Word chat or a dedicated table | `ai_redline_bundles` remains the authoritative evidence store. Word chat/edit tables store interactive model edits only. The add-in fetches an approved bundle by API and never copies authority into Office settings. | LiTT executable invariant + coordinator architecture decision |
| Drive/staging | Fake Drive is part of Beta; real Drive and remote staging are external gates | Preserve fake Drive and local isolated staging. Real Drive, SMTP, remote staging, backup destination, monitoring, and DNS stay separate G6 authorizations. | Release gates + D |

## 5. Shared contracts frozen before writers

The coordinator must materialize these contracts in a compiling RED scaffold before
any writer that consumes them. Names describe the semantic contract; exact exported
TypeScript names are frozen in the coordinator snapshot handed to the writer.

| Contract | Required fields/behavior | Fail-closed rules | Coordinator owner |
| --- | --- | --- | --- |
| Request identity | authenticated `user_id`; transport is web session, one-time Word handoff/session, or explicitly allowed non-browser Bearer; assurance/MFA state | no provider secret in identity; untrusted cookie mutation origin is `403`; browser Bearer fallback prohibited | auth middleware and root auth registration |
| Tenancy scope | `organization_id`, optional `workspace_id`, required private `matter_id` where applicable, membership role, `authorization_epoch` | missing/inactive membership is generic deny/404; private matter needs explicit matter membership plus active org membership; stale epoch blocks mutation | schema, migrations, access/audit boundary |
| Provider route | `provider`, `model`, `credential_ref`; resolved credential source/version held only in memory | explicit/pinned route never silently falls back; disabled/rotated/missing credential returns typed failure; secrets never enter receipts/logs | `llm/types.ts`, `userApiKeys.ts`, chat streaming |
| Credential domains | membership identity; provider API key; OAuth access token; OAuth refresh token | no interchange between domains; refresh tokens encrypted and never stored in `user_api_keys` or chats | auth/provider shared files |
| Workflow identity | `workflow_key`, `version`, `content_hash`, `source_commit`, distribution/type, source and approval provenance | executed receipt pins the exact active hash; catalog edits do not rewrite prior receipts | catalog schema and shared API type |
| Execution provenance | tenant/matter/project/chat/document-version scope; input/output/citation hashes; provider route; workflow identity; status/error class | append-only evidence; actual route, not intended route; receipt sanitizer rejects secret/prompt/content fields except hashes | schema, receipt types, audit |
| Review state | item decision `accepted`, `rejected`, or `edited`; terminal review `approved` or `changes_requested`; reviewer separation and fresh authorization | approval requires no pending item; revoked reviewer cannot write; rejected findings excluded and edited values preserved | evidence schema/API contract |
| Approved redline | bundle id/SHA, review id/revision, source document/version/SHA, action spans and before/after hashes | fresh identity/hash/span revalidation before every write; ambiguity, overlap, supersession, Save-As, or document drift produces no partial write | Word API contract and `approvedRedline.ts` |
| Document/storage ownership | tenant/matter/project/document IDs, version hash, object prefix, download-grant id/expiry/use state | object prefix confinement; single-use/expiry; outsider non-disclosure; deletion waits for retention contract when evidence is implicated | schema/access/API boundary |
| Publication intent | matter folder identity, approved artifact hash, idempotency key, attempt/outcome, provider file id when known | fresh authorization before upload and DB update; unknown outcome reconciled before retry; no real Drive in default tests | Drive publication API/schema boundary |
| Resource cleanup | explicit owner/root labels or IDs, primary error plus cleanup errors, zero-residue assertion | never adopt foreign resources; cleanup cannot mask primary failure; no row-by-row deletion of append-only evidence | aggregate harness contract |

## 6. Coordinator-exclusive files

Writers must not edit these paths. If a slice needs one, it stops and returns an
interface/change request; the coordinator changes it in the integration worktree,
runs the shared RED/GREEN gate, and issues a new exact base.

```text
backend/schema.sql
backend/migrations/**
backend/src/app.ts
backend/src/middleware/auth.ts
backend/src/lib/access.ts
backend/src/lib/audit.ts
backend/src/lib/supabase.ts
backend/src/lib/userApiKeys.ts
backend/src/lib/userDataCleanup.ts
backend/src/lib/llm/types.ts
backend/src/lib/chat/streaming.ts
backend/src/lib/chat/tools/wordClientTools.ts
backend/src/routes/auth.ts
backend/src/routes/user.ts
backend/src/routes/projects.ts
backend/src/routes/documents.ts
backend/src/routes/downloads.ts
backend/scripts/schema-fingerprint.sql
backend/scripts/check-security-invariants.sh
frontend/src/app/lib/mikeApi.ts
frontend/src/app/contexts/AuthContext.tsx
frontend/src/app/contexts/UserProfileContext.tsx
frontend/src/app/contexts/ChatHistoryContext.tsx
frontend/src/app/hooks/useAssistantChat.ts
word-addin/package.json
word-addin/tsconfig.json
word-addin/src/taskpane/api/mikeApi.ts
word-addin/src/taskpane/hooks/useWordDoc.ts
word-addin/src/taskpane/lib/redline.ts
word-addin/src/taskpane/lib/approvedRedline.ts (new)
word-addin/e2e/support/**
.github/workflows/**
package.json
package-lock.json
docker-compose.yml
compose.staging.yml
```

The coordinator also owns every cherry-pick/conflict resolution, aggregate gate,
review snapshot, compatibility-ledger update, and change to this ownership list.

## 7. Compatibility matrix

| Capability | Upstream behavior | LiTT invariant | Disposition | Target architecture | Dependencies | Shared files | Writer ownership | Tests | Migration impact | Blocker/debt | Implementation order |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---: |
| Fresh schema and upgrades | Canonical fresh schema plus schema-drift fingerprint workflow | Fresh and supported incremental paths converge; security grants/policies preserved | adopt + port | One consolidated fresh schema and a new collision-free recovery migration series from the integrated LiTT baseline | Beta integration; coordinator scaffold | schema, migrations, fingerprint script | coordinator only | fresh bootstrap; supported upgrade; fingerprint equality; security invariants | high: divergent schemas and duplicate stems | TD-003 | 0 |
| Password/session auth | HttpOnly cookies, trusted-origin checks, session endpoints | MFA default-on and no tenancy bypass | adopt + port | Upstream auth stack with LiTT MFA/tenancy guards | schema/auth contract | middleware, auth/user routes, contexts | Slice A domain services/tests only | login/recovery/session/origin/MFA matrix | user profile/trigger convergence | TD-004 | 1 |
| Google OAuth and Word handoff | OAuth exchange plus single-use handoff tickets | onboarding creates exactly one initial organization with an active `org_owner` membership; no initial workspace/matter; tokens remain distinct | adopt + port | Cookie web flow and one-time Word handoff; idempotent organization provisioning shared by password and OAuth completion; no browser Bearer fallback | resolved owner decision in section 11 | auth schema/routes/client contexts | Slice A tests and non-shared onboarding service | one-use/expiry; OAuth/password cannot bypass MFA/tenancy; retry cannot duplicate tenant | auth tickets, profile triggers and organization membership transaction | none for initial defaults | 1 |
| Organizations/workspaces/matters | Upstream lacks LiTT’s complete private-tenancy model | org/workspace/matter roles, private matters, outsider 404 | port | Backend-mediated tenancy mutations; RLS defense in depth; invitations require an explicitly selected valid role and never infer one | schema scaffold | schema/access/audit/app | Slice A `tenancy.ts`, new domain services/routes excluding shared registration | cross-tenant matrix; private matter; explicit-role invitation/onboarding | new consolidated tables/policies/functions | none for invitation default semantics | 1 |
| Revocation and epochs | Ordinary current-session authorization | revocation effective during long mutations | port | Organization authorization epoch checked before every sensitive write | tenancy model | schema/access/audit | Slice A tenancy/AI access helpers and focused tests | stale epoch and revocation race negatives | epoch columns/functions/triggers | none after interface freeze | 1 |
| RLS and service role | Narrower backend-mediated posture but different grants | no browser bypass; insert-only evidence; least privilege | port + reject broad grants | Per-table grants plus RLS and backend authorization; no blanket post-migration grant | schema convergence | schema/migrations/security script | coordinator; Slice A tests | RLS coverage; service-role route guard; negative DML | substantial grant reconciliation | TD-003/004 | 1 |
| Audit | Mutable upstream audit table | insert-only, scoped, sanitized audit detail | port | One consolidated append-only `audit_events` model and one audit module | tenancy schema | schema/migrations/audit | Slice A callers/tests outside shared module | service-role UPDATE/DELETE denial; scoped detail | incompatible table definitions | retention ADR for erasure | 1 |
| Account/project deletion | Upstream cleanup removes user/project rows and audit | append-only evidence cannot be silently purged | adopt orchestration, defer evidence deletion | Fail-closed destructive API until retention ADR; cleanup non-evidence resources deterministically | retention decision | schema/userDataCleanup/shared routes | later coordinator integration; no writer policy invention | blocked destructive endpoint; retained-evidence matrix | deletion order and privileged path are not implementable before the retention ADR | TD-008 | before E completion |
| Document access/downloads | Folder upload, multi-select, pagination, storage wrappers | matter-private access, hashes, single-use grants | adopt + port | Upstream document UX/storage core behind LiTT tenancy and grant service | Slice A integrated | schema/access/shared project/document routes | Slice B document/storage services, components, tests | prefix confinement; expiry/single-use; conflict/bounded concurrency | grant/table reconciliation | deletion depends on retention | 2 (parallel lane 1) |
| Provider runtime | Vercel AI SDK, routers, streaming, tool batching | governed BYOK and actual-route provenance | adopt + port | Upstream AI SDK adapters with LiTT route resolution before dispatch | Slice A; provider interface scaffold | llm types, keys, chat streaming, schema | Slice C provider adapters, governed route resolver, tests | provider/model matrix; tool streaming; fail-closed errors | user keys/chat route columns | TD-005 | 2 (parallel lane 2) |
| Model selection and fallback | Explicit routers plus observable fallback for stale preferences | explicit/pinned requests never silently fallback | adopt + port | Throw on request-path invalid route; normalize only stale saved preference with warning | provider runtime | shared provider/API types | Slice C router/model modules/tests | retired model; stale preference; explicit invalid route | preference/profile columns | provider support decisions | 2 |
| Credentials | One user key/provider plus env/router keys; OAuth stores tokens separately | multiple versioned `credential_ref`; membership/API/access/refresh separation | port | Encrypted multi-credential store; declared env/user source; rotation invalidates old pin | schema scaffold | schema/userApiKeys/types | Slice C non-shared resolution modules/tests | rotation, disabled key, missing key, no secret leakage | user_api_keys consolidation | BYOK for Vercel/OpenCode decision | 2 |
| Egress/fakes | Provider SDK and model-catalog network paths | explicit allowlist/provenance; default CI makes zero real calls | port | One provider/network choke point; fake interception precedes every SDK fetch; unexpected host aborts | provider runtime | chat streaming/workflows | Slice C provider egress modules/tests | host allowlist; zero-call negative; catalog fetch doubles | none beyond provider schema | allowed real providers deferred to G6 | 2 |
| Workflow catalog | DB-backed versioned catalog, packs, add-ons, quick actions, reference assets | governed content and immutable executed hash | adopt | `mike_workflows` is sole catalog; atomic sync and content-addressed assets | provider interface; catalog schema scaffold | schema/app/API types | Slice D catalog/sync/routes/tests outside shared files | sync idempotence; install/default; asset hash | catalog tables/RPC | none | 3 (parallel lane 1) |
| Civil/Mercantile MX playbook | No LiTT playbook in current catalog | stable id/version/source/approval/hash; R4/R6/R9; no authority overclaim | port | Governed catalog row/content with MX provenance and receipt hash; retire `systemWorkflows.ts` | catalog | schema/API receipt type | Slice D playbook content/loader/tests | hash round-trip; source/version; executed receipt immutability | seed/catalog content | legal validation remains later gate | 3 |
| Web assistant and citations | Current assistant, streaming, history, shared UI | governed route display, verified citations, matter/document scope | adopt + port | Upstream UI shell/hooks with frozen LiTT API/provenance interfaces | Slices A/C/D interfaces | mikeApi, contexts, useAssistantChat | Slice E0 new AI/review UI scaffolding and non-shared components | soft navigation; mid-stream chat switch; late citation frames | none initially | cannot claim parity before E1 | 3 (parallel lane 2 scaffold only) |
| AI executions/receipts/citations | Upstream chat/workflow execution model | append-only pages/outputs/receipts, hashes, actual route/workflow provenance | port | LiTT evidence state machine on upstream provider/catalog contracts | A/C/D integrated; retention decision for destructive paths | schema/audit/API types | Slice E1 AI evidence libs/routes/tests outside shared files | hash/citation integrity; append-only negatives; revocation races | full `ai_*` reconciliation | TD-008 before deletion claims | 4 |
| Human review/approved DOCX | General UI/workflow review surfaces | different reviewer; reject/edit/accept; no pending item on approval | port | LiTT review state machine and approved artifact service on current web UI | execution evidence | schema/API client | Slice E1 review/report services, components, tests | reviewer separation; transitions; approved DOCX content | review/export tables | retention ADR for destructive path only | 4 |
| Word taskpane/chat/history | Document-scoped chat, history, Direct/Review, tracked edit persistence | no cross-document/matter use | adopt | Use upstream add-in wholesale as shell; current Word identity/settings and edit-card UI | frozen auth/provider/workflow APIs | Word API/useWordDoc/stream parser | Slice F taskpane UI/features/tests excluding shared paths | upstream Chromium/WebKit suite; document switch/history | upstream word tables retained | Word host matrix deferred beyond bounded gate | 5 |
| Approved redline apply | Upstream stream-edit parser and tracked edits | reviewed bundle identity, source hash, span revalidation, no partial write | port | Dedicated `approvedRedline.ts` contract plus panel integrated into upstream taskpane; authoritative bundle remains backend evidence | Slice E approved bundle API | schema/Word API/useWordDoc/new module | Slice F panel/UI and E2E; coordinator writes core module/hooks | tamper/scope/source/span/supersession/Save-As/multi-occurrence | bundle tables reconciled | TD-007 | 5 |
| Drive publication | Upstream storage capabilities; no LiTT governed publication journey | approved artifact only; fresh authorization; idempotence/unknown outcome/rehydration | port | Matter-bound publication service and state machine; fake first, real canary later | Slice E/F artifacts | schema/app/shared API | Slice G Drive services/settings UI/tests | fake upload once; retry/unknown outcome; rehydrate; outsider deny | publication tables/retry fields | TD-010 real canary | 6 |
| CI and schema gates | Rich CI, schema drift, stack, mutation, load, Word workflows | LiTT security checks, Beta parity, zero real calls | adopt + port | Coordinator composes workflows after each slice; mutation/load on-demand until parity | all slice contracts | workflows, root manifests, scripts | coordinator only; writers report focused commands | exact-head CI; schema convergence; security; Word; Beta | none | coverage/performance TD-011/12/17 | each integration + Phase 3 |
| Beta parity | Upstream has broader E2E but not LiTT vertical journey | owner/private matter → DOCX → fake AI → review → DOCX/redline → fake Drive → audit/404/cleanup | port as acceptance contract | Adapt the existing Beta journey to recovered architecture; do not preserve legacy internals | Slices A–G | aggregate harness config | coordinator runs; slice writers maintain owned fixtures/spec helpers only | one fake provider call, one fake Drive upload, zero residue/real calls | disposable schema must match candidate | G4 baseline proven at `cc497bb`; parity must be re-proven on the recovered candidate | Phase 3 |
| Staging/recovery/cleanup | Upstream CI/local stack plus load tooling | isolated fresh bootstrap, backup/restore, attributed cleanup | port | LiTT loopback-only staging and recovery harness updated to recovered core; separate restore stack | integrated candidate | compose/workflows/shared scripts | Slice G non-shared services/tests; coordinator composes root files | contract smoke; backup; functional restore; zero residue | fresh-only bootstrap plus supported upgrade proof | TD-009 remote staging later | 6 + G5 |
| Jurisdiction research | Upstream CourtListener US surface | no US source presented as Mexican authority | reject | Surface/routes/tools/tables/key catalog remain absent; future replacement requires new reviewed design | owner jurisdiction decision | schema/provider/catalog shared files | coordinator exclusion tests | absence/security invariant tests | drop/exclusion preserved | owner decision only for replacement | continuous |

## 8. Implementation sequence and concurrency

### Required pre-writer gates

Completed:

1. Exact reviewed Beta candidate integrated through authorized PR #18.
2. Exact-head CI, separately authorized merge, post-merge CI, bounded Beta smoke,
   composed-tree proof, and zero-residue cleanup completed on `cc497bb` / `60aba275`.
3. Exact-tree ledger review `t_15f7252d`, authorized PR #19, exact-head CI 8/8,
   merge `0cafb80` / `e2d87cd2`, and post-merge push workflows 5/5 completed.

Still required before the first writer:

1. Create the coordinator recovery worktree from upstream commit
   `1b58c7aa0520ff185c44698cea1a9e0c96af50ab`.
2. Coordinator creates a compiling RED contract scaffold and the first collision-free
   migration plan. No writer receives a non-compiling base.
3. Freeze the shared contracts and coordinator-exclusive path set in an exact commit.

### Serialized and parallel work

```text
Coordinator scaffold (serial)
  -> Slice A identity/tenancy/auth/schema (serial)
  -> coordinator integration + focused/aggregate gates + exact review
  -> [Slice B documents/storage || Slice C providers/models]
       only after shared schema/config contracts are materialized and paths are disjoint
  -> coordinator integrates B then C sequentially; no merge conflict is auto-resolved
  -> [Slice D workflow catalog/playbook || Slice E0 frontend scaffold]
       only after provider/workflow/evidence API shapes are frozen
  -> coordinator integrates D then E0 sequentially
  -> Slice E1 AI evidence/human review (serial)
  -> Slice F Word/redline (serial)
  -> Slice G Drive/staging/recovery (serial)
  -> Phase 3 aggregate gates and one governing exact-snapshot review
```

Safe writer pairs, conditional on an exact coordinator-issued base and disjoint
ownership:

1. Slice B with Slice C.
2. Slice D with Slice E0 frontend scaffolding only; not with full Slice E evidence
   implementation.

Everything else is serialized. At most two writers run concurrently. Writers never
copy files between worktrees. The coordinator cherry-picks atomic commits one at a
time and treats any conflict as a violated ownership/interface contract.

## 9. Writer slice ownership and acceptance

| Slice | Writer-owned implementation surface | Explicitly prohibited | Focused RED/GREEN acceptance | Handoff |
| --- | --- | --- | --- | --- |
| A — identity/tenancy/auth | tenancy/epoch service modules, new non-shared org/workspace/matter route modules, focused auth/tenancy tests | every coordinator-exclusive file; deletion policy; CourtListener | auth-state matrix, cross-tenant/private 404, revocation race, onboarding membership contract | one clean atomic commit; no push/PR/merge |
| B — documents/storage | document/storage service modules, upload/folder/pagination UI/services, domain tests | schema/migrations, shared access/routes/API client, retention policy | object confinement, single-use grants, conflict policy, bounded concurrency | one clean atomic commit |
| C — providers/models | AI SDK provider adapters, governed route resolver, router/model modules, provider tests | shared types/keys/chat streaming/schema/API client | explicit route fail-closed, key rotation, no-key, actual provenance, fake before egress | one clean atomic commit |
| D — workflow catalog/playbook | catalog source/sync modules, workflow routes outside root registration, MX playbook content/loader, tests | schema/migrations/app/API client/legacy parallel registry | sync idempotence, default/add-on behavior, content hash/source/version, receipt pin contract | one clean atomic commit |
| E — AI evidence/human review | evidence/review/report services and routes outside root registration, new web AI/review components, domain tests | schema/migrations/audit/shared API client/contexts; destructive retention behavior | citation/hash integrity, append-only negatives, revocation, review state machine, approved DOCX | E0 scaffold may parallelize; E1 is serial; one commit per bounded sub-slice |
| F — Word/redline | taskpane panels/components/history/workflow integration and bounded Word E2E | shared Word API/useWordDoc/redline core/package/tsconfig; legacy Beta shell | bundle tamper/scope/source/span, Save-As, no partial writes, upstream Chromium/WebKit suite | one clean atomic commit |
| G — Drive/staging/recovery | Drive publication services/settings, non-shared staging/recovery scripts and tests | schema/app/shared API/root compose/workflows; real external calls | fake idempotence, unknown outcome/reconcile, fresh auth, backup/restore, zero residue | one clean atomic commit; G6 canary excluded |

## 10. Future Kanban writer prompts

These are **templates, not active cards**. Before dispatch, the coordinator must add
an exact identity block containing: integrated LiTT baseline commit/tree, pinned
upstream commit/tree, coordinator recovery-base commit/tree, branch, worktree,
allowed paths, prohibited paths, and current ledger SHA-256. A prompt without that
block is invalid and must not start.

### Slice A — identity, tenancy, auth

```text
Profile: engineer. Implement only Slice A on the exact coordinator-issued recovery
base. Beta must already be integrated and the shared schema/auth/API scaffold must
compile. Read the five canonical control documents and
`docs/UPSTREAM_COMPATIBILITY_LEDGER.md` from the supplied base.

Behavioral goal: make the upstream auth stack preserve LiTT organization/workspace/
matter membership, private-matter 404, MFA, authorization-epoch revocation, and
append-only audit callers. Implement the resolved onboarding contract exactly: create
one initial organization with an active `org_owner` membership, create no workspace or
matter automatically, and require an explicitly selected valid role for every
invitation. Make organization provisioning idempotent across password and OAuth
completion. Add the smallest discriminating RED contracts first, then GREEN
implementation. Do not decide retention, egress, or jurisdiction.

You may edit only the coordinator-issued Slice A allowlist: tenancy/epoch service
modules, new non-shared org/workspace/matter route modules, and focused tests. Never
edit a coordinator-exclusive file. If one is required, stop `blocked` with the exact
interface change; do not patch around it. No unrelated cleanup, network, real
providers, Docker unless the card explicitly names a disposable focused gate, push,
PR, merge, deploy, or new Kanban cards.

Run the exact focused type/lint/tests supplied in the dispatch and leave one clean
atomic local commit only if the card explicitly authorizes that commit. Return base,
HEAD/tree, changed paths, RED/GREEN evidence, real-provider calls=0, cleanup, shared-
file requests, and blockers. Coordinator integrates; writer does not.
```

### Slice B — documents and storage

```text
Profile: engineer. Implement only Slice B from the exact post-Slice-A coordinator
base. Shared tenancy, document API, schema, and storage interfaces are frozen. Read
the canonical documents and compatibility ledger from that base.

Behavioral goal: combine upstream folder upload, conflict policy, multi-select,
pagination, and S3/R2 wrappers with LiTT private matter/project access, content hashes,
object-prefix ownership, and expiring single-use download grants. Begin with RED
contracts for object confinement, outsider non-disclosure, expiry/single use, upload
conflicts, and bounded concurrency; implement only enough GREEN behavior.

Edit only the dispatched document/storage services, components, and focused tests.
Do not edit schema/migrations, shared access, project/document/download routes,
`mikeApi`, root config, or any coordinator-exclusive path. Do not invent deletion or
retention semantics. Stop if the frozen interface is insufficient. No push/PR/merge,
deploy, real external storage, or new cards.

Return one atomic commit receipt when authorized: base, HEAD/tree, paths, focused and
integration results, storage calls/cleanup, shared-interface requests, and blockers.
```

### Slice C — providers and models

```text
Profile: engineer. Implement only Slice C from the exact post-Slice-A coordinator
base, optionally in parallel with Slice B only on the declared disjoint allowlist.
Read the canonical documents and compatibility ledger from the supplied base.

Behavioral goal: use upstream Vercel AI SDK/router/model selection while preserving
LiTT `ModelRoute {provider, model, credential_ref}`, encrypted/versioned BYOK,
pinned chat routes, explicit request-path failure, actual route/provider/model receipt
provenance, and fake interception before every egress. Keep membership, provider API
keys, OAuth access tokens, and refresh tokens separate. Retire duplicate legacy
provider adapters; never add a fallback for an explicit or pinned route.

Edit only provider adapters, governed-route/router/model modules, and focused tests
listed in the dispatch. Shared `llm/types.ts`, `userApiKeys.ts`, chat streaming,
schema/migrations, API client, root manifests, and workflows are coordinator-only.
No network or real provider calls. Stop if a new provider or BYOK policy needs an
owner decision. No push/PR/merge/deploy or child cards.

Return base, HEAD/tree, paths, RED/GREEN results, provider matrix, egress call count
(0 real), cleanup, interface requests, and one atomic commit when authorized.
```

### Slice D — workflow catalog and MX playbook

```text
Profile: engineer. Implement only Slice D on the exact coordinator-issued base after
provider and catalog interfaces are frozen. Read the canonical documents and ledger.

Behavioral goal: adopt the upstream DB-backed workflow catalog, packs, add-ons, quick
actions, reference assets, and atomic sync. Port Civil/Mercantile MX as governed
catalog content with stable key/version, source and approval provenance, immutable
content hash, R4/R6/R9 behavior, and exact executed-workflow hash in receipts. The
catalog is the sole runtime source; do not preserve `systemWorkflows.ts` as a parallel
registry.

Edit only catalog source/sync/domain routes, MX playbook content/loader, and focused
tests named by the dispatch. Schema/migrations, root route registration, shared API
clients/types, receipts, manifests, and CI are coordinator-only. Use no network; mock
catalog sources/assets. Do not make legal-authority claims beyond the frozen content.
No push/PR/merge/deploy or new cards.

Return base, HEAD/tree, paths, RED/GREEN catalog/hash tests, zero real egress, cleanup,
interface requests, blockers, and one atomic commit when authorized.
```

### Slice E — AI evidence and human review

```text
Profile: engineer. Implement Slice E only after Slices A/C/D and their shared
interfaces are integrated. The dispatch will state whether this is E0 frontend
scaffolding or E1 full evidence/review; never combine both implicitly. Read the
canonical documents and ledger from the exact base.

E0 goal: create only new web scaffolding/components against already frozen APIs; it
may parallelize with Slice D on disjoint files. E1 goal: port executions, pages,
outputs, receipts, citations, audit detail, review reject/edit/accept/completion,
approved DOCX, and approved-redline bundle production onto the upstream core.
Preserve actual-route/workflow provenance, append-only guards, reviewer separation,
revocation checks, and no-pending-item approval. Add RED contracts before GREEN.

Edit only the E0 or E1 allowlist in the card. Schema/migrations/audit/root app/shared
`mikeApi`/contexts and destructive cleanup are coordinator-only. Do not implement
account/project evidence deletion until the owner-approved retention ADR exists. No
real AI/Drive, push/PR/merge/deploy, or child cards.

Return exact identity, paths, RED/GREEN and integration results, evidence invariants,
real external calls=0, cleanup, interface requests, blockers, and one atomic commit
per dispatched bounded sub-slice when authorized.
```

### Slice F — Word and approved redline

```text
Profile: engineer. Implement only Slice F from the exact post-Slice-E coordinator
base. Adopt the current upstream document-scoped Word taskpane, chat/history,
Direct/Review, shared edit cards, tracked edits, workflows, and document identity.
Port only the approved-redline UI/integration contract; do not revive the Beta tabbed
add-in or create a second generic redline implementation.

Add RED contracts for bundle/review/document identity, tampering, source/scope/span
drift, Save-As, supersession, multi-occurrence rules, and zero partial writes; then
GREEN panel/taskpane behavior. Edit only the dispatched taskpane components and Word
E2E specs. Word API client, `useWordDoc`, upstream stream parser, coordinator
`approvedRedline.ts`, package/tsconfig, fixtures, schema, and backend registration are
exclusive to the coordinator. No real Word host/network unless a later explicit gate
names it; no push/PR/merge/deploy or new cards.

Return base, HEAD/tree, paths, focused and Chromium/WebKit results, document-identity
boundary, cleanup, interface requests, blockers, and one atomic commit when authorized.
```

### Slice G — Drive, staging, and recovery

```text
Profile: engineer. Implement only Slice G after approved DOCX/redline contracts are
integrated. Read the canonical documents and ledger from the exact base.

Behavioral goal: port approved-artifact publication to a matter-bound Drive folder
with fresh authorization, idempotency, upload verification, unknown-outcome
reconciliation, bounded retry, and published-state rehydration. Update the isolated
local staging/recovery implementation for fresh bootstrap, supported-upgrade
convergence, application-consistent backup, restore into a separate stack, attributed
cleanup, and zero residue. Default tests use fake Drive and synthetic local secrets;
real Drive/remote staging remain G6.

Edit only the Drive services/settings and non-shared staging/recovery scripts/tests in
the dispatch. Schema/migrations/root app/shared API, root Compose, workflows, and
manifests are coordinator-only. Never use production data/credentials or contact real
Google/providers. No push/PR/merge/deploy or child cards.

Return base, HEAD/tree, paths, fake-call counts, staging/restore evidence, cleanup and
zero-residue receipt, interface requests, blockers, and one atomic commit when
authorized.
```

## 11. Product decisions that implementation may not invent

### Resolved for Slice A

On 2026-09-02, Iván fixed the onboarding and invitation contract:

1. Successful onboarding provisions exactly one initial organization and one active
   membership for the authenticated user with role `org_owner`.
2. Onboarding provisions no workspace and no matter implicitly.
3. Password and Google OAuth completion use the same idempotent organization-
   provisioning boundary; retry must not create a second organization or membership.
4. Every invitation requires an explicitly selected role from the applicable closed
   role vocabulary. There is no default invitation role and no fallback grant.

This decision does not authorize retention/erasure behavior, provider egress,
jurisdictional sources, real Shared Drive, or production topology.

### Still pending

| Decision | Needed before | Fail-closed behavior until decided |
| --- | --- | --- |
| Retention/erasure of append-only audit and AI evidence, including storage residues | Any destructive account/project endpoint claimed complete; Slice E closeout | Evidence deletion disabled; endpoint returns a typed blocked/conflict result rather than weakening guards |
| User BYOK support and precedence for Vercel/OpenCode router credentials | Slice C completion for those routers | Unsupported user credential route is unavailable; no env/user silent substitution |
| Which real provider egress routes are supported | G6 canary planning | Default CI/local uses fakes; no real calls |
| Whether and when real Shared Drive becomes supported | G6 | Fake-only publication; no production support claim |
| Production data residency, operator access, and deployment topology | G7 | No production-readiness claim |
| Any Mexican jurisdictional research source replacing CourtListener | Separate reviewed product design | CourtListener and replacement surface remain absent |
| Material upstream UX/legal-review behavior that changes accepted journeys | Before the affected slice is frozen | Preserve executable LiTT invariant or defer the upstream behavior |

## 12. Verification and review lifecycle

For each implemented slice:

1. writer completes one bounded behavior in its own worktree and returns one atomic
   local commit only when authorized;
2. coordinator inspects the real diff and reruns focused verification;
3. coordinator integrates commits sequentially into the recovery worktree and changes
   shared files itself;
4. coordinator runs applicable type, lint, build, schema, integration, security,
   cleanup, and zero-real-call gates;
5. coordinator freezes exact HEAD/tree/paths and dispatches one governing
   Reviewer-profile task via Kanban;
6. timeout, silence, another tree, or incomplete receipt is not PASS;
7. push/PR, merge, G5, G6, and G7 remain separate owner gates.

Phase 4 starts only after the recovered candidate completes Phase 3, receives the
terminal governing review, is integrated, and the permanent cadence in
`UPSTREAM_POLICY.md` is activated.

## 13. Integrated ledger lifecycle

The candidate gate closed as follows:

- exact candidate tree: `e2d87cd2e9712233c3fe409949986e0feee8f083`;
- governing review: `t_15f7252d` PASS with zero P1/P2;
- local commit: `33ea753368c70bf6b6edbe34d2a0f0f8e0c93b60` with the approved tree;
- PR #19 exact-head CI: 8/8 PASS;
- integrated main: `0cafb80c85e8a0e75f7f78df744eb4806b7057d6` with the approved tree;
- post-merge push workflows: 5/5 PASS;
- this separate closeout transition reconciles the five canonical documents only
  after that acceptance, without changing product code or starting writers.

## 14. Security intake 2026-10-21

Upstream `7e3607e765e199f824808e1598cc44b3f99cd690` → `795f96083b6833c6c7b0d58dfa40336b0a335d52`
(439 commits). This intake classifies only the security, access, credential,
storage and schema subset, by static analysis against LiTT (no live database).
The rest stays unclassified, so the stop-the-line threshold remains active and
the pin is unchanged (TD-019). Ports land in `fix/release-candidate-20261021`
with a regression test that fails without the fix.

| Upstream | LiTT finding | Disposition | Candidate change |
| --- | --- | --- | --- |
| #603 `d146998d` `4cc88fa3` `1f831f07`: email-keyed grants, read-only write paths, confirmed email | Vulnerable: grants stayed on the old address; viewers could edit through the assistant; creators kept delete/copy/move rights after a downgrade; review grids exposed rows from unreadable documents; `userEmail` ignored confirmation | port | Migration `20261022_01_recovery_email_change_moves_grants` + schema; `canManageDocument`; per-document edit check; review row filtering; confirmed-email rule |
| `d91a657e` (backend part): export access | Vulnerable: exports selected by `user_id` through the service role | port | Every exported resource re-checked with the route access rules |
| #563 `e38827e4`: workflow metadata tables | Already enforced: RLS and service-role-only grants in schema and `20260905_01` | reject | None (optional `revoke` parity only) |
| #584 `76b09848`: signed download endpoint | Latent: production sets no public endpoint | port | Downloads signed with the browser-reachable client |
| #607 `74985991`: signing client rename | Cosmetic | reject | None |
| #594, `7dc80169`, `57009979` and Next.js advisories | Dependency advisories | adopt | Patched versions; `node-forge` and `braces` allowlisted (dev-only, no patched release) |
| Browser E2E storage (RustFS) | MinIO image no longer pullable | adopt | RustFS pinned by digest + upstream bucket CORS file |
| #463 `7b14ab32`: directory search, workflow share revocation, audit export | Vulnerable (P1 directory search; P2 others) | port | Directory search intersected with `listAccessibleProjectIds`; workflow share revocation answers 404/500 instead of a false 204 and batch overrides are validated first, then written in one upsert; audit export scoped by `listAccessibleProjectIds`. Deferred: chat document context by creator (fail-closed, P3) and the account-deletion/admin-promotion paths (not conclusive) |
| #452 `72f2579d`: private memory from shared chats | Vulnerable (P1) | port | Migration `20261022_02_recovery_memory_private_chat_boundary` + schema and curator mirror: app memory learns only from the actor's own conversation, outside any organization, without direct grants, and inside a private project. Memory already learned is not purged (TD-008) |
| #434 `ada0326c`: full URLs in error logs | Vulnerable (P2) | port | `safeRequestPath` drops the query/fragment and masks `/download/<token>` in internal-error logs |
| #520 `9de02492`: generic MCP OAuth client fallback | Vulnerable (P2) | port | Generic `MCP_OAUTH_CLIENT_ID/_SECRET` fallback removed (unknown hosts use dynamic client registration); Google/Slack require client id and secret |
| #649 `49e0d399`: workspace limits in the workflow store | Vulnerable (P2): shares resolved by email without organization | defer | Needs the owner to define "workspace" in LiTT; next review 2026-11-04 |
| #609/#614: migration ledger and lock | Absent | defer | Reconcile with the LiTT recovery upgrade path in the next sync plan |
| #295: backend modularization | Absent | defer | Dedicated batch (TD-022) |
| #483, #499, #529, #613/#608, #645, #403, #569, #558, #532 | Partial, absent or not conclusive; no bypass found | defer | Next sync plan; #645 needs RLS/retention review first |
| #630 personal organizations; #450/#682 Sentry | Conflicts with the LiTT access model and invariant 11 | reject | Remove any telemetry default if a later sync brings it |
| #673, #683, #661, #669, #671, #653 | Features absent in LiTT | reject | Reassess if those features are adopted |

`GOTRUE_MAILER_AUTOCONFIRM=true` (all stacks, production included) keeps the
confirmed-email rule inert until mail confirmation exists (TD-020).

The candidate's independent review extended the #603 tabular boundary past
upstream. Exports (tabular reviews, account and the queued `export.build` job)
keep only cells whose source rows are readable today. Tabular review chat
messages record their source documents
(`20261022_03_recovery_tabular_chat_source_provenance`): a reader receives a
message, and a chat title, only with current access to every source, checked
against the complete chat (paginated with an exact count, fail-closed). Messages
written before provenance existed stay withheld (TD-023).

LiTT-owned migrations keep the `_recovery_` tag on stems upstream has not used
(upstream already ships `20261021_01`–`04`) and are registered in
`SUPPORTED_RECOVERY_MIGRATION_ORDER` and `KNOWN_SUPPORTED_MIGRATIONS`: the
Schema drift runtime suites rebuild the upgraded database only from that
series. On 2026-10-22 both suites passed 14/14 against PostgreSQL 16.14 (local
instance; Docker replaced by a test shim) and failed 3/14 on the previous
commit without the registration.

## 15. Full intake 2026-10-23

Intake from `7e3607e765e199f824808e1598cc44b3f99cd690` to
`e7ab6bd46cb4b3c22f150e184080d29c941df5c0`: 442 commits, 367 without merges,
2,012 paths. All 367 commits are classified exactly once (backend 118, frontend
172, Word/CI/other 77). The §14 security subset keeps its rows.

The sync follows strategy B of [`UPSTREAM_SYNC_PLAN.md`](UPSTREAM_SYNC_PLAN.md):
upstream becomes the base, the LiTT delta is reapplied in reviewed slices, the
rejected capabilities of §4.2 of the plan are reverted, and a merge commit
restores shared history. The per-slice receipt, with exact snapshots, trees
and Reviewer cards, is §17.

| Slice | State | LiTT tree | Reviewer |
| --- | --- | --- | --- |
| S1 migrations and schema | landed on the sync branch | `7d66e67b` | `t_c515b92e` PASS |
| S2 tenancy and access | landed on the sync branch | `d1639a07` | `t_0f4ad497` PASS |
| S3 backend LiTT delta | landed on the sync branch | `451897c5` | `t_f79a7b96` PASS |
| S4 frontend LiTT delta | landed on the sync branch | `3604ac5e` | `t_99c299c9` PASS |
| S5 Word add-in | landed on the sync branch (reviewed with S6) | `9be56c8c` | `t_87e481c3` PASS |
| S6 CI and e2e | landed on the sync branch (reviewed with S5) | `9be56c8c` | `t_87e481c3` PASS |
| S7 reverts | landed on the sync branch | `15923538` | `t_48cf81dd` PASS |
| S8 documentation and merge | S8a (deployment package and documents) in review; S8b (`AGENTS.md`, merge commit) pending | | |

## 16. Compatibility matrix for the 2026-10-23 sync

This matrix governs slices S2–S7 of
[`UPSTREAM_SYNC_PLAN.md`](UPSTREAM_SYNC_PLAN.md). It plays the role that §4 and
§7 played in the August–September recovery: one row per capability present in
LiTT, upstream or both, with the side that wins when they collide. The §4 and
§7 resolutions stay in force unless a row below says that upstream changed the
capability.

Inputs: upstream `e7ab6bd46cb4b3c22f150e184080d29c941df5c0` and the LiTT tag
`pre-sync-20261023` (`e3672b5954d2d3f8348fdbf2dcbe034a2725df4f`), read with
`git show <ref>:<path>`. Upstream has moved on since the intake (its `main`
was `18035cf6` when this matrix was written); those commits belong to the next
intake, not to this sync.

### 16.1 How to read the dispositions

The 72 capability groups of the intake (backend `G01`–`G25`, web `FR-01`–`FR-20`
and `§14-A`–`§14-G`, Word, CI and other `other-01`–`other-20`) were classified
while strategy A (port upstream into LiTT) was still open, so many of them say
`defer` because porting was expensive. Under strategy B every upstream
capability arrives with the base. The matrix therefore re-expresses each group
with one of five dispositions:

| Disposition | Meaning under strategy B |
| --- | --- |
| adopt | The upstream behavior stays as it arrives; at most LiTT branding or wiring is reapplied |
| port | LiTT-only behavior (no upstream counterpart) is reapplied on the upstream layout |
| combine | Upstream mechanism plus LiTT policy; the column "Target architecture" names which part wins |
| gate | The code arrives but stays disabled until the named checks pass and, where stated, the owner decides |
| reject | The capability is reverted or emptied in the slice named (the content reverts of §4.2 of the plan) |

The column holds exactly one of these five values. When a `combine` row
inherits a winner from §4 or §7, or when one side's part is only reapplied
LiTT code, the "Target architecture" column names which part wins.

### 16.2 Corrections to the proposed resolutions

The twelve resolutions proposed for this matrix were checked against both
trees. Seven hold as written (tenancy, audit, Word, chat, migrations, CI and
the reject list). Four needed a correction, recorded here with the evidence.
The provider resolution was replaced by an owner decision of 2026-10-23
(item 1):

1. **Providers (owner decision, 2026-10-23).** The proposed resolution kept
   every provider outside six approved families hidden. The owner decided
   instead that the providers upstream adds are enabled and visible: Google
   Vertex AI, Azure OpenAI, Azure AI Foundry, Amazon Bedrock, xAI, Mistral,
   the user's own OpenAI-compatible endpoint (`custom`) and the
   operator-declared `openai-compatible` endpoints. They sit next to the
   providers LiTT already has: OpenAI, Anthropic, Gemini, OpenRouter, the
   Vercel AI Gateway, OpenCode Go and Ollama. The upstream `Provider` union has
   15 values; LiTT's has 7 (`backend/src/lib/llm/types.ts`, both refs).
   Governed BYOK still applies to every one of them: provider + model +
   credential is chosen when the conversation is created and pinned on it,
   there is no silent fallback, and every call writes egress provenance. Two
   facts from the code shape the target. First, neither side has a direct
   DeepSeek adapter or an OpenCode Zen route: DeepSeek models are reachable
   only as `opencode-go` or OpenRouter models (`backend/src/lib/llm/models.ts`)
   and the only OpenCode base URL is `https://opencode.ai/zen/go/v1`; they
   become fixed-host entries on the shared OpenAI-compatible adapter. Second,
   only part of upstream's egress to configurable addresses is guarded. In
   `e7ab6bd4:backend/src/lib/llm/providers.ts`, `custom` goes through
   `customEndpointFetch` → `guardedFetch` (lines 427–467), which validates
   every redirect hop like the MCP client, but `createConfiguredAdapter` for
   `openai-compatible` passes `aiSdkFetch` directly (lines 491–517), with no
   address check. Azure endpoints are limited to Azure host names
   (`modules/user/user.apiKeys.ts`) and Bedrock and Vertex derive their host
   from a region or location. The owner's condition applies to a base URL
   configured by a user: it can never reach loopback, private ranges,
   link-local or cloud-metadata addresses, checked on every hop. Only `custom`
   has such a URL: it is saved with the user's key settings
   (`modules/user/user.apiKeyStore.ts`). Target: `custom` keeps going through
   `guardedFetch` on every hop, with a RED test. `openai-compatible` is not a
   user endpoint: its `baseUrl` is declared by the operator in
   `MIKE_MODEL_CONFIG_JSON` (`backend/src/lib/llm/registry.ts:26`, read by
   `createConfiguredAdapter`, `providers.ts:479–517`), no user-facing field
   accepts it (`ProviderSettings` in `lib/llm/types.ts` has
   `custom: { baseUrl }` and no `openai-compatible` entry), and it may
   legitimately point at an internal or local
   inference server. Target for it: the address stays operator-only, with a
   RED test that no user request or saved setting can set or change it, and
   every call writes egress provenance with the declared host. Guarding
   operator endpoints as well would need an explicit owner decision; it is not
   part of the condition of 2026-10-23. Ollama follows the same operator-only
   rule as both sides have it today: its address comes only from the
   deployment environment (`OLLAMA_BASE_URL`, default
   `http://localhost:11434/v1`), never from a user, and its models are listed
   only when that server answers (`GET /models/ollama`).
2. **Playbooks.** Upstream playbooks are not a second system catalog: they are
   user- or organization-authored rule sets in their own `playbooks` table with
   no version or content hash (only the user's source file:
   `source_filename`, `source_storage_key`, `import_model`), and upstream
   seeds none. Correction:
   `mike_workflows` stays the only seeded, governed catalog and the Mexican
   Civil/Mercantile playbook stays there; the `playbooks` table may hold only
   user-authored content. `playbook_runs` records only `model`, so runs must
   pin the full route and write evidence, and the import step (`import_model`)
   is model egress that needs the same provenance.
3. **DOCX editor.** The license question is answered by the lockfile:
   `@docx-editor.dev/core`, `react` and `i18n` are Apache-2.0 and
   `fonts` is Apache-2.0 AND OFL-1.1 AND the GUST font license, all compatible
   with AGPL-3.0-only. The version contract is closed: upstream autosave
   replaced the file of the current version (`useDocxAutosave` →
   `replaceDocumentVersionFile`, purpose `document_version_replace` with an
   expected SHA-256), which could rewrite a version an AI execution, review or
   approved artifact refers to. In LiTT every editor save creates a new
   `user_edit` version on top of the version it was made on
   (`saveDocxVersion`, purpose `document_version_create` + `base_version_id`;
   409 when the base is stale). The gate (`NEXT_PUBLIC_LITT_DOCX_EDITING`) is
   removed; the write permission decides.
4. **Account deletion.** Organization deletion is already an explicit 405 in
   LiTT, but account deletion is not fail-closed: `DELETE /user/account` runs the
   upstream-style cleanup (`backend/src/lib/userDataCleanup.ts`), which deletes
   `audit_events` by a `user_id` column that LiTT's insert-only table does not
   have. The deletions run concurrently (`Promise.all`), so on a real database
   other rows are already gone when the audit delete fails: a partial erasure
   followed by a 500. Neither test sees it: the unit test
   (`backend/src/lib/__tests__/userDataCleanup.test.ts`) models an
   `audit_events.user_id` column and checks the delete, and the integration
   test (`backend/src/__tests__/integration/user.routes.test.ts`) mocks
   `deleteUserAccountData` and expects 204.
   Correction: account deletion, and any other path that would erase evidence,
   refuses before its first mutation until TD-008 is implemented.
   Resolved for account deletion on 2026-10-24 by the owner's decision
   (migration `20261024_51_litt_account_erasure`): the cleanup is now a
   resumable job that never deletes audit or AI evidence; those rows keep the
   account id and show "Deleted user".
5. **Drive.** Group `G24` was classified as a whole reject, but upstream #691
   adds a useful switch: `GOOGLE_WORKSPACE_DISABLED_PROVIDERS` now accepts
   `google-drive`, after which OAuth start and the Picker answer 404 and the
   assistant gets no Drive tools. Correction: the switch is kept, with Drive
   disabled by default; only the CourtListener half of #691 is reverted.

Two findings from the tenancy analysis are also binding here: LiTT has no
`WorkspaceContext` today (the `FR-09` rationale was wrong), and LiTT enforces
private-matter denial only in TypeScript, never in the SQL mirror of project
access, which S2 must close.

### 16.3 Matrix

| Capability | Upstream behavior (e7ab6bd4) | LiTT behavior / invariant | Disposition | Target architecture | Slice | Shared/conflict files | Tests protecting it | Upstream groups |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Backend layout and dead-code cleanup | #295 moves routes into `backend/src/modules/<domain>/` (19 modules) with `architecture.test.ts` (no `src/routes/`, `lib/` may not import `modules/`); later commits delete routes, aliases and helpers without upstream callers | Flat `routes/` + `lib/`; LiTT-only routers (`aiRecovery.ts`, `matterSettings.ts`, upload sessions) and `lib/recovery/**` | adopt | Upstream layout and architecture test become binding. LiTT routers become modules (`modules/ai-recovery`, `modules/matters`). An endpoint removed by the cleanup is restored only where a LiTT client still calls it, with a route-contract test. | S3 | 11 route files split into 24–28 module files (`tabular`, `user`, `projects`, `workflows`, `documents`, `chat`, `projectChat`, `dbq/handlers`, `quickActions`, `orgs`, `downloads`); `backend/src/app.ts` | `backend/src/__tests__/architecture.test.ts`; route integration suites under `backend/src/__tests__/integration/` | G02, G18 |
| Migrations, schema and ledger | 160 migrations; `schema_migrations` ledger with `backend/scripts/migrate.sh` (advisory lock, transaction by default); clean-install reordering of `schema.sql` | `schema.sql` plus 22 `_recovery_` migrations ordered by hand (`SUPPORTED_RECOVERY_MIGRATION_ORDER`, `KNOWN_SUPPORTED_MIGRATIONS`); fresh and upgraded databases converge | adopt | Upstream runner and ledger are the only mechanism. The 10 LiTT re-issues of upstream migrations are dropped; the 12 LiTT-owned migrations are renumbered after `20261021_04`; `schema.sql` is regenerated with the ledger seeded; the custom ordering is retired. | S1 | `backend/schema.sql`, `backend/migrations/**`, `backend/src/lib/recovery/migrationOrder.ts`, `.github/workflows/schema-drift.yml` | `backend/src/__tests__/migrationLedger.test.ts`; Schema drift fresh-versus-upgraded fingerprint | G23, other-12 |
| Organizations, workspaces and matters | Two levels: `organizations` + `org_members` (`owner`, `admin`, `member`, no status) and content `org_id`; "workspace" is a list filter; personal organizations (`kind='personal'`); owners and admins can list and open private content (`org_private_content_access`); "ownerless" takeover; creator always owner | Organization → workspace → matter → project; 5/4/4 closed roles with `active`, `inactive`, `revoked`; private matter needs explicit matter membership, creator included; owners and admins get no standing; outsiders get a generic 404; onboarding creates one organization and no personal organization | combine | LiTT policy on upstream tables: `org_members` gains `status` and the epoch; `workspaces`, `workspace_memberships` (decision D1 option b), `matters` (1:1 `project_id` UNIQUE) and `matter_memberships` are re-added. The matter gate runs before the creator branch in `resolveOrgContentRole` and in SQL `project_access_role` and `project_access_scope`. `can_access_private_content` never true, private-content routes absent, ownerless resolves false, personal organizations not provisioned, upstream roles remapped to least privilege. `GET /orgs/:id/resources` answers 405 (C5). Upstream workspace UI (one active workspace, selector, invitations, departed members) is mounted on LiTT workspaces. | S2 (backend), S4 (UI) | `backend/src/lib/access.ts`, `backend/src/lib/orgs.ts`, `backend/src/modules/orgs/orgs.routes.ts`, `backend/schema.sql`, `frontend/src/app/contexts/WorkspaceContext.tsx`, `AppSidebar.tsx` | `backend/src/lib/__tests__/access.test.ts` (creator without membership denied, listing excludes); `recoveryTenancy.migration.test.ts`; `recoveryTenancy.runtime.test.ts`; `orgs.routes.test.ts` (both 405s); new RED: an organization owner gets 404 on another team's private matter in every listing | G20, FR-09 |
| Organization sharing and access labels | Content `visibility` `private` or `organization` (organization gives `editor` to every member); Public/Private column, access pill, "Organisational Access"; sharing with named people; document text search and History per workspace (#645) | No membership-inherited content role; sharing by grant or override only; private matters never inherited | combine | Labels and sharing apply only to projects and workflows outside a private matter. A private matter never offers or honors `organization` visibility, owner rows or public pills. Grants by email keep the confirmed-email rule. | S2, S4 | `NewProjectModal.tsx`, `ProjectWorkspace.tsx`, `ProjectsOverview.tsx`, `NewWorkflowModal.tsx`, `shared/types.ts`, `mikeApi.ts` | `access.test.ts` ("does not inherit any content role from membership alone"); `NewWorkflowModal.test.tsx`; new RED: organization visibility refused on a private matter | FR-11, §14-F |
| Access fixes already ported in §14 | Email grants follow address changes; read-only paths cannot write; directory search, workflow-share revocation and audit export scoped; `filterAccessibleDocumentIds` chunked with per-container cache; review cells preserved | Same fixes ported, plus LiTT extensions: exports keep only cells from readable rows; tabular chat messages carry source provenance (`20261022_03`) | combine | Upstream originals arrive with the base; LiTT re-issue migrations are dropped (S1); LiTT extensions (export filtering, tabular chat provenance, TD-023 withholding) are reapplied on the modules. | S2, S3 | `backend/src/lib/access.ts`, `modules/tabular/**`, `modules/projects/**`, `lib/auditExport.ts` | `emailChangeMovesGrants.migration.test.ts`; `canManageDocument.test.ts`; `tabular.routes.test.ts`; `auditExport.test.ts`; `projects.directorySearch.routes.test.ts` | G17, G25, §14-A |
| Private memory boundary | #452: memory learns only from the actor's own conversation; memory files gain `org_id` | Same boundary ported (`20261022_02`) plus `scope` | adopt | Upstream original kept; LiTT re-issue dropped (S1). Memory inside a private matter follows the matter gate. | S1, S2 | `backend/src/lib/memory/**`, `backend/schema.sql` | `memoryPrivateChatBoundary.migration.test.ts`; `memory.routes.test.ts` | G05 |
| Audit | Mutable `audit_events` (uuid, `user_id`, `action`, `detail`); `audit_event_org` rewrites attribution on insert or update; organization activity log with actor filter, pagination and display names; audited access to private content; recoverable deletion and purge | Insert-only `audit_events` (bigint, `actor_user_id`, `event_type`, `event_detail`) with `audit_events_insert_only`; attributed `organization_id`; AI evidence insert-only | combine | As implemented in S1–S2: upstream's `audit_events` shape stays (uuid `id`, `user_id`, `org_id`, `action`, `detail`), so every upstream writer keeps working, and LiTT's insert-only guarantee wins: `audit_events_insert_only` rejects every UPDATE and DELETE (`20261023_11_litt_append_only_audit`) and `audit_event_org` fills `org_id` on insert only. `recordAudit` carries `orgId`. Upstream activity log, actor filter, pagination and display names are adopted on top. Private-content access logging, recoverable deletion and purge are not adopted (C2, C3). The earlier target (LiTT's bigint table with `actor_user_id`, `event_type`, `event_detail`) was not adopted. | S2 (backend), S4 (UI) | `backend/src/lib/audit.ts`, `modules/audit/**`, `lib/auditExport.ts`, `backend/schema.sql`, `(pages)/history/page.tsx` | `backend/src/__tests__/auditInsertOnly.test.ts` (UPDATE and DELETE on `audit_events` raise on the converged schema); `audit.test.ts`; `auditExport.test.ts`; `appendOnlyEvidence.test.ts` | G21, FR-12 |
| Account and organization deletion, member departure | Organization soft delete and purge after 30 days; offboarding with departure archives; account cleanup deletes audit rows; `chats.user_id` set null so organization content survives its author | Organization deletion 405; account deletion runs a cleanup that fails part-way against the insert-only audit (§16.2 item 4) | combine | Every destructive path that touches evidence refuses before its first mutation until TD-008: `DELETE /orgs/:id` 405, account deletion refused with an intentional message (superseded on 2026-10-24: account erasure per the owner's TD-008 decision keeps audit, AI evidence and matter content), no purge job. Member departure keeps content with the organization (upstream detach semantics) and bumps the authorization epoch; it never deletes evidence. | S2 | `backend/src/lib/userDataCleanup.ts`, `modules/user/user.account.ts`, `modules/orgs/**`, `backend/schema.sql` | `orgs.routes.test.ts` ("unsupported organization endpoints"); `user.routes.test.ts` (account deletion, rewritten to the refusal); new RED: account deletion leaves every row untouched | G20, G21 |
| Authorization epochs and revocation | None; revocation deletes the `org_members` row | `organizations.authorization_epoch`, bump triggers, `ai_assert_active_matter_access` with `for update`; stale epochs fail sessions and jobs | port | Epoch column and bump triggers on `org_members` (insert, update, delete) and `matter_memberships`; fresh revalidation before sensitive writes and before claiming queued jobs (C4). | S2 | `backend/schema.sql`, tenancy read port, `evaluateAccess.ts` | `tenancyModel.test.ts`; `recoveryTenancy.migration.test.ts`; new RED: a job queued before revocation fails on claim | — |
| Sign-in, MFA and identity | #529 reworks sign-in messages and recovery; `requireMfaIfEnrolled`; the profile read returns true on a missing column | MFA default-on; `mfa_satisfied` in the request identity; profile read fails closed; Bearer only for named non-browser clients | combine | Upstream flows and messages; LiTT `middleware/auth.ts` variant wins on MFA, fail-closed profile read and the Bearer allowlist; one initial organization at onboarding. | S2 | `backend/src/middleware/auth.ts`, `frontend/src/app/login/**`, `verify-mfa/page.tsx`, `AuthContext.tsx` | `authStateMatrix.test.ts`; `AuthContext.test.tsx`; `authApi.test.ts`; `authRedirects.test.ts` | §14-D |
| Provider runtime | Tool-call recovery, `read_document` loop cut, provider access and quota explanations, chunk timeouts and per-provider deadlines, reasoning replay for opt-in models, provider-chosen output limit unless `LLM_MAX_OUTPUT_TOKENS` | Governed route resolved before dispatch; explicit and pinned routes fail closed; egress provenance and receipts; fake interception in tests | combine | Upstream runtime as is; LiTT route resolution, typed failures and receipt writing reapplied in front of it. The operator's explicit output limit wins; reasoning is replayed only for models that declare it. | S3 | `backend/src/lib/llm/aiSdk.ts`, `providers.ts`, `types.ts`, `modules/chat/engine/**` | `chat.routes.test.ts`; `tabular.routes.test.ts`; `llmModels.test.ts`; `providerDeadlines.test.ts`; `providerErrors.test.ts` | G06, G14 |
| Provider catalog, credentials and model selection | Model registry and provider matrix; masked saved keys; personal key overrides; Vertex, Azure, Azure Foundry, Bedrock, xAI, Mistral, custom and OpenAI-compatible endpoints (`custom` guarded per hop, `openai-compatible` not); organization keys and router models (`org_api_keys`, `org_router_models`); `chats` without `credential_ref` or `model_provider` | Seven providers (OpenAI, Anthropic, Gemini, OpenRouter, Vercel AI Gateway, OpenCode Go with DeepSeek models, operator-run Ollama); route = provider + model + versioned `credential_ref`, fixed on the conversation; no silent fallback | combine | Upstream registry, matrix and masked-key UI, with every upstream provider visible (owner decision of 2026-10-23, §16.2 item 1): Vertex, Azure OpenAI, Azure AI Foundry, Bedrock, xAI, Mistral, Vercel, OpenCode Go, the user's own endpoint (`custom`) and the operator-declared `openai-compatible`, next to OpenAI, Anthropic, Gemini, OpenRouter and the operator-run Ollama that LiTT already has. `chats.credential_ref` and `chats.model_provider` restored and used by routing (S3 acceptance), for every provider. DeepSeek and OpenCode Zen are added as fixed-host entries on the OpenAI-compatible adapter. `custom`, the only provider whose base URL a user configures, sends every request through `guardedFetch`, which refuses loopback, private, link-local and cloud-metadata addresses on every hop. `openai-compatible` and Ollama keep operator-only addresses (`MIKE_MODEL_CONFIG_JSON`, `OLLAMA_BASE_URL`) that may be internal; no user field can set or change them, and their calls write egress provenance with the declared host. Organization keys are selectable only as an explicit institutional credential with its own `credential_ref`, never resolved implicitly. | S3 (backend), S4 (UI) | `backend/src/lib/llm/**`, `modules/user/user.apiKeyStore.ts`, `backend/schema.sql`, `(pages)/settings/byok/page.tsx`, `(pages)/settings/models/page.tsx`, `ModelToggle.tsx`, `RouterSettingsSection.tsx` | `user.apiKeyStore.test.ts`; `providers.byok.test.ts`; `modelSelection.test.ts`; `UserProfileContext.test.tsx`; `modelAvailability.test.ts`; `lib/mcp/__tests__/client.ssrf.test.ts`; `lib/__tests__/privateIp.test.ts`; new RED: a `custom` base URL that resolves, directly or after a redirect, to `127.0.0.1`, `10.0.0.0/8`, `169.254.169.254` or `::1` is refused before any request leaves; new RED: no user request or saved setting can set or change the `baseUrl` of an `openai-compatible` model; a pinned chat never changes route | G19, FR-16, §14-E |
| Chat turns, server runs and two chats | Answers are server-owned runs (`streamRuns.ts`, `assistantTurnRuns.ts`) that survive refresh and resume by sequence number; explicit Stop; inactivity deadline; per-turn retry with mapped errors; second chat side by side and side panel; streaming render fixes; project-chat IDE workspace | Own `lib/chat/streaming.ts` + `sseHeartbeat.ts`; matter- and document-scoped assistant; errors pass through `userFacingError` | adopt | Upstream runs, retry, two chats and side panel. A run carries the conversation's pinned route and writes the same receipts as a direct stream; retry never changes the route. LiTT matter scoping and error mapping reapplied on the upstream components. | S3 (backend), S4 (web), S5 (Word) | `modules/chat/**`, `modules/project-chat/**`, `useAssistantChat.ts`, `ChatHistoryContext.tsx`, `ChatView.tsx`, `AssistantSidePanel.tsx`, `word-addin/src/taskpane/App.tsx` | `chat.routes.test.ts`; `projectChat.routes.test.ts`; `wordChat.routes.test.ts`; `useAssistantChat.sse.test.ts`; `userFacingError.test.ts`; `AssistantSidePanel.test.ts` | G12, FR-01, FR-03, other-20, §14-B |
| Answer rendering and citations | Passage selection and quoting shared by web and Word; copyable text cards; subagent pills; uploaded documents as pills; PDF citation highlights; citation document order with page breaks | Verified citations resolve to document, version, span and hash | combine | Upstream rendering; LiTT citation verification and provenance stay authoritative for "verified" marks. | S4 | `AssistantMessage.tsx`, `message/EventBlocks.tsx`, `CitationQuotesSection.tsx`, `frontend/src/shared/ui/**` | `CitationSources.test.tsx`; `CitationQuotesSection.test.tsx`; `PdfView.test.ts`; `citations.test.ts` | FR-02, §14-C, G06 |
| Web search and subagents in chat | Provider-native web search per user (`user_profiles.web_search`); delegation to subagents with their own `subagent_model` | Not present; every model call follows the pinned route with recorded egress | gate | Web search is on (`LITT_CHAT_WEB_SEARCH=enabled`, owner decision 2026-11-10); it sends only the query to the search service the user configured with their own key. Subagents are on (`LITT_CHAT_SUBAGENTS=enabled`, owner decision 2026-10-30): they run on named model routes each user configures in Settings > Subagents (`user_profiles.subagent_routes`, at most 8, with an optional default), modelled on the `model_map` mode of the Hermes advanced-delegation plugin. The assistant sees only route names and descriptions as an enum; without routes a subagent runs on the conversation's model. A route is checked like a chat's model (key, organization policy) and its egress recorded before it runs; one that cannot run fails closed, never on another model. The delegation event names the route, provider, model and reasoning. Upstream's `subagent_model`/`subagent_reasoning` columns are kept but not used or shown by LiTT. | S3 | `modules/chat/engine/**`, `lib/subagentRoutes.ts`, `modules/user/user.subagentRoutes.ts`, `user.chatRoute.ts` (`subagentRouteGovernor`), `backend/schema.sql` (`chat_subagent_runs`, `subagent_routes`), `SubagentRoutesSection.tsx` | `chatFeatureGates.test.ts`; `streamingDelegation.test.ts` (route enum, default, unknown route, fail closed, continuation); `subagentRoutes.test.ts`; `user.chatRoute.test.ts`; `SubagentRoutesSection.test.tsx`; `SubagentGroup.test.tsx` | G15 |
| Documents, uploads and storage | Visual-layout PDF extraction, AcroForm values, `textless_page_count` per version with a warning; startup names the missing switch and exits if it cannot bind; storage deletion reported once, only NoSuchKey counts as gone; storage adapter seam; signed downloads with the browser-reachable client; per-file upload results; document text search | Matter-private access, version hashes, single-use download grants, upload quarantine | combine | Upstream document and storage core; LiTT tenancy, grants and hashes reapplied. The textless warning is additive and leaves version hashes unchanged. | S3 (backend), S4 (UI) | `modules/documents/**`, `modules/uploads/**`, `backend/src/lib/storage.ts`, `DocTable.tsx`, `NewTRModal.tsx` | `documentVersions.test.ts`; `uploadProcessing.test.ts`; `storage.test.ts`; `storageSignedDownload.test.ts`; `documentUploadValidation.test.ts`; `workerEntrypoint.test.ts` (LiTT variant kept) | G03, G10, G16, FR-13, §14-F |
| DOCX viewer and editor | `@docx-editor.dev` 2.35.0 replaces `docx-preview`: toolbar, read and edit modes, comments, explicit Save (upstream autosave not adopted) | `docx-preview` viewer; versions hashed and referenced by evidence; approval is human and recorded | adopt | Editing is on for whoever has write permission (the existing permission decides; no flag). Rule: **every save creates a new version**. The editor saves only when the user presses **Save** (or Cmd/Ctrl+S), and once more when a tab with unsaved edits closes; there is no autosave timer, so a session does not fill the history. A save uses the upload purpose `document_version_create` with a `base_version_id` (the version the edit was made on): the worker writes a `user_edit` version through the documents facade; a stale base is a 409 `document_version_conflict` (or outcome `document_changed`) and nothing is written, so a version referenced by an AI execution, review or approved artifact is never replaced. An editor save never produces an approved version (approval is a separate act on a version). `document_version_replace` is used by the document table and workflow assets (`DocTable`, `WorkflowAssets`), not by the Word add-in and not by the web editor. Checked: no editor request leaves the local origin (packaged fonts, no CDN; `docxEditorNetwork.test.ts`) and a browser round trip keeps text, tables, numbering, comments, tracked changes, header/footer and bold/italic (`frontend/docx-roundtrip`). | S4, closed | `frontend/package.json`, `DocxView.tsx`, `useDocxSave.ts`, `mikeApi.ts` (`saveDocxVersion`), `uploads.processing.ts`, `uploads.access.ts`, `uploads.manifest.ts` | `useDocxSave.test.tsx`; `DocxView.editing.test.tsx`; `uploads.processing.test.ts` (editor save); `docx-roundtrip/roundtrip.spec.ts`; `docxEditorNetwork.test.ts` | FR-04 |
| Workflow catalog, add-ons and playbooks | DB-backed `mike_workflows` with packs and add-ons (assets loaded in one batch); workflow metadata service-role only; playbooks: user-authored rule sets with editor, sources, import from a file by a model, runs, history, sharing and organization overrides | `mike_workflows` is the sole governed catalog with key, version, source commit, content hash and approval provenance; Mexican Civil/Mercantile playbook stored there (TD-006) | combine | Upstream playbook UI and runs adopted. `playbooks` holds only user-authored content and nothing is seeded there; governed content, the Mexican playbook included, stays in `mike_workflows`. A playbook run pins provider, model and `credential_ref` and writes evidence; playbook import records its model egress; playbook sharing and overrides pass the matter gate. | S3 (backend), S4 (UI) | `modules/workflows/**`, `modules/playbooks/**`, `backend/schema.sql`, `(pages)/playbooks/**`, `WorkflowPickerContent.tsx` | `governedWorkflowCatalog.test.ts`; `mxCivilCommercialPlaybook.test.ts`; `workflowCatalogSync.test.ts`; `workflowAddons.routes.test.ts`; new RED: no system row in `playbooks`; a playbook run without a pinned route is refused | G11, G15, FR-17 |
| Template library | Preset contract templates (`presetTemplates.json`: US forms such as Bonterms and Common Paper) shown as a document table | No US content presented as a base for Mexican practice | reject | Library mechanism kept, preset catalog shipped empty until a reviewed Mexican set with provenance exists. | S7 | `frontend/src/app/components/library/presetTemplates.json`, `LibraryWorkspace.tsx` | new RED: the shipped preset catalog is empty | FR-05 |
| AI evidence, human review and approved artifacts | None | Append-only `ai_*` evidence, reviewer separation, approved DOCX and redline bundles, receipts with hashes | port | Reapplied unchanged as modules on the upstream layout, with the matter gate and epochs from S2. | S3 | `aiRecovery.ts` → `modules/ai-recovery/**`, `backend/schema.sql` | `appendOnlyEvidence.test.ts`; `ai*` route tests under `backend/src/routes/__tests__/` | — |
| Connectors, MCP and Google Workspace | Unified connector management; write approvals before external mutations; OAuth hardening (no generic client); redirects revalidated per hop for SSRF; Gmail (`gmail.readonly` + `gmail.compose`) and Calendar with inline approvals, legacy `gmail.modify` and full Drive accepted as implied; Drive with `drive.file` and Picker; Drive switch-off; suggested third-party connectors (Lawve) | MCP egress through one choke point; suggested list limited to Notion and Airtable (owner decision 2026-11-15); Drive publication fail-closed | combine | Upstream mechanism, approvals and SSRF checks. LiTT policy: Drive disabled by default through `GOOGLE_WORKSPACE_DISABLED_PROVIDERS`; Gmail requests only `gmail.readonly` and `gmail.compose`, and legacy broader scopes are not recognized because LiTT never issued them; the suggested list carries only Notion and Airtable (owner decision 2026-11-15); Slack, Linear and Lawve stay out. | S3 (backend), S4 (UI), S7 (suggested list) | `backend/src/lib/mcp/**`, `lib/integrations/googleWorkspaceAuth.ts`, `lib/integrations/googleDrive.ts`, `(pages)/settings/connectors/page.tsx`, `mikeApi.ts` | `connectors.routes.test.ts`; `privateIp.test.ts`; `oauth.test.ts`; `connectors/page.test.tsx`; new RED: Drive offered nowhere with default config; no suggested connector rendered | G04, G07, G13, G15, G24, FR-19, other-12, §14-G |
| Approved publication to Drive | Drive writes from the assistant through the connector | Matter-bound publication of approved artifacts only, idempotent, fake Drive by default (TD-010) | port | LiTT publication service is the only Drive write path; assistant Drive write tools stay off with the Drive switch. | S3 | `lib/recovery/drive/**`, `matterSettings.ts` → `modules/matters/**` | `approvedArtifactPublication.test.ts`; `aiDrivePublicationWrites.test.ts`; `recoveryDrivePublication.runtime.test.ts`; `ApprovedDrivePublication.test.tsx` | G13, G24 |
| Profile, organization settings and web shell | Custom instructions, response style and language, profile photos, organization logo, organization settings area and Members table, settings reorganization, crash recovery screen, single design-token source shared with Word, dropdown and table primitives consolidated, Ladle catalog, typography and focus polish, self-hosted Inter (Newsreader and Departure Mono replaced EB Garamond, 2026-11-14) | LiTT branding, error mapping through `userFacingError`, documented design system | adopt | Upstream shell, settings and primitives; LiTT brand tokens and visible names reapplied on top of the shared token file. Custom instructions keep their length caps and section separation. | S4 | `globals.css`, `frontend/src/shared/ui/DesignTokensUI.css`, `(pages)/settings/**`, `UserProfileContext.tsx`, `mikeApi.ts`, `frontend/src/app/layout.tsx` | `userPersonalisationPrompt.test.ts`; `useMemoryAutosave.test.tsx`; `DesignTokensUI.test.ts`; `theme.test.ts`; `TablePrimitive.test.tsx` | G22, FR-06, FR-07, FR-08, FR-10, FR-12, FR-15, FR-18, other-13 |
| Word add-in | Document-scoped taskpane with session recovery, failed-answer retry, device-only saves and replayed edits; hermetic e2e in 4 workers | Approved-redline contract (`approvedRedline.ts` and panel); LiTT login card and model catalog | combine | Upstream shell (as in §4) with LiTT `approvedRedline.ts`, its panel and the approved bundle fetched from the backend; LiTT e2e assertions kept over upstream's. | S5 | `word-addin/src/taskpane/hooks/useWordDoc.ts`, `api/mikeApi.ts`, `lib/redline.ts`, `App.tsx`, `word-addin/e2e/**` | `word-addin/e2e/approved-redline*`; `history.spec.ts`; `chat.spec.ts`; `auth.spec.ts` | other-09, other-11, other-12 |
| Third-party telemetry | Sentry in backend, web and add-in, reporting by default to the upstream organization; diagnostic grouping series; community and official install modes; browser tunnel; source-map upload in image builds | Owner decision 2026-12-14: errors may go to LiTT's own Sentry project (org `asteroitt`), sanitized, off without a DSN, never Session Replay, never the upstream account; no other telemetry or analytics (invariant 11, rewritten) | **adapt** (was reject until 2026-12-14; §42) | SDK, init files and privacy boundary ported and cut to LiTT's allowlist (`diagnostics.ts`); no default DSN, no `SENTRY_DISABLED`, no install modes, no tunnel (CSP opens the one ingest origin), no logs or metrics, no source-map upload (needs `SENTRY_AUTH_TOKEN`, later). Upstream's later Sentry commits are taken only through §42's watch list. | S7, then §42 | `backend/src/instrument.ts`, `backend/src/lib/observability/{sentry,sentryPrivacy,sentryVolume,reported}.ts`, `frontend/sentry.*.config.ts`, `frontend/src/instrumentation*.ts`, `frontend/src/app/lib/errorReporting.ts`, `word-addin/src/taskpane/lib/errorReporting.ts`, `packages/client/src/{diagnostics,sentry*}.ts`, three `package.json` | `sentryPolicy.test.ts` (no replay or profiling, no project address in the tree, SDK imports only where the boundary is installed, one pinned version); `sentry.test.ts` (off without a DSN); `sentryPrivacy.test.ts` | G08, G09, FR-14, other-15 |
| CourtListener | Connector listed in Discover, research tools, two index tables | Removed (TD-013); not a Mexican authority | reject | As implemented in S7: files, tools, key type and UI entry removed; the historical upstream migrations stay in the series, and one LiTT migration, `20261023_18_litt_remove_courtlistener`, drops the two index tables and `user_profiles.legal_research_us` and removes the key provider, stopping for an owner decision if a saved CourtListener key exists. The pre-sync removal migrations (`20260905_01_recovery_core_convergence`, `20260909_03_recovery_remove_us_research_preference`) were not carried over. | S7 | `backend/src/lib/courtlistener.ts`, `modules/chat/engine/tools/courtlistener*.ts`, `CourtListenerConnector.tsx`, `docs/courtlistener.md`, `backend/migrations/20261023_18_litt_remove_courtlistener.sql` | `courtlistenerExclusion.test.ts`; `migrationLedger.test.ts` | G24, FR-20 |
| Workflow open-source submission | "Open source this" on a workflow (`OpenSourceWorkflowModal.tsx`) and `POST /workflows/:id/open-source` record a submission in `workflow_open_source_submissions` for upstream to publish in `Open-Legal-Products/mike-workflows` and on mikeoss.com; off unless `WORKFLOW_CONTRIBUTIONS_ENABLED` / `NEXT_PUBLIC_WORKFLOW_CONTRIBUTIONS_ENABLED` | A firm's workflow never leaves LiTT for a third party, and nobody reviews such submissions for LiTT | reject | Fail-closed whatever the env says (decision 2026-11-07): a LiTT switch (`LITT_WORKFLOW_OPEN_SOURCE_REJECTED`) answers the route with 404 `workflow_open_source_disabled` before upstream's flag check and hides the action and the modal. Upstream's handler, modal, submission service and table stay untouched so the weekly merge does not conflict; the catalog import from `mike-workflows` (inbound only) is unaffected. | S7 | `backend/src/modules/workflows/workflows.routes.ts`, `workflows.types.ts`, `frontend/src/app/components/workflows/WorkflowDetailPage.tsx` | `workflows.routes.test.ts` ("rejects open-source submission even when the env enables it"); `WorkflowDetailPage.openSource.test.tsx` | — |
| Upstream contact points | Support e-mail `will@mikeoss.com`, sign-up links to mikeoss.com terms and privacy, Word fallback `https://app.mikeoss.com`, local Auth sender `noreply@mikeoss.com`, connector guides and security reports on `open-legal-products/mike` | Users reach LiTT, never upstream's maintainers or another company's legal texts | reject | `SUPPORT_EMAIL` is `soporte@asteroitt.com` (guarded by `userError.test.ts`); sign-up shows no terms notice until LiTT's texts are approved; Word falls back to `https://litt.asteroitt.com`; guides and security reports point at `IvanJS17/litt`. Re-check these on every merge: an upstream change to them must not be taken. | S7 | `packages/client/src/userError.ts`, `frontend/src/app/signup/page.tsx`, `word-addin/**`, `SECURITY.md`, `CONTRIBUTING.md`, `backend/supabase/config.toml` | `userError.test.ts`; `signup/page.test.tsx`; `connectors/page.test.tsx` | — |
| Desktop app | macOS Electron app with a self-contained local database, filesystem storage driver and two `macos-15` CI jobs | Single governed data plane; CI run time (TD-024) | reject | `desktop/` and `desktop.yml` removed; revisit 2026-11-20 as a product decision. | S7 | `desktop/**`, `.github/workflows/desktop.yml`, `backend/src/lib/storage.ts` | new RED: no `desktop/` tree and no macOS job | other-14 |
| CI workflows | Evals job removed; backend coverage ratchet; Stryker scope; PR triggers and `workflow_dispatch`; spec typecheck; Supabase ports `21320-21322`; run cancellation; Docker image builds on every PR; e2e split into several Supabase jobs; nightly stress; stack-script workflow; add-in e2e in 4 workers; `loadtest.yml` deleted | TD-024 reductions: superseded runs cancelled, docs-only changes skip e2e, Stack and CodeQL, weekly scheduled e2e; `loadtest.yml` kept | combine | Adopt the savings and fixes (evals removal, coverage ratchet, spec typecheck, port move, 4 add-in workers, architecture test for test files outside images). Revert `docker-images.yml` (image builds move to the deployment gate), `stack-script.yml` (the script stays), the e2e job split and nightly stress. Keep `loadtest.yml`. | S6 | `.github/workflows/**` | Exact-head CI on the draft PR; `frontend/src/__tests__/architecture.test.ts`; `docs/e2e-ci.md` census | other-01, other-02, other-03, other-04, other-07, other-08, other-09, other-10 |
| Browser e2e harness | Per-worker accounts; stable locators; local Anthropic-protocol stub so chat flows run without a key | Default CI and local e2e make no real provider or Google call (invariant 11) | adopt | Adopted on LiTT specs; the stub keeps the zero-real-call rule while turning skipped chat specs into coverage. | S6 | `e2e/**`, `.github/workflows/e2e.yml`, `docs/e2e-ci.md` | `e2e/chat-management.spec.ts`; `e2e/critical-path.spec.ts`; `anthropic-stub.check.mjs` | other-05, other-06 |
| Dependencies and supply chain | Upstream lockfiles, Dependabot groups `priority-1/2/3`, action bumps, audit step in `security.yml`, dev-only advisory allowlist | §14 patched floors; actions pinned by SHA with a version comment; allowlist with written reasons | adopt | Upstream dependency set is the base; each slice regenerates its lockfile after its reverts (Sentry removed); §14 floors and LiTT's allowlist reasons kept; actions stay pinned by SHA; the allowlist reasons are re-checked if `office-addin-debugging` or `office-addin-dev-certs` change major. | S6 (root and actions), each slice for its package | four `package-lock.json`, `scripts/audit-allowlist.json`, `.github/dependabot.yml`, `.github/workflows/security.yml` | `security` workflow (`audit-gate`); `npm ci` per package | G01, FR-15, other-12, other-16, other-17, other-18, other-19 |
| Repository texts | Upstream README, `SECURITY.md`, telemetry section, branch-name rule in `AGENTS.md` | LiTT README with upstream attribution, LiTT `SECURITY.md` and `AGENTS.md` | reject | LiTT texts reapplied; the rule changes of the plan land in S8 with the merge commit. | S8 | `README.md`, `SECURITY.md`, `AGENTS.md`, `docs/**` | review of the S8 snapshot | other-11 |
| Staging, recovery and cleanup harness | Upstream local stack | Loopback-only staging, backup and restore harness, attributed cleanup | port | Reapplied on the converged schema and runner. | S6 | `compose.staging.yml`, `backend/scripts/**`, `scripts/**` | recovery runtime suites; contract smoke | — |

### 16.4 Coverage

Every intake group is mapped to at least one row above: 72 of 72 (backend 25,
web 20 plus 7 §14 groups, Word/CI/other 20), checked by parsing the "Upstream
groups" column against the ids in the three classification files (no missing
id, no unknown id). Several groups appear in more than one row because they
span capabilities; `G15`, for example, bundles playbooks, web search,
subagents and Gmail retention. The rows with disposition `reject` are the content
reverts of §4.2 of the plan (telemetry, CourtListener, desktop app, US preset
templates, upstream repository texts). The §4.2 policy inversions
(organization-visible defaults, owner access to private matters, audit
deletion and purge, suggested MCP servers, workflows that push images,
`loadtest.yml`) live in the corresponding `combine` and `gate` rows.

### 16.5 Owner-visible changes

What a lawyer will notice after the sync, with the recommendation applied
unless the owner objects. None of these changes uses real client data.

| What the lawyer sees | Recommendation |
| --- | --- |
| Two conversations can be open side by side, and an answer keeps running if the page is reloaded | Adopt |
| A **Playbooks** page to write a firm's review rules and run them against a document, with history | Adopt; each run records the AI provider, model and key used, and a playbook inside a private matter follows the matter team. The Mexican Civil/Mercantile playbook stays in the governed catalog |
| Editing a Word document inside the browser, with autosave | Show the document now; turn editing on only after it is proven that saving never overwrites a version that an AI answer, a review or an approved document relies on |
| Organization settings: members table, roles, logo, profile photos; the activity log shows people's names instead of email addresses | Adopt |
| One active workspace at a time, chosen from the sidebar | Adopt, on LiTT's own workspaces (internal units of one firm) |
| "Public" and "Private" labels and sharing with the whole organization | Allow them only for work outside a private matter. A private matter stays visible only to its team, and partners or administrators who are not on the team do not see that it exists |
| Personal organizations created for every user | Not offered: onboarding still creates one organization |
| AI provider settings show saved keys masked and warn when a model is unavailable; new AI companies to choose from: Google Vertex AI, Azure OpenAI, Azure AI Foundry, Amazon Bedrock, xAI, Mistral and the firm's own compatible endpoint | Adopt, as decided by the owner on 2026-10-23. Every company is chosen when a conversation is created and stays fixed for it; nothing switches silently. The firm's own endpoint cannot point at internal network addresses. DeepSeek and OpenCode Zen are added directly |
| Gmail and Google Calendar connectors that ask for approval before sending or changing anything | Adopt with the narrowest Google permissions. Google Drive stays off; approved documents still reach Drive only through **Approve and publish** |
| Suggested third-party connectors and CourtListener in the connectors page | Not shown |
| Web search and helper "subagents" inside a chat | Off until the owner decides: web search sends the question to the provider's search service, and a subagent could use a model other than the one chosen for the conversation |
| A warning when a PDF has pages without readable text (scans) | Adopt |
| Custom instructions, answer style and answer language in the profile | Adopt |
| A recovery screen instead of a blank page after an error, and visual polish | Adopt |
| **Delete my account** | Implemented as decided by the owner on 2026-10-24: the person can download their data first, confirms by typing their email, and gets a receipt. Everything outside the firm's matters is deleted at once; matter work, audit history and AI evidence stay with the firm and show "Deleted user"; backups disappear within 30 days. The last owner of an organization with other members must transfer ownership first |
| A catalog of preset contract templates | Shipped empty: the upstream set is US law |
| A Mac desktop app | Not offered; revisit on 2026-11-20 |
| The Word add-in recovers its session, retries a failed answer and replays edits that were not applied | Adopt, keeping the approved-redline panel |

## 17. Receipt of the 2026-10-23 sync

Upstream target and new pin: `e7ab6bd46cb4b3c22f150e184080d29c941df5c0`.
Branch: `sync/upstream-20261023`, created from that commit (strategy B of
[`UPSTREAM_SYNC_PLAN.md`](UPSTREAM_SYNC_PLAN.md)); LiTT `main` before the sync
is tagged `pre-sync-20261023` (`e3672b5954d2d3f8348fdbf2dcbe034a2725df4f`).
The branch is linear on top of the pin (no merge commits) and every snapshot
below is an ancestor of its head. Each slice was reviewed on its exact snapshot
by one Reviewer-profile card; the verdict, its non-blocking reservations and
the evidence live on that card and in the sync evidence kept outside the
repository.

| Slice | Card | Snapshot with PASS | Tree | Verdict |
| --- | --- | --- | --- | --- |
| S1 migrations and schema | `t_c515b92e` | `917813a3e64e5936cbe89f05fceeaac81b5aa5ab` | `7d66e67b3fbccb8e305504856bc7d59cadffe34e` | PASS with non-blocking reservations |
| S2 tenancy and access | `t_0f4ad497` | `543489a1ce3548c37b6f617d886ca0f2356eb05a` | `d1639a07c8e8dbe7614ebbec9b6ea5d9c2c2ae21` | PASS with non-blocking reservations |
| S3 backend LiTT delta | `t_f79a7b96` | `d580112187f0bf7c8e4dfc625a6918f8b8281ddf` | `451897c57fc8628fc3d6b0745be0ec7c1c0b26b6` | PASS with non-blocking reservations |
| S4 frontend LiTT delta | `t_99c299c9` | `7cc4da632eba6191dfe82f1f067b546ca122ddde` | `3604ac5e088003b6245ef8b06ed77c5e6bc43bb7` | PASS with non-blocking reservations |
| S5+S6 Word add-in, CI and e2e | `t_87e481c3` | `20f43fc1d563e9db85e55617b420f74684368ac8` | `9be56c8cf812a5ec49b571535a9c0a4432242c3e` | PASS with non-blocking reservations |
| S7 reverts of §4.2 | `t_48cf81dd` | `6342e94c571df394028fadc6e3f928699bce6638` | `15923538147d4bb129c7e3306f2b20ee847ffc33` | PASS with non-blocking reservations |
| S8a deployment package and documents | this snapshot's review card | recorded on the card | | pending |
| S8b `AGENTS.md`, merge commit, pin | coordinator | | | pending |

Exact-head CI of the S7 snapshot. The draft pull request #14 is
`CONFLICTING` with `main` by design (strategy B), so GitHub starts no
`pull_request` checks; the evidence is `workflow_dispatch` on the exact head
`6342e94c`: CI `40061382451`, Schema drift `40061383918`, Stack tests
`40061385387`, Word add-in `40061386834` and e2e `40061388294`, all `success`.

The reservations became debt rows TD-021 and TD-025–TD-039 in
[`TECHNICAL_DEBT.md`](TECHNICAL_DEBT.md). Two of them describe how the synced
tree behaves and are repeated here because they qualify rows of §16.3:

- **Authorization epochs (C4).** S2 stamped queued tabular extraction; S3
  extended the stamp to the organization audit export and to playbook runs
  and imports. Other queued jobs that read organization content (document
  text extraction and conversion, memory consolidation, other export builds)
  carry no stamp; they do not widen a revoked user's access (TD-037).
- **Matter membership is a gate, not a grant.** A member of a private
  matter's team still needs project access (a grant or a
  `project_org_access_overrides` row) to open the project; a private matter's
  project with `visibility='organization'` gives `editor` to its team through
  that branch; a matter whose last member leaves the organization has no
  defined successor (TD-038).

From now on, upstream arrives by an ordinary reviewed merge of `upstream/main`
on a sync branch, checked against §16 ([`UPSTREAM_POLICY.md`](UPSTREAM_POLICY.md)).

## 18. Cycle 2026-10-24 (first ordinary merge)

Pin `e7ab6bd46cb4b3c22f150e184080d29c941df5c0` →
`d4fd89996e638f66ca55331cb787ce38e11975e1` (`upstream/main` at intake, four
commits). Branch `sync/upstream-cycle-20261024` from `main` `b24c1ecd`; the
upstream commits arrive through one `git merge --no-ff` and the rejected parts
are reverted in separate commits after it. The branch is integrated with a
merge commit, never a squash, so upstream stays an ancestor of `main`.

### 18.1 Classification

| Upstream commit | Capability (§16.3 row) | Disposition | What LiTT keeps |
| --- | --- | --- | --- |
| `18035cf6` #693 connectors per workspace | Connectors, MCP and Google Workspace; CourtListener | adopt, except the CourtListener half (reject) | A person keeps separate MCP, Drive, Gmail and Calendar connections for Personal and for each organization, tied to the membership row. Drive stays off by default. The CourtListener table, routes, client calls and contract type are removed |
| `540fb8a2` #695 organization work only on central keys | Provider catalog, credentials and model selection | reject: contradicts the owner's recorded product decision (2026-08-12): personal BYOK plus optional institutional credentials, replacing the single organization credential | The owners' per-organization switch for members' own keys (default on), `PUT /orgs/:id/api-keys/policy`, and the explicit pinned `credential_ref`. Upstream's rule would end personal BYOK inside the firm, where every LiTT lawyer works, and resolves organization work implicitly (organization key, then deployment key) |
| `040e17ac` #694 Privacy & Data deletes per workspace | Account and organization deletion, member departure | adopt, with the matter gate | Bulk deletes act on the active workspace only. In an organization, "Delete all projects" deletes only the projects the caller may delete through `DELETE /projects/:id`, so a private matter's project stays closed to a creator who is no longer on its team. Account deletion still refuses (TD-008) |
| `d4fd8999` #696 exports per workspace and member data policy | Access fixes (exports); Organizations, workspaces and matters | adopt | Exports cover the active workspace and keep LiTT's readable-cell and readable-transcript filtering. Owners decide whether members may export or bulk-delete their own work in the organization (both off by default); the change is MFA-guarded and audited |

### 18.2 Conflicts and adaptations

- The merge had 25 conflicting files. Where upstream's side of a hunk was
  CourtListener or #695 material, LiTT's side was kept. LiTT names and texts
  were kept on top of upstream's workspace scoping: `litt-*` download names,
  "LiTT" in the memory page text, the TD-008 refusal test and
  `loadReadableReviewCells`.
- `20261022_01_workspace_connectors` was edited before any LiTT database ran
  it: the CourtListener section is left out. As shipped by upstream it reads
  `user_profiles.legal_research_us`, which `20261023_18` drops, so it would
  fail on a LiTT database that already applied `20261023_18`. It would also
  delete the saved `courtlistener` keys that `20261023_18` stops on instead.
- `20261024_01_org_keys_central_only` is removed together with #695. No LiTT
  database has applied it.
- New migration `20261024_50_litt_memory_delete_opt_in`: upstream's
  `delete_user_private_memories(uuid, uuid)` creates a missing Personal memory
  file switched on, and LiTT memory is opt-in. After the merge, `schema.sql`
  also re-created LiTT's one-argument form as a second overload with no
  revoke. Only the final two-argument shape remains.
- LiTT-only tests were moved to the new signatures (`ConnectorOwner`,
  workspace-scoped exports).

### 18.3 Owner-visible changes

| What the lawyer sees | Recommendation |
| --- | --- |
| Connectors (Gmail, Calendar, MCP) are set up separately for Personal and for the firm, and a firm conversation uses the firm set | Adopt |
| "Delete all…" and "Export…" in Privacy & Data act only on the workspace shown and name it | Adopt |
| Firm owners decide whether other members may export or bulk-delete their own work in the firm (off until an owner allows it) | Adopt |
| Upstream would stop lawyers from using their own AI key for firm work and would remove the owners' setting for it | Not applied: it contradicts the owner's recorded product decision (2026-08-12) for personal BYOK plus optional institutional credentials. LiTT keeps the owners' setting, on by default. Later upstream changes built on #695 are reconciled the same way (TD-042) |

### 18.4 Dependabot

| PR | Group | Result |
| --- | --- | --- |
| #21 | codeql-action 4.39.0 → 4.39.1 (actions, pinned by SHA) | applied |
| #17 | word-addin development | applied |
| #19 | word-addin lucide-react | applied |
| #20 | frontend production (docx, lucide-react) | applied |
| #18 | frontend development | wrangler applied; TypeScript 5.9.3 → 7.0.2 deferred (TD-043) |
| #22 | backend production | applied except google-auth-library 10 → 11 (TD-043) |
| #4, #6, #8 (codeql-action), #7 (scorecard-action 2.5.0) | — | already closed by Dependabot, superseded by #21; scorecard-action is v2.5.0 on `main` |

Close #17–#22 once this branch is in `main`. Dependabot reopens the two
deferred majors on its own.

## 19. Cycle 2026-10-29

Pin `d4fd89996e638f66ca55331cb787ce38e11975e1` →
`d601932abecb7f6f5f01a863b939765ef2f3075d` (55 non-merge commits). Branch
`sync/upstream-cycle-20261029` from `main` `73de2cf2`. The cycle opened on
`4355fdf362108c948fc39b2d505f27758776b72d` (51 commits, merged first);
upstream gained four commits while it ran, merged by a second
`git merge --no-ff` of `d601932a`. Both merge commits keep upstream as an
ancestor; the branch is integrated with a merge commit, never a squash.

### 19.1 Classification

| Upstream commits | Capability (§16.3 row) | Disposition | What LiTT keeps |
| --- | --- | --- | --- |
| `2619ea72` #721, `15d51679`, `3ce96cf9`, `6cafeff8`, `dde73c39`, `8c5d2c43` parser isolation | Documents, conversion and extraction | adopt | Document parsing runs in bounded child processes with admission limits; uploads get their own thread; stalled storage downloads abort. Matter and organization access checks are unchanged |
| `a465c4b1`, `46dc4b5c`, `acf7b7a2`, `c93120f3`, `a4d8b24d`, `8c5733ef`, `dc9c73b6`, `7eef1a2d`, `877792b8`, `0454f331`, `df8b3593`, `a208530c`, `f4459d7d`, `141e0aa2`, `a543a681`, `1fd07e0f`, `68c242c1`, `89d9907a`, `0ebe949f`, `4ea69175`, `5750e093`, `a0bc1662`, `318b7416`, `608e207b`, `83587c44`, `56b62a68`, `5bd4cedf`, `1dd7c6f1`, `ee65103c` error identity (operation, kind, stage) | Third-party telemetry | adapt: classification adopted, reporter local | `AppError`, `describeError`, failure kinds, operation/stage labels, retry ownership and best-effort cleanup reporting are adopted. Every call site that upstream sends to Sentry goes to a local reporter instead: `backend/src/lib/observability/report.ts` writes one sanitized, allowlisted line to the server log (no messages, request data or stacks); `frontend/src/app/lib/errorReporting.ts` and `word-addin/src/taskpane/lib/errorReporting.ts` only mark the failure as handled. No SDK, DSN, environment entry or network egress |
| `01b33d22`, `927f96b2` Node warnings to Sentry; `71cd0286`, `95f2711c` source-map upload into image builds; `b611f3f5` Sentry docs | Third-party telemetry | reject (invariant: no third-party telemetry) | Sentry modules, `instrument.ts`, Sentry configs and tests, `docs/observability.md`, the `SENTRY_*` build args and the `SENTRY_AUTH_TOKEN` build secret in `docker-compose.yml`, `frontend/Dockerfile`, `word-addin/Dockerfile` and `.env.example` are not taken |
| `20261027_01_document_text_failed_jobs` (part of the extraction series) | Migrations | adopt | Upstream date/ordinal stem unused by LiTT; added to `schema.sql` and the `schema_migrations` list |
| `f6488bac`, `c2fb60eb`, `4c65b1cb`, `3208b273`, `8cee46bb`, `b522b75f`, `705fee83`, `ead870a2`, `d31a5ec5`, `7f0868a6`, `7bda0592`, `78c96293`, `7797cadb`, `9831f558`, `7ae77b6a` dependencies and audit gate | Dependencies and supply chain | adopt | Dependency-scoped audit exceptions, google-auth-library 11 with `@ai-sdk/google-vertex`, the frontend's TypeScript pinned to 5.x, decode-uri-component 0.5.1 (same lockfile hunk as LiTT PR #32). `@sentry/*` packages are removed from every `package.json` and lockfile |

### 19.2 Conflicts and adaptations

- The first merge had 80 conflicting paths. Sentry-only files that LiTT
  deleted in S7 (`observability/sentry*.ts`, `sentryTestRoute.test.ts`,
  `docker-images.yml`) and CourtListener (`courtlistener.ts`) stay deleted;
  `storageFs.test.ts` stays deleted with the filesystem adapter LiTT does not
  ship.
- In the conflicting hunks LiTT's governed BYOK route, organization and
  matter tenancy, insert-only audit, LiTT branding and the `GIT_SHA` source
  offer were kept on top of upstream's error classification.
- About 28 upstream comments mention a "console bridge" (the Sentry
  console integration) that LiTT does not have. They are text only and are
  left as upstream wrote them to keep future merges small.
- `rg -iw sentry` over runtime code and `package.json` files: 0 (a plain
  `rg -i` also matches `ProgressEntry` and `webkitGetAsEntry`). The other
  hits are `.gitleaks.toml` (a fixture description already on `main`),
  `AGENTS.md` and documents that state Sentry is absent or record history.

### 19.3 Owner-visible changes

| What the lawyer sees | Recommendation |
| --- | --- |
| A large or broken document no longer slows down or stops the rest of the app while it is read; it fails on its own with a clear message | Adopt |
| Error messages name what failed (upload, conversion, Drive, assistant) more consistently | Adopt |
| Upstream would send error reports to an outside service (Sentry) | Not applied: LiTT sends no data to third parties |

### 19.4 Dependabot

| PR | Group | Result |
| --- | --- | --- |
| #27 | word-addin webpack 5.112.2 | covered by the merge |
| #28 | frontend development | baseline-browser-mapping and eslint-config-next covered by the merge; TypeScript 7.0.2 not applied, upstream pins the frontend on 5.x (`9831f558`) |
| #29 | frontend production | covered by the merge, except the `@opennextjs/cloudflare` floor (^1.20.13), applied in its own commit |
| #30 | backend production | covered by the merge (google-auth-library 11 included) |

Close #27–#30 once this branch is in `main`. TD-043 is closed by this cycle.

## 20. Cycle 2026-11-06, 1 of 10

Pin `d601932abecb7f6f5f01a863b939765ef2f3075d` →
`1f7ae19fd1643fd350d564bbdbbe5801611d0765` (16 commits, 13 without merges,
upstream's 2026-10-29 to 2026-10-30 work). Branch `sync/upstream-c1-1f7ae19f`
from `main` `fe5c9070`. It is the first of ten cycles that bring in the
2026-11-06 intake in upstream's order; the owner approved every topic as
recommended on 2026-11-06 and rejected the Sentry, desktop and CourtListener
topic. One `git merge --no-ff` of the pin; the LiTT copy and index
adaptations follow in separate commits. The branch is integrated with a merge
commit, never a squash.

### 20.1 Classification

| Upstream commits | Capability (§16.3 row) | Disposition | What LiTT keeps |
| --- | --- | --- | --- |
| `d1d0e2c8`, `fec980fb`, `09349b56`, `b702ec6a`, `4591ab29`, merge `193c06bb` (#736) set-based chat list | Organizations, workspaces and matters | adapt | `get_chats_overview` evaluates the ladder with set-based joins (migration `20261029_01`, timeout reproduction and parity test in schema drift). Upstream's version copies upstream's ladder, so LiTT migration `20261106_53_litt_chat_overview_private_matter` re-creates it with `project_private_matter_denied` before every project branch (C2) and with `can_access_org_private_content` instead of upstream's inlined owner/admin rule. `chat.overview.sql` adds private-matter cases (creator, organization owner, override, revoked membership, public matter, matter team) and documents that opened private content grants nothing in LiTT |
| `3c907acb`, `6831f0c0`, `a89cffe5`, `186bba46`, merge `51f554c4` (#744) named upload-worker failures | Third-party telemetry (error identity) | adapt: classification adopted, reporter local | `upload.lease_lost`, `upload.job_missing`, `upload.session_missing`, `upload.file_missing`, the 15-minute repeat window of the poll failure gate and the new SQLSTATE/PostgREST codes. The codes go into `backend/src/lib/observability/diagnostics.ts`; `sentryPrivacy.ts` stays deleted. The reporting tests count local log lines |
| `be641cec`, merge `aa503191` (#746) export test wait | Profile, organization settings and web shell (test only) | adopt | — |
| `81a59c04` (#743) onboarding Connect a model | Provider catalog, credentials and model selection | adapt | The fourth step and the shared `PersonalProviderKeys` grid. The copy no longer says personal keys work only in the Personal workspace: a member's own key covers any provider the organization has not set up unless its owners turn that off (owner decision of 2026-08-12, personal BYOK; see #695 in §18). The step reads `allow_personal_keys.ai` of the organization just joined. Desktop e2e files stay deleted |
| `1f7ae19f` (#745) settings search | Profile, organization settings and web shell | adapt | The search box and its index. CourtListener is removed from the index; entries for Formación (Mi formación, Mis pupilos), Subagentes with model routes, the AGPL source offer (Acerca de), and LiTT's data download and account deletion wording are added, with Spanish words; LiTT replaces Mike in every description. The heading focus ring uses `ring-focus` instead of blue |
| `3bcac35a` (#747) release images, source maps and Sentry tunnel | Third-party telemetry; CI workflows | reject (invariant: no third-party telemetry; LiTT builds each deploy's images from the exact SHA, AGPL §13) | `publish-images.yml` and its script, `VERSION`, `releaseName`, the `/monitoring` route and `sentryTunnel`, the image-based `db-init`, the GHCR image names in `docker-compose.yml`, the Sentry build and runtime variables and every Sentry file LiTT removed are not taken. LiTT's Dockerfiles, compose file, deployment docs, `adopt-ledger.sh` and `migrationLedger.test.ts` are unchanged |

### 20.2 Conflicts and adaptations

- The merge had 31 conflicting paths. The 14 modify/delete conflicts
  (Sentry, `desktop/e2e`, `docker-images.yml`, `docs/observability.md`,
  `docs/sentry-data-audit.md`) keep LiTT's deletion. The content conflicts
  that come only from #747 (`.env.example`, `README.md`, the three
  Dockerfiles, `docker-compose.yml`, `docs/deployment.md`,
  `frontend/.env.local.example`, `frontend/next.config.ts`, the web and
  add-in `errorReporting.ts`, `word-addin/src/env.d.ts`,
  `word-addin/webpack.config.js`) keep LiTT's side, and so do its
  non-conflicting hunks in `ci.yml`, `adopt-ledger.sh` and
  `migrationLedger.test.ts`.
- `schema.sql`: the `schema_migrations` list takes `20261029_01` in filename
  order and `20261106_53`; the LiTT section with the guarded function is
  appended after the training sections. On an existing database `20261029_01`
  and then `20261106_53` apply in filename order, both unlisted.
- `runner.reporting.test.ts` and `uploads.processing.test.ts` take upstream's
  flap cases, asserting on the local `console.error` lines instead of Sentry
  events.
- A PostgreSQL opt-in suite, `chat.overview.postgres.test.ts`, loads
  `schema.sql`, runs the parity and reproduction files, then applies
  upstream's `20261029_01` alone and shows the parity file fails (the list
  would show private matters' chats), and passes again after `20261106_53`.
- The `chat.overview.sql` fixture inserts private-content access rows directly
  and stamps the deleted organization directly, because LiTT refuses
  `open_org_private_content` and `soft_delete_organization`.
- Three comments that upstream wrote about Sentry now say "reported" or
  "error log"; `rg -iw sentry` over runtime code and `package.json` files: 0.

### 20.3 Owner-visible changes

| What the lawyer sees | Recommendation |
| --- | --- |
| The chat list opens faster in a busy firm, and a private matter's chats still appear only to its team | Adopt |
| Sign-up ends with a "Connect a model" step; it says a lawyer's own key also works in the firm unless the owners turned that off | Adopt |
| Settings has a search box that also finds Formación, Subagentes, the source code link, data download and account deletion | Adopt |
| Upstream would publish release images and send browser error reports to an outside service (Sentry) | Not applied: LiTT sends no data to third parties and builds its images from the exact source |

### 20.4 Dependabot

Upstream changes no dependency in this cycle. The open Dependabot pull
requests (#50–#55) are left for the cycle that brings upstream's next
dependency updates.

## 21. Cycle 2026-11-06, 2 of 10

Pin `1f7ae19fd1643fd350d564bbdbbe5801611d0765` (2026-10-30) →
`14d695f176152367cf44e89e200a04778b353b6d` (2026-11-04): 7 commits, 4 without
merges, upstream's 2026-10-27 to 2026-11-04 work. Branch
`sync/upstream-c2-14d695f1` from `main` `6f985097` (cycle 1 integrated). One
`git merge --no-ff` of the pin; the LiTT adaptation follows in a separate
commit. The branch is integrated with a merge commit, never a squash. The
owner's approval of 2026-11-06 (§20) covers this cycle.

### 21.1 Classification

| Upstream commits | Capability (§16.3 row) | Disposition | What LiTT keeps |
| --- | --- | --- | --- |
| `783e0ef8`, `b5eafa12`, merge `e3f2c8c1` (#716) playbook ids before Postgres | Workflow catalog, add-ons and playbooks | adopt, extended | A malformed `:playbookId` answers 404 and malformed or wrong-type `playbookId`/`documentId` in import and review bodies answer 400, before any query. The LiTT commit applies the same check to the other ids under a playbook: `:shareId` and `:sourceId` answer 404 with their services' not-found messages, and the `documentId` of `POST /:playbookId/sources` answers 400 while the staged upload is still cleared. No other route takes a playbook id |
| `6a52e85e`, merge `14d695f1` (#752) Word add-in node-forge and follow-redirects advisories | Dependencies and supply chain | adopt (already in LiTT) | LiTT's `word-addin/package-lock.json` already resolves node-forge 1.4.2 and follow-redirects 1.16.2 (`c1e839cf`), and `scripts/audit-allowlist.json` had already dropped the node-forge entry; both keep LiTT's side, which also keeps LiTT's braces and msal-node entries |
| `cfb8a2e4`, merge `93303e72` (#774) Sentry Vercel AI tool-error filter | Third-party telemetry | reject (invariant: no third-party telemetry) | The change only filters what `@sentry/node`'s Vercel AI integration sends. LiTT ships no Sentry, so there is nothing to adapt in `backend/src/lib/observability/diagnostics.ts`; `sentry.ts` and `sentry.test.ts` stay deleted |

### 21.2 Conflicts and adaptations

- The merge had 4 conflicting paths: `sentry.ts` and `sentry.test.ts`
  (modify/delete, LiTT's deletion kept), and `scripts/audit-allowlist.json`
  and `word-addin/package-lock.json` (content, LiTT's side kept; it already
  contains #752's result).
- `playbooks.routes.ts` and its integration test merged without conflict.
  The LiTT commit adds `router.param` checks for `shareId` and `sourceId`,
  the body check in `POST /:playbookId/sources`, nine route tests that fail
  without it, and a UUID id for the supplementary-document fixture.
- `rg -iw sentry` over runtime code and `package.json` files: 0.

### 21.3 Owner-visible changes

| What the lawyer sees | Recommendation |
| --- | --- |
| A broken playbook link shows "not found" instead of a server error | Adopt |
| Nothing: the Word add-in's development tools get security fixes LiTT already had | Adopt |
| Upstream would change what it sends to an outside service (Sentry) | Not applied: LiTT sends no data to third parties |

### 21.4 Dependabot

Upstream changes no dependency beyond #752, which LiTT already has. The open
Dependabot pull requests are left for the cycle that brings upstream's next
dependency updates.

## 22. Cycle 2026-11-07, 3 of 10

Pin `27683564a5b72c20d5f2796bf826f3146a8c7bfe` (2026-10-30), a commit on the
branch of upstream #749 and an ancestor of its merge `d0a7ca75`. The cycle
merges `14d695f1..27683564`: 43 commits, none of them merges, 157 files.
Nothing after the pin is integrated.

### 22.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| SQL C1–C7, H2–H6 (`20261030_01`…`_11`) | `43eeb809` `4dd610d3` `6d52372f` `48cb8419` `c9f47a1f` `4a55dd26` `a9a146e9` `498d49ef` `1b4eb570` `02d075a4` `b5b39ab2` `f03918ad` `b97fbb5f` | adopt, except `org_members_departure_items` in `20261030_04` (adapt, 22.2) |
| Picker and directory in SQL (`20261030_20`, `_21`) | `4de4c8d2` `3b981481` | adapt: LiTT private-matter backstop kept in `searchProjectDirectory` |
| Bounded rendering and reuse: tabular, Word add-in, PDF, DOCX comments, documents, chat, citations | `31d19862` `2fb4f0f5` `c28c6a16` `98f01a2b` `e6d30d96` `8b8c09ed` `27ffe38c` `3ca4d321` `b017e5f9` `3038feb5` `01bb3ad4` `e74a9e77` `f3c5a8b0` `2fb278a3` `3c461af5` `62baac62` `3a3a69ae` `b87cdbe2` `277ed6de` `eb22582b` `d7084ed6` `f2ffe4a9` `3b061c62` | adopt; CourtListener case-citation paths in `c28c6a16`/`f2ffe4a9` stay removed |
| Settings search focus | `d4451b1f` | adopt |
| Sentry stack paths | `fe8381fa` | reject (no third-party telemetry); no net change |
| E2E | `4ef9699d` | adopt without the Slack connector LiTT does not have |
| E2E development renderer | `efc0cdcd` `27683564` | reject: LiTT runs only the production renderer (TD-024); no net change |

### 22.2 Functions created or redefined, and LiTT C2

Every function the tranche (re)defines was compared with LiTT's last
definition and upstream's previous one. Only `org_members_departure_items`
had a LiTT change (C2 point 3, `20261023_13`). The list helpers
(`project_list_access`, `review_list_access`, `workflow_list_access`,
`search_project_directory`) collect candidates and still take each verdict
from `project_access_role`, `review_access_role` or `workflow_access_role`,
which carry `project_private_matter_denied`. `org_private_access_role`,
`org_private_document_access` and `list_org_private_content_access` still
require `can_access_org_private_content`, which is false in LiTT.
`find_document_text`, `document_text_access` and `organization_audit_events`
resolve projects through `project_access_role`.

- `20261030_51_litt_departure_private_matter.sql` re-creates
  `org_members_departure_items` with upstream's new text plus the matter
  exclusion. `schema.sql` defines that version once, in its LiTT section;
  upstream's unguarded copy is replaced by a pointer. The older bodies in
  upstream's part of the file and in the `20261023_13` section stay because
  SQL functions defined earlier call it and each LiTT section mirrors its
  shipped migration.
- `searchProjectDirectory` (TS) asks `private_matter_denied_project_ids`
  about the page before hydrating documents and fails closed.

Proof: `backend/src/__tests__/sql/performance.litt-private-matters.sql` (run
by the schema-drift loop with upstream's `performance.*.sql`) checks owner,
admin and an overridden member against all of the functions above, the team
as a positive control, and departure.
`littPrivateMatterLists.postgres.test.ts` shows it fails with upstream's
`20261030_04` alone and with the guard switched off.

### 22.3 Upstream SQL tests under LiTT

Upstream's `performance.*.sql` assume owner/admin openings of private content.
In LiTT `open_org_private_content` refuses, so the openings are recorded
directly and must grant nothing; parity with the per-item verdict is kept.
`performance.actors.sql` expects a recorded actor address, which LiTT does not
store (account erasure, 2026-10-24). `performance.private.sql` no longer
includes `orgs.privateContent.sql`, `orgs.auditPrivateContent.sql` and
`orgs.auditPagination.sql`, which already failed on LiTT main for that
reason and never ran in LiTT CI; it asserts the refusal instead. The PostgreSQL CI job now runs `orgs.privateContent.postgres.test.ts`, whose
`orgs.privateContent.sql` asserts that same refusal on the final schema;
`orgs.auditPrivateContent.sql` and `orgs.auditPagination.sql` were deleted.

### 22.4 Also in this cycle

- Reservation R3 of the cycle-2 review: `POST /playbooks/:playbookId/sources`
  with an id that cannot exist now clears the caller's staged upload.
- `PROJECT_STATUS.md`: production and `main` named separately (R2).

### 22.5 Owner-visible changes

Lists, the document picker, tabular reviews, Word edits and PDF pages respond
faster on large matters. Nothing a lawyer can see or reach changes.

### 22.6 Dependabot

Upstream's `word-addin/package-lock.json` change in this range is taken as merged; the open Dependabot pull requests stay for the dependency cycle (9 of 10).

## 23. Cycle 2026-11-07, 4 of 10

Pin `31539729f4609cdf642a61bb963995668b97cac4` (2026-11-01), a commit on the
branch of upstream #749 and an ancestor of its merge `d0a7ca75`. The cycle
merges `27683564..31539729`: 63 commits, none of them merges, 172 files.
Nothing after the pin is integrated.

### 23.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| SQL S1–S11, L11b (`20261101_01`…`_14`) | `ac1bee81` `5f326a58` `3997118b` `69556057` `d41b5c13` `c18c1ccd` `36509072` `c928c264` `9e6c5532` `aebf48fe` `102c84cc` `20c5a305` | adopt, except `project_access_role` in `3997118b` (S2) and `org_members_departure_items` in `d41b5c13`/`c18c1ccd` (S11, S4b): adapt (23.2) |
| Paged and batched backend reads (projects, chats, tabular rows/cells, playbooks, org resources, folders, exports) | `8badaf64` `afa219bd` `64735dd1` `2009f35b` `79f48103` `ae299826` `a8556f06` `6cc02c01` `1f0cd75b` `a8efd01e` `6471b592` | adopt, except: `6cc02c01` keeps LiTT's private-matter filter in `listOrgResources`; `a8efd01e` keeps the pasante release check and `OMITIDOS.txt` in the documents ZIP export; `afa219bd`'s paged `loadReviewRows` lives in `lib/tabularReadAccess.ts`, where LiTT keeps it |
| Web lists, selection, bulk actions, uploads, history (one Set, one pass, one frame) | `f3e6ba7e` `077be035` `13ad69b1` `272e2376` `c8eaeadf` `15aff5ca` `705cec82` `6f14b184` `d8aba7cc` `1b6e028d` `4b376f12` `68d72570` `164bbc96` `87927d91` `9c358da6` | adopt; `DocTable` keeps LiTT's download wrapper for pasante drafts |
| Chat engine: incremental citation parsing, find/search reuse, folder paths, doc labels | `68cd9f9e` `fc940a67` `58f70465` `b0c53bc8` `51d29f43` `ebe6f907` | adopt without the CourtListener case-citation and `find_in_case` halves, which LiTT removed |
| CourtListener case verification pass | `e2b7e9c4` | reject (LiTT removed CourtListener); no net change |
| DOCX tracked changes, spreadsheet rendering | `b992573d` `6341617c` `f9c57abf` | adopt |
| Job queue | `ff2e4357` `e7ac2ed5` | adopt |
| Sentry throttle map | `84637f74` | reject (no third-party telemetry); no net change |
| Word add-in: device-only chat storage, redline projector, picker, tracked-edit batching | `8a3742c7` `def3ab1f` `b8d9547c` `5f7f474b` `220ebe66` `a5e2b216` `d45eb378` `d31d6b14` `5204c465` `c10b4c75` `31539729` | adopt; no visible text, colours or provider names change (identity v1.0) |
| Word add-in node-forge / follow-redirects | `26975fa6` | adopt; no net change (LiTT already resolved both packages) |

### 23.2 Functions created or redefined, and LiTT C2

Every function the tranche (re)defines was compared with LiTT's last
definition and upstream's previous one
(`artifacts/upstream-sync-c4-20261107/function-comparison.txt` outside the
repository). Two had a LiTT change:

- `project_access_role` (`20261101_03`, S2): upstream compares the member's
  uuid instead of casting the column, and rewrites the function without
  LiTT's first branch, `project_private_matter_denied` (C2, `20261023_10`).
  `20261101_50_litt_project_access_private_matter.sql` re-creates upstream's
  new text with that branch first.
- `org_members_departure_items` (`20261101_06`, S11; `20261101_08`, S4b):
  upstream rewrites it twice without the matter exclusion that
  `20261030_51` restored (C2 point 3, `20261023_13`).
  `20261101_51_litt_departure_private_matter.sql` re-creates upstream's
  final text with `and not exists (select 1 from public.matters mt where
  mt.project_id=item.id)` on the project roots.

`schema.sql` defines each guarded version once, in its LiTT section. Upstream
edits its last copy in place: the in-place `project_access_role` keeps the
previous text behind a pointer, and the departure copy stays a pointer. The
older bodies stay because SQL functions defined earlier call them and each
LiTT section mirrors its shipped migration. The LiTT migrations sort after
every upstream `20261101_*` file.

The other functions route each verdict through a function that already carries
the guard:

- `project_list_access` and `workflow_list_access` (S3) only narrow the
  candidates; each role still comes from `project_access_role` or
  `workflow_access_role`. LiTT grants a matter's team nothing beyond those
  candidates (organization visibility, overrides, grants).
- `get_projects_overview` and `get_tabular_reviews_overview` (S7) count
  columns over `project_list_access` and `review_list_access`.
- `document_text_access` (S2) and `find_document_text` (S10) resolve projects
  through `project_access_role`.
- `org_private_document_access` (S5) and the private branch of
  `organization_audit_events` (S6) require `can_access_org_private_content`,
  which is false in LiTT; the rest of the audit page goes through the
  `*_access_role` functions.
- `workflow_access_role`, `standalone_org_access_role`,
  `cleanup_removed_org_member_overrides` (S4a), `document_referencing_items`
  and `claim_db_jobs` (L11b) never touch a matter's project.
- In TypeScript, every reader that called `private_matter_denied_project_ids`
  on `main` still does; `listOrgResources` applies it to upstream's paged reads.

Proof, all in the schema-drift CI loop:

- `performance.litt-private-matters.sql` checks the organization owner, an
  admin and an overridden member against all of these functions, with the
  team as a positive control and departure.
- `performance.litt-private-matters-controls.sql` loads upstream's
  `20261101_03` and `20261101_08` alone, and the switched-off guard. Each
  must leak the matter, and the LiTT migrations must restore the guard.
- Upstream's new suites (`performance.departure`, `.foreign-keys`, `.jobs`,
  `.membership`, `.overview-counts`) pass as they are.
- `performance.private.sql` runs upstream's S5 suite adapted to C2: the
  openings are written directly, and every verdict is false.

### 23.3 Reservations of the cycle-3 review

- **W1:** `performance.litt-audit-pagination.sql` is LiTT's copy of
  `orgs.auditPagination.sql` and runs in CI. LiTT stores no address on new
  audit rows and sorts by person on the live profile (account erasure,
  2026-10-24). So the page-vs-feed parity orders the feed by
  `audit_actor_email`, and actors are found by their profile e-mail.
  - The task proposed dropping the `user_email desc` parity. Instead it is
    aligned with LiTT's ordering, which keeps the check for both directions:
    the mismatch came from the recorded column being empty, and it could also
    fail for `asc` depending on the random ids.
  - An owner searching a member's private title finds nothing (total 0).
- **W2 (open product question):** a matter whose project has
  `visibility='private'` is reached only by the project's creator. A matter
  teammate who is not the creator gets `project_access_role = null` and does
  not list it, like the organization owner. This is LiTT's behaviour since
  `20261023_10`: stricter than the organization-visible form, not a leak.
  `performance.litt-private-matters.sql` pins it. Whether a matter's team
  should reach a private-visibility project is for the owner to decide;
  nothing changes until then.
  *Resolved by the owner on 2026-11-07 (§29.6, question 1):* the active team
  now reaches it with its matter roles (`20261107_70`), and the same file
  pins the new rule.
- **W3:** the negative controls run in CI
  (`performance.litt-private-matters-controls.sql`).
  `littPrivateMatterLists.postgres.test.ts` keeps the full-file swaps for
  local runs, updated to this cycle's migrations.

### 23.4 Owner-visible changes

Large matters, reviews, document lists, bulk actions, exports and the Word
add-in respond faster. Lists no longer stop at 1000 rows. Nothing a lawyer can
see or reach changes.

### 23.5 Dependabot

No Dependabot pull request is covered by this range: upstream's only
dependency change (`26975fa6`) was already in LiTT. The open ones stay for the
dependency cycle (9 of 10).

## 24. Cycle 2026-11-07, 5 of 10

Pin `d0a7ca7550bdaa3f21284b730c3139951ac89576` (2026-11-03), the merge of
upstream #749 and the last tranche of that pull request. The range
`31539729..d0a7ca75` has 72 commits, 4 of them merges, and 127 files. Seven of
them (`6a52e85e` `783e0ef8` `93303e72` `b5eafa12` `cfb8a2e4` `e3f2c8c1`
`14d695f1`) were already in `main` through cycle 2 (§21), so the merge brings
65 commits, one of them the #749 merge. Nothing after the pin is integrated.

### 24.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| SQL M-S2…M-S9, M-B6 (`20261101_15`…`_24`) and their suites | `bc0edec1` `d305d060` `18132c24` `fcaf75ab` `02de2ca5` `9754a2d2` `fa310552` `b7f8eb0d` `2e3ea04d` `e22e4f43` `493ac400` `e5d1298a` | adopt, except `ownerless_org_item_ids` in `18132c24` (M-S4), `org_members_departure_items` in `02de2ca5` (M-S5) and `organization_audit_events_page` in `9754a2d2` (M-S6): adapt (24.2). The projects, workflows and private-catalogue suites are adapted to LiTT's closed catalogue (24.2) |
| Word add-in: tracked edits, bulk decisions, device chats, picker cache | `5009f893` `25bab771` `ce27d2aa` `78f918a9` `b37acc2a` `c279b875` `851f57a9` `313c4aaa` `812bb656` `be445f62` `15025a79` `7eb72a57` `ad5c89e8` | adopt; the newer-database message of `c279b875` names LiTT (identity v1.0); the Sentry e2e half of `851f57a9` stays deleted |
| Tabular reviews: row sync, generation, reconcile, folder rows, row sources | `215516d0` `31b14465` `eccc9cce` `a3945be4` `e9e0c1a7` `af754e2b` `b34c4e4e` | adopt; the `loadReviewRows` halves of `af754e2b` and `5e84e1c1` are ported into `lib/tabularReadAccess.ts`, where LiTT keeps it |
| Batched and keyset reads: db helper, exports, memory, organizations, sharing, Word chat, library, playbooks, storage, documents | `0efe45e9` `02dfc357` `6509fab4` `a06261d0` `6df74ffa` `a26c443a` `75a6a435` `172ec4e2` `a8ed1c34` `5e84e1c1` `cb2f8038` `23e343b4` `c24da0e8` `fb1670f5` `b4c8069a` `ad392d43` `410484b5` `2bf0880a` `e0e8d73d` `893c0967` `c1b856c8` `cffa3b51` `542a7bdb` `bfb47bfc` `e4a188f2` | adopt; the export keeps the pasante release check and `OMITIDOS.txt`; the per-container export check (`6509fab4`) still takes every project verdict from `checkProjectAccess`, which applies C2 |
| Chat engine: one `read_workflow` verdict per turn | `ee6472f9` | adopt |
| Job pool tests, citation cache argument | `85838120` | adapt: LiTT's job-pool logging tests run through `createDbJobPool`, without upstream's Sentry assertions; the CourtListener half is rejected, no net change |
| Web: PDF viewer, document status polling | `62958411` `1eabc48a` `45e5f98a` `42b57273` | adopt; `mikeApi.ts` keeps LiTT's `errorReporting` type |
| Deployment notes (upgrade order, rollback) | `dbc3c927` | adopt |
| Merge of #749 | `d0a7ca75` | adopt |

Files with no net change against `main`: `verifyCitations.ts` and its test,
`playbooks.routes.ts` and its integration test (already in `main` through
cycle 2). Absent from both trees: `observability/sentry.ts`, its test and
`word-addin/e2e/error-reporting.spec.ts`.

### 24.2 Functions created or redefined, and LiTT C2

Comparing the last definition of every function in `schema.sql`, `main` to the
head, gives 210 signatures. 204 are identical, 5 changed and 1 is new
(`artifacts/upstream-sync-c5-20261107/function-comparison.txt`, outside the
repository). Three needed a LiTT migration:

- `org_members_departure_items` (`20261101_18`, M-S5): upstream finds the
  possible roots by departing user first. Its text lacks the matter exclusion
  (C2 point 3, `20261023_13`). It also sorts before
  `20261101_51_litt_departure_private_matter`, so a database that had run
  `_51` would lose the guard. `20261107_50_litt_departure_root_candidates_private_matter.sql`
  sorts after both. It re-creates upstream's new text with
  `and not exists (select 1 from public.matters mt where mt.project_id=item.id)`
  on the project roots, and that line is the whole difference.
- `ownerless_org_item_ids` (`20261101_17`, M-S4): upstream inlines
  `project_is_ownerless` as anti-joins with upstream's conditions. LiTT's
  `project_is_ownerless` also excludes matter projects, so upstream's list
  would let an organization owner take over a former member's matter project.
  `20261107_51_litt_ownerless_items_private_matter.sql` adds that condition.
- `organization_audit_events_page` (`20261101_19`, M-S6): upstream resolves
  the person filter among the organization's actors. Its text starts from
  upstream's page, which sorts by the address copied into each row. LiTT
  stopped copying addresses (`20261024_51_litt_account_erasure`) and sorts by
  the live profile. `20261107_52_litt_audit_username_filter_order.sql` keeps
  LiTT's order and takes upstream's filter. This is not C2, but without it
  upgraded databases would lose LiTT's order.

Each migration's body is byte-identical to the last definition in
`schema.sql`, in its LiTT section. The in-place upstream copies point to it.
On a database at `main`, the schema-drift replica applies upstream's
`20261101_15`…`_24` and then LiTT's three files, with no drift against a
fresh install.

The other three need no migration:

- `list_org_private_content` (M-S9) refuses unless
  `can_access_org_private_content`, which is false in LiTT.
- `backfill_document_text` (M-S2) and the new `wipe_memory_files` (M-B6) grant
  nobody access.

None of the range redefines `project_access_role`, `review_list_access`,
`document_text_access` or `can_access_org_private_content`.

Proof, in the schema-drift CI loop:

- `performance.litt-private-matters.sql` gains the ownerless case: a former
  member's matter project is not listed, and a plain private project in the
  same state is. The departure assertions now run on M-S5.
- `performance.litt-private-matters-controls.sql`, controls 4 and 5: upstream's
  `20261101_18` and `20261101_17` alone must leak the matter, and
  `20261107_50` / `20261107_51` must restore the guard.
- `performance.litt-audit-pagination.sql` covers the person filter and the
  live-profile order.
- Upstream's `performance.projects.sql` and `performance.workflows.sql` record
  the admin's opening directly, because `open_org_private_content` refuses in
  LiTT.
- `performance.private-catalogue.sql` first asserts that the owner is refused.
  It then checks upstream's per-kind paging with the permission switched on,
  inside its rolled-back transaction only.
- `littPrivateMatterLists.postgres.test.ts` (opt-in) runs the same swaps over
  the full assertion file.

In TypeScript, every reader that called `private_matter_denied_project_ids`
on `main` still does, and the release check and `OMITIDOS.txt` remain in the
documents ZIP export. Every tabular read that returns rows to a person (grid,
review chat, generation, export) still goes through `filterReadableReviewRows`.

### 24.3 Departure of a matter project's creator (cycle-4 review reservation)

The departure trigger (`cleanup_removed_org_member_overrides`, branch
`if org_is_team`) clears `user_id` on every project the leaver created,
matter projects included, and the matter exclusion keeps those projects out
of the departure items: they are not archived, not handed to the successor
and not "ownerless". That upstream function is unchanged.

The owner decided the rest on 2026-11-07 (§29.6, questions 1 and 2).
`20261107_70_litt_matter_succession.sql` adds a second departure trigger,
`org_members_matter_succession`, which runs after upstream's (triggers fire
in name order). It revokes the leaver's matter memberships and, on each
private matter left without an active owner, promotes the teammate with the
highest role. With no teammate left, it makes the departure's successor the
owner. The team reaches the project through overrides kept in step with
`matter_memberships`. The owner extended the rule on 2026-11-08 to the
private project of a public matter: `20261108_10_litt_public_matter_project_succession.sql`
adds a trigger that runs before upstream's (it must still see the creator)
and gives that project, as an owner override, to the matter teammate with the
highest role (same tie-break as above), or to the departure's successor when
no teammate is left. The matter itself does not change, and organization
owners and admins do not inherit by being one.
Each such project is an insert-only audit event,
`matter.private_project_succeeded`, with ids only (organization, matter,
project, leaver, heir). `20261108_20_litt_public_matter_project_succession_audit.sql`
adds it, and reports the count in the exit log apart
(`org_departure_events` `member.projects_succeeded`), because `member.departed`
counts only the items handed to the departure's successor and so read
`transferred: 0`. `performance.litt-matter-departure-paths.sql` (CI) pins that
the succession trigger fires before upstream's cleanup trigger, and the
`remove_org_member`, account-deletion and tie-break paths.
`performance.litt-matter-departure.sql` (CI) fixes who reaches the matters
afterwards:

| Who | Private matter, team of four, private project (A) | Private matter, organization-visible project (B) | Private matter, only its creator (C) | Public matter, private project of its creator (D) |
|---|---|---|---|---|
| Earliest editor (highest role) | becomes owner | becomes owner | — | stays editor of the matter; the private project passes to them as owner |
| Other editor / viewer | keep editor / viewer | — | — | — |
| Successor chosen in the departure | no | no | becomes owner | no, unless the matter has no teammate left: then the private project passes to them |
| Organization owner | no | no | no | no |
| Organization admin | no | no | no | no |
| Former creator | no | no | no | no |

Before these changes, matter A was out of everyone's reach after the
departure, and the private project of a public matter (D) was nobody's. Both
contradicted the owner's 2026-10-24 rule that work inside a firm's matters
stays with the firm. Organization-visible projects of public matters, and
private projects created by someone else, do not change.

### 24.4 Owner-visible changes

Lists, reviews, exports, the audit search and the Word add-in respond faster
in large firms, with no change to what anyone can see. The Word add-in now
explains when a newer version updated the device's chats. The audit page
still sorts people by their current profile.

### 24.5 Dependabot

No Dependabot pull request is covered by this range. The open ones stay for
the dependency cycle (9 of 10).

## 25. Cycle 2026-11-07, 6 of 10

Pin `74aad3019efa903a8fb89ec9c07617b2ab61126a` (2026-11-04), the merge of
upstream #786. The range `d0a7ca75..74aad301` has 8 commits, one of them the
merge, and 10 files (+390/−23). Nothing after the pin is integrated.

### 25.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| Worker: PDF header check before anything is written (`%PDF-` anywhere in the first 1 KiB, as ISO 32000 Annex H and pdf.js allow; when the search misses, `countPdfPages` decides), terminal file code `invalid_pdf_file`, not reported as a fault | `ceedace6` `52d2f41e` `d7f9afae` | adopt |
| Web: a refused file is named with the reason, classified as the user's to fix, left out of Retry (`uploadOutcomeNeedsRetry`) in the documents table and workflow assets; a single refused file shown verbatim as a validation failure | `51c821d8` `cd546b8f` `8e4e9772` `35929c0e` | adopt |
| Merge of #786 | `74aad301` | adopt |

The only merge conflict is the comment of the missing-LibreOffice test in
`uploads.processing.test.ts`: LiTT keeps its comment without upstream's Sentry
issue id, and takes upstream's new byte stream for that test.

One LiTT commit adapts upstream's seven "accepts a PDF preceded by …" cases:
LiTT's `processCreatedDocument` reads the document's organization before the
update (pasante seal), so their fake database queues that empty read first,
as the other create tests in the file do. No product code changes.

### 25.2 LiTT checks

- **Error classification.** `invalid_pdf_file` is a per-file outcome code read
  from the upload file row, like `document_deleted` and `document_changed`; it
  is not a response `code`, so it does not belong in `CODE_KINDS` and the
  drift test is unchanged. The refusal reaches the user through
  `describeError`/`notifyError`: a single file through `UploadBatchError`
  with `userVisible`, `kind: "validation"` and `retryable: false`, which
  LiTT's classifier honours; a batch through `notifyPartialFailure` with no
  fault to report (`USER_SIDE_UPLOAD_CODES`). The copy names the file and
  says it is not a valid PDF; it does not name the product.
- **Telemetry.** The worker skips `reportError` for the refusal; in LiTT that
  is the local redacting logger. No Sentry, desktop or CourtListener path is
  added.
- **Training and copies.** The check runs in `processUploadFile` before every
  purpose, so it only adds a refusal. It does not touch the pasante seal of
  new documents and versions (the `pasante seal` tests in the same file still
  pass), the training lock of layer 1b or the `org_id` rule for copies.
  `processUploadFile` is the only ingress that writes uploaded bytes.
- **Word add-in.** It shares `uploadSessionClient.ts`; its typecheck passes
  with the new optional fields of `UploadBatchError`.

### 25.3 Owner-visible changes

A file named `.pdf` that is not a PDF (a renamed text file, a ZIP, an empty or
truncated file) is refused when it is uploaded. LiTT names the file, says it
is not a valid PDF and does not offer Retry for it. A real PDF with a few
bytes before its header is still accepted.

### 25.4 Dependabot

No Dependabot pull request is covered by this range. The open ones stay for
the dependency cycle (9 of 10).

## 26. Cycle 2026-11-07, 7 of 10

Pin `fa37b86d4add8e24286f54ef6a83b0a715a6ed96` (2026-11-04), the merge of
upstream #702. The range `74aad301..fa37b86d` has 9 commits, one of them the
merge, and 104 files (+2342/−1735). Nothing after the pin is integrated.

### 26.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| Service boundaries: cross-domain account, purge and export workflows move to `backend/src/application/` (`accounts/`, `exports/`, `jobs/`, `organizations/`); provider credentials to `lib/providerCredentials/` behind one facade; playbook types and schemas to `playbooks.types.ts` and `playbooks.schemas.ts`; project export and lifecycle to `projects.export.ts` and `projects.lifecycle.ts`; `lib/serviceData.ts` limited to the legacy throw helper | `877f4598` `1f764484` | adapt |
| Export reads paged by key and batched with the shared query helpers | `a66ef7ac` | adapt |
| Tests moved beside their owners; architecture and dependency-cycle gates | `c9e487ed` `1bc85db1` `c01d7ac6` `38ec9bb9` `2a87c9a4` | adapt |
| Merge of #702 | `fa37b86d` | adapt |

The merge stops on 18 content conflicts and 2 modify/delete conflicts. The
modify/delete pair is `user.courtlistener.ts` and its test: CourtListener stays
removed, so both are deleted again. Every content conflict is a file LiTT had
changed that #702 moves or splits; the rule is to carry LiTT's logic to the new
location, not to keep the old one.

### 26.2 Where LiTT's logic now lives

| LiTT logic | Before | Now |
|---|---|---|
| Account erasure (owner decision 2026-10-24): queued job, receipt with the 30-day backup note, confirmed-email matching, audit and AI evidence kept as "Deleted user" | `modules/user/user.accountJobs.ts`, `user.account.ts` | `application/jobs/accountDelete.ts`, `application/accounts/deleteAccount.ts` |
| A private matter's project is deleted only if the leaving person may still delete it | `modules/user/user.dataCleanup.ts`, `user.account.ts` | `application/accounts/dataCleanup.ts`, `application/accounts/clearAccountData.ts` |
| Training data erased with the account | SQL: `prepare_account_org_departures` and the departure path in `schema.sql`, called when the erasure is requested | unchanged; the range changes no SQL |
| Data export with the holder's training data | `modules/user/user.dataExport.ts` | `application/exports/buildJsonExport.ts`, now through the keyset helpers; `training_mentors` and `training_pupils` have no `id`, so they page on `org_id`, unique for one person |
| Readable review cells and transcripts in the export | `modules/user/user.dataExport.ts` | `application/exports/buildJsonExport.ts` |
| Documents ZIP: pasante release check and `OMITIDOS.txt`; C4 authorization stamp | `modules/user/user.exportJobs.ts` | `application/exports/buildExport.ts`; the queue adapter is `application/jobs/exportBuild.ts` |
| C4 stamp when an export is requested; LiTT file names | `modules/user/user.export.ts`, `user.dataExport.ts` | `application/exports/requestExport.ts`, `buildJsonExport.ts`, `modules/projects/projects.export.ts` |
| Governed BYOK: `opencode-zen`, no CourtListener, organization key scope with `allow_personal_{ai,web_search,scan}_keys` (one switch per capability, migration `20261113_40`), no silent fallback | `modules/user/user.apiKeyStore.ts` | `lib/providerCredentials/store.ts` and `types.ts`; `user.chatRoute.ts` reads it through `lib/providerCredentials/index` |
| Pinned playbook route and C4 stamp on import and review work | `modules/playbooks/playbooks.operations.ts` | `playbooks.operations.ts` and `playbooks.types.ts` |
| No organization or organization-data deletion route (405) | `modules/orgs/orgs.routes.ts` | unchanged; the upstream purge workflow in `application/organizations/purgeContent.ts` is not reachable from any route |

LiTT's own tests move with their owners and none is deleted:
`user.dataExport.training`, `user.exportEpoch` and `user.exportFilename` to
`application/exports/__tests__/`, `user.exportJobs.trainingLock` to
`application/jobs/__tests__/`, and `user.operatorEndpoint` to
`lib/providerCredentials/`. The playbook suites mock the credential facade as
well as the user facade, keeping the real module for everything else.

### 26.3 LiTT checks

- **Architecture.** `architecture.test.ts` passes with upstream's new rules
  (application workflows are HTTP-agnostic, only the credential facade is
  imported from outside it). `dependencyCycles.test.ts` lists the
  applications to scan; LiTT has no desktop app, so the list is backend, web
  and Word, and the documentation says the same.
- **Telemetry.** The moved files keep LiTT's local reporter
  (`lib/observability/report`); none imports `observability/sentry`.
- **CourtListener.** No runtime path names it; `courtlistenerExclusion.test.ts`
  still passes.
- **SQL.** The range changes no migration or `schema.sql`.

### 26.4 Owner-visible changes

None. The reorganization changes where the code lives, not what a lawyer sees.
The export of a large account is read in pages, so it does not stop early on a
capped database response.

### 26.5 Dependabot

No Dependabot pull request is covered by this range.

## 27. Cycle 2026-11-07, 8 of 10

Pin `05d9aebcd30e6d9aef4d7190dfa0833475dd2500` (2026-11-04), the merge of
upstream #703. The range `fa37b86d..05d9aebc` has 7 commits, one of them the
merge, and 448 files (+1309/−1054). Nothing after the pin is integrated:
`e0e76ff2` (#798, shared abort-error imports) belongs to cycle 9. The local
build does not need it: the three files it touches do not import
`isAbortError` in LiTT.

### 27.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| `frontend/src/shared` moves to `packages/ui` (`@mike/ui`, React primitives) and `packages/client` (`@mike/client`, framework-free client behavior), each behind one barrel; consumers import by name; aliases, tsconfigs, webpack, Next, Vitest and both Dockerfiles follow | `a1c87117` `d03c4713` | adapt |
| React aliasing, linear-time regexes, build and diagnostic wiring after the rebase | `f9a79d69` `ac841cad` `6b8f4e85` | adapt |
| Executable import boundary (architecture rule 5) | `821c0131` | adapt |
| Merge of #703 | `05d9aebc` | adapt |

The merge stops on 32 content conflicts, 14 modify/delete and 8 rename/delete
conflicts and 15 file-location conflicts. Every modify/delete and
rename/delete is a file LiTT had retired (the Sentry SDK and its event
hygiene, `releaseName`, `desktop/`, `docs/sentry-data-audit.md`,
`docs/observability.md`, the `sentryTunnel`, `operationReporting`,
`releaseVersion` and `diagnosticVocabulary` tests): the deletion is kept. The
file-location conflicts are LiTT's own files under `frontend/src/shared`; they
follow the directory rename into the packages. The content conflicts are
import lists and build configuration.

### 27.2 Where LiTT's code now lives

The full table, one row per LiTT file, is in the cycle's evidence
(`mapa-traslado.md`). By area:

| LiTT code | Before | Now |
|---|---|---|
| Identity v1.0: wordmark and pixel monogram, brand and theme tokens | `frontend/src/shared/ui/LittBrandUI.tsx`, `ThemeTokensUI.css`, `DesignTokensUI.css` | `packages/ui/src/LittBrandUI.tsx`, exported from `@mike/ui`; `packages/ui/styles/` |
| AGPL-3.0 §13 source link (TD-016) | `frontend/src/shared/lib/sourceCommit.mjs` and `.d.mts`, `ui/SourceCodeLinkUI.tsx` | `packages/client/src/sourceCommit.mjs`, exported from `@mike/client`; `packages/ui/src/SourceCodeLinkUI.tsx`, exported from `@mike/ui`. `next.config.ts` imports `resolveSourceCommit` from `@mike/client`; `word-addin/webpack.config.js` loads the file by path |
| Training 1a/1b: attempt field, coach notes, the "pending approval" hold that hides downloads, per-turn notes | `frontend/src/shared/ui/Training*UI.tsx`, `hooks/useTrainingTurnNotes.ts` | `packages/ui/src/`, exported from `@mike/ui`; `@mike/ui` declares `@mike/contracts` as a type-only peer for `TrainingTurnNote` |
| `CODE_KINDS` with LiTT's `training_*` codes and its drift test | `frontend/src/shared/lib/userError.ts` | `packages/client/src/userError.ts`; `codeTable.drift.test.ts` reads it from `@mike/client` |
| LiTT model catalog, toggle and excerpt changes | `frontend/src/shared/lib/modelCatalog.ts`, `ui/ModelToggleUI.tsx`, … | the same file names under `packages/client/src` and `packages/ui/src`, with LiTT's lines intact |
| Word add-in: `@source` entries for LiTT's shared files; provider «LiTT» in the manifest | 40 per-file `@source` entries and per-file `@mike/*` aliases | one `@source "../../../packages/ui/src"` and the `@mike/ui` / `@mike/client` aliases; the manifest is unchanged |
| Frontend image: two-stage standalone build | runtime copied `/app/.next/standalone` | the build runs in `/app/frontend` with the trace root at `/app`; the runtime copies the nested standalone tree and starts `frontend/server.js` |

No LiTT test is deleted: the tests of moved files move with them and run in
the frontend's Vitest, which now includes `packages/*/src`.

### 27.3 LiTT checks

- **Telemetry.** The `@mike/client` barrel exports no Sentry module; no
  runtime file, `package.json`, Dockerfile or build config names Sentry.
- **Identity.** No blue is added and no visible text says «Mike»; the internal
  names (`@mike/ui`, `@mike/client`, `MikeIcon`) stay, as AGENTS.md requires.
- **Images.** The frontend and add-in images build locally from the repository
  root; the frontend image answers `/login` and embeds the build's `GIT_SHA`,
  and the add-in bundle embeds it too.
- **Architecture.** Upstream's rule 5 passes with LiTT's files in the
  packages.
- **SQL.** The range changes no migration or `schema.sql`.

### 27.4 Owner-visible changes

None. The move changes where shared code lives, not what a lawyer sees.

### 27.5 Dependabot

No Dependabot pull request is covered by this range.

## 28. Cycle 2026-11-07, 9 of 10

Pin `b91d1bdf4b7cdcbbe28def2aef4630bde1729a49` (2026-11-05), the merge of
upstream #798. The range `05d9aebc..b91d1bdf` has 50 commits, 10 of them
first-parent merges, and 51 files (+2038/−1475). Nothing after the pin is
integrated. No migration or `schema.sql` change is in the range.

### 28.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| #788 Dependabot: priority-2 production and priority-3 development groups for the root, backend, frontend and Word add-in, `@types/node`, `@types/office-js` kept at 1.0.615, `docker/login-action` | `01cbfe50` `8746f450` `a81b8658` `3cdaf46f` `4b05510b` `e4898270` `70a4d61f` `f8566eff` `63ea9614` `d36fca69` `4fbfed25` `3ae8da8a` `ee32e735` `2a87c3c8` `3866badc` `3f40d305` `9330d596` `9fc032a3` | adopt, without the `@sentry/*` packages; `docker/login-action` lives only in `publish-images.yml`, which LiTT deleted (no net change) |
| #797 startup hardening: placeholder, whitespace-only and short secrets refused at boot; 15 s model-catalog timeouts; least-privilege `permissions` in the remaining workflows; the local e2e stack fills throwaway secrets; deployment notes on rotation | `39bdb938` `0d6c93ef` `a582b462` `6e5855e9` `33afc161` `135dadd2` `425427b8` `772a10ae` `4b3fbe56` `88539c64` `25bd887d` | adopt, except the `stack-script.yml` half of `33afc161`/`772a10ae` (the workflow stays deleted, ledger §16) |
| #797 missing `user_profiles.mfa_on_login` column | `461f9338` `c4a032e4` | adapt: LiTT keeps the fail-closed lookup (generic 500); upstream's once-per-process report names the missing column; the test asserts the refusal |
| #715 README anchor | `29390435` `877d1b77` | adopt: LiTT's `CONTRIBUTING.md` has the `Mike Workflows` heading, so the anchor was broken; the rest of the README is LiTT's |
| #750 release publication follow-up | `132b7edc` `71d81f04` | reject (Sentry and image publication); every file stays deleted or LiTT's, so no net change |
| #699 weekly cleanup: shared `isAbortError`, unused playbook class | `df03c043` `5af2d20f` `38ba1abe` | adopt |
| #755 delegate calls without a title | `36e4e623` `2127826c` `8061e967` | adopt: only the title defaults to `Subagent`; route resolution, the pinned model and the fail-closed route are unchanged |
| #725 audit canary isolation | `851989a5` `12ff4976` | adopt |
| #757 stop notices outside hidden citation blocks | `6bf54c22` `94cdbed5` `70786b18` | adopt |
| #704 spreadsheet cells kept when a side-panel tab reopens | `c0b1ab06` `7a48d9f1` | adopt |
| #798 shared abort-error imports | `e0e76ff2` `b91d1bdf` | adopt |

The merge stops on 10 content conflicts and 6 modify/delete conflicts. Every
modify/delete is a file LiTT retired (`publish-images.yml` and its
`releaseVersion` test, `sentry.test.ts`, `docs/observability.md`, the
`/monitoring` route test, `stack-script.yml`): the deletion is kept. The
content conflicts are the three `package.json` files and their lockfiles
(upstream's versions without Sentry; the lockfiles are upstream's, pruned with
`npm install --package-lock-only`, adding no package), `.env.example` and
`errorReporting.ts` (LiTT's Sentry-free versions), `e2e.yml` (upstream's
`permissions` with LiTT's concurrency note) and `auth.ts` (below).

Without net change against `main` (byte-identical): `.env.example`,
`frontend/src/app/lib/errorReporting.ts` (upstream changed only Sentry
comments) and the six retired files above.

### 28.2 LiTT checks

- **Secrets at boot.** `validateRuntimeConfiguration` refuses
  `DOWNLOAD_SIGNING_SECRET=replace-with-a-random-32-byte-hex-string` and
  `USER_API_KEYS_ENCRYPTION_SECRET=your-long-random-secret` (the
  `backend/.env.example` values), and any set value of either variable that is
  shorter than 32 characters after trimming, whitespace-only values included.
  Unset values still pass and fail on first use. `deploy/prod/compose.yaml`
  requires both variables and `deploy/prod/README.md` generates them with
  `openssl rand -hex 32`; `compose.staging.yml` requires its own values; the
  README and `docs/local-development.md` already told local users to generate
  both. `scripts/e2e-local-stack.sh` fills CI's throwaway values;
  `scripts/local-secrets.test.sh` passes locally and does not run in CI, as
  `stack-script.yml` stays deleted.
- **Login MFA.** An unreadable `mfa_on_login` (the missing column included)
  is not "MFA is off": the request keeps getting the generic 500, and the
  missing column is named once per process as `auth.login_mfa_column_missing`.
- **Subagents.** #755 changes only the title; the named-route resolution and
  its fail-closed refusal are untouched (TD-044, TD-045 unchanged).
- **Telemetry.** No `@sentry/*` package, runtime import, env variable or
  workflow is added; `132b7edc` has no net change.
- **Identity.** No blue is added and no visible text says «Mike».
- **Audit allowlist.** The range does not touch `scripts/audit-allowlist.json`;
  the braces exception (`GHSA-vfj7-8cjw-p6xm`) stays while braces has no
  patched release.

### 28.3 Owner-visible changes

- A delegated task without a title shows «Subagent» instead of failing.
- A cut-off answer shows its warning even inside a citation block.
- A spreadsheet reopened in the side panel keeps its cells.
- An operator whose `.env` still holds a template secret sees the backend
  refuse to start, with the variable named.

### 28.4 Dependabot

The range covers LiTT's open Dependabot pull requests #50–#55: each version
they raise is at or above theirs in this cycle's `package.json` files. They are
closed with a comment pointing at this cycle.

## 29. Cycle 2026-11-07, 10 of 10

Pin `366fa4e92e5734c31910df848d293899d98ebc50` (2026-11-06), the merge of
upstream #777 and `upstream/main` when the cycle was cut. The range
`b91d1bdf..366fa4e9` has 66 commits, 7 of them first-parent merges, and 66
files (+3270/−311). No migration or `schema.sql` change is in the range. With
this cycle **LiTT is up to date with upstream at `366fa4e9`**: the ten cycles
of the 2026-11-06 intake are complete.

### 29.1 Classification

| Group | Commits | Disposition |
|---|---|---|
| #793 one failure, one report: a GoTrue outage answers API routes with 503 `upstream_unavailable` instead of a sign-out; only an unreachable GoTrue (no answer, 502/503/504) counts as an outage; a missing column (42703) and an ambiguous RPC (PGRST203) are schema drift; schema drift is reported once per process per route or operation, with an hourly reminder; clients do not report a 5xx the server already reported; the web app keeps the session during an outage | `0a322840` `bfe3d344` `a65566a6` `671f9288` `3e4ab0b0` `08bdc1d9` `ebbc30a9` `7a081bb9` `aa8b8364` `a2f4323c` `f1e8dffa` `163973cf` `a85eded5` `382c5084` `b32cb058` `6e1a2ac1` `4f75f743` `d1b97b65` | adapt: every report goes through the local seam `lib/observability/report.ts` (sanitized `[report]` lines, allowlisted tags only); the web and Word `errorReporting.ts` stay LiTT's no-op seams; login MFA stays fail-closed (29.2) |
| #779 session refresh without fan-out: one refresh per page-load burst shared only by callers already waiting, no cookie written after the response, a refused cookie session is 401, `retry-after: 5` on every `upstream_unavailable`, a single retry of an unreachable session check | `eb31091a` `9bc94787` `b9f0ead8` `a6f37810` `156d0fde` `4496d584` `7ef04aa1` `0cdd0b3b` `698917d8` `e15cd4fc` `4140befb` `9af2b163` `5e8fb458` `c839605a` `dde8fde1` `763f28ec` `cddcb4dc` `6443b718` `c342e823` `22ea9f61` | adopt the session and 503 behaviour; adapt the reporting comments and tests to the local seam |
| #782 Sentry off in development builds (`buildMode.ts`, `SENTRY_SOURCE_RUN_IS_INSTALL`, DSN resolution, README and `.env` examples) | `8dc204d3` `1dc4e2b7` `576c70a7` `161dc3ba` `60908a6a` `45c135b9` `ecc20a1b` `1a6fb62c` `784cd578` `80a73278` `890247e4` `b6513142` `d281a677` `3513f36b` | reject: no third-party telemetry. `buildMode.ts` is used only by the Sentry client, so it is not added; every other file has no net change |
| #799 parser children in Electron's Node mode | `9b77c4f0` `12a94a19` | reject the desktop half (LiTT has no desktop app): `isolated.ts` has no net change. The test that an ambient `ELECTRON_RUN_AS_NODE` is not forwarded to the parser is kept: the parser environment is an allowlist |
| #800 document search starts in a new chat (e2e) | `cd8dd53c` `75f4838c` | adopt |
| #801 packaged desktop extraction smoke | `9d400b58` `26900f82` `ecafe693` | reject: `desktop/` stays deleted, no net change |
| #777 typed `find_documents` failure: a database error is a typed `chat.document_search_failed` report, at warning level for a timeout or an unreachable database; the local log line keeps the category and the allowlisted `failure_code` | `3bfb16a8` `d8cdcf82` `db0e35b9` `b261dc34` `627428cf` `5d7f6397` `366fa4e9` | adopt, reporting through the local seam |

The merge stops on 19 content conflicts and 8 modify/delete conflicts (27
paths). Every modify/delete is a file LiTT retired (`sentry.ts`,
`sentry.test.ts`, `packages/client/src/sentryEvent.ts`,
`docs/observability.md`, `desktop/README.md`, `desktop/e2e/local.e2e.mjs`,
the Word `error-reporting.spec.ts` and `operationReporting.test.tsx`): the
deletion is kept.

Without net change against `main` (byte-identical): `README.md`,
`backend/.env.example`, `frontend/.env.local.example`,
`word-addin/.env.example`, `backend/src/lib/extraction/isolated.ts`, the web
and Word `errorReporting.ts`, `errorReporting.test.ts`,
`frontend/src/wordAddin/errorReporting.test.tsx`, `mikeApi.test.ts`, and the
retired files above.

### 29.2 LiTT checks

- **Login MFA.** An unreadable `mfa_on_login` is still a refusal, never "MFA
  is off". A missing column (42703) is now schema drift: the request answers
  503 `schema_out_of_date`, and the gate writes one error-level
  `schema_out_of_date` report under `operation: auth.login_mfa` per process
  (the consequence reads "authenticated requests are refused until the
  migration runs"); `sendInternalError` adds no second report for it. Any
  other lookup failure is still the generic 500.
- **Session.** A GoTrue outage keeps the user signed in: API routes answer 503
  `upstream_unavailable` with `retry-after: 5`, no session cookie is cleared,
  and the web app retries. A GoTrue 500 stays a reported 500.
- **Error messages.** Web and Word show the fixed sentences of
  `packages/client/src/reportedUpstream.ts` through `describeError` /
  `notifyError`; the backend copy (`reportedUpstreamCodes.ts`) is kept equal
  by `reportedUpstreamParity.test.ts`. `upstream_unavailable` was already in
  `CODE_KINDS`; no new client-acted code is added.
- **Document search (#777, #800).** Only the reporting of a failed
  `find_documents` changes. `find_document_text`, `document_text_access` and
  the private-matter guard (C2) are untouched; the range has no SQL.
- **Telemetry.** No `@sentry/*` package, runtime import, environment variable,
  file or workflow is added; the runtime word count of «sentry» stays 0.
- **Identity.** No blue is added and no visible text says «Mike».

### 29.3 Owner-visible changes

- When the sign-in service is briefly down, LiTT keeps the lawyer signed in,
  says «The server is temporarily unreachable. Please try again shortly.» and
  retries, instead of sending them back to the login page.
- An install whose database is missing an update shows «The server's database
  needs an update…» on the affected screen, and the operator log names the
  missing object once, with the commands to run.

### 29.4 Dependabot

No Dependabot pull request is covered by this range.

### 29.5 The ten cycles of the 2026-11-06 intake

| Cycle | Pin | LiTT PR | Decision |
|---|---|---|---|
| 1 (§20) | `1f7ae19f` | #61 | chat list adapted with the private-matter guard; named upload failures, onboarding model step and settings search adopted; Sentry tunnel rejected |
| 2 (§21) | `14d695f1` | #62 | playbook ids checked before Postgres, extended to share and source ids; Word advisories adopted; Sentry filter rejected (no net change) |
| 3 (§22) | `27683564` | #63 | #749 30-Oct SQL performance adopted; departure items adapted with the matter exclusion |
| 4 (§23) | `31539729` | #64 | #749 1-Nov SQL adopted; `project_access_role` and departure items adapted with LiTT migrations `20261101_50`/`_51` |
| 5 (§24) | `d0a7ca75` | #65 | #749 3-Nov SQL adopted; ownerless items, departure roots and the audit page adapted; private catalogue kept closed |
| 6 (§25) | `74aad301` | #66 | #786 PDF upload validation adopted |
| 7 (§26) | `fa37b86d` | #67 | #702 service boundaries adopted; LiTT account erasure, exports, BYOK and playbook rules moved to the new files |
| 8 (§27) | `05d9aebc` | #68 | #703 shared packages adopted; LiTT brand, AGPL link and training UI moved to `@mike/ui` / `@mike/client` |
| 9 (§28) | `b91d1bdf` | #70 | #788 dependencies and #797 startup hardening adopted without Sentry; login MFA kept fail-closed |
| 10 (§29) | `366fa4e9` | #72 | #793/#779 stable session and one report per failure adapted to the local seam; #782, #801 and the desktop half of #799 rejected |

### 29.6 Open product questions recorded during the cycles

Questions 1 and 2 were resolved by the owner on 2026-11-07 and implemented in
`20261107_70_litt_matter_succession.sql`. Question 3 is still open; its rule
stays as it is until the owner decides, and a test pins today's behaviour.

1. **Private project inside a matter (W2, cycle-3 review, recorded in §23.3).
   Resolved by the owner on 2026-11-07.** The whole active team of a private
   matter reaches its project, each member with their matter role
   (`matter_owner` → owner, `editor` → editor, `viewer` → viewer), whatever the
   project's own visibility. Nobody outside the team reaches it: an
   organization owner or admin is not on the team just by holding that role.
   Public matters are unchanged.
2. **Matter left unreachable when its creator leaves (cycle 5, §24.3).
   Resolved by the owner on 2026-11-07.** The matter stays with its team. When
   the leaver was the last active `matter_owner` of a private matter, the
   active teammate with the highest role becomes `matter_owner` (editor before
   viewer; the earliest member on a tie). With no teammate left, the successor
   chosen for the departure becomes `matter_owner`. An organization owner or
   admin can list the matters left without an owner (no titles) and name any
   current member of the firm, themselves included, as the owner of one of
   them. A matter with an active owner is refused (`matter_has_owner`, enforced
   by `assign_matter_owner`): naming never displaces or demotes an owner, so
   it cannot take a private matter from its team. Every succession and
   appointment is audited without the matter's title.
3. **Private catalogue without a matter exclusion (cycle 5, §24.2).**
   `list_org_private_content` is safe today only because
   `can_access_org_private_content` is false in LiTT. If the private catalogue
   is ever opened, it must first exclude matter content.

## 30. LiTT changes inside upstream hot zones

Files upstream edits often. A LiTT change here must be re-applied by hand when
an upstream cycle rewrites the same lines; the test named in each row fails if
it is lost.

Section 30 has a row for a change when it was made in a file upstream edits often. The changes of
2026-11-20 to 2026-11-28 in the files the next intake conflicts on are listed by file in
[`upstream-overlap-20261130.md`](upstream-overlap-20261130.md), with the test that fails if each is lost.
A resolver reads both.

| LiTT change | Files | What to keep on conflict | Test |
|---|---|---|---|
| Interface language per user (i18n I18N-0B, 2026-11-07): `user_profiles.ui_locale` (`en-US`, `es-MX` or null = automatic), migration `20261107_80_litt_user_ui_locale.sql` | `modules/user/user.profile.validation.ts` (`uiLocale` in `PATCH /user/profile`), `user.profile.serialization.ts` (`uiLocale` in the profile), `user.profile.storage.ts` (`ui_locale` in the newest select plus its own retry tier), `user.profile.operations.ts` (copy to GoTrue `user_metadata.locale`), `modules/auth/auth.service.ts` (`locale` in sign-up, sent as `data.locale`), `lib/uiLocale.ts`, `UiLocale` in `packages/contracts` | The `uiLocale` field and its validation, `ui_locale` at the end of `PROFILE_SELECT_NEWEST` with the `PROFILE_SELECT_NO_UI_LOCALE` tier, and the metadata copy after the profile update. If the copy to GoTrue fails, the profile keeps the saved value, the request still succeeds and a warning is logged; the emails use the previous metadata value until the next successful save. | `user.routes.test.ts` (`PATCH /user/profile uiLocale`); `auth.test.ts` (sign-up language); `buildJsonExport.access.test.ts` (profile export) |
| A citation is stored under the document it cites however the model named it (2026-11-26) | `modules/chat/engine/citations.ts` (`createCitation`) | The cited id goes through `resolveDocLabel` (label, filename, document id) before the lookup, and a document of the turn that is not indexed is stored under its label. The raw `doc_id` is kept. | `modules/chat/engine/__tests__/citations.test.ts` ("a citation names the document it cites however the model named it"); `__tests__/integration/chatTurn.golden.routes.test.ts` ("a citation by filename is stored under the document it cites") |
| Stored document text is read in bounded slices and searched in bounded pieces (2026-11-26), migration `20261126_70_litt_document_text_bounded_reads.sql` | `backend/schema.sql` (`read_document_text` now returns at most 500,000 characters plus `text_length`; new `document_text_slice`; `find_document_text` scans each text in 64 KiB pieces with an overlap, under a 3 s budget, and reports `coverage.search_incomplete`), `lib/documentTextSlices.ts` (the one assembler), `modules/documents/documents.textSearch.ts` (`readStoredDocumentText` window options; at most 2 searches per person and 6 in total), `lib/documentTextCache.ts` (text through `document_text_slice`, not the version embed), `modules/mcp/mcp.tools.documents.ts` and `mcp.tools.playbooks.ts` (ask for the window they return), `modules/mcp/mcp.toolkit.ts` (`windowOf` over part of a text) | Keep the slice bound in both SQL functions equal to `TEXT_SLICE_CHARS`; keep the piecewise scan and the clock check between pieces; keep `search_incomplete` in `coverage`; keep `collate "default"` on the converted pieces (without it the search lowers only ASCII); keep the offset and length of `read_document_text` and `document_text_slice` without defaults; keep the scan-reading state read through `document_ocr_state` (count of pages read, not their text; `documents.ocr.state.ts` `loadScanState`); keep the text of a scan reading read only through `document_ocr_pages` (whole elements, at most 500,000 bytes and 1,000 per answer; the last element to return is found by adding sizes only, then the answer is built once, and `plan_cache_mode=force_generic_plan` stays on the function: a call holds the stored value once plus its answer) and its one assembler `loadScanRow` in `documents.ocr.state.ts`; keep the access/eligibility part of `find_document_text` as it was, apart from the folder filter of `20261224_04_litt_search_folder_filter.sql`; keep its two last arguments (`p_folder_ids`, `p_exclude_folder_ids`), and if an upstream file creates the ten-argument signature again, drop it (two signatures make the call ambiguous). If upstream restores the 4-argument `read_document_text`, drop it again (two overloads make the call ambiguous) | `backend/src/modules/documents/__tests__/documents.textSearch.sql` (new block), `documents.textSearch.test.ts`, `lib/__tests__/documentTextCache.test.ts`, `__tests__/architecture.test.ts` (rule 11) |
| A new upload session is refused when the firm's or the personal space is full (storage quota part 1, 2026-11-26): `upload_sessions.quota_org_id` / `quota_user_id`, `storage_space_usage(...)`, and `create_upload_session` with five more arguments (the space, its limits and the margin for new versions of existing documents) and the check under a per-space lock, migration `20261126_80_litt_storage_quota.sql` | `backend/schema.sql`, `backend/migrations/20261126_80_litt_storage_quota.sql`, `modules/uploads/uploads.open.ts` and `uploads.sessions.ts` (`resolveUploadSpace`, `quotaRpcArgs`, the `storage_quota_exceeded` 413), `lib/storageQuota.ts`, `lib/runtimeConfig.ts` (`storageQuotaConfiguration`) | The two columns and the index on `upload_sessions`, `storage_space_usage`, and in `create_upload_session` the five `target_quota_*` arguments with their defaults, the block that bounds what one uploader holds promised (`uploads_in_progress_limit`) and takes `pg_advisory_xact_lock('storage-space:' ...)`, compares `used + declared > limit` (plus the margin when the purpose is a version of an existing document) and raises `storage_quota_exceeded`, and the two columns written by the insert; also the refusal (`invalid_storage_quota_limits`) of a missing limit or margin, and the refusal (`invalid_upload_manifest`) of a file id or resource id that already names a stored document version. The old seven-argument signature must not stay as a second overload (the grants name the twelve-argument one). | `modules/uploads/__tests__/uploads.storageQuota.sql` and `uploads.storageQuota.concurrency.mjs` (real PostgreSQL); `__tests__/integration/uploadSessions.routes.test.ts` ("refuses to open a session when the space is full") |
| Upload claims skip accounts at their running cap before the candidate limit (2026-11-26), migration `20261126_90_litt_upload_claim_fairness.sql` | `backend/schema.sql` (`claim_upload_processing_job`: `capped_user_ids` and `user_id <> all(capped_user_ids)` ahead of the limit) | The capped accounts excluded before `limit 32`. | `backend/src/__tests__/sql/performance.litt-upload-claim-fairness.sql` (run with the other `performance.*.sql` files in the schema-drift workflow) |
| Connectors ask the person before they write, by default (2026-11-26): `require_write_approval` defaults to true on the three connector tables, and the migration `20261126_95_litt_connectors_ask_before_writing.sql` switches it on for connectors already linked (once: it only acts while the default is still false) | `backend/schema.sql` (the three `require_write_approval` columns and the end of the `schema_migrations` list), `backend/migrations/20261126_95_litt_connectors_ask_before_writing.sql` | `default true` on `user_mcp_connectors`, `user_google_drive_tokens` and `user_google_workspace_tokens`, and the ledger line for the migration; keep the migration's check that the default is still false before it updates rows. | `backend/scripts/test-connectors-ask-before-writing.sql` (run with `psql -f` on a disposable database that has `schema.sql`) |
| Providers are asked not to keep or train on requests (2026-11-26, upstream #889): `store: false` for OpenAI, Azure OpenAI and xAI, `provider.data_collection: "deny"` for OpenRouter, off with `LLM_PROVIDER_DATA_RETENTION=allow`. The Vercel AI Gateway option of upstream is not taken. | `lib/llm/providers.ts` (`NO_RETENTION_OPTIONS`, `noRetentionOptions`, `createProviderAdapter` now wraps `buildProviderAdapter`), `lib/llm/aiSdk.ts` (`requestProviderOptions`, `mergeProviderOptions`, one-shot completions), `lib/runtimeConfig.ts` (`providerDataRetentionAllowed` and its boot check) | `createProviderAdapter` keeps its signature and only adds the options after the adapter is built: no route, model or key logic moves. In `aiSdk.ts` the provider options are merged per namespace and the adapter's options reach both `streamText` and `generateText`. | `lib/llm/providers.dataRetention.test.ts`; `lib/__tests__/runtimeConfig.test.ts` ("LLM_PROVIDER_DATA_RETENTION") |
| A provider's stream error that is a plain object keeps only its status and code as the wrapper's cause (2026-11-26) | `lib/llm/providerErrors.ts` (`plainObjectCause`, applied once at the end of `toProviderStreamError`, so every branch of it) | The cause of the wrapper is never the provider's own object: only `status` and `code`, read through `diagnosticErrorTags`, survive; when the object holds an API-call error (as `cause` or `lastError`), that error is the cause instead, so the failure is classified as for the bare API-call error. Errors and strings pass through unchanged. A stream error that is a plain object with a 401/400/403 status is still classified as a rejected key. | `lib/log.test.ts` ("never writes the fields of a provider's stream error that is a plain object") and `lib/llm/providerErrors.test.ts` ("keeps no request or reply of a provider's stream error object") |
| A provider error that crossed a worker thread is recognised and logged by its class and allowlisted tags only (2026-11-26) | `lib/log.ts` (`COPIED_SDK_CLASS`, `copiedSdkClass`, `redactedProviderError`), `lib/observability/diagnostics.ts` (`diagnosticErrorTags` takes the failure class as an optional argument) | A copy that lost its registry marker is still printed as `AI provider error <class>` with its tags and stack frames, never its message, request, reply, headers or URL; the class is read from the start of the stack, letters only and bounded, and no error gets a computed `name`. Other errors print as before. | `lib/log.thread.test.ts`, `lib/log.test.ts`, `__tests__/diagnosticVocabulary.test.ts` |
| Anonymous password-reset and sign-up requests are capped per target address and kind of request, and for the instance, over any 60 minutes (2026-11-26), `AUTH_ANONYMOUS_MAIL_HOURLY_CAP` | `backend/src/modules/auth/auth.routes.ts` (`admitAnonymousMail`, one call in each of the `/signup` and `/password-reset` handlers; `setOrdinaryCacheHeaders`), `lib/anonymousMailCap.ts`, `lib/inviteEmail.ts` (only `INVITE_COOLDOWN_MS` is exported), `backend/.env.example`, `docs/deployment.md` | One decision per request, after the origin check and the body validation and before anything is looked up, from the route, the mode and the address typed only; in invitation-only mode a repeat for the same address within 10 minutes is neither counted nor carried on; the answer given without the request. `app.ts` has no cap middleware and `lib/inviteEmail.ts` is `main`'s apart from the export. | `backend/src/__tests__/integration/authMailCap.routes.test.ts`; `lib/anonymousMailCap.test.ts` |
| Workflows become skills (2026-12-15, §43): `20261215_01_litt_skills_guards.sql` re-creates nine functions after upstream's `20261210_02`; the audit block of that migration is removed; stored AI-evidence vocabulary stays `workflow` | `backend/migrations/20261210_02_rename_workflows_to_skills.sql`, `20261215_01_litt_skills_guards.sql`, `backend/schema.sql`, `modules/skills/skills.routes.ts`, `lib/skillCatalogSource.ts`, `lib/recovery/**`, `firmKeyJobs.ts` | Upstream's migration file stays as in LiTT (no `audit_events` update); a function it recreates gets its LiTT guard again in a migration after it; receipts and `firm_key_job_reservations.kind` keep `workflow` | `performance.skills-guards.sql` (CI loop), `skillsGuards.postgres.test.ts`, `migrationLedger.test.ts`, `membershipStepUp.test.ts`, `skillCatalogSource.test.ts` |
| In invitation-only mode a password-recovery mail is requested only for an administrator, an address with a current invitation, or a confirmed account that is not an unfinished invitation (2026-11-27) | `backend/src/lib/platformAccess.ts` (`mayRecoverPassword`, the one decision), `backend/src/lib/identityLookup.ts` (`findIdentity`, moved out of `lib/inviteEmail.ts`, which imports it), `backend/src/modules/auth/auth.routes.ts` (`POST /password-reset`: in that mode the `204` goes out first, then the decision and the request), `docs/deployment.md` | The request count is unchanged and taken first for every request; outside invitation-only mode the handler is as before. LiTT-only code: `platformAccess.ts`, `inviteEmail.ts` and the cap are not in upstream; the route is shared with upstream's `POST /password-reset`. | `backend/src/__tests__/integration/passwordReset.invitationOnly.routes.test.ts`; `lib/platformAccess.recovery.test.ts` |
| The processes that read uploads for text extraction, convert them with LibreOffice and read linked Drive files run as their own unprivileged user (2026-11-26); so do tracked-change decisions, the assistant's document edits and their publication (the `docxEdit` op) and a playbook's import (§55) | `backend/Dockerfile` (two users, `ENTRYPOINT` `litt-entrypoint`, `EXTRACTION_READER_USER`), `backend/docker-entrypoint.sh` (names the missing capabilities), `backend/src/index.ts` and `worker.ts` (leftover reader scratch removed at start), `backend/src/lib/extraction/isolated.ts` (`extractionCommand` puts `setpriv` after `prlimit` through `launchChild`; the reader's scratch directory is made and removed as that user), `extraction/process.ts` and `extraction/lifeline.ts` (the process of another user is ended by closing a pipe), `extraction/reaper.ts` (a small helper with the reader as its effective user only that kills the reader's process group; a job settles at its deadline without waiting for the reader), `extraction/readerUser.ts` (`reapGroup`, `removeReaderScratch`, the per-user process limit), `extraction/limits.ts` and `extraction/readerUser.ts` (`launchChild`, the one launcher), `lib/convert.ts` and `lib/convertChild.ts` (the conversion of uploads runs in a helper as the reader; `convertOfficeFileHere` is the former body), `lib/integrations/googleDriveExtract.ts` and `googleDriveExtractChild.ts` (the Drive child as the reader, given the open file), `lib/runtimeConfig.ts` (a startup warning; production refuses to start without the switch or when the switched process reports user or group 0, the process's own user or group, a supplementary group or an unreadable answer (`readerIdentity`, asked once per start); `readerUserProductionProblem` is the one check and `worker.ts` calls it through `assertReaderUserForProduction`), `lib/convert.ts` (a conversion whose returned PDF cannot be fully written fails as `conversion_failed` and leaves no file), `backend/Dockerfile` (`/home/litt-api` mode 0700), `deploy/prod/compose.yaml` (`backend`: init, dropped capabilities, no-new-privileges, `pids_limit`) | `launchChild` around every `spawn`/`fork`/`execFile`; `setpriv` after `prlimit` in the argument list; the helper split in `convert.ts` (`convertOfficeFile` chooses, `convertOfficeFileHere` is the upstream body); the switch checked at startup; the two capabilities and nothing else in compose. | `backend/src/__tests__/childProcessGuard.test.ts`, `backend/src/lib/extraction/__tests__/readerUser.test.ts`, `readerReaper.test.ts`, `isolated.test.ts` ("with a reader user", "that does not cooperate"), `backend/src/__tests__/dockerEntrypoint.test.ts`, `backend/src/lib/__tests__/convertAsReader.test.ts`, `convertWriteFailure.test.ts`, `backend/src/lib/integrations/__tests__/googleDriveExtractReader.test.ts`, `backend/src/lib/__tests__/runtimeConfig.test.ts`, `backend/src/__tests__/workerEntrypoint.test.ts` |
| Vector images of a Word file are shown from an inert source (2026-11-27): in the Word viewer and editor the object URL of the application's origin that the library puts on the `<img>` of a vector image is replaced, after one read of its bytes, by a `data:` URL with the same bytes; an object URL stays only on a declared raster image type. The document's bytes are not touched | **Shared with upstream:** `frontend/src/app/components/shared/views/EigenpalDocxRenderer.tsx` (one import and one hook call on the renderer's host element); LiTT's own: `frontend/src/app/components/shared/views/useInertVectorImages.ts` | The logic lives in LiTT's own hook file; the upstream file only calls it. If upstream rewrites the renderer, keep upstream's component and put the call `useInertVectorImages(host)` back on the element that contains the pages. If the library gains a supported option for image sources, prefer it and retire the hook | `frontend/src/app/components/shared/views/useInertVectorImages.test.tsx`, `frontend/src/app/components/shared/views/EigenpalDocxRenderer.test.tsx` (the renderer mounts the hook) |
| A table generation that is already running asks, for each row, whether the person it works for can open every source document of the row now (2026-11-27): before the row's text is loaded and again before each result is saved or streamed, with the shared access code, answer kept for at most 5 s; a row that fails is left out (its cells go back to pending) and the run goes on. Someone watching the run's live cells is asked again, at most every 5 s, and their stream ends when they can no longer open its documents. No migration. | **Shared with upstream:** `modules/tabular/tabular.extractRow.ts`, `tabular.extraction.ts`, `tabular.generateStream.ts`, `tabular.cells.ts`, `tabular.generation.ts`, `tabular.routes.ts`, `lib/streamRuns.ts`, and their tests (`tabular.extractRow.test.ts`, `tabular.generateStream.test.ts`, `tabular.idleProgress.test.ts`, `tabular.generation.authorization.test.ts`, `workers/__tests__/extractionWorker.test.ts`, `__tests__/integration/tabular.routes.test.ts`). LiTT-only: `lib/tabularReadAccess.ts` (`createRowReadCheck`). | `extractRowColumns` takes a required `mayReadRow` built by `createRowReadCheck`, and asks it before the text load and before each save; `streamTabularGenerateSync` takes `userEmail`, `streamTabularRunView` and `streamTabularGenerateAsync` the watcher, and the queued job takes the account's address from `currentConfirmedEmail`; `attachStreamRunSse` has an optional fourth argument, the question to ask again (`createWatcherGate`, `ACCESS_RECHECK_MS`), which the tabular routes pass; `regenerateTabularCell` asks the same question on the request. On conflict keep the required argument, the two asks in `extractRowColumns`, the `unreadable` result handled by both callers (cells back to `pending`), and the optional argument of the attach (an attach without it behaves as before). | `modules/tabular/__tests__/tabular.rowAccess.test.ts`, `tabular.rowAccess.architecture.test.ts`, `tabular.cells.rowAccess.test.ts`, `tabular.watchers.test.ts`, `workers/__tests__/extractionWorker.rowAccess.test.ts`, and "when a reader's access to the run's documents is withdrawn" in `__tests__/integration/tabular.routes.test.ts` |
| Conversation reads and downloads do not return the id of the connection a conversation or a message came from (2026-11-28); the origin and the app's name stay | **Shared with upstream:** `backend/src/modules/chat/chat.access.ts` (`getAccessibleChat`), `backend/src/modules/chat/chat.routes.ts` (`GET /chat/:chatId`), `backend/src/modules/chat/chat.messages.ts` (`getChatMessages`), `backend/src/modules/projects/projects.chats.ts` (`listProjectChats`); LiTT's own: `backend/src/lib/connectionId.ts`, `backend/src/lib/tabularReadAccess.ts`, `backend/src/application/exports/buildJsonExport.ts` | One call to `withoutConnectionId` where the rows leave each of those functions; the route no longer removes the field itself. If upstream rewrites one of these reads, keep upstream's logic and put the call back on the rows it returns | `backend/src/lib/__tests__/connectionId.test.ts`, `backend/src/__tests__/integration/mcp.tools.chat.routes.test.ts` (the id appears in none of the conversation routes' replies), `backend/src/__tests__/integration/projects.routes.test.ts` |
| Text from outside is trimmed and scanned at a cost proportional to its length (2026-11-27): the names a remote connector gives its tools are cut to `TOOL_NAME_PART_INPUT_MAX_CHARS` before they are cleaned, trailing and leading separators are removed with `trimChars`, the identity service's "already registered" message is read in one pass, and the lines of a streamed table reply are assembled from pieces, a line over `MODEL_TEXT_MAX_CHARS` being dropped up to its newline | **Shared with upstream:** `backend/src/lib/mcp/client.ts` (`sanitizeToolPart`, `base64Url`), `backend/src/lib/mcp/oauth.ts` (`fetchAuthorizationServerMetadata`), `backend/src/lib/mcp/types.ts` (`canonicalHostname`), `backend/src/modules/user/user.routes.ts` (`frontendUrl`), `backend/src/modules/tabular/tabular.extract.ts` (`onContentDelta`); LiTT's own: `backend/src/lib/inviteEmail.ts` | One call to `trimChars` (from `lib/modelJsonFence.ts`) at each of those places instead of an expression anchored at an end of the text; the cut in `sanitizeToolPart` comes before the replacements; the table reader keeps the unfinished line as pieces and joins it once. If upstream rewrites one of these lines, keep upstream's logic and put the trim back: the shape test fails on the old expressions | `backend/src/__tests__/regexShapes.test.ts` (the list holds no pending entry), `backend/src/lib/mcp/__tests__/outsideText.test.ts`, `backend/src/modules/tabular/__tests__/tabular.extract.lines.test.ts`, `backend/src/lib/inviteEmail.test.ts` |
| Text inside a nonce fence cannot carry the nonce or a reserved fence tag in any written form (2026-11-28): other letter case, invisible characters, Unicode compatibility forms and whitespace after `<` or `</` are read as the token; only the matched token is replaced and ordinary text is returned as it is | **Shared with upstream:** `backend/src/modules/chat/engine/contextBuilders.ts` (`neutralizeFenceTokens`); LiTT's own: `backend/src/lib/promptFence.ts` (`neutralizeFence`), `backend/src/modules/playbooks/playbooks.draft.ts` (`fenced`) | `neutralizeFenceTokens` is one call to `neutralizeFence` with its list of reserved tags. If upstream changes the function or adds a fence tag, keep the call and add the tag to the list: the three users share the one implementation. A text that can be long is fenced with `spotlightAsync` / `spotlightWorkflowAsync` (added next to `spotlight`; same string, the process is held for at most a slice of the text, `neutralizeFenceAsync`): in the tool handlers under `backend/src/modules/chat/engine/tools/` the call sites of `spotlight`, `spotlightWorkflow` and the helper of the delegate results (`untrusted`, `childMessages`, `delegationResultText`, now `async`) use the asynchronous forms; if upstream adds a call there, use the asynchronous form (the architecture test lists the exceptions). The slice of the asynchronous form must be a positive whole number (`RangeError` otherwise). In `enrichWithPriorEvents` the local `untrustedRef` cuts each replayed reference to `MAX_REFERENCE_CHARS` and marks the cut: if upstream adds a reference there, pass it through `untrustedRef`. The cut is one function, `boundedReference`, next to `spotlightFilename` (which keeps its name and signature and now shortens a long name in both forms) and used for the workflow and playbook titles of `buildMessages`: if upstream rewrites `buildMessages` or adds a caller of `spotlightFilename`, keep the call of `boundedReference` on every title, filename and folder path that is fenced synchronously. `spotlight`, `spotlightWorkflow`, `spotlightAppMessage` and the synchronous `fenced` refuse a text over one slice (`RangeError`; `requireSynchronousFenceText` in `neutralizeFenceTokens`): a text that can be longer takes the asynchronous form. Other files shared with upstream that carry a small change: `backend/src/modules/chat/engine/requestValidation.ts` (a picked title is shortened to `MAX_REFERENCE_CHARS` like any reference, never refused), `backend/src/modules/projects/projects.folders.ts` (a folder name takes at most 200 characters), `backend/src/modules/chat/engine/tools/toolDispatcher.ts` (`replicate_document` keeps the stored name within 200 characters, cutting the requested base name and keeping the source's extension) | `backend/src/lib/promptFence.test.ts`, `backend/src/modules/chat/engine/__tests__/fenceAnyForm.test.ts`, `backend/src/modules/playbooks/__tests__/draftFence.test.ts`, `backend/src/__tests__/regexShapes.test.ts` (one run-time pattern fewer), `backend/src/__tests__/architecture.test.ts` (no synchronous fence builder in the tool handlers), `backend/src/modules/chat/engine/__tests__/replayedReferenceCut.test.ts`, `backend/src/__tests__/memoryWriters.test.ts`, `backend/src/__tests__/promptFenceUse.test.ts` (line fences carry a fresh random code), `backend/src/modules/chat/engine/__tests__/boundedReference.test.ts` |
| The two memory fences use the same neutralization (2026-11-28): the persisted memory document and the memory curator's three evidence blocks cannot be opened or closed from inside their text in any written form (letter case, invisible characters, Unicode compatibility forms, whitespace after `<` or `</`, the id in fullwidth digits); a text without a token gives the same prompt as before, byte for byte, and the memory document's content-derived nonce is still computed from the original content | **Shared with upstream:** `backend/src/lib/memory/prompt.ts` (`fenceMemory`), `backend/src/modules/memory/memory.curator.ts` (`fenced`); upstream still fences both with an exact split/join of its own closing tag, and has no `lib/promptFence.ts` | Each of the two functions is one call to `neutralizeFence` (the memory document with `["memory-document"]`, the curator with the list of its three labels, `EVIDENCE_LABELS`) in place of the split/join; the wrapper lines and the id are unchanged. If upstream rewrites either function, keep upstream's wrapper and put the call back: the tests fail on an exact-match copy | `backend/src/lib/memory/__tests__/promptFence.test.ts`, `backend/src/modules/memory/__tests__/memory.curator.fence.test.ts`, `backend/src/__tests__/promptFenceUse.test.ts` (no private copy of the neutralization) |
| The migration runner's check that a filename exists (`baseline`, `mark`) reads the whole listing before it answers (2026-11-28); upstream's runner has the same line today | **Shared with upstream:** `backend/scripts/migrate.sh` (`check_file_arg`), `docker/db-init/adopt-ledger.sh` (the `memory_files` check), `scripts/stack.sh` (`is_mike_compose_file`) | The line is `list_files \| grep -Fx -- "$1" >/dev/null \|\| die ...`, not `grep -Fqx`: a reader that stops at the first match makes the listing's writer fail under `pipefail`, and a listed name is then reported as absent. `adopt-ledger.sh` and `stack.sh` use the same `grep PATTERN >/dev/null` form for the same reason. `adopt-ledger.sh` also decides on its fail-closed list of migrations with a `case` over the captured list, not a pipeline (upstream has `printf '%s\n' "$fail_closed" \| grep -Fqx "$name"` there). If upstream rewrites the function or the script, keep upstream's and keep the check from stopping its input early; if upstream's `printf \| grep -Fqx` comes back, keep the `case` | `backend/src/__tests__/migrationLedger.test.ts` ("finds a listed file every time, however large the listing is"), `backend/src/__tests__/scriptsDecideOnWholeListing.test.ts`, `backend/src/__tests__/adoptLedgerFailClosedSigpipe.test.ts` |
| A name or title written by a person stays on its own line of a prompt (2026-11-30): the name of a playbook's supplementary document in the review prompt, and a column's title, a document's name and the tags in the tabular column-prompt message, go through `promptLine` (line breaks and control characters become spaces; cut to the stored maximum: 255 for both document names; the column title and each tag at 8,000 code points, and the first 200 tags read, because nothing stores a maximum for them; the tool result of a supplementary document starts with the same cleaned name); an ordinary value gives the same text as before | **Shared with upstream:** `backend/src/modules/playbooks/playbooks.operations.ts` (`supplementaryDocumentList`, `readSourceForReview`), `backend/src/modules/tabular/tabular.prompt.ts` (`draftColumnPrompt`); LiTT's own: `backend/src/lib/promptLine.ts`, `backend/src/modules/requests/requests.triage.shared.ts` | The `promptLine(...)` call on each of those values, with its finite maximum, and the `slice` of the tags before they are mapped; the rest of both prompts as upstream has it. Upstream changed `draftColumnPrompt` next to these lines (a `workspace` argument): keep both | `backend/src/lib/__tests__/promptLine.test.ts`, `backend/src/modules/playbooks/__tests__/playbookSources.test.ts` ("keeps a document's name on its own line of the list"), `backend/src/modules/tabular/__tests__/tabular.prompt.draft.test.ts` ("keeps the column title, the document name and each tag on their own line") |
| References and names are cut on whole characters (2026-12-01, #405): `boundedReference` counts code points (8,000) and gives the same value when a shortened one is shortened again; the stored memory text is cut at its written maximum (16 KiB, a whole character, a visible mark) when it is read for the prompt and never throws; `replicate_document` stores a requested name within 200 code points, keeping its beginning and, when there is room, its extension, and treats a requested name with nothing before its extension as no name; a folder name maximum is counted in code points on create and rename, and a document rename is cut on a code point at 200 | **Shared with upstream:** `backend/src/modules/chat/engine/contextBuilders.ts` (`boundedReference`), `backend/src/lib/memory/prompt.ts` (`boundedMemory`, called in `fenceMemory`), `backend/src/modules/chat/engine/tools/toolDispatcher.ts` (`replicatedFilename`, `requestedFilename`), `backend/src/modules/projects/projects.folders.ts` (`tooLongFolderName`), `backend/src/modules/documents/documents.rename.ts` (the cut in `normalizeDocumentFilename`) | The body of `boundedReference`, `boundedMemory` and its one call, `replicatedFilename` and its one call, `tooLongFolderName` and its two calls, and the one cut line of the rename | `backend/src/modules/chat/engine/__tests__/boundedReference.test.ts`, `replayedReferenceCut.test.ts`, `backend/src/lib/memory/__tests__/prompt.test.ts`, `backend/src/modules/chat/engine/__tests__/replicateRenditionQueue.test.ts` (describe "replicate_document never stores an empty name"), `backend/src/modules/projects/__tests__/folderServices.test.ts`, `backend/src/modules/documents/__tests__/documents.rename.test.ts` |
| A document copy has one path, inside the object store; names written by a person have a maximum where they are written; the column-prompt route bounds its input before it walks it (2026-12-01, #406): `copyDocumentVersionFiles` always copies inside the store (the download transport and the `transport` and `sourceBytes` arguments are gone); `POST /tabular-review/prompt` reads the first 200 tags and cuts the title and the document name to twice their maximum before trimming; a workflow title (create, update; the trimmed value that was measured is the one stored) and a library folder name (create, rename) are refused over 200 code points; a table chat title is cut to 400 units before it is trimmed; the forms carry `maxLength={200}` | **Shared with upstream:** `backend/src/modules/documents/documents.copyFiles.ts` and its callers `documents.versions.ts`, `backend/src/modules/projects/projects.documents.ts`, `backend/src/modules/workflows/workflows.assets.ts` (the `transport` line is gone), `backend/src/modules/tabular/tabular.routes.ts` and `tabular.prompt.ts` (two constants exported), `tabular.chats.ts` (`.slice(0, 400)`), `backend/src/modules/workflows/workflows.crud.ts`, `backend/src/modules/library/library.service.ts`, `frontend/src/app/components/workflows/NewWorkflowModal.tsx`, `frontend/src/app/components/documents/DocTable.tsx`, `frontend/src/app/components/projects/ProjectExplorer.tsx`; LiTT's own: `backend/src/lib/nameLimit.ts` | The single `copyFile` path (if upstream passes `transport` or `sourceBytes`, drop them), the slices and imports in the route, the `exceedsCodePoints` calls with the trimmed value stored, the `.slice(0, 400)` and the `maxLength` attributes | `backend/src/modules/documents/__tests__/documents.copyFiles.test.ts`, `backend/src/modules/tabular/__tests__/tabular.prompt.routes.test.ts`, `backend/src/__tests__/integration/namesMaximum.routes.test.ts`, `backend/src/modules/workflows/__tests__/workflows.visibility.test.ts` (describe "workflow title on create and update"), `backend/src/modules/tabular/__tests__/tabular.chats.service.test.ts` |
| Every server writer that adds document bytes asks the storage limit first, and one read of a document is bounded (2026-12-01, #407): generated documents, assistant edits, accepting or rejecting a tracked edit, the Markdown save, derived documents (convert, compare, split, note), review publication and the approved review report export call `requireStorageRoom` before the first write, with the margin that saving existing work gets (a rewrite in place asks only for what it adds); a refusal carries `storage_quota_exceeded` and the upload sentence (413 on routes, the tool result for the assistant, a failed review with the same sentence); when a held version makes the save a new version, the second ask removes the uploaded object whatever the failure; `read_document` returns at most `OCR_READING_MAX_BYTES` characters and says how many were not read; a playbook run's failure message knows `StorageQuotaExceededError` | **Shared with upstream:** `backend/src/modules/chat/engine/tools/documentOps.ts` (`persistGeneratedFile`, `boundedReadText`), `backend/src/modules/documents/documents.trackedEdits.ts`, `documents.edits.ts`, `documents.reviewPublication.ts`, `documents.routes.ts` (`sendDocumentFailure`, the `code` of the edit-resolution answer), `backend/src/modules/playbooks/playbooks.operations.ts` (`runFailureMessage`, `isPlaybookRefusal`); LiTT's own: `backend/src/lib/storageQuota.ts`, `documents.convert.ts`, `documents.markdown.ts`, `backend/src/__tests__/storedBytesAsk.test.ts` | The one `try { await requireStorageRoom(...) } catch` block before each first write, the `deleteFileBestEffort` line before the `instanceof` test in `documents.edits.ts` and `documents.trackedEdits.ts`, the `code` field, `sendDocumentFailure`, the four calls of `boundedReadText` in `readDocumentContent`, and the two `StorageQuotaExceededError` lines in `playbooks.operations.ts` | `backend/src/__tests__/storedBytesAsk.test.ts`; `backend/src/modules/chat/engine/tools/__tests__/documentOps.generatedRendition.test.ts`, `documentOps.textReuse.test.ts`; `backend/src/modules/documents/__tests__/documents.edits.test.ts`, `documents.reviewPublication.test.ts`; `backend/src/modules/playbooks/__tests__/playbooks.test.ts` ("run failure messages") |
| CI runs the deployment script tests, and images and tools are pinned (2026-12-01, #408): `ci.yml` has a job `deploy-scripts` that runs the three `deploy/prod/*.test.sh` on every pull request and on pushes to `main`; the base image of the three Dockerfiles is `node:22-slim` by tag and digest; `e2e.yml` installs `lightningcss` at the version of the frontend lockfile; `dependabot.yml` has one `docker` entry for the three image directories with Node major versions ignored; `docs/connectors.md` says only the model receives the explanation of a refused action | **Shared with upstream:** `.github/workflows/ci.yml`, `.github/workflows/e2e.yml`, `.github/dependabot.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `word-addin/Dockerfile`, `docs/connectors.md`, `docs/test-depth.md` (k6 version); LiTT's own: `deploy/prod/*`, `.github/workflows/loadtest.yml` | Our job (upstream has no `deploy/prod`); the digest in each `FROM` line: take upstream's other changes in those files and pin the `FROM` lines again | The scripts themselves (`deploy/prod/litt-deploy.test.sh`, `litt-backup.test.sh`, `auth-edge.test.sh`); an image build for the Dockerfiles |
| Activating a document version names the version the save started from; a job claim reads in proportion to what it claims (2026-12-01, #409), migrations `20261130_01_litt_activation_checks_base.sql` and `20261130_02_litt_db_jobs_claim_reads_what_it_claims.sql`: `activate_document_version(p_document_id, p_version_id, p_base_version_id)` (no default; null means the document has no current version yet) raises `document_version_conflict` when another version is current, and the two-argument form is dropped; `publish_playbook_review` passes the version it verified; `discard_unactivated_document_version(p_document_id, p_version_id)` removes a version of that document that is not its current one, under the document lock, and returns whether it did; a save that loses its activation or cannot record its edits removes the version it made (never a reused one); the parser pick of `claim_db_jobs` seeks owner to owner through `db_jobs_parser_pending_owner_idx`, and a claim of a non-parser kind skips the parser part | **Shared with upstream:** `backend/schema.sql` (the functions, the call inside `publish_playbook_review`, the index, the migration list), `backend/src/modules/documents/documents.lifecycle.ts` (`activateDocumentVersion` takes `baseVersionId`; `discardUnactivatedDocumentVersion`), `documents.trackedEdits.ts` (passes the version it read, maps the refusal to the existing conflict answer), `backend/scripts/test-document-lifecycle.sql`, `.github/workflows/schema-drift.yml` (one step) | Three arguments in the schema, in `activateDocumentVersion` and in its callers, the base being the version the caller READ and never the current one read at activation; the `not the current version` condition under the lock; `p_kind not in (...)` in the kind arm; the migration lines in the ledger list in filename order | `backend/scripts/test-document-activation-concurrency.mjs`, `backend/scripts/test-document-lifecycle.sql`, `backend/src/modules/documents/__tests__/documents.lifecycle.test.ts`, `backend/src/modules/chat/engine/tools/__tests__/documentOps.edits.test.ts`, `backend/src/__tests__/sql/performance.jobs-claim-long-queue.sql` |
| A package moves in three lockfiles and the dependency gate's allow-list is empty (2026-12-01, #410): the transitive `cross-spawn` is 7.1.2 in `backend/`, `frontend/` and `word-addin/`; `scripts/audit-allowlist.json` is `[]`; each test of `scripts/audit-gate.test.mjs` states the allow-list it runs with | **Shared with upstream:** `backend/package-lock.json`, `frontend/package-lock.json`, `word-addin/package-lock.json` (only the `node_modules/cross-spawn` entry), `scripts/audit-allowlist.json`, `scripts/audit-gate.test.mjs` | Take upstream's lockfile and keep `cross-spawn` at 7.1.0 or later; the allow-list stays empty unless a recorded decision adds an entry | `node --test scripts/audit-gate.test.mjs`, and `node ../scripts/audit-gate.mjs` in each workspace |
| The API and worker processes end on an unexpected error after a sanitized report and the error in the local log, with exit code 1 even when a termination signal arrives during the wind-down; the HTTP servers bound their connections; answers to signed-in callers are not cached; a failed read of a firm role fails (2026-12-01, #411): `installUnexpectedErrorHandlers` in `index.ts` and `worker.ts`; `HTTP_HEADERS_TIMEOUT_MS`, `HTTP_REQUEST_TIMEOUT_MS`, `HTTP_KEEP_ALIVE_TIMEOUT_MS` and `HTTP_MAX_CONNECTIONS` applied after `listen`; `requireAuth` sets `Cache-Control: no-store` first; `isPersonalOrg` answers a malformed id as not available; `getOrgRole` throws when its read fails; `db_error` results carry the original error to the report | **Shared with upstream:** `backend/src/index.ts`, `backend/src/worker.ts`, `backend/src/lib/runtimeConfig.ts`, `backend/src/middleware/auth.ts`, `backend/src/lib/personalOrgs.ts`, `backend/src/lib/access.ts`, `backend/src/lib/orgs.ts`, `backend/src/lib/orgFailure.ts`, `backend/src/modules/uploads/uploads.access.ts`, `backend/src/modules/orgs/orgs.apiKeys.ts`, `orgs.logo.ts`, `orgs.memberDataPolicy.ts`, `orgs.retention.ts`, `word-addin/server.mjs`, `backend/src/lib/processLifecycle.ts`; LiTT's own: `backend/src/lib/malformedUuid.ts`, `backend/src/modules/mcp/mcp.routes.ts` | The one `installUnexpectedErrorHandlers({ stop })` call in each entry, the limits applied to the server object with a strict refusal at start, the first statement of `requireAuth`, the malformed-id branch, the `error` branch of `getOrgRole`, the optional `error` of `db_error` and its use in `sendOrgFailure` | `backend/src/lib/__tests__/processLifecycle.unexpectedError.test.ts`, `httpServerLimits.test.ts`, `backend/src/middleware/authCacheControl.test.ts`, `backend/src/lib/__tests__/access.orgRole.test.ts`, `personalOrgs.test.ts`, `word-addin/server.test.mjs` (names from the description; not read in this tree) |
| An upload error carries no key list, and a job's cleanup keys come from its rows; the table test double answers like the database client (2026-12-01, #412): `DeletedDocumentError`, `ChangedDocumentError` and `DestinationUnavailableError` take no key list, and `requireWritableDestination` takes none; `uploadJobKeys` computes a job's keys from the session and file rows and `queueEndedJobObjects` queues them when the job ends; the test double's `.single()` / `.maybeSingle()` fail with `PGRST116` and `data: null` unless exactly one or at most one row came back, a write answers rows only after `.select()`, and a plain `insert` that repeats a key, or a column list declared in the `unique` option, is refused with `23505` | **Shared with upstream:** `backend/src/modules/uploads/uploads.processing.ts` (the three error classes, `requireWritableDestination` and its six callers, the two throws, the account-erasure branch of the document-row insert), `backend/src/modules/uploads/__tests__/uploads.processing.test.ts`, `backend/src/__tests__/helpers/tableDb.ts`, `backend/scripts/test-google-workspace-db.sh` (the fixture lines of `user_mcp_connectors` and `user_mcp_connector_tools`); LiTT's own: `uploads.jobRetry.test.ts`, `uploads.destinationGate.test.ts`, `backend/src/__tests__/tableDb.test.ts`, `backend/scripts/test-connectors-ask-before-writing.sql` | On conflict take upstream's lines, but keep no key list in the three error classes and in `requireWritableDestination`: nothing reads one. The cleanup keys come from `uploadJobKeys` at the end of the job, and the attempt that ends the job queues them. Keep the three answers and the `unique` option of the table test double. | `backend/src/modules/uploads/__tests__/uploads.jobRetry.test.ts` (describes «a refusal on a retried job» and «an attempt that no longer holds its job»); `backend/src/__tests__/tableDb.test.ts`; the script `backend/scripts/test-google-workspace-db.sh` needs Docker |
| Dependency versions of the three workspaces and two workflow action pins (2026-12-01, #414): `backend/package.json` and `backend/package-lock.json`, `frontend/package.json` and `frontend/package-lock.json`, `word-addin/package.json` and `word-addin/package-lock.json`, `.github/workflows/codeql.yml` and `.github/workflows/scorecard.yml`. The root `package.json` and `package-lock.json` are unchanged | **Shared with upstream:** the six manifests and lockfiles and the two workflow files above (each exists in `upstream/main`) | Lockfiles are regenerated, never copied: take upstream's manifest changes, keep the versions this change took, and regenerate the lockfile of the affected workspace. `docxodus` was held at 15.1.0 until a person compared the tracked-change counts of the comparison; it moved to 17.1.0 on 2026-12-12 (#576, `document-compare.md`). | none of its own (versions only); the workspaces' suites and the dependency gate cover them |
| Changes to who can reach a matter, a conversation, a review or a workflow, and to mentors and pupils, ask the second factor (2026-12-01, #417): `requireMfaIfEnrolled` on the access and share routes of matters, conversations, reviews and workflows and on the training mentor and pupil writes; `requireMfaIfBodyCarries` on `PATCH /projects/:projectId` (`visibility`), `PATCH /workflows/:workflowId` (`visibility`) and `PATCH /tabular-review/:reviewId` (`project_id`, presence counts); `middleware/mfaIfBodyCarries.ts` is LiTT's own | **Shared with upstream:** `backend/src/modules/projects/projects.routes.ts`, `chat/chat.routes.ts`, `tabular/tabular.routes.ts`, `workflows/workflows.routes.ts` (one guard on each listed route and the import lines; no handler changed) | The guard argument of each route and the widened import line; take upstream's other lines | `backend/src/__tests__/membershipStepUp.test.ts`, `backend/src/__tests__/integration/sharingStepUp.routes.test.ts`, `backend/src/modules/mcp/__tests__/mcp.catalog.test.ts` (names from the repository; not run in this pass) |
| The web callers of the guarded routes ask the second factor before the call (2026-12-01, #417): `useMfaStepUp` or `mfa.run` around the call in each file listed, and `NOT_SUPPORTABLE_CODES` in `userError.ts` (a second-factor refusal is not supportable) | **Shared with upstream:** `frontend/src/app/components/modals/AccessModal.tsx`, `projects/NewProjectModal.tsx`, `projects/ProjectDetailsModal.tsx`, `workflows/NewWorkflowModal.tsx`, `tabular/TabularReviewView.tsx`, `playbooks/PlaybooksWorkspace.tsx`, `frontend/src/app/hooks/usePlaybookAutosave.ts`, `frontend/src/app/(pages)/tabular-reviews/page.tsx`, `frontend/src/app/(pages)/projects/[id]/tabular-reviews/page.tsx`, `packages/client/src/userError.ts`; none re-indented, except that three added and three removed lines of `(pages)/tabular-reviews/page.tsx` differ only in whitespace | The `mfa.run` or hook wrap around each call and the `NOT_SUPPORTABLE_CODES` set; take upstream's other lines | `AccessModal.test.tsx`, `ProjectDetailsModal.test.tsx`, `TabularReviewView.details.test.tsx`, `packages/client/src/userError.test.ts` (names from the repository; not run in this pass) |
| Permanent deletion of documents asks the second factor (2026-12-06): `requireMfaIfEnrolled` on `DELETE /single-documents/:documentId`, `…/versions/:versionId`, `DELETE /projects/:projectId`, `…/folders/:folderId`, `…/trash/:documentId`, `DELETE /library/:kind/folders/:folderId`, `DELETE /workflows/:workflowId` and `…/assets/:assetId`; the web's delete functions in `mikeApi.ts` go through `withStepUp` (`lib/stepUpRunner.ts`) and `MfaStepUpHost` is mounted in `Providers` | **Shared with upstream:** `documents/documents.routes.ts`, `projects/projects.routes.ts`, `library/library.routes.ts`, `workflows/workflows.routes.ts` (one guard per route and the import line), `frontend/src/app/lib/mikeApi.ts` (the eight delete functions), `frontend/src/app/components/providers.tsx` (one line) | The guard argument of each route, the `withStepUp` wrap of each delete function and the host line; take upstream's other lines | `backend/src/__tests__/integration/permanentDeleteStepUp.routes.test.ts`, `backend/src/__tests__/membershipStepUp.test.ts`, `frontend/src/app/components/projects/ProjectTrashView.stepUp.test.tsx` (names from the repository; run 2026-12-06) |
| A member's monthly limit on jobs run with the firm's key: the column, the insert-only reservation table, two functions and the migration line (2026-12-01, #425, `20261201_01_litt_firm_key_member_limit.sql`); the key-source functions moved to the registry (`keySourceFor`, `configuredModelKeySource`) so the tabular decision and the call share them | **Shared with upstream:** `backend/schema.sql` (the new section and the migration list line), `backend/src/lib/llm/providers.ts` and `registry.ts` (the two functions moved, unchanged) | Schema: the new objects after the last migration, the ledger line in filename order; the move keeps the same resolution for every caller | `backend/src/lib/__tests__/firmKeyJobs.test.ts`, `firmKeyJobs.modelKey.test.ts`, `backend/scripts/test-firm-key-job-reservation.mjs` (names from the repository; not run in this pass) |
| The place a job takes in the member's month, at each job start on the firm's key: a chat turn, a project chat, a word chat, a tabular run and its queued row job, a playbook review; the org routes and the firm-key usage read (2026-12-01, #425): one reservation call or one `jobRef` argument in each file listed, and two routes and two facade exports in the organization module (the implementation is in `orgs.firmKeyLimit.ts`, a LiTT file) | **Shared with upstream:** `backend/src/modules/chat/chat.prepare.ts`, `chat/chat.service.ts`, `chat/engine/contextBuilders.ts`, `tabular/tabular.chats.ts`, `tabular/tabular.routes.ts`, `tabular/tabular.extraction.ts`, `tabular/tabular.extractionJobs.ts`, `playbooks/playbooks.operations.ts`, `word-chat/wordChat.service.ts`, `word-chat/wordChat.routes.ts`, `orgs/orgs.routes.ts`, `orgs/orgs.service.ts`, `backend/src/workers/extraction.transport.ts` (none re-indented: `git diff --numstat` and `git diff -w --numstat` agree against `2958835cd`) | The reservation sits after the in-progress check and before any write; the argument and the import lines; the read-only half of the paused-turn answer's validation (`checkAskInputsResponse`) in `chat.service.ts`; the queued worker's refusal mapping in `extraction.transport.ts` and `tabular.extractionJobs.ts` | `backend/src/modules/chat/__tests__/chat.prepare.firmKeyJob.test.ts`, `project-chat/__tests__/projectChat.prepare.firmKeyJob.test.ts`, `tabular/__tests__/tabular.chats.firmKeyJob.test.ts`, `tabular.extraction.firmKeyJob.test.ts`, `tabular.generation.firmKeyLimit.test.ts`, `word-chat/__tests__/wordChat.firmKeyJob.test.ts`, `playbooks/__tests__/playbookFirmKeyLimit.test.ts`, `orgs/__tests__/orgs.firmKeyLimit.test.ts` (names from the repository; not run in this pass) |
| The refusal's code and the limit's screen: one code, two types, the calls of the screen, the screen under the firm's keys (2026-12-01, #425): `firm_key_monthly_limit` in the user-error map, in the set of codes whose server sentence is Spanish (the catalog sentence is shown instead) and in the set of limits that stay reached (no retry); the client calls; the screen mounted for owners and administrators once the firm has a saved key | **Shared with upstream:** `packages/client/src/userError.ts`, `packages/client/src/errorNotifier.ts`, `packages/contracts/index.d.ts`, `frontend/src/app/lib/mikeApi.ts`, `frontend/src/app/components/organizations/OrganizationProviderKeys.tsx`, `OrganizationProvidersSettings.tsx`, `frontend/src/app/components/tabular/TabularReviewView.generation.test.tsx`, `frontend/src/app/hooks/useAssistantChat.retry.test.ts`, `packages/i18n/messages/en-US.json`, `es-MX.json` (the new keys in each file's own section) | One code and two types, additive; the screen's mount is one block and one prop in `OrganizationProviderKeys.tsx`; take upstream's other lines | `packages/client/src/userError.test.ts`, `frontend/src/app/components/organizations/OrganizationMemberKeyLimits.test.tsx`, `OrganizationProviderKeys.test.tsx`, `frontend/src/app/lib/mikeApi.firmKeyLimit.test.ts` (names from the repository; not run in this pass) |
| A copy that reads its source asks the store for the size first and does not read a source larger than an uploaded document may be (2026-12-01, #428): `replicate_document` and the import of a workflow add-on call `headFile` before `downloadFile` and compare with `MAX_DOCUMENT_UPLOAD_BYTES` | **Shared with upstream:** `backend/src/modules/chat/engine/tools/toolDispatcher.ts`, `backend/src/modules/workflows/workflows.addons.ts`, `backend/src/modules/chat/engine/__tests__/replicateRenditionQueue.test.ts`, `stoppedToolBatch.test.ts` (their storage doubles answer `headFile`), and the two test files of the last column (one case added to each) | The `headFile` question and the comparison in front of each `downloadFile`; if upstream makes either copy inside the store, take upstream's and drop the question | `backend/src/modules/chat/engine/__tests__/workflowAssetReplication.test.ts`, `backend/src/modules/workflows/__tests__/workflows.addons.test.ts` |
| LibreOffice opens an uploaded file with a profile that refuses linked content, macros and link updates and sends HTTP(S) to a proxy that is not there, and is told its importer from the file's bytes (2026-12-14): a file that is not Word, PowerPoint or RTF of any generation is refused before LibreOffice starts (`conversion_failed`); an older binary file is tried with the next importer when one cannot load it | **Shared with upstream:** `backend/src/lib/convert.ts` (`convertOfficeFileHere`: the registry settings, `convertibleKinds`, the importer list, one deadline across restarts and importers); LiTT's own: the helper split (`convertOfficeFile`, `convertChild.ts`), `childProcessEnv`, the reader user | The `registrymodifications.xcu` written into the profile before every start, `--infilter=` in the arguments, the refusal before `spawn`, the profile directory removed in `finally`; keep LiTT's launcher (`launchChild`, own process group, reader helper) and do not take upstream's own-user, scratch-directory or jail code, which LiTT does with `litt-reader` | `backend/src/lib/__tests__/convertLockdown.test.ts`, `convertAsReader.test.ts` ("refuses a file that is not Word, PowerPoint or RTF before LibreOffice starts"), `convertTimeout.test.ts` |
| `libreoffice-convert` is not a backend dependency (2026-12-01, #428): nothing imported it; the conversion starts `soffice` itself | **Shared with upstream:** `backend/package.json`, `backend/package-lock.json` (the package and the two it alone brought), `CREDITS.md` (its row), `backend/Dockerfile` (one comment) | The line stays out unless upstream starts importing the package; regenerate the lockfile after a merge | the install step of CI (`npm ci`) |
| The time limits of the worker entry-point test are ceilings, not the proof (2026-12-01, #428): `TEST_CEILING_MS` and `REFUSAL_WAIT_MS` | **Shared with upstream:** `backend/src/__tests__/workerEntrypoint.test.ts` | LiTT's two constants | the file itself |
| The previous answer's tool record and citations are replayed only to a reader who can open its sources now (2026-12-03, cycle 14, upstream #919): the quotes of `priorCitationsBlock` come back only when `readablePriorRows` says the reader may open that answer; `recordForUser` (`disownsReplayedToolRecord`) is one more argument after LiTT's `reader` (`enrichWithPriorEvents`) and after `appWritten` (`buildMessages`) | **Shared with upstream:** `backend/src/modules/chat/engine/contextBuilders.ts` (`enrichWithPriorEvents`, `buildMessages`, `priorCitationsBlock`), `chat/chat.prepare.ts`, `project-chat/projectChat.prepare.ts` (upstream edits `projectChat.service.ts`, which LiTT split), `word-chat/wordChat.service.ts` (`buildMessages(…, undefined, recordForUser)`: the Word chat has no connected-app marks) | `citations` is `recordForUser && readable ? priorCitationsBlock(...) : null`; parameter order `timeZone, reader, recordForUser` and `time, appWritten, recordForUser`. If upstream moves the record again, keep the `readable` condition. | `backend/src/modules/chat/engine/__tests__/priorTurnReplay.test.ts` ("replays no citation quote of an answer the reader can no longer open"); `priorTurnAccess.test.ts` |
| A table review's cells load on demand and only for rows the person may read now (2026-12-03, cycle 14, upstream #921): `tabularStore.loadCells` re-checks the review and each row's sources before and after the read; `renderTableCells` asks for the rows `readableTableRowIds` allowed and handles a failed load as a tool result; the review detail answers with only the changed cells when the client names its last `cell_revision`, except when the review has citation hints (they ride on whole cells), then in full | **Shared with upstream:** `backend/src/modules/tabular/tabular.chats.ts` (`recheck` stays beside `loadCells`), `tabular.reviews.ts` (`getTabularReviewDetail`), `tabular.routes.ts` (`cell_revision` query), `chat/engine/tools/tableCells.ts`, `chat/engine/tools/toolDispatcher.ts` (`read_table_cells`), `lib/tabularReadAccess.ts` (`loadReviewRows(..., selectedIds)`; upstream edits `tabular.rows.ts`, where LiTT only re-exports); LiTT's own: `tabular.cellSnapshots.ts` returns `visibleCellIds` | `loadCells` never reads a row outside `readable.rows`; `recheck` and `readableRows` stay; the delta is only for a token of the same person and review. | `backend/src/modules/tabular/__tests__/tabular.chats.service.test.ts` ("reauthorizes the intermediate source behind cached cells"), `tabular.reviews.crud.test.ts`, `backend/src/__tests__/sql/performance.tabular-cache.sql` |
| A table run recovers after a partial enqueue failure (2026-12-03, from `4b9e4cc28`): rows whose enqueue was rejected give back their claim and the run releases its lease when idle; a late delivery extracts only the cells it still holds a claim on; a failed cell write is the row's error | `modules/tabular/tabular.generateStream.ts` (`streamTabularGenerateAsync`), `tabular.extractRow.ts` (the cell write), `tabular.extraction.ts` (the claim filter), `tabular.maintenance.ts`, `lib/queue/extractionQueue.ts` (job id carries the generation) | Keep the LiTT checks in the same callback: `stillAuthorized` and `mayRead` run before the write and leave the column missing; the claim read stays limited to the run's own rows; the C4 authorization stamp is read before the claim and goes with every job. | `tabular.generateStream.test.ts` ("releases the generation and allows retry when some rows fail to enqueue"), `tabular.extractRow.test.ts` ("reports a cell it could not save as missing"), `tabular.extraction.test.ts` ("skips a late delivery after the failed submission revoked its claim") |
| Tool-call check outcomes are counted per tool (2026-12-03, from `b625334fd`, without Sentry) | `lib/llm/toolInputValidation.ts`, `lib/toolActivity.ts`, `lib/log.ts` (`log.info`, `log.warn`, `drainStdout`), `index.ts` and `worker.ts` (flush at shutdown) | Counts go to one `[tool-activity]` log line and nowhere else: no SDK, no `SENTRY_*` variable, no network. A count is a kind, a tool, an outcome and a number; connector tools share one label. | `lib/toolActivity.test.ts`, `lib/llm/toolInputValidation.counts.test.ts` |
| The assistant records its citations with `cite_sources` before it writes the answer, in the web chat and the matter chat and in their subagents (2026-12-09, T17 stage 1, upstream #931 and its follow-ups): quotes are checked when recorded, a document the conversation does not hold is refused, the result goes back to the model, each call is a `citations_recorded` step, and a stopped or failed turn keeps what it recorded. Stage 2 (2026-12-09) does the same for the Word chat and the tabular review and removes the `<CITATIONS>` block and `citationMode` altogether (§37.3) | **Shared with upstream:** `modules/chat/engine/streaming.ts` (`toolCitations`, the recorder, `announceToolCall`, the `cite_sources` branch of `runTools`, `followUp`, `AssistantStreamError.citations`), `chat/engine/prompts.ts` (`DOCUMENT CITATIONS`, `earlierTurnsPrompt`), `chat/engine/contextBuilders.ts` (`priorCitationLines`), `chat/engine/tools/toolDispatcher.ts` and `documentOps.ts` (`citationReminder`, `citationHint`), `tools/delegateTools.ts` (`CITE_INSTRUCTION`), `tools/toolCapabilities.ts` (`cite_sources: ["read"]`), `chat/chat.turn.ts` and `project-chat/projectChat.turn.ts`, `word-chat/wordChat.routes.ts` and `tabular/tabular.chatTurn.ts` (the stopped and failed paths use `err.citations`), `tabular/tabular.chats.ts` (prompt), `chat/engine/wordPrompt.ts`, `lib/llm/aiSdk.ts` (`onToolInputStart`, the `followUp` step), `packages/contracts/index.d.ts` (`CitationsRecordedEvent`), `frontend/src/app/lib/assistantTurnStream.ts`, `components/assistant/AssistantMessage.tsx`, `message/EventBlocks.tsx` (`CitationsRecordedBlock`), `message/CitationSources.tsx`; LiTT's own: `chat/engine/citeSources.ts`, `frontend/src/app/lib/citationsRecorded.ts` | Every recorded quote goes through `verifyCitations` (the exact-quote rule) and `createCitation`; an entry for an unknown document is refused before any read; a source the turn's reader cannot open reads as empty, so its quotes stay unverified; the final list is checked again by `verifyCitations`, `checkLegalSourceCitations` and the Jev inputs; a `<CITATIONS>` block written anyway is ordinary text and records nothing; the replay of the previous answer's citations goes through `untrustedRef` and only when `readablePriorRows` allows it; the repair step runs inside the same provider call (`followUp` in `streamAiSdk`), so it uses the conversation's own model and key and no other, and only adds the refs the answer left out; echoes of model-written ids and quotes are cut. | `chat/engine/__tests__/citeSources.test.ts`, `citeSources.tabular.test.ts`, `streamingCiteSources.test.ts`, `streamingCiteSources.wordTabular.test.ts`, `citationPrompts.wordTabular.test.ts`, `priorCitationLines.test.ts`, `__tests__/noCitationsBlock.guard.test.ts`; `lib/llm/aiSdk.followUp.test.ts`, `aiSdk.toolInputStart.test.ts`; `chat/engine/tools/__tests__/toolCapabilities.test.ts`; frontend `lib/assistantTurnStream.test.ts`, `lib/citationsRecorded.test.ts`, `AssistantMessage.timeline.test.tsx` (\"AssistantMessage citations\") |
| A Word chat has a workspace (2026-12-10, T20, upstream #652): `word_chats.org_id` (null is Personal, fixed at creation), `POST /word-chat` takes `org_id` and `GET /word-chat` takes `workspace`; the chat's route is judged with its firm (rule 7), its attachments must be of its workspace (the stored history too), its answers are judged when read, it learns into the author's memory for that workspace; hint start for Word takes `org_id` | **Shared with upstream:** `word-chat/wordChat.service.ts` (`prepareWordChatStream`, `getAccessibleWordChat`, `listWordChats`, `updateWordChatModel`), `word-chat/wordChat.routes.ts`, `lib/documentWorkspace.ts` (`findNewAttachmentsOutsideWorkspace`, `idsOutsideWorkspace`), `lib/access.ts` (`creatorCanReachWorkspace`), `memory/memory.curator.ts` (`loadConversation`, word branch), `chat/chat.prepare.ts` and `project-chat/projectChat.prepare.ts` (the shared refusal text), `application/accounts/dataCleanup.ts` (`deleteAllUserChats`), `application/exports/buildJsonExport.ts` (`loadUserWordChatsJudged`), `schema.sql` (`word_chats`, `memory_source_org_id`, `memory_source_allows_app_memory`); LiTT's own: `training-notes/trainingHintStart.ts` (the Word branch), `word-addin/src/taskpane/lib/addinWorkspace.tsx` (managed accounts), migration `20261210_01_litt_word_chat_workspaces.sql` | `governChatRoute`, `resolveUserChatSelection`, `recordChatEgress` and the training egress of a Word chat get the chat's `orgId`, never null for a firm's chat; `resolveStandaloneOrgId` decides who can start one (a non-member, a personal organization and a firm-managed account's Personal are refused); the attachment check reads the stored history (`storedHistory: "checked"`); `reportMissing` of `findDocumentsOutsideWorkspace` is kept for MCP; a Word chat's rows are read only through `readableChatMessages`; `purge_expired_organizations` is **not** redefined | `word-chat/__tests__/wordChat.firmKeyJob.test.ts` ("a Word chat in a firm's workspace and the firm's key"), `wordChat.workspace.test.ts`, `__tests__/integration/wordChat.routes.test.ts` ("Word chat workspaces"), `training-notes/trainingHintStart.test.ts`, `lib/memory/__tests__/memorySql.test.ts` ("keeps the organization purge neutralised"), `__tests__/integration/wordChatWorkspaces.supabase.test.ts` |
| A person's Word chats in a firm stay with the firm when they leave it (2026-12-12, owner decision; review reserve 560-R2): `word_chats.archived_at`, set by trigger `org_members_archive_word_chats` on membership delete; reads treat a marked chat as not the person's | **Shared with upstream:** `word-chat/wordChat.service.ts` (`getAccessibleWordChat`, `listWordChats`), `memory/memory.curator.ts` (word branch), `application/accounts/dataCleanup.ts` (`deleteAllUserChats`), `application/exports/buildJsonExport.ts` (`loadUserWordChatsJudged`), `schema.sql` (`word_chats`); LiTT's own: migration `20261212_01_litt_word_chat_departure.sql` | nothing is deleted; account erasure still removes them (cascade) | `word-chat/__tests__/wordChat.service.test.ts` ("a Word chat left behind"), `application/accounts/__tests__/dataCleanup.test.ts`, `__tests__/integration/wordChatWorkspaces.supabase.test.ts` |
| The assistant writes Word comments (T18 option B stage 2 part 2, 2026-12-10): `edit_document.comment_edits` (isolated op, plain text, author `«person» (LiTT)`, 30 per call) and the Word client tool `add_word_comments` (20 per call, `Range.insertComment`, WordApi 1.4) | `modules/chat/engine/tools/toolDispatcher.ts` (`comment_edits` validated by `validateCommentEdit`, refusals returned with their index, cap), `tools/toolSchemas.ts` (`comment_edits`, `add_word_comments` in the organize-writers list), `tools/toolCapabilities.ts`, `tools/wordClientTools.ts` + `tools/wordClientComments.ts` (the tool, its validation and outcomes), `prompts.ts`, `wordPrompt.ts` (comment guidance), `modules/documents/documents.trackedEdits.ts` (`comments` through to the op; a comments-only call writes a version) | Comments only through the isolated op (never a Word package opened in the API); the text stays plain (token then literal write); `add_word_comments` is a document writer the read-only gate drops and needs the `write` capability; a Word without WordApi 1.4 answers `unsupported` and is never retried | `lib/__tests__/docxEditComments.test.ts`, `tools/wordClientComments.test.ts`, `__tests__/concurrentEdits.test.ts` (comment_edits), `tools/__tests__/documentOps.edits.test.ts`, `DocxView.savedMatchesEditor.test.tsx` (comments), `frontend/src/wordAddin/wordComments.test.ts` |
| One XML rule for every text the assistant writes into a Word file, and one pass to decide several changes (T18 option B stage 2 part 3, 2026-12-11): `lib/xmlText.ts` (`xmlTextProblem`) used by `validateTextEdit`, `validateParagraphEdit`, `validateCommentEdit`, `validateFormatEdit` and re-checked by `runDocxEdit`; `resolveChanges` makes ONE op call with every id and reads `foundIds`; paragraph annotations carry `w_ids` | `modules/chat/engine/tools/toolDispatcher.ts` (substitutions go through `validateTextEdit`; refusals returned with their index in `errors`), `modules/documents/documents.trackedEdits.ts` (`w_ids` on the annotation), `modules/documents/documents.editResolution.ts` (single pass, `foundIds`) | Substitution text is validated like every other kind; a change is decided only if one of its ids is in the file; no route was added (a decision made in the document is recorded by the existing accept/reject route) | `lib/__tests__/docxEditXmlText.test.ts`, `modules/documents/__tests__/documents.editResolution.test.ts`, `lib/__tests__/docxTrackedChanges.test.ts` (foundIds), `lib/__tests__/docxEditParagraphs.test.ts` (`wIds`) |
| A tool name over 30 characters stays unique, and a missing source file fails text extraction once (group 1 of the 2026-12-14 intake): `openaiToolName` cuts the tool name to 22 characters and adds `__` and six characters of the SHA-256 of the whole name; a missing text source is a `NonRetryableJobError` (`extraction.source_unavailable`, warning) | **Shared with upstream:** `backend/src/lib/mcp/client.ts` (`sanitizeToolPart` loses its length argument; `toolSlug`), `backend/src/modules/documents/documents.indexing.ts` (`extractAndPublishText`, `handleDocumentExtractText`, `markTextFailed`, `processInlineJob`); LiTT's own: the 512-character input cut of §30 row «Text from outside is trimmed…» | In `sanitizeToolPart` keep the cut to `TOOL_NAME_PART_INPUT_MAX_CHARS` before cleaning and `trimChars`; the hash is computed over the whole name, not over the cut. In `documents.indexing.ts` keep a null download from a worker with storage configured as the one definitive miss (the S3 adapter answers null for `NoSuchKey` only), a null with no storage as retryable, and the generic failure code unable to replace a specific one | `backend/src/lib/mcp/__tests__/client.toolName.test.ts` and `outsideText.test.ts`; `backend/src/modules/documents/__tests__/documents.indexing.test.ts` («fails a version whose source file is not in storage once…», «keeps a null download retryable…»); `backend/src/lib/__tests__/storageErrors.test.ts` («throws, instead of answering null, on …») |
| A profile holds at most 20 practice areas, one spelling per area, and Other is entered inside the dropdown (group 1 of the 2026-12-14 intake): `PersonalisationFields.tsx` (`splitPracticeAreas`, `areasFull`, the Other screen) and `MAX_PRACTICE_AREAS` | **Shared with upstream:** `backend/src/modules/user/**` is not changed; the server's limit of 20 in `user.profile.validation.ts` is the one the form follows. LiTT's own: the interface-language names of areas and countries, the matching of a typed value by its English or translated name | Keep `MAX_PRACTICE_AREAS` equal to the server's 20; keep a listed area typed or stored in the interface language (`practiceAreaLabel`, `countryLabel`) matched to the listed one and saved under its English name | `frontend/src/app/components/settings/PersonalisationFields.test.tsx` («in Spanish»), `backend/src/modules/user/__tests__/user.practiceAreasLimit.test.ts` |
| Error reports go to LiTT's own Sentry project, only when a DSN is set (2026-12-14, owner decision; §42): the web app's `errorReporting.ts` and the add-in's `taskpane/lib/errorReporting.ts` start the SDK only from a build-time DSN, send labels and codes through the `@mike/client` allowlist and mark a failure the backend owns as handled; `taskpane/index.tsx` starts it first and tags the Office host | `word-addin/src/taskpane/lib/errorReporting.ts`, `word-addin/src/taskpane/index.tsx`, `frontend/src/app/lib/errorReporting.ts`, `word-addin/server.mjs` and `frontend/src/app/lib/securityHeaders.ts` (the one ingest origin in `connect-src`) | Keep the helper names and signatures upstream's call sites use; no `captureConsoleIntegration`, no replay, no tunnel, no `MIKE_SENTRY_DSN`; the report is rebuilt from `diagnosticTags`, never from a message or `extra` | `frontend/src/wordAddin/errorReporting.sentry.test.ts`; `frontend/src/app/lib/errorReporting.sentry.test.ts`; `backend/src/__tests__/sentryPolicy.test.ts` |
| A cookie session is read once and verified as one credential (2026-12-21, upstream `b6fd28439`): `requireAuth` takes the user, the assurance level and the token it forwards from one `getSession()` and verifies that same token with `getUser(token)`; a refresh a handler triggers later may only rotate the verified person's own session | `backend/src/middleware/auth.ts` (cookie branch of `requireAuth`; `authResolved`, the terms gate, the managed-account check and the login second-factor check stay as they are), `lib/authSession.ts` (`refreshFetchForVerifiedUser`, `sessionRejected`) | The single read in the cookie branch (no second `getUser()` / `getSession()` pair), and the cookie client's refresh that is refused, with the cookies cleared, when the session issued belongs to another account or names none. | `backend/src/__tests__/integration/authCookieTokenBinding.routes.test.ts` |
| Wrong second-factor codes are counted per signed-in person as well as per address (2026-12-21, upstream `a5b270bdb`): `RATE_LIMIT_AUTH_MFA_USER_WINDOW_MINUTES` / `RATE_LIMIT_AUTH_MFA_USER_MAX` (15 minutes, 10), only codes the identity service rejected count | `backend/src/modules/auth/auth.routes.ts` (`mfaVerifyUserLimiter` on `/mfa/verify` and `/mfa/challenge-and-verify`, after `requireAuth`; `mfaVerifyError`), `backend/.env.example`, `deploy/prod/.env.example`, `deploy/prod/compose.yaml` | The per-person limiter after `requireAuth` on both routes, keyed by the person, and the marker that lets only a rejected code keep its place. The per-address limiter in `app.ts` stays. | `backend/src/__tests__/integration/mfaVerifyLimiter.routes.test.ts` |
| A request refused before it does any work does not spend the exports budget (2026-12-21, upstream `a17d632ff`): `exportLimiter` skips failed requests, because it runs before `requireAuth` and is keyed by address | `backend/src/app.ts` (`makeLimiter` option `skipFailedRequests`, set on `exportLimiter`) | `skipFailedRequests: true` on `exportLimiter`. | `backend/src/__tests__/integration/asyncExports.routes.test.ts` («POST /user/exports is under the export budget; the poll is not») |
| The assistant's markup filter finds a tool marker at its place in the original text whatever letters precede it (2026-12-21, upstream `35c4baa2d`, the part LiTT lacked): ASCII-only lowercasing | `backend/src/lib/llm/toolCallParsing.ts` (`TextToolMarkupFilter.feed`) | The lowercased copy is the same length as the buffer (`replace(/[A-Z]+/g, …)`), never `toLowerCase()`. The bounded tail scan of LiTT stays. | `backend/src/lib/__tests__/toolCallParsing.test.ts` («shows the text before a marker exactly, whatever letters it contains») |
| A supplementary playbook document is loaded inside the parser's admission (2026-12-21, upstream `d9dd7773b`, the part LiTT lacked): a request the parser has no room for is refused before the file is in memory | `backend/src/modules/playbooks/playbooks.operations.ts` (`readDocumentInParser`), `playbooks.sources.ts` (`addPlaybookSourceLoaded`, used by the upload and the library entries) | The count limit is checked first, the download happens inside `withExtractionRequest`, and a refusal raised by the loader passes through. | `backend/src/modules/playbooks/__tests__/playbookSources.test.ts` («does not load a source file when the parser has no room for it») |
| A skill published to the whole firm is changed only by its creator and the firm's owners; everyone else can use it (2026-12-21, upstream `9eb75bfd0`): `canEditPublishedSkill` / `skillContentRole` in `lib/access.ts`, `allowEdit` and `allowPublish` in `skills.access.ts`, the list's `allow_edit` corrected in `skills.listing.ts`, a skill's assets follow the same role (`ensureDocAccess`, `uploads.access.ts` at open and again before the queued copy, `skills.assets.ts` before the batch is attached). Publishing or unpublishing is the creator's or a firm owner's call (`allowPublish`); the second factor on `visibility` stays (`requireMfaIfBodyCarries`) | `backend/src/lib/access.ts`, `modules/skills/skills.access.ts`, `skills.crud.ts` (`updateSkill`), `skills.listing.ts`, `skills.assets.ts`, `skills.serialization.ts`, `modules/uploads/uploads.access.ts` | A published skill's content role is `viewer` unless the person is its creator or a firm owner (organization admins are not enough); `updateSkill` answers `not_editable` before any write, refuses a visibility change that `allowPublish` does not allow, and sets `creator_authored = false` when someone other than the creator changes title, instructions or columns. Private skills keep their grants and roles unchanged. The private-matter guard is not in this path and is untouched. | `backend/src/modules/skills/__tests__/skills.visibility.test.ts` («keeps a published skill's content for its author and the firm's owners, not for other members»); `backend/src/modules/uploads/__tests__/uploads.destinationGate.test.ts` («skill published to the whole firm by its creator»); frontend `SkillDetailPage.access.test.tsx` |
| `skills.creator_authored` (2026-12-21), migration `20261221_01_litt_skill_creator_authored.sql` (LiTT stem; upstream's `20261214_04_skill_creator_authorship.sql` adds the same column and is not imported, so a later cycle that brings it is a no-op) | `backend/schema.sql` (the column last in `public.skills`, and the end of the `schema_migrations` list), `backend/migrations/20261221_01_litt_skill_creator_authored.sql`, `lib/access.ts` (`SkillRow`, `checkSkillAccess` selects it), `skills.crud.ts` (a blank skill starts authored, an import does not) | `boolean not null default false`, last in the table; existing skills start as not proven. | `backend/src/__tests__/migrationLedger.test.ts`; the schema-drift workflow («Fresh install vs upgraded deployment») |
| A connector write waits for the person's approval while a skill that is not proven to be their own is in use, whatever the connector's setting says (2026-12-21, upstream `9eb75bfd0`): `ConnectorOwner.forceWriteApproval` and `requiresWriteApproval` (`lib/connectorOwner.ts`), used at planning and again before the external write by MCP, Google Drive, Gmail and Calendar; the skill is read as a `<skill-template>` (`spotlightSkill(…, shared)`, `SHARED_SKILL_POLICY`) and the guard is rebuilt from the stored `skill_applied.shared` when a paused answer resumes | `lib/connectorOwner.ts`, `lib/mcp/servers.ts`, `lib/integrations/googleDrive.ts`, `googleWorkspace.ts`, `lib/skillWorkspace.ts` (`skillUseInWorkspace`), `modules/chat/engine/tools/toolDispatcher.ts` (skills resolved before the batch is dispatched), `contextBuilders.ts` (`buildSkillStore` with the selected skill and the resumed answer), `streaming.ts` (`shared` on the stored event), `prompts.ts`, `wordPrompt.ts`, `chat.prepare.ts`, `projectChat.prepare.ts`, `wordChat.service.ts`, `packages/contracts/index.d.ts` | The server decides the fence and the approval from the access check (`creator`: a private skill the creator wrote with `creator_authored`), never from the skill's text; the check happens before the batch so a write ahead of `read_skill` is covered; `forceWriteApproval` is a getter on the shared store so a delegated call sees it. | `modules/chat/engine/__tests__/googleWorkspaceDispatch.test.ts` («asks before a connector write while a skill that is not proven the user's own is in use»); `lib/mcp/approvalGuards.test.ts` |
| The firm's log records a firm rename and a matter's creation, as new insert-only events (2026-12-21, upstream `be722910c`): `org.renamed` (title the new name, detail `previous_name` and `name`, nothing when unchanged) and `project.created` (with `project_id`, so the log withholds the name from whoever cannot open the matter). The MCP `create_matter` tool passes `auditCreation: false`: its strict rows already record the creation by ids only | `lib/orgs.ts` (`updateOrg`), `modules/orgs/orgs.routes.ts`, `modules/projects/projects.crud.ts` (`createProject`, `auditCreation`), `projects.routes.ts`, `modules/mcp/mcp.tools.matters.ts`, `frontend/.../history/auditPresentation.ts` | Both writes are plain `recordAudit` inserts after the change; old events are never edited. Keep `auditCreation: false` in the MCP tool. | `orgs.routes.test.ts` (\"records a rename with the old and new names\"), `projects.routes.test.ts` (project.created), `mcp.tools.create.routes.test.ts` (\"writes the strict audit rows (ids only)\"), `auditPresentation.test.ts` |
| A shared review says how many of its documents are not shared with the reader (2026-12-21, upstream `0e08e9f17`): `review.hidden_document_count` on `GET /tabular-review/:id`, a count only | `modules/tabular/tabular.reviews.ts` (`getTabularReviewDetail`) | The count comes from row sources minus `readableDocumentIds`; never a name or id of a document the reader cannot open. | `tabular.routes.test.ts` (\"withholds rows and cells built from documents the caller cannot read\", \"does not count a deleted document\") |
| A just-uploaded document names its uploader (2026-12-21, upstream `b915861b8`): `owner_display_name` / `owner_email: null` on the upload session's document and on `GET /projects/:id/documents` | `modules/uploads/uploads.processing.ts`, `modules/projects/projects.documents.ts` | Same label as the project detail (`loadCreatorProfiles`); the e-mail stays null. | `uploads.processing.test.ts` (\"names the uploader on the created document\"), `projects.routes.test.ts` (\"names each document's uploader\") |
| The sidebar's recent projects reload after a project is created, renamed or deleted (2026-12-21, upstream `417481e1e`): `projectChanges.ts`, `notifyProjectsChanged()` after the four project writes in `mikeApi.ts` (`deleteProject` after its step-up) | `frontend/src/app/lib/mikeApi.ts`, `lib/projectChanges.ts`, `components/shared/AppSidebar.tsx` | The notice fires only after the write succeeded; the sidebar keeps its cache key (`user:workspace`) and drops the other workspaces' lists. | `mikeApi.test.ts` (\"refreshes project lists after successful project writes\"), `AppSidebar.test.tsx` (\"shows a project created after the list loaded\") |
| A deck is opened by its title as well as its type, and a panel document built on the client carries the wire type (2026-12-21) | `frontend/src/app/components/assistant/ChatView.tsx` (`resolvePanelDocumentType` where `resolveDocumentViewType` was), `frontend/src/app/lib/documentViewType.ts` | The wire document type has no presentation kind and calls a `.pptx` "pdf"; every `PanelDocument` built on the client uses `resolvePanelDocumentType`, and only the viewer chooser uses `resolveDocumentViewType` (which returns `presentation` for a `.pptx`). | `frontend/src/app/lib/documentViewType.test.ts` ("sends a deck over the wire as a pdf, which its title tells apart again") |
| The three Dockerfiles run on Debian 13 and refuse an unpatched LibreOffice; the image is scanned every day; Node 22.24.0 is the floor (2026-12-21, §47) | **Shared with upstream:** `backend/Dockerfile` (runtime stage: `PACKAGES_AS_OF`, the `libreoffice-core-nogui` guard, the two-package install, LiTT's users), `frontend/Dockerfile`, `word-addin/Dockerfile` (base digest, `PACKAGES_AS_OF`), the four `package.json` `engines`, `backend/src/__tests__/nodeEngines.test.ts`, `backend/scripts/check-node-version.cjs` | Keep one `node:22-trixie-slim` digest in the three files; keep the guard on `libreoffice-core-nogui`; do not bring the launcher, `mike-parser` or `libreoffice-core`; keep the floor identical in every `package.json` | `backend/src/__tests__/nodeEngines.test.ts`; the guard fails the image build itself; `.github/workflows/image-scan.yml` |
| The use of AI keys: daily totals per person, firm, model, provider, key source and feature, shown to its owner and to a firm's managers for the firm's keys (2026-12-21, §51, upstream `77c493546`, `505f4fa66`, `f87f85a3e`, `192c5a041`, `be54e5f99`, `46de680ce`, `d52476abc`, `8e7cabd13`) | **Shared with upstream:** `backend/src/lib/llm/usageRecorder.ts`, `modelPrices.ts`, `backend/src/modules/usage/*`, `lib/llm/aiSdk.ts` (`usageAtModelCallEnd`, `INTERRUPTED_FINISH_REASON`, `tokenUsageOf`), `types.ts` (`UsageContext`), `frontend/src/app/lib/apiKeyUsage.ts`, `components/usage/ApiKeyUsageSection.tsx` | Hook stays in `providers.ts` (`streamWithProvider`, `completeWithProvider`), never per call site; `usage` is required at `lib/llm/index.ts`; the firm view reads `key_source = 'org'` only; no foreign key on the person; `meteredCompletion` also files the person's use | `providers.usage.test.ts`, `usage.service.test.ts`, `usageSurfaces.test.ts`, `aiSdk.completionUsage.test.ts`, `ApiKeyUsageSection.test.tsx` |
| Tracked changes cover whole words and figures inside the engine, a text edit may name an `occurrence` (a number or `"all"`), and a rewritten run keeps what in it is not text: tabs, breaks, note references, pictures (2026-12-24) | `backend/src/lib/docxTrackedChanges.ts`, `docxEditDisplay.ts`; the field also in `docxEditInput.ts`, `docxEditClient.ts`, `docxEdit.ts` | The widened range is the change itself (file marks, stored texts and card alike), never a display-only copy; a word does not go across a tab, break or note reference; overlap between edits is judged on the widened ranges; `occurrence` counts in document order | `docxTrackedChanges.test.ts` («tracked changes cover whole words and figures»), `docxEditDisplay.test.ts` |
| A new version is numbered after every version of its document, whatever its source and deleted ones included (2026-12-25), migration `20261225_01_litt_version_number_all_sources.sql` | `backend/schema.sql` (`create_document_version`: the numbering query has no `source` filter), `modules/documents/documents.whatsapp.ts` (the day's conversation leaves the number to the database, like every other writer of a new version of an existing document), `__tests__/helpers/mcpToolsWorld.ts` (the stand-in numbers the same way and refuses a repeated number) | Keep the numbering query without a `source` filter: upstream numbers only `upload`, `user_upload` and `assistant_edit`, and with any filter two versions in a row from a source outside it get the same number and the second is refused (the matter's index, a note a connected application rewrites). Keep writers from passing `version_number` for a new version of an existing document | `__tests__/integration/markdownVersions.postgres.test.ts` («numbers a version after every version of the document…»), `modules/projects/__tests__/organize.index.test.ts`, `__tests__/integration/mcp.tools.create.routes.test.ts` («keeps taking versions…»), `modules/documents/__tests__/documents.whatsapp.test.ts` |
| A connected application withdraws its own undecided tracked changes, with no confirmation (2026-12-25), migration `20261225_02_litt_document_edits_proposer.sql` | `backend/schema.sql` (`document_edits.origin_grant_id`; `document_edits_resolved_via_check` allows `mcp_withdrawal`), `modules/documents/documents.trackedEdits.ts` (`originGrantId`), `documents.editResolution.ts` / `documents.edits.ts` (`withdrawingGrantId`, `ResolveVia`), `modules/mcp/mcp.tools.documentChanges.ts` (`withdraw_document_changes`), `application/exports/buildJsonExport.ts` (the download drops the connection id) | Keep the column written only by `edit_document` and `apply_document_batch` of a connected application: a copy, an import or a new writer of `document_edits` leaves it null. Keep the withdrawal refusing when another pending change would leave the file with it, part of it included (compare the file before and after, not only `removedIds`) | `__tests__/integration/mcp.tools.routes.test.ts` («a connection withdrawing what it proposed»), `modules/documents/__tests__/documents.editResolution.test.ts`, `__tests__/integration/documentEditProposer.postgres.test.ts` |
| A connected application edits several documents as one delivery, all or none, and can take it back whole while nobody has decided it (2026-12-25), migrations `20261225_03_litt_document_edit_batch.sql` and `20261225_04_litt_document_batch_withdrawal.sql` | `backend/schema.sql` (`document_edits.batch_id`, `commit_document_edit_batch`, `withdraw_document_edit_batch`), `modules/documents/documents.trackedEdits.ts` (`buildTrackedEdits` and the row helpers, shared with the single edit), `documents.editBatch.ts`, `documents.batchWithdrawal.ts`, `documents.batchCommit.ts`, `documents.editResolution.ts` (`planResolution`, the part of a decision that writes nothing), `documents.edits.ts` (`resolvedVersion`), `documents.lifecycle.ts` (`commitDocumentEditBatch`, `commitDocumentBatchWithdrawal`), `modules/mcp/mcp.tools.documentBatch.ts` | Keep what an upstream change adds to the single edit's version or change rows inside the shared helpers, so the batch writes it too; keep `batch_id` written only by the function; keep what an upstream change adds to a decision inside `planResolution` and `resolvedVersion`, so the batch withdrawal does it too | `modules/documents/__tests__/documents.editBatch.test.ts` (parity), `documents.batchWithdrawal.test.ts` (parity), `__tests__/integration/documentBatchWithdrawal.postgres.test.ts`, `__tests__/integration/documentEditBatch.postgres.test.ts`, `__tests__/integration/mcp.tools.routes.test.ts` («a batch of edits») |

## 31. Cycle 2026-11-12 (cycle 11)

Pin `54c2cb5943601d61016a1c37db6e15815c05ee09` (merge of #861), 54 commits from
`366fa4e9` (the cycle 10 pin). Owner approval 2026-11-12: topics 1 to 9 come in,
topic 10 (Sentry and the desktop app) is rejected whole. Branch
`chore/upstream-cycle-11`, on `origin/main` `56224cb7` (#176 integrated).
`ffe49226` and the commits after the pin go to the next intake.

### 31.1 Resolution of the merge

96 conflicts: 28 `modify/delete` (Sentry code, tests and docs; `desktop/`;
`desktop.yml`, `docker-images.yml`, `docs/observability.md`) resolved by keeping
the deletion, and 68 `content` conflicts resolved by hand. Files upstream added
that only serve Sentry (`sentryVolume*`, envelope tests) or the desktop app were
removed in separate commits.

Erratum on the counts: **96** is the number of conflicts when the merge was made
against `origin/main` before #176 went in; after #176 the
working list had **69**. The 96 broken down above (28 + 68) belongs to the first count.

### 31.2 Disposition by capability

| Capability | Disposition | What stays |
|---|---|---|
| Provider verdicts (T1) | adapt | Each provider's own "not this model" verdict, quota and plan verdicts, URL path no longer read as a model verdict. The pinned chat route now carries `keySources` (`user`, `org`, `env`), so a refused personal key is a warning shown to the user and a refused firm or deployment key is an error. Governed BYOK is unchanged: route fixed per conversation, no silent fallback, `allow_personal_api_keys`; CourtListener stays removed |
| Unreadable document (T2), memory scopes (T3), DNS and blank-code failures (T4) | adapt | `ExtractionParseError` becomes `NonRetryableJobError` (also in LiTT's `extractAndPublishText`, with the scan-reading loop from #176), memory retries per scope, `diagnosticErrorTags` reads supabase-js `details` |
| Request id and `reporting_owner` (T5) | adapt | `x-request-id` gateway to backend, explicit owner marker, local only |
| Queue listeners (T6) | adapt | `consumerErrors.ts` reports to `observability/report` |
| Storage endpoint warning (T7) | adapt | Boot warning; browser upload failures go to the console |
| Outside Word notice (T8) | adapt | `word.openLittInWord`, `word.thisPageIsLittsWordAdd` in both catalogs, "LiTT" instead of "Mike" |
| Node floor 22.19 (T9) | adapt | `engines`, `.npmrc` engine-strict, `check-node-version.cjs` as `predev`/`prestart`; the Dockerfile `COPY`s `.npmrc` |
| Lean Supabase CLI stack, dev CORS, citation highlight, dependencies | adopt / adapt | `@sentry/*` lines taken out; lockfiles regenerated |
| Sentry (SDK, DSN, tunnel, budgets, community keys, envelope tests) and `desktop/` | reject | No net change for the deleted files. Rejected (invariant 11): no third-party telemetry |

15 new files imported `observability/sentry` or `sentryPrivacy`; they now import
`observability/report` and `observability/diagnostics`. `report.ts` gained
`markErrorHandled` and an `isReported` that walks the `cause` chain.

### 31.3 Disposition by commit

| Commit | PR | Subject | Disposition |
|---|---|---|---|
| `42be9204` | #776 | fix(sentry): name the network code behind a blank supabase-js failure | adapt |
| `ac5bc5f7` | #776 | Merge origin/main (05d9aebcd) into fix/blank-supabase-failure-code | adopt |
| `bc1e5250` | #776 | test(chat): pin find_documents' answer for a gateway supabase-js cannot reach | adapt |
| `92c043bf` | #776 | fix(chat): tell find_documents users the search is unavailable on a DNS failure | adopt |
| `02282929` | #776 | test(chat): keep the find_documents table's `code` column name so #777 merges clean | adopt |
| `454e2449` | #816 | fix(desktop): use bundled libpq for PostgREST | reject |
| `482a26aa` | #816 | test(desktop): preserve relative native fixture symlinks | reject |
| `50643830` | #844 + Dependabot | chore(deps-dev): bump @playwright/test | adopt |
| `f4b7f815` | #844 + Dependabot | chore(deps-dev): bump the priority-3-development group | adopt |
| `4d2c0e48` | #844 + Dependabot | chore(deps-dev): bump the priority-3-development group | adapt |
| `5551287b` | #844 + Dependabot | chore(deps): bump the priority-3-actions group with 3 updates | adopt |
| `7ac77f09` | #844 + Dependabot | chore(deps-dev): bump the priority-3-development group | adapt |
| `4b89d573` | #844 + Dependabot | chore(deps): bump the priority-2-production group | adapt |
| `ab3d9b14` | #844 + Dependabot | chore(deps): bump the priority-2-production group | adapt |
| `ceee765f` | #844 + Dependabot | chore(deps): bump the priority-2-production group | adapt |
| `a5c147d6` | directo #840 | fix(docx): paint citation highlights instead of selecting the quote (#840) | adopt |
| `5edea69e` | #816 | Merge pull request #816 from lawyered0/fix/bundle-macos-postgrest-libpq | reject |
| `efcbab13` | #776 | Merge pull request #776 from open-legal-products/fix/blank-supabase-failure-code | adapt |
| `e8df4400` | #844 + Dependabot | Merge Dependabot #835 (dependabot/github_actions/priority-3-actions-9bb51a497a) | adopt |
| `e99f8977` | #844 + Dependabot | Merge Dependabot #832 (dependabot/npm_and_yarn/priority-3-development-43e562a727) | adopt |
| `17da9540` | #844 + Dependabot | Merge Dependabot #839 (dependabot/npm_and_yarn/backend/priority-2-production-1a2162253b) | adapt |
| `463fe229` | #844 + Dependabot | Merge Dependabot #833 (dependabot/npm_and_yarn/backend/priority-3-development-1405ea60f5) | adopt |
| `d0e521c3` | #844 + Dependabot | Merge Dependabot #838 (dependabot/npm_and_yarn/frontend/priority-2-production-a07f5e6af5) | adapt |
| `7aabde2b` | #844 + Dependabot | Merge Dependabot #836 (dependabot/npm_and_yarn/frontend/priority-3-development-3534a43e73) | adapt |
| `c9659553` | #844 + Dependabot | Merge Dependabot #837 (dependabot/npm_and_yarn/word-addin/priority-2-production-7383fb9cc2 | adapt |
| `71fe0ddf` | #844 + Dependabot | Merge Dependabot #834 (dependabot/npm_and_yarn/word-addin/priority-3-development-021d045ae | adapt |
| `b8490837` | #842 | refactor: clarify error reporting ownership and separate repeat budgets | adapt |
| `d1a59532` | #844 + Dependabot | test(frontend): update the WarningPopup markup for lucide-react 1.70 | adopt |
| `4a731466` | #844 + Dependabot | test(frontend): expect jsdom 31's canonical transform values | adopt |
| `bd719ea6` | #842 | Restore the shared-project 50-event ceiling by resolved destination | reject |
| `f54487bf` | #842 | Match pinned Sentry grouping when budgeting repeated failures | reject |
| `859b576c` | #842 | Merge pull request #842 from open-legal-products/codex/sentry-reporting-infrastructure | adapt |
| `2292426b` | #845 | chore(dev): start only the Supabase services Mike uses in the CLI stack | adopt |
| `15563b68` | #845 | chore(dev): drop the config guard test and shorten the CLI stack docs | adopt |
| `3f1fbcb4` | #844 + Dependabot | Merge pull request #844 from open-legal-products/chore/deps-combined-2026-11-10 | adapt |
| `86922d2f` | #845 | Merge pull request #845 from open-legal-products/chore/lean-supabase-cli-stack | adopt |
| `2ada45fb` | #843 | Fix terminal failure ownership and consolidated Sentry error sources | adapt |
| `69eb84bf` | #843 | Assert backend ownership in service failure responses | adapt |
| `8b30b3d4` | #843 | Keep repeated unknown SDK warnings visible to the transport | adapt |
| `fa15c661` | #843 | Carry auth reporting ownership and preserve distinct gateway stream defects | adapt |
| `8fdeca12` | #843 | Assert reporting ownership on the diagnostic test endpoint | reject |
| `8e599aea` | #843 | Verify explicit reporting ownership in Word browser envelopes | reject |
| `8ee8eab9` | #843 | Preserve request correlation for gateway response failures | adapt |
| `0be9184a` | #843 | Keep organization model credential failures visible | adapt |
| `f0376fb0` | #843 | Preserve memory retries across independently failing scopes | adapt |
| `91783e05` | #843 | fix: correct error ownership and deterministic failure handling | adapt |
| `9f2bb86c` | #843 | fix(llm): recognize each provider's own "not this model" verdict | adapt |
| `b98a5d08` | #843 | test(tabular): model who accounted for a rejected key in the worker frame | adapt |
| `2e461ab2` | #843 | fix(tabular): stop retrying unreadable source documents on the Postgres queue | adapt |
| `d91cc93f` | #843 | docs(observability): state the limits of the daily ceiling and Redis escalation | reject |
| `94031e76` | #843 | fix(llm): do not read a URL path segment as a model-access verdict | adapt |
| `2be013f3` | #843 | Merge pull request #843 from open-legal-products/codex/sentry-backlog-fixes | adapt |
| `a67fe268` | #861 | chore(sentry): point default reporting at new community client keys | reject |
| `54c2cb59` | #861 | Merge pull request #861 from mlx51/chore/rotate-community-sentry-keys | reject |

### 31.4 Interface text

Two new messages (`word.openLittInWord`, `word.thisPageIsLittsWordAdd`) in
`en-US.json` and `es-MX.json`. No decision depends on a translated label.

### 31.5 Dependabot

The eight bumps of #844 are in; open LiTT Dependabot PRs for the same packages
are closed after the merge.

## 32. Cycle 2026-11-16 (cycle 12)

Pin `3edd321ace14670e227eee57b103964afd702ac1` (ancestor of `upstream/main`;
`upstream/main` is not merged), 119 commits after the cycle 11 pin. Owner
approval 2026-11-16: groups 1 to 10 in, group 11 (Sentry) and group 12
(CourtListener) rejected. Branch `sync/upstream-c12-20261116`, on `origin/main`
with #202 (citation check for tabular cells, tabular chat and playbooks) in.
Intake: `artifacts/upstream-intake-20261116/`; evidence:
`artifacts/upstream-sync-c12-20261116/`.

### 32.1 Disposition by group

| Group | Disposition | What stays |
|---|---|---|
| 1 Citations and connectors | adapt | Upstream's hyphen-break and page-range fixes and partial connector batch results; LiTT's `citationSupport` hooks stay where `verifyCitations` ran (chat, tabular cells, tabular chat, playbooks). `ToolCallBatchResult` keeps completed calls when Stop interrupts a later one. |
| 2 Code cleanup | adopt | Unused exports made local (`AccessEditor`, `PersonFilter`), except `AUTH_ERROR_SENTENCES` that the drift test reads. |
| 3 Documents and downloads | adapt | Streamed downloads through the storage facade; ZIP name collisions; edit-resolution race. No filesystem storage driver and no signed download route (LiTT has none). The training-release gate (`assertVersionReleasable`) runs before any byte leaves. LiTT's `Untitled` rule for dot-only names kept. |
| 4 DOCX validation | adapt | Package validation with `invalid_docx_package`, `invalid_markdown_file`, `document_too_large`, mapped to es-MX sentences. |
| 5 Excel preview | adapt | Unsupported OLE and unreadable files fail at once, es-MX copy. |
| 6 Server diagnostics | adapt | Local logs only: poll-failure gate, boot warning, unreadable document is not a server error. `diagnostics.ts` takes the provider-failure vocabulary. |
| 7 Per-user key rejection in tabular | adapt | Rejected key explained, no retry; own gateway failures are not server errors. |
| 8 Account erasure batching | adapt | Batched deletes; the 24 Oct retention decision and private-matter checks unchanged. |
| 9 Chat Stop | adapt | Completed edits kept, audit lists changed documents, stopped subagent shown after reload; the stopped turn stays LiTT's `{ type: "stopped" }` mark, not the sentence. |
| 10 Playbook review atomic save | adapt | Migration `20261107_01_playbook_review_publication.sql` (calls LiTT's `create_document_version`, which stores the training seal); the review's version carries `training_author_user_id` and `pasante` stage. |
| 11 Sentry | reject | Files deleted; error handling goes to `observability/report` and `diagnostics`. `rg -iw sentry` over runtime code and `package.json` files: 0 (a plain `rg -i` also matches `ProgressEntry` and `webkitGetAsEntry`); no `@sentry/*` in any lockfile. |
| 12 CourtListener | reject | `courtlistener.ts`, its tests and event-block cases removed. |

### 32.2 Interface text

Stopped-state keys for connectors, document events, document search, web
activity and subagent groups, and the spreadsheet and upload failures, in
`en-US.json` and `es-MX.json`.


## 33. Cycle 2026-11-17 (cycle 13)

Pin `4cbf434e9b0517dd94b6d37b23fd1dd959d5c919` (`upstream/main` at the intake;
ancestor check done), 31 commits (21 without merges, 10 merges) after the cycle
12 pin `3edd321ac`. Branch `sync/upstream-c13-4cbf434e`, on `origin/main`
`1e11b983b`. Intake: `artifacts/upstream-intake-20261117/`. Owner decisions
2026-11-17: Legal Data Hunter deferred (not rejected); upstream support e-mail
rejected; dependency updates adapted without Sentry; Word add-in cleanup adapted.
The range touches no migration and no `schema.sql`: no access-function work.

### 33.1 Disposition by topic

| Topic | Disposition | What stays |
|---|---|---|
| Legal Data Hunter (11 commits: 10 listed below and merge #425) | defer | No net functional change: the merge takes LiTT's side and a separate commit restores `origin/main` for every file the LDH commits touched and removes the files they added (list in `artifacts/upstream-c13/ldh-files.txt`). No preset connector, no new third-party host, no new UI strings, no change to the 60,000-character MCP result cap. Next topic re-applies it from the commits below. |
| Support e-mail `support@mikeoss.com` (`a01eed1f1`, merge #900) | reject | `SUPPORT_EMAIL` stays `soporte@asteroitt.com` and the 11 test/story files keep LiTT's address. |
| Dependency bumps (#901, #902, #903, #904, #905, #908, #909) | adapt | Versions adopted in the root, backend, frontend and word-addin `package.json`; every `@sentry/*` line dropped; `@opennextjs/cloudflare` stays a frontend devDependency; LiTT-only packages kept (`@modelcontextprotocol/node`, `docxodus`, `next-intl`, `use-intl`). `@types/semver` stays in the backend devDependencies. The i18n runtime chain moved with the upstream lockfile (`frontend/package-lock.json`, verified against `1e11b983b` and `aee9e77f9`): `use-intl` 4.14.9 → 4.15.1, `intl-messageformat` 11.2.15 → 12.2.0 (major version), `icu-minify` 4.14.9 → 4.15.2. Lockfiles regenerated (`npm install --package-lock-only`, Node 22): 0 `@sentry` in any lockfile. `scripts/audit-allowlist.json` unchanged; `node scripts/audit-gate.mjs` passes in root, backend, frontend and word-addin. |
| Word add-in cleanup (#898) | adapt | Removed `listProjectDocuments` (add-in copy), the singular upload wrappers and `markWordEditApplied`; no callers in the add-in. The web app's `uploadStandaloneDocument` and the backend `listProjectDocuments` are different symbols and stay. |

### 33.2 Deferred Legal Data Hunter commits (to re-apply later)

`b24fce3f3`, `0afc39d83`, `67b18d954`, `4041c1577`, `1764ed506`, `095f64985`,
`b1f3e664c`, `a4b3cda52`, `c2ce09730`, `9749b8a6f` (merge `b9cb54f6d`, PR #425).
`b1f3e664c` also touches the `sourceDocuments` files that LiTT deleted with
CourtListener (modify/delete: the deletion is kept).

### 33.3 Conflicts

36 `CONFLICT` lines: 33 `content` and 3 `modify/delete`. LiTT's side kept for
the 3 `sourceDocuments` files (deleted), the LDH files and the support e-mail
files; `package.json` merged by hand (above); `mikeApi.ts` (Word add-in) keeps
LiTT's functions and drops the unused one.

### 33.4 Watch

The 23 version downgrades relative to `main` (frontend 16, word-addin 7) are byte-identical to
the upstream lockfile resolution at the pin (reviewer `t_d6dc82cd` on PR #234). None is a
direct dependency. Only `@napi-rs/canvas` (1.1.1 to 1.1.0, optional, used by pdf.js) is a
production dependency, and it is not in the image. No advisory and no test covers the delta.
Watch for a native render failure; no code change.

## 34. Cycle 2026-12-03 (cycle 14, one change for the whole range)

Pin `9e28a807efe3e8a85962d5aa7a66cf982f006876` (`upstream/main`; the whole
tip), 163 commits after `da5d0a515`, merged in two steps on one branch
(`sync/upstream-c14`): the merge of `311cd3d21` (66 commits, PR #910) and then
the merge of the tip (97 commits). Intake: `artifacts/upstream-intake-20261203/`;
plan: `artifacts/upstream-c14/PLAN.md`. Owner decisions 2026-12-03: topics T01,
T03 to T16 approved; T17 to T20, Legal Data Hunter and `run_script` deferred;
the hosted one-click deployment and the Sentry fix rejected; the license stays
AGPL-3.0-only (legal opinion received).

### 34.1 Disposition by topic

| Topic | Disposition | What is in this change |
|---|---|---|
| T03 error notices (#913, #916, #887) | adapt | Gateway limit hook is a local no-op; refusal wording and `provider_account_refused` code; diagnostics keep the catch-all type out of the labels. Sentry privacy files stay deleted. |
| T04 no withdrawn answer (#919) | adapt | LiTT's reader check gates the replayed citation quotes (§30). |
| T05 tool-call schema check (#914) | adopt | `pi-schema` 1.5.2, mode `log` by default, docs say LiTT. |
| T06 picked documents stay readable (3881bc187, e971731a3) | adapt | Only the reader's own `ask_inputs_response` ids are read back, and each still goes through the per-document access verdict. UUID check on message files. |
| T09 web results as pills (#930) | adapt | Server no longer emits the cited-sources list; pills and globe icon; strings through the catalog. |
| T16 review and chat caches (#921) | adapt | Cell revisions and lazy cell loading behind LiTT's read-time checks (§30); migration `20261116_01_tabular_cache_revisions.sql`. |
| T01 maintenance (#928, tests, `bun.lock`) | partly | Test and lockfile commits taken where LiTT has the file; `25d51254a` (Next.js build cache) not taken because its action is not pinned by digest; the 00609258e image workflow stays deleted. |
| T02 dependency advisories | not here | Done in LiTT's own PR #432; upstream's lockfiles and allowlist are not copied. |
| T07 password reset second factor | not here | Hand-ported in PR #433 (§35); LiTT's files kept. |
| T14 smaller images (#949) | no net change | LiTT's Dockerfiles already have a build and a runtime stage on a digest-pinned base; none of the files changes. |
| R1 to R9 | no net change | LiTT's versions kept (`#340`, `#342`, `#385`, `#410`, C2, `mayWatchRun`). Only `20261118_01_connector_write_approval_default.sql` (a no-op while the default is true) and its replay test are added. |
| T08 sign-in buttons at first paint (#926) | **ported** (`feat/upstream-followups-ui`) | LiTT's login and sign-up pages are kept. Their layouts read LiTT's own `/auth/providers` on the server (cached 60 s, no hosted setup options) and `useAuthProviders` draws Google and SSO from the first render; the browser's answer still wins and `inviteOnly` still waits for it. Tests: `hooks/useAuthProviders.test.ts` (hinted routes), `lib/authProviderHint.test.ts`. |
| T10 a title on every notice | **ported** (`feat/upstream-followups-ui`) | `showToast`, `notifySuccess`, `notifyInfo` (now `(title, message?)`), `NoticeCardUI` and `WarningPopup` require a title, and a toast with buttons also has a message. `notifyError`, `WarningPopup`'s contract and `describeError` are unchanged. Every caller got a title through `t(...)` (new strings in en-US and es-MX; short confirmations lost their full stop), including the Word add-in's support hand-off (`supportHandoffResult` returns `title` and `message`). The notice restyling, icons and header changes of `9915d61f4` are not part of this theme. Tests: `useAssistantChat.retry.test.ts` (Chat closed / Message replaced), `wordAddin/supportHandoff.test.ts`, `wordAddin/useWordAssistantChat.retry.test.ts`, `storageSpaceNotice.test.ts`, `ToastUI.test.tsx`. |
| T11 workspace in My activity (#947) | **ported** (`feat/upstream-followups-ui`) | Read-only: `auditExport.ts` accepts `workspace` (`personal` or an organization id) for personal activity, refuses it with `org_id`, names each row's organization (`org_name`, only for the caller's own rows) and adds `workspace,organization_id` to the personal CSV; nothing written to `audit_events`. «Mi actividad» shows a Workspace column and filter (only with an organization) and the event details name it. The Application to Feature rename is not taken. Tests: `lib/__tests__/auditExport.test.ts` (describe «personal activity workspaces»), `auditPresentation.test.ts`, `my-activity/page.test.tsx`. |
| T12 tabular recovery (#951, `087659e53`) | adapt (follow-up PR) | Ported after the cycle with LiTT's `stillAuthorized`, read-time and claim checks kept (§30); the review view stops its stale reconciliation reads. |
| T13 tool activity counts (#924) | adapt (follow-up PR) | Counts of tool-call check outcomes as one local `[tool-activity]` log line (§30), `log.info`/`log.warn` over the console, flush at shutdown. No Sentry SDK, no `SENTRY_*` variable, no network sink; the Sentry logs forwarder, the `logContract` source test and the console-to-logger codemod are not taken. `run_script` counters stay with P2. The R4 part was already in LiTT. |
| T15 sidebar, settings overview, table redesign | **ported (adapted)** | Hand-ported from the designer's plan (`artifacts/t_cfd62272`): compact sidebar with the workspace switcher on the workspace line, icons on every Settings tab, plain table pills with one 24 px line and joined rows, the tabular review on a sheet beside its chat, the playbook as one card with Run, workflow asset selection, the shut share field, LiTT's own DOCX open warning. Not taken: the Settings regrouping (#932, still deferred), the Settings overview as the desktop landing, and the pieces the plan discards. |
| T17 citations registered first (#931, #965) | **adapt, in stages** (owner decision O12, 2026-12-09; was defer) | Stage 1 (web chat and matter chat) and stage 2 (Word chat, tabular review, the old `<CITATIONS>` path removed) are ported by hand in §37; the removal commit above stays in history and nothing of it is reverted wholesale. Only the bubble (T18-B) is still open. Removed earlier in its own commit: `d403a70b4 8d56ace86 faf3f9f7c c3859f68a 1f39f630f a7e245c18 c080018dc 4ad267a6e`. |
| T18 native tracked-changes engine | **rejected engine; LiTT option B** (stage 1 shipped; stage 2 part 1 shipped: insert and delete whole paragraphs keeping list numbering, and «volver a la versión anterior», one version per assistant reply; stage 2 part 2 shipped: assistant-written Word comments, web (isolated op) and Word add-in (`insertComment`, WordApi 1.4), and the standalone assistant page settles the document panel before «volver a la versión anterior»; stage 2 part 3 shipped: the screen improvements, adapted (i) change bubble and decision by every revision id of one change, (ii) right-click Accept/Reject in the viewer's read mode for `content.edit` only, (iii) chat card ↔ document decision sync through the existing accept/reject route, no new route; plus one XML validator for all edit kinds. **T18 is complete under option B** (see «The change on screen» in [document-editing.md](document-editing.md)) | Upstream's engine runs inside the API process with no size, time or memory limit, adds a backend dependency on the editor's package and needs the same version on both sides. LiTT edits Word files in the isolated parser process with the `docxodus` already pinned for comparison, and delivers the Word comforts one by one (font and «format like», clean copy first). Removed in its own commit: `7b93e3ea5 be4b5d285 0cd80a2f5 8f8b578ea ff96ff557 1835f401a 5b838527b 502ac768f 2b729f94e e92d1993b 4dd55a76e 7a3a60c05 561b5ecf3 59fb3a044`. |
| T19 firm-chosen defaults and Settings regrouping (#932) | **defer** | Removed in its own commit: `74745a6f4`. LiTT's Settings map is unchanged. |
| T20 Word chats in the firm space (#652) | **adapt, without the organization purge** (owner decision O13, 2026-12-09; was defer) | A Word chat is born in the workspace the person chooses, Personal or a firm they belong to, with a workspace selector in the add-in's Settings. Upstream's redefinition of `purge_expired_organizations()` is **not** taken: the stub that returns 0 stays and a firm still cannot be deleted. See §38. Removed earlier in its own commit: `25c76a81b`. |
| P1 provider-backed legal sources (#910) | **defer** | `206a30aa7 fb75bece3 bd996cefa 7b3912545 b5289742d bc2a6e338` and merge `311cd3d21`. |
| P2 `run_script` (#915, #922) | **defer** | `46613ac33 c8b555f61 6e65ae740 f986afec7 df634f6a6 370696b0d 220579a67 ad9e5d31a f3da169c2 da344fed5 74c87777e 2171a440b`, merges `4f27aee85`, `90180ec3e`. |
| X1 hosted one-click deployment (#917) | **reject** | Contradicts the owner's recorded decisions (2026-12-03): own server with Compose, beta by invitation. |
| X2 Sentry AI integration fix (#990) | **reject** | Contradicts the owner's recorded decision (2026-12-03): no telemetry to third parties; the file stays deleted. |
| D1 relicense of MikeOSS to MIT | owner decision | `LICENSE` and every `license` field stay AGPL-3.0-only. `LICENSES/MIT-MikeOSS.txt` carries upstream's MIT text byte for byte from `ba46f592b`, and the README attribution says so. |

(T08, T10 and T11 were ported afterwards in `feat/upstream-followups-ui`; the rows say so.) "Held back" topics were approved: their hunks that merge cleanly were left out
too, because taking part of a redesign or of a logger leaves the code half
changed. Their commits are listed in `artifacts/upstream-intake-20261203/classification.json`
and are the next intake's first items.

### 34.2 Conflicts

331 `CONFLICT` lines against `da5d0a515` for the whole tip. The deletions stay
(workflows for desktop and image publishing, CourtListener and legal-source
tests, Sentry files). Files only deferred, rejected or already-in-LiTT topics
touched took LiTT's side; the rest were merged by hand as listed in §30.

### 34.3 Watch

- `f3da169c2` fences the names in the review chat prompt; it left with P2, so
  the review chat prompt builder is unchanged from `main`.
- `TOOL_INPUT_VALIDATION=log` is the default: nothing is refused until an
  operator sets `enforce`.
- The new migrations `20261116_01_tabular_cache_revisions.sql` and
  `20261118_01_connector_write_approval_default.sql` are added in filename
  order; `get_tabular_review_history_status` still filters through
  `review_access_role`.

## 35. Ports made between cycles

| Upstream | LiTT version | What to keep when a cycle brings the same files | Test |
|---|---|---|---|
| Password reset for an account with a second factor (intake 2026-12-03, T07; upstream `7bdd9d0f6` and `1b27fafc0`, PR #890) | Ported by hand, frontend only. A recovery link opens a first-level session; the auth server already refuses a password change from it for an account with a verified authenticator (`insufficient_aal`). `frontend/src/app/reset-password/page.tsx` now answers that code, or `mfa_verification_required`, by opening the existing `MfaVerificationPopup` and then saving the same password; dismissing the prompt keeps the form and says the code is needed. An account without a second factor sees no change. Upstream also put `requireMfaIfEnrolled` on `PATCH /auth/password` (a 403 `mfa_verification_required` before the call to the auth server) and added the same prompt to Settings > Set password: neither is taken here (see `followups.md`). Strings: `auth.resetPassword.enterCodeToSetPassword` and `auth.resetPassword.codeRequired`. | The page keeps its own `savePassword` retry and its popup; take LiTT's `page.tsx` and `page.test.tsx` on conflict. Do not replace the `t(...)` strings with upstream's literals. | `frontend/src/app/reset-password/page.test.tsx` (“asks for the verification code … and then sets the same password”, “keeps the form and says the code is needed when the prompt is dismissed”, “does not ask for a code when the account has no second factor”) |
| Provider-backed legal sources (cycle 14, P1 deferred; upstream `206a30aa7`, `fb75bece3`, `bd996cefa`, `7b3912545`, `b5289742d`, `bc2a6e338`, merge `311cd3d21`, PR #910, and the Legal Data Hunter commits of §33.2) | Taken by hand, not merged (the commits assume CourtListener's removed files). Taken: the provider registry (`modules/source-documents/sourceDocuments.providers.ts`), the provider contract and the facade (`sourceDocuments.types.ts`, `.service.ts`), the `/documents/:id` route that reads a source again, the request-scoped source (`chat/engine/tools/externalSources.ts`: handle, verbatim quote rule, citation hint), the citation of an external source in `citations.ts` and its exact end-of-turn check in `verifyCitations.ts`, `McpCallRecord` and `executeMcpToolOnServer` in `lib/mcp`, the panel pieces (`documentCapabilities`, `LegalSourceIcon`, hydrate-on-open in `useResolvedPanelDocument`, the exact highlight in `CaseView` and `highlightDocxQuote`, source links named by the client) and the contract fields `provider` and `quote_verification`. Not taken: CourtListener's provider, Legal Data Hunter's provider and constants, `courtlistenerTurnState`, the 200,000 cap as a constant (it is a registry field), the e2e spec. Changed for LiTT: the address of a source is deployment configuration (`LITT_LEGAL_SOURCES`), not code; the first source is ContextLex MX (`lib/legalSources.ts`, `sourceDocuments.contextlex.ts`) with a closed read-only tool list, a per-workspace switch (off by default) and a failure label the server sets. Legal Data Hunter stays deferred; it would be a second registry entry. Added: `legal_source` on a panel document (what was searched, when, accredited validity, the end-of-turn check), `validate_citation` run by the server for every cited provision (`chat/engine/legalSourceChecks.ts`), and no subagent is offered a source's tools. Migration `20261203_01_litt_legal_sources_flag.sql`. | On a cycle that brings the same files: keep `isCanonicalSourceUrl` instead of a constant comparison, keep `legalSourceBlocked` and the offer filter in `lib/mcp/servers.ts` (`buildUserMcpTools`, `resolveCallableTool`), keep `createCitation` returning null for an external source whose quote is not verbatim, keep `checkLegalSourceCitations` before the final citations event, and keep the failure fields on the MCP tool event. Take LiTT's side of `useResolvedPanelDocument.ts`, `CaseView.tsx`, `DocumentTitleRow.tsx` and `AssistantMessage.tsx`. | `backend/src/lib/legalSources.test.ts`, `backend/src/lib/mcp/servers.legalSource.test.ts`, `backend/src/modules/source-documents/__tests__/sourceDocuments.contextlex.test.ts`, `backend/src/modules/chat/engine/__tests__/contextlexSources.test.ts`, `backend/src/modules/chat/engine/__tests__/legalSourceChecks.test.ts`, `backend/src/modules/orgs/__tests__/orgs.legalSources.test.ts`, `frontend/src/app/components/assistant/AssistantMessage.legalSourceFailure.test.tsx`, `frontend/src/app/components/shared/LegalSourceInfo.test.tsx`, `frontend/src/app/components/assistant/CaseView.test.tsx` (“highlights the cited passage exactly”) |
| The firm sets defaults for the models behind titles, tabular reviews and memory curation, and web search in its workspace (upstream PR #932, commit `74745a6f4`, deferred in the 2026-12-03 intake and not merged) | Ported by hand: the firm-side idea only, with no regrouping of Settings. LiTT keeps «Ajustes» (personal) and «Ajustes del despacho» apart; quick actions and response details stay personal. New firm tab «Modelos y búsqueda del despacho» (`OrganizationModelsSearch`, `/organizations/:orgId/settings/models-search`, owners and administrators, second factor when enrolled); `GET`/`PUT /orgs/:orgId/model-defaults` (`orgs.modelDefaults.ts`), one insert-only event per change (`org.model_search_defaults.changed`, with the old and the new value); storage `organizations.model_search_defaults` (migration `20261204_01_litt_firm_model_search_defaults.sql`, `schema.sql`). In the firm's workspace `getUserModelSettings` applies `lib/firmModelDefaults.ts`: the member's own title, tabular or memory model stands when the firm offers it (its keys and router lists), otherwise the firm's default, otherwise none; web search is off for everyone when the firm turns it off and can be tied to one service the firm has an enabled key for, applied only to the families the member has on; `GET /orgs/:orgId/model-defaults` also returns `effective_tabular_model`, which preselects new reviews. There is no firm subagent model: chat subagents run only on the user's routes or the conversation's model, and `subagent_model` is neither read nor accepted for the firm; the personal space is untouched and a conversation keeps its own model (rule 7). Members' «Preferencias de modelos» and «Búsqueda web» say what the firm limits (`FirmModelsNotice`). **«Modelo de Donna» (D-MODEL, 2026-12-05)**: one more key of the same column (`donna_model`, no migration of that column), owner/admin only, accepted only on a key the firm itself saved (`donnaModelOffered`); it is not a member's fallback; `resolveDonnaChannelRoute` runs email a direct rule delivered on it alone and fails closed (migration `20261205_16` adds the inbox reasons `donna_model_missing` and `donna_key_missing`). | On a cycle that brings `user.settings.ts`: keep the `applyFirmDefaults` call at the end of `getUserModelSettings` and the `loadFirmDefaults` read beside the others. Keep `ModelPreferenceDropdown` as one shared component. Do not adopt the Workspace/Personal regrouping. | `backend/src/lib/__tests__/firmModelDefaults.test.ts`, `backend/src/modules/user/__tests__/user.settings.test.ts` («inside a firm's workspace»), `backend/src/modules/orgs/__tests__/orgs.modelDefaults.test.ts`, `backend/src/__tests__/integration/orgsStepUp.routes.test.ts` («firm models and web search»), `frontend/src/app/components/organizations/OrganizationModelsSearch.test.tsx`, `frontend/src/app/components/settings/FirmModelsNotice.test.tsx` |
| Email intake (MikeGC `open-legal-products/mikegc`, commit `a2a520710e7fd3412fd50c10db500acd8645fd41`, AGPL-3.0-only; Donna layer 5, slice 1, 2026-12-04) | MikeGC reads a mailbox through the Graph and Gmail APIs and replies; it has **no IMAP**. LiTT reads a firm mailbox over IMAP (`imapflow`, `mailparser`) and never replies. Ported by hand from `backend/src/modules/intake/intake.mail.ts` and `intake.inboundPayload.ts`, modified: `isAutomaticMail`, `senderAuthenticated` (LiTT reads only the `Authentication-Results` header of the mailbox's trusted authserv-id; MikeGC's reads the first header whatever its authserv-id), `normalizeMessageId`, the header helpers, `cleanText` and `clip`, in `backend/src/modules/email-intake/emailIntake.headers.ts` (the MikeGC notice is in its header; the README Attribution says so). Nothing else of MikeGC's intake is taken. | When a cycle brings `backend/src/modules/intake/intake.mail.ts`, do not merge it over this file: compare the header rules by hand. Replies, receipts and the Graph and Gmail clients stay out. | `backend/src/modules/email-intake/__tests__/emailIntake.pure.test.ts`; `docs/email-intake.md` |

## 36. Cycle 2026-12-07 (cycle 15, reviewed ports; no merge)

Pin read: `upstream/main` `72266139d777539ca8404b815402b87b19760d92`, 7 commits after
`9e28a807efe3e8a85962d5aa7a66cf982f006876` (the cycle 14 tip). Intake:
`artifacts/upstream-intake-20261207/`. Nothing is merged: the pieces below are ported by hand
on `chore/upstream-cycle-15`, and the pin does not move. Decisions follow the §16.3 rows
«Desktop app», «Third-party telemetry» and the security rules of `AGENTS.md`.

| Upstream | Disposition | What is in this change |
|---|---|---|
| `f81661bef` #991, uploads: one claim loop per worker, idle backoff | **port** | `uploads.claimLoop.ts`, `uploads.wake.ts`; the worker claims for all slots, polls an empty queue at 1 s doubling to 15 s, and is woken by the API (same process) or by its own retry time. A standalone worker (`src/worker.ts`) keeps a 1 s poll. LiTT's `report` seam and log wording kept. Tests: `uploads.claimLoop.test.ts`, `uploads.processing.test.ts`, `workerRuntime.roles.test.ts`. |
| `f81661bef` #991, member removal as `service_role` | **port** | New stem `20261207_03_litt_member_removal_auth_probe.sql` (`security definer` on `cleanup_removed_org_member_overrides()`), same line in `schema.sql`; opt-in `memberRemovalAuth.postgres.test.ts`. Upstream's `20261201_40_…` is not used. |
| `f81661bef` #991, Word workflow no longer saves on open | **port** | `setEditable(!readOnly, false)` in `WorkflowPromptEditor.tsx`; e2e `opening a workflow and leaving it saves nothing` added (`word-addin/e2e/workflows.spec.ts`). The `workspaces.spec.ts` change is not taken: LiTT has no such spec. |
| `f81661bef` #991, **narrower second factor** (personal provider keys, connectors, Google, CourtListener and every playbook write lose `requireMfaIfEnrolled`) | **reject** | With the hunk applied, 8 guard tests fail: `membershipStepUp.test.ts` (playbook share and revoke-share are sharing writes; playbook delete and source delete destroy documents), `connectors.routes.test.ts` (four routes that LiTT asks the code on), and the new `ownKeysConnectorsPlaybooksStepUp.test.ts`. The code stays where LiTT asks it. The new test pins that. The web changes of the hunk (`ApiKeyField`, `PersonalProviderKeys`, connectors page) are not taken either: they only make sense without the server guard. |
| `f81661bef` #991, CI skips draft PRs | **defer** | Ten workflows to compare one by one against LiTT's (CI run time, TD-024); no security effect. |
| `ed68425da` #998, one notice for a rejected key | **port** | `useAssistantChat.ts` and `TRChatPanel.tsx` raise no second failure notice when the code is `invalid_api_key` (and, in the assistant chat, the request is the current one); LiTT's `t(...)` strings kept; tests `useAssistantChat.retry.test.ts`, `TRChatPanel.errorFrame.test.tsx`. |
| `2dea0017a` #992, dompurify 3.5.1 | **wait** | Published 2026-12-02; the dependency rule asks for 7 days. Own PR `chore/deps-dompurify-3.5.1` on or after 2026-12-09. |
| `72266139d` #1008, `0b6842f36` #1006 (Mac desktop app) | **reject** | No desktop app. |
| `c7506bff4` #995 (Pi model layer for the desktop app) | **reject** | Second implementation of `StreamChatParams` for the desktop runtime only; web deployments are unchanged by it. |
| `4cb9ff705` #994 (Sentry release names) | **reject** | No telemetry to third parties. |

### 36.1 Watch

- `docs/UPSTREAM_POLICY.md` still names the cycle 13 pin; the cycle 14 merge made `9e28a807e` the pin.
- A later upstream commit that removes `requireMfaIfEnrolled` from the files above is to be judged
  with `ownKeysConnectorsPlaybooksStepUp.test.ts` and `membershipStepUp.test.ts` before anything else.

## 37. T17, citations recorded before the answer (stages 1 and 2, 2026-12-09)

Owner decision O12 (2026-12-09): T17 is approved, adapted by stages, with LiTT's verification kept.
Nothing is merged: the commits of §34.1 stay in history as removed, and the parts below are
ported by hand (stage 1 on `feat/t17-cite-sources`, stage 2 on `feat/t17-stage2-word-tabular`). The pin does not move.

### 37.1 Disposition by commit

| Upstream | Disposition | What is in this change |
|---|---|---|
| `d403a70b4` #931 (with #946, #943), `cite_sources` in place of the `<CITATIONS>` block | **adapt** (web chat and matter chat) | `chat/engine/citeSources.ts` is LiTT's: the document variant of the tool, the recorder (50 citations, refs without gaps, `drop_refs`, one read of each document per call), `unrecordedMarkerRefs`, `onlyAddingRefs`. Quotes are checked with LiTT's `verifyCitations`; an unknown document is refused before any read. **Stage 2:** the tabular variant (`tabularCitations`, `CITE_TABLE_CELLS_TOOL`) and the Word variant (the active document, the shared document kind) are in. Not taken: the case variant and CourtListener (removed in LiTT), the rule that a filename shared by two documents cannot select one (LiTT's first-match rule and its test stay), and the canonical `doc_id` (the raw id is kept, as the Word chat expects it). |
| `8d56ace86`, `faf3f9f7c` tool calls are announced when the model starts writing them | **port** | `onToolInputStart` in `lib/llm/aiSdk.ts`, `providers.ts`, `types.ts`; `announceToolCall` in `streaming.ts`; the client opens the step at `citations_recorded_start` and marks an unfinished one as stopped on the final frame. |
| `c3859f68a` «from» label | **adapt** | The label and «from» are separate catalog strings (`assistant.eventBlocks.citations*`, en-US and es-MX). |
| `1f39f630f`, `a7e245c18`, `c080018dc` ask the model for citations the answer left out | **port** | The follow-up step lives in `streamAiSdk` (`followUp`), inside the same provider call and with the same model, key and options as the answer: no second route, no fallback. Notice wording, `onlyAddingRefs`, `FOLLOW_UP_FINISH_REASON`, no step after a tool-free last step, the provider's web search left out unless it ran. The count is logged with `log.info`, not to a third party. |
| `4ad267a6e` #965 one quote per citation, bubble in place of the panel cards | **adapt** (the rule, stage 2); **defer** the bubble (T18-B) | The rule is engine and prompt only and is in: the tool takes a flat entry with one quote (`quote`, `page`, `sheet`, `cell`), an entry listing several quotes is refused, a ref sent twice in one call is refused, and the prompts (web, Word, tabular, tool results) say «one marker, one entry, one quote». The stored and streamed shape is unchanged (`quotes` holds one element), so chats saved with several quotes still open and the panel's quote cards stay. Not taken: the bubble, the removal of the panel's edit and quote cards, and the dependency drop (T18-B). |

### 37.2 What LiTT keeps

- **Verification.** Every quote is checked when recorded and again at the end of the turn with the rest of the list; a quote not found stays recorded as unverified and the result tells the model to correct it or drop the claim. The Jev check and the legal-source check read the merged list as before (`scope.test.ts` unchanged).
- **Rule 2.** The previous answer's citations come back as `cite_sources` lines of the record only when `readablePriorRows` allows it; each quote and cell goes through `untrustedRef` (rule 13). A source the reader can no longer open is not served and is not verified.
- **Rule 7.** The repair step has no route of its own: it is one more step of the same provider call.
- **Word chat and tabular review (stage 2).** The Word chat records against its active document (`active-word-document`, in `docStore`), as before checked with `verifyCitations`; the tabular review records per cell (`COL`/`ROW` as `read_table_cells` shows them). A cell entry is refused when the cell is outside the review, was never read, or is empty; its quote is checked against the cell's summary when recorded and again at the end of the turn. `readableTableRowIds` (the question `read_table_cells` asks) is asked at the start of each `cite_sources` call and again at the close: a row the reader can no longer open is not recorded and not kept (rule 2), and a review that cannot be checked serves nothing. The turn asks it as the person who reads the table (`userEmail` is now handed to the engine, as `read_table_cells` already needed). A stopped or failed turn keeps what it recorded in both (`AssistantStreamError.citations`, saved by the routes).
- **Capabilities.** `cite_sources` is declared `["read"]` in `toolCapabilities.ts`: a turn a connected app drives holds it like any read.

### 37.3 Stage 2 (done, 2026-12-09)

Stage 2 moved the Word chat (`wordPrompt.ts`, `wordChat.routes.ts`, the add-in's `citations.ts` comment and its e2e) and the tabular review (`tabular.chatTurn.ts`, `tabular.chats.ts`, the cell variant of the tool) to `cite_sources`, and removed the old path in the same change:

- **Removed:** the `<CITATIONS>` prompts (Word, tabular, `citationReminder`, `citationHint`, `CITE_INSTRUCTION`, `earlierTurnsPrompt`); `parseCitations`, `parseCitationsWithDiagnostics`, `createPartialCitationParser`, `parsePartialCitationObjects` and the tag constants; the hiding of the block in `streaming.ts` (the held-back tail, the partial-block snapshots); `priorCitationsBlock`; `buildCitations`, `extractCitations`, `extractTabularAnnotations`, `parseTabularCitations`; `answerProse` and the block cut in `answerForBacking` and the delegate brief; `lib/textBlocks.ts` (its only reader was the block); the `CitationMode` type and the `citationMode` argument of `runLLMStream`, `enrichWithPriorEvents`, `buildMessages`, `citationHint` and `citationReminder`. A `<CITATIONS>` text a model writes now is ordinary text.
- **Moved:** `runLLMStream({ citationKind })` takes the kind of source (default: the conversation's documents; the tabular review passes `tabularCitations`); `buildStoppedAssistantMessage` takes the recorded `citations` instead of a builder; the Word and tabular stopped and failed paths use `err.citations`; the end-of-turn check is `finalize` of the kind (documents: `verifyCitations`, legal-source check and the Jev inputs, unchanged).
- **Visible change:** text deltas now reach the client at once (the last 11 characters were held back to spot `<CITATIONS>`), so the golden SSE recordings of the web chat and the matter chat changed in their `content_delta` framing, and their citation cases now cite through `cite_sources`.
- **Guard:** `backend/src/__tests__/noCitationsBlock.guard.test.ts` fails if the tag, the parsers, the replay of a block, the builders or `citationMode` come back to the backend or the add-in source.
- The tabular panel shows the recording step like the web chat (`TRChatPanel`, ported from #931); the bubble and the removal of the panel's cards stay with T18-B.

### 37.4 Watch

- A model that does not call the tool leaves plain `[N]` markers: the follow-up step asks once, and the number of answers that needed it is in the log (`chat/citations`). The measure the intake asked for (how many LiTT answers lose the block today) can be read from it after a week.
- Chats stored before this change keep their citations (the stored shape is unchanged); a stored citation with several phrases still opens.

## 38. T20, Word chats in a chosen workspace (2026-12-10)

Owner decision O13 (2026-12-09): T20 is approved with a workspace selector and without the deletion of
firms. Upstream `25c76a81b` (#652, continuation of #649) was taken by hand on top of the revert that
deferred it (`020b8931f`), file by file, with LiTT's own rules kept.

### 38.1 What is taken, adapted and left out

| Piece of upstream | Disposition | What LiTT has |
|---|---|---|
| `word_chats.org_id`, `on delete restrict`, the two indexes | adopt | Migration `20261210_01_litt_word_chat_workspaces.sql` (LiTT-named, re-runnable; upstream's file is **not** imported) and `schema.sql`. A firm is never deleted, so the restriction never fires. |
| `memory_source_org_id()` and `memory_source_allows_app_memory()` accept Word chats | adopt | Same bodies as upstream (the effective one reads `active_org_members`); a Word chat learns only for its author and, in a firm, only while an active member. |
| `purge_expired_organizations()` redefined to delete firms | **left out** | The stub of `20261023_12_litt_no_org_purge.sql` (returns 0) stays, with `soft_delete_organization` (0A000) and the `organizations_no_team_delete` trigger. The new migration does not mention them. Tests: `memorySql.test.ts` ("keeps the organization purge neutralised"), and the stack test (purge returns 0, a firm's deletion raises 0A000). Upstream's `delete from word_chats where org_id = org.id` line in the old schema copy is dropped too. |
| One attachment guard for web, project and Word chats | adopt | `lib/documentWorkspace.ts` (`findNewAttachmentsOutsideWorkspace`: documents, saved workflows and playbooks; stored history checked for Word); LiTT's `reportMissing` kept. `lib/wordWorkspace.ts` is gone. |
| `POST /word-chat` `org_id`, `GET /word-chat?workspace=`, `creatorCanReachWorkspace` | adapt | LiTT's governed route: the chat's firm goes to `governChatRoute` (rule 7: a key the firm allows, fixed for the conversation, no fallback), the egress records and the Jev turn; the hint start for Word takes `org_id` too, so a first-question hint never makes a Personal chat in a firm's pane. `resolveStandaloneOrgId` also refuses Personal to a firm-managed account, now in Word as on the web. Training: `resolveWordTrainingStage` is unchanged (the most junior stage across the firms), so a firm's Word chat never relaxes what a pasante owes. |
| Memory curator for Word chats | adapt | The word branch of `loadConversation` reads `org_id`, drops a chat whose author left the firm and checks the attachments against the chat's firm; `projectMemoryEvidence` (LiTT) is kept. |
| Workspace selection rules in `@mike/client` and `@mike/ui` | adapt, add-in only | `workspaceSelection.ts` and `useWorkspaceSelection.ts` are used by the add-in. The web app's `WorkspaceContext` and sidebar are **not** rewired onto them (LiTT's own `workspaceChoices`, `personalWorkspaceDisabled` and settled-state logic stay), and the shared `WorkspaceMenuUI` is not taken. Two definitions exist; each has its own tests. |
| Selector in the add-in | adapt | A **Workspace** card in Settings (es-MX and en-US through the catalog), shown when the person belongs to a firm; default is the last workspace used, else Personal; a managed account has no Personal. The pane is keyed by the workspace, so a switch drops what it held; existing chats keep their workspace. The greeting layout fix and `greeting.spec.ts` are not taken (LiTT's greeting does not measure). |
| `dataCleanup.ts`, `buildJsonExport.ts` | adapt | "Delete all chats" removes the Word chats of the active workspace only (Personal: `org_id is null`; a firm: that firm's) and no longer deletes the document rows; the account export lists each Word chat with its workspace and keeps judging the answers (`readableChatMessages`). Account erasure is unchanged: `word_documents` still go with the account, and with them every Word chat of the person, as `chats` do. No purge is assumed anywhere. |

### 38.2 Rules checked

- **Rule 1.** No route changes who can reach anything: choosing a workspace for one's own new chat grants nothing, the server re-checks membership on every request (`resolveStandaloneOrgId`, `resolveWorkspaceFilter`, `creatorCanReachWorkspace`), so no step-up is added; `membershipStepUp.test.ts` passes unchanged.
- **Rule 2 and private matters.** A Word chat in a firm is read through `readableChatMessages` (live gate): an answer drawn from a matter the reader cannot open stays behind. `buildDocContext` judges each attached document with `ensureDocAccess` (private matter included). No SQL access function is added or rewritten (only the two memory-source functions, which do not read documents), so `performance.*.sql` has nothing new to guard.
- **Rule 7.** Covered above; `wordChat.firmKeyJob.test.ts` fails if the firm is not passed to `governChatRoute` or if a refusal is retried on another key.
- **Residual.** «Revisar fundamentos» in Word still reads the Personal connection (the document button has no workspace); the chat in a firm uses the firm's.

### 38.3 Watch

- The next upstream cycle that touches `word_chats` or the purge must keep §38.1 first row and the stub: `memorySql.test.ts` fails otherwise.
- Two workspace-selection implementations (web and add-in) can drift; fold the web app in only with its `personalWorkspaceDisabled` rules carried over.

## 39. Group 1 of the 2026-12-14 intake (six topics, taken one by one)

Owner approval (2026-12-14): topics 1, 2, 3, 4, 6 and 7 of the intake in one small, low-risk change.
Intake: `artifacts/upstream-intake-20261214/`. Nothing is merged and the pin does not move; each
commit is a `cherry-pick -x` adapted by hand where LiTT differs. Left out on purpose: topic 5
(Dependabot), topic 8 (onboarding), the workflows to skills rename (`7ece3e932`), the usage page,
Sentry and desktop.

| Upstream | Disposition | What is in this change |
|---|---|---|
| `5831cbd17` #1044, uploads retry after 5 minutes, not 30 | **adopt** | Clean pick: `UPLOAD_JOB_LEASE_SECONDS` 30 to 5 minutes, temporary files keep an hour, one warning per abandoned job through LiTT's `reportError`. Tests: `uploads.processing.test.ts`. |
| `1f92dc79c` #1039, long connector tool names stay unique | **port** | `openaiToolName` keeps 22 characters of a long tool name and adds a six-character hash of the whole name. LiTT's 512-character input cut and `trimChars` are kept (§30). `outsideText.test.ts` adapted (names over 30 characters now carry the hash); new test for names that share their first 512 characters. A connector whose tools are already saved keeps the names stored in `user_mcp_connector_tools.openai_tool_name` until its tools are synced again (`servers.ts`). |
| `34f763394`, Other inside the dropdown | **port** | Taken as a whole file and re-translated: every label, the count (`{length} selected`, LiTT's own) and the three new strings (`back`, `addPracticeArea`, `useThisJurisdiction`) go through the catalog in en-US and es-MX. The half-entered state (`invalidGroups`, `validationError`, the practice step's inline error) goes away because an Other value is added whole. Applied before `0c5847638` because that commit is written on top of it. |
| `0c5847638`, one spelling per area, at most 20, IME-safe Enter | **port** | `splitPracticeAreas`, `areasFull` (new string `practiceAreasFull`), `MAX_PRACTICE_AREAS`; Enter while an input method composes is left to it. LiTT also matches a stored or typed area by its Spanish name. New server test for the limit of 20. |
| `75c252ce6` #1046, catalog repository renamed | **port, pointer only** | Default repository `Open-Legal-Products/mike-skills`; the dialog link and its catalog label, README, CONTRIBUTING, deployment guide, Compose comment and `.env.example`. `MIKE_WORKFLOWS_*` kept their names at this point; §43 renames them. A deployment that sets the old repository value is told to change it. |
| `8092167f0` #1003, text extraction fails once when the source file is missing | **port** | See §30. Not taken: the Supabase `isMissingObject` change (LiTT has no Supabase storage driver), `storageFailureClass`, the Sentry diagnostic tags and their privacy allowlists. |

### 39.1 Watch

- Superseded by §43: the skills rename was approved and taken; `MIKE_SKILLS_*` are the names now.
- A later upstream commit on `PersonalisationFields.tsx` is taken on top of this file; keep the catalog keys and the matching by the interface-language name.

## 40. Topic 5 of the 2026-12-14 intake: weekly Dependabot batches (2026-12-14)

Owner approval (2026-12-14): topic 5 after group 1. `e31199bdf` #1035 is taken as **adapt**, by hand
(the file differs too much for a pick): one npm entry with `directories` for the four LiTT workspaces,
groups `security-fixes`, `weekly-npm` (minor and patch), `weekly-npm-majors`, a seven-day cooldown and
`weekly-actions`; `SECURITY.md` follows. Kept from LiTT: no `/desktop` directory (no desktop app);
`docxodus` out of both weekly groups, so it still arrives alone (`docs/document-compare.md`); the
Docker base-image entry (now `weekly-images`, with the same cooldown) and its Node-major ignore. The
TypeScript-major ignore now covers every workspace, because ignore rules apply to a whole entry.
Older ledger rows keep the `priority-1/2/3` group names as history.

## 41. LibreOffice hardening, the pieces of `699030f02` (#1051) LiTT lacked (2026-12-14)

Owner approval (2026-12-14): bring the LibreOffice security change in before topic 5. One PR;
nothing is merged and the pin does not move.

| Piece of `699030f02` | Disposition | What LiTT does |
| --- | --- | --- |
| Parser as its own user (`EXTRACTION_USER_ID`, `mike-parser`) | already LiTT's | Own users `litt-api` and `litt-reader` (#345): `readerUser.ts`, `backend/Dockerfile`. Not taken. |
| One launcher with an allowlisted environment, run as the parser user | already LiTT's | `childProcessEnv` (#317) and `launchChild`; `libreoffice-convert` was already removed (#428). Not taken. |
| Profile that refuses linked content, macros and link updates and sends HTTP(S) to a proxy that is not there | **port** | `sofficeRegistryModifications` is written into the profile of every conversion, on every path (`docxToPdf`, `officeFileToPdf` and the reader helper all end in `convertOfficeFileHere`). The proxy is the manual type 2, as in upstream's later fix. |
| Importer named from the file's bytes; any other file is not given to LibreOffice | **port** | `convertibleKinds` and `--infilter=`, with the older generations and the fallback to the next importer, as in upstream's last two commits. LiTT converts `.docx`, `.doc`, `.pptx` and `.ppt` only, all kinds upstream accepts. What changes: a file whose bytes are another format (an OpenDocument file, HTML, a ZIP without a Word or PowerPoint part) is refused with `conversion_failed` instead of being opened by whatever importer LibreOffice picks. |
| Scratch directory removed afterwards | already LiTT's, kept | The profile directory is removed in `finally`; the reader's scratch directory is removed by the API (`removeReaderScratchLater`), the caller's work directory by the caller. |
| In-memory conversions get the upload deadline | already LiTT's | `docxToPdf` goes through the same `convertOfficeFile` and `uploadConversionTimeoutMs`. One deadline now covers the restart and the importer fallbacks. |
| Jail of hard links (`SOFFICE_JAIL_DIR`) and `chroot` | **defer** | The jail needs a backend that is root and holds `CAP_SYS_CHROOT`. LiTT's API runs as `litt-api` and keeps only `SETUID` and `SETGID` under `cap_drop: ALL` and `no-new-privileges`; LibreOffice already runs as `litt-reader`, with no capabilities and no access to the API's files or environment. Adding root and a capability to confine a process that is already unprivileged would widen the container's own privileges for little gain. Revisit if the reader ever has to see files it should not (for example a shared volume). |
| Process group at the deadline | already LiTT's | `convertOfficeFileHere` starts LibreOffice in its own group, except inside the helper, whose group the API ends. |

### 41.1 Watch

- A later upstream change to `convert.ts` is taken on top of `convertOfficeFileHere`; keep the reader helper split and `launchChild`.
- A document whose main Word part is not `word/document.xml`, or whose presentation part is not `ppt/presentation.xml`, is refused; that is upstream's rule too.

## 42. Sentry with LiTT's own account (2026-12-14)

Owner decision (2026-12-14): LiTT adopts Sentry with its own account; where the data is stored is a legal
question, not a technical one. It reverses the rule «no
telemetry to third parties (Sentry removed)» of §16 and `AGENTS.md`. The rule that replaces it: errors
may go to LiTT's own Sentry project, sanitized, off without a DSN, never Session Replay, never the
upstream project's account. Everything else is as before: no usage data, no analytics.

Source: `upstream/main` at the time of the port, adapted. The account is the owner's (org `asteroitt`;
projects `litt-server`, `litt-frontend`, `litt-word-addin`); the DSNs live in the secret store and
nowhere in the repository.

| Upstream piece | Disposition | In LiTT |
|---|---|---|
| `instrument.ts`, `observability/sentry.ts` | **adapt** | `src/instrument.ts` is the third import of the entry points (after `dotenv` and `logRedaction`; `log.test.ts` pins the order). `SENTRY_DSN` only: no `MIKE_SENTRY_DSN`, `SENTRY_DISABLED`, `SENTRY_INSTALL`, source-run rules, console bridge or process-warning reporter. The SDK's crash handlers are left out: `lib/processLifecycle.ts` reports and exits, and now flushes. |
| `observability/sentryPrivacy.ts` | **adapt** | Rebuilds every event and transaction from `diagnostics.ts` (LiTT's allowlist, extended by one `service` vocabulary and route words); mirrored byte for byte in `packages/client/src` with `sentryMirror.test.ts`. Dropped: logs and metrics (`telemetryItems`), console frames, pinned fingerprints. Added: transactions rebuilt without descriptions or data, because tracing is on at 0.1. |
| `observability/sentryVolume.ts` | **adapt** | The per-issue repeat budget and a daily ceiling (25 and 500 by default, configurable); the community 50-event ceiling and the upstream-DSN match are gone. |
| `report.ts` (LiTT) | **extend** | `reportError` and `reportMessage` write the unchanged `[report]` line, then send the same fields (`reported.ts` holds the registry both sinks share). |
| `packages/client/src/sentryEvent.ts` | **not taken** | Its job (scrubbing, release naming, install modes) is the boundary above plus `sentryConfig.ts`. |
| `frontend/src/instrumentation*.ts`, `sentry.{server,edge}.config.ts` | **adapt** | Start the SDK only with a DSN. `withSentryConfig` with `telemetry: false` and no source maps; the standalone trace include of upstream is kept. |
| `frontend/src/app/lib/sentryTunnel.ts`, `app/monitoring/route.ts` | **not taken** | The page's CSP opens `connect-src` to the origin of the runtime `SENTRY_DSN` and no other; the tunnel was only needed to hide upstream's destination. |
| `word-addin` `@sentry/react` init | **adapt** | `REACT_APP_SENTRY_DSN` baked at build; the pane's CSP opens the origin of the runtime `SENTRY_DSN`. No upload plugin. |
| `docs/sentry-data-audit.md`, `docs/observability.md` | **adapt** | One document, `docs/observability.md`, with the guarantees as a table of what is and is never sent. |
| `scripts/sentry-sink.mjs`, `sentryTestRoute`, the diagnostic-test route | **not taken** | Nobody sends test events from a laptop or a route. |
| Source-map upload in the Dockerfiles and `next.config.ts` | **not taken, later** | Needs `SENTRY_AUTH_TOKEN` at build; readable browser and add-in stack traces wait for it. |

Versions: `@sentry/node`, `@sentry/nextjs` and `@sentry/react` pinned at `11.27.0` (the latest at the
time; one version, enforced by `sentryPolicy.test.ts`). In SDK v11 `dataCollection` replaces
`sendDefaultPii`; every field is off.

### 42.1 What the next merge from upstream must do

The Sentry files now exist on both sides, so an upstream change to one is a content conflict, not a
`modify/delete`. Take the change only if it keeps every line below true; otherwise keep LiTT's file.

- No default DSN or `MIKE_SENTRY_DSN`; `SENTRY_DSN` is the only switch and empty means off.
- No `replayIntegration`, profiling, `captureConsoleIntegration`, structured logs or metrics.
- The transport boundary rebuilds events; a new field is added to the allowlist with the reason it cannot
  hold a client's data, in both copies.
- `diagnostics.ts` is mirrored: edit both or neither (`sentryMirror.test.ts`).
- `sentryPolicy.test.ts` stays green: it fails on a replay or profiling API, a project address in the tree
  or an `@sentry/*` import outside the files that install the boundary.

### 42.2 Watch

- Public statements that say LiTT sends no error reports to anyone (the landing page's «Sin telemetría de
  terceros» and the privacy notice) are the owner's to reword before a DSN is set in production.
- A later upstream commit that changes `diagnostics.ts` vocabulary: take the new words into both copies.

## 43. Workflows become skills (`7ece3e932` #1032, and the rest of `75c252ce6` #1046) (2026-12-15)

Owner decision (O37/O38, 2026-12-14): the name is «Skills» in both languages; take the rename of upstream as a
whole; MCP tools renamed with no alias; old routes are not kept. One real merge (three-way, `7ece3e932^` as the
base) of 385 changes: 335 clean, 18 content conflicts resolved by hand, 21 files LiTT does not have (desktop
left out), 16 added, 2 already present, 11 deleted upstream, 4 deleted upstream and edited by LiTT (their LiTT
edits kept under the new name). Not taken: `desktop/`, any other upstream commit.

| Piece | Disposition | In LiTT |
|---|---|---|
| `20261210_02_rename_workflows_to_skills.sql` | **adopt, one block removed** | Same file name, shared ledger. Its `update public.audit_events` block is gone: `audit_events` is insert-only (`audit_events_insert_only_trigger`, `20261023_11`), so recorded rows keep `workflow.applied`, surface `workflows`, subject `workflow`; `auditPresentation.ts` and the two icon maps read both names. |
| `20261215_01_litt_skills_guards.sql` | **LiTT, after it** | Creates again, as `schema.sql` defines them, the nine functions whose LiTT changes upstream's text lacks (table below). `schema.sql` is the final shape and lists both. |
| `20261215_02_litt_audit_skill_names.sql` | **LiTT** | `organization_audit_events_page` treats `skill.applied` / `skills` as also matching the recorded `workflow.applied` / `workflows` (same rule in `auditExport.ts` for the personal path), so the history filter has one option per label and shows the whole history. Tests: `auditSkillNames.test.ts`, `performance.audit-skill-names.sql`, `auditPresentation.test.ts`. `migrationAdaptations.test.ts` fails if upstream's `20261210_02` gets its `audit_events` update back. |
| `20261217_01_litt_ocr_words.sql` | **LiTT** | `document_version_ocr` gains `words` (the words of a scan reading with their normalized boxes, for the viewer's selectable text layer) and `progress` (the service's estimate while a reading runs); `document_ocr_state` also answers `has_words` and `progress`, still without the text of the pages. Nothing in upstream touches either. Tests: `documents.ocr.test.ts`, `landingai.test.ts`. |
| `/workflows*`, `/workflow-addons` | **renamed, no alias** | `/skills*`, `/skill-addons`; `membershipStepUp.test.ts` and `sharingStepUp.routes.test.ts` go by the new paths (`PATCH /skills/:skillId` with `visibility`). |
| MCP | **renamed, no alias** | `list_skills`, `get_skill`, `run_skill`, resource `litt://skills/{id}`; scope and lane unchanged; the Tasks follow map of `mcp.tasks.ts` and `docs/mcp-server.md` follow. |
| `MIKE_WORKFLOWS_*` | **renamed** | `MIKE_SKILLS_REPOSITORY`, `_REF`, `_GITHUB_TOKEN`; the earlier names are read when the new ones are unset (an empty new token does not hide an old one). `.env.example`, `e2e.yml`, `docs/deployment.md`. |
| Stored vocabulary that is history | **kept** | `ai_executions.workflow_*`, the evidence receipts, `append_ai_evidence_batch` and `firm_key_job_reservations.kind = 'workflow'` stay as written (upstream does not touch them either); the writers map `skill` to the stored `workflow`. Recovery scripts read `mike_skills.skill_key` and `replace_mike_skills`. Storage prefixes `mike-workflows/`, `workflow-references/` unchanged. |
| LiTT open-source switch | **kept** | `LITT_SKILL_OPEN_SOURCE_REJECTED` (was `LITT_WORKFLOW_OPEN_SOURCE_REJECTED`): `POST /skills/:id/open-source` answers 404 `skill_open_source_disabled`; `NEXT_PUBLIC_WORKFLOW_CONTRIBUTIONS_ENABLED` still read as a fallback. |
| Old migrations in tests | **kept immutable** | `shippedMigration()` (`backend/src/__tests__/helpers/shippedMigration.ts`) rewrites workflow to skill when a test replays an older migration over the renamed schema. |
| i18n | **adapt** | Catalog keys and both languages say «Skills» (Spanish: masculine, «los skills»); glossary, `docs/i18n.md`, literal baseline. |
| `AGENTS.md` | **pending owner consent** | Rule 1 cites `PATCH /workflows/:workflowId` and «a workflow»: patch in `artifacts/skills-rename-20261215/AGENTS.md.patch`. |

### 43.1 LiTT guards that upstream's migration drops, restored

| Function | Guard (LiTT) | Negative test (`performance.skills-guards.sql`, run by `skillsGuards.postgres.test.ts` and the CI loop) |
|---|---|---|
| `purge_expired_organizations` | Returns 0 and deletes no firm (`organizations_no_team_delete`, C5); upstream's text raises. | a firm past `purge_after` and its project are still there and the purge does not fail |
| `document_text_access` | A document in the papelera (`trashed_at`) has no readable text. | a trashed document is not readable; untrashed it is |
| `find_document_text` | Same filter, plus `coverage.search_incomplete` of the bounded search. | a trashed document is not found; the answer carries `search_incomplete` |
| `assign_org_departure_item` | A person in training (pupil) is not handed a departing member's matter (`LT004`). | assigning a matter to a pupil raises `LT004` |
| `org_members_departure_items` | A departing creator's private matter is not an item to hand to the team. | the matter is not listed |
| `ownerless_org_item_ids` | A former member's private matter is not offered as ownerless. | the matter is not listed |
| `handle_user_email_updated` | A changed address cancels pending invitations to the new one and carries playbook shares. | invitation no longer pending; the share follows the address |
| `replace_mike_skills` | Each entry keeps its own source commit, source and approval provenance (TD-006). | the stored row has its own commit, `owned` and the approval text |
| `create_upload_session` | Only the storage-quota signature exists (no seven-argument overload). | one function with that name |

The same file first runs upstream's migration alone and requires that all of the above are lost (eleven
checks), so a fixture that stopped exercising a guard fails there.

### 43.2 Watch

- A later upstream change to any of the nine functions: take it on top of `20261215_01` (a new LiTT migration
  after it), never over upstream's file; `performance.skills-guards.sql` fails if a guard goes.
- `ai_executions.workflow_*`: if upstream renames them, rename with the same migration pattern and update
  the recovery scripts listed in 43 together.
- A later upstream commit that edits `backend/src/modules/workflows/**` finds the module at `modules/skills/`:
  apply by hand.
- The §39 note about keeping `MIKE_WORKFLOWS_*` is replaced by the row above.

## 44. Topic 8 of the 2026-12-14 intake: the last onboarding step as a menu (2026-12-15)

Owner approval (2026-12-14): topic 8 after the other topics. Upstream `3d913ca09` (the step becomes a narrow
card with an «Add a provider» menu) and `56aa5d331` (focus stays in the dialog a pick opens) are taken as
**adapt**, following the designer's proposal (`artifacts/design-onboarding-20261215/PROPUESTA.md`). The
Settings page (`variant="page"`, «Mis llaves de IA») does not change.

| Upstream | Disposition | What is in this change |
|---|---|---|
| `3d913ca09`, `variant="step"`, `ModelProviderIcon size="sm"`, `OnboardingShell` without `width` | **adapt** | As upstream, with the differences below. `OnboardingShell` loses `width`/`CARD_WIDTH_CLASS` (nobody else used `wide`); the page drops `width="wide"`. `PersonalProviderKeys.step.test.tsx` and `onboarding/models/page.test.tsx` adapted to the catalog and to LiTT's `useKeyScope`/`managed` guard (a firm-managed account sees nothing). |
| `56aa5d331`, focus after a pick | **adopt** | `pickedFromMenu` / `returnFocusToMenu` / `onCloseAutoFocus`, as upstream; tests for the pick, the close and the menu closed with Esc. |

### 44.1 Differences from upstream, and why

| Difference | Reason |
|---|---|
| The 13 providers sit in four named groups (`PROVIDER_GROUPS`, `DropdownGroup`, `DropdownLabel variant="group"`); an empty group is hidden | Upstream lists only what a deployment offers (few); LiTT always offers 13 and names such as «Vertex AI» mean nothing to a lawyer. Each group is a `role="group"` with a name. |
| Amber focus ring (`ring-focus`) on the field and on the saved rows; the field does not use `authInputUIClassName` | That constant draws a grey ring and upstream's rows use blue; LiTT's design system says focus is amber. The constant itself is not changed here (separate owner decision). |
| «Cambiar llave» on hover/focus of a saved row, a chevron on touch | Upstream's row is a button that does not look like one. |
| 44 px targets on touch (`pointer-coarse:`) for the field, the menu rows and the saved rows | Upstream measures 36/28/36 px. |
| Names: the row is named by its visible text (no `aria-label`), its switch «Usar {nombre}» (as in the dialog), `useName`/`nameProvider` keys reused; new keys `addAProvider`, `addAnotherProvider`, `chooseAProvider`, `loadingProviders`, `changeKey`, `group*` in en-US and es-MX | i18n catalog, WCAG 2.5.3. Keys Settings still uses are kept. |
| «Agrega otro proveedor» once one is saved | Clearer than repeating «Agrega un proveedor». |
| `DropdownGroup` exported from `@mike/ui`; `DropdownLabel` gets `variant="group"` (`text-xs normal-case tracking-normal text-gray-500`) | The design system wants every menu from `@mike/ui`, and gray-400 is for marks, not information. |
| No `offeredProviders` filter | LiTT has no deployment-offered provider list; every provider is offered. |

### 44.2 Watch

- A later upstream commit on `PersonalProviderKeys.tsx` or the onboarding models page is applied by hand on
  top of this file; keep the groups, the amber ring, the 44 px targets and the focus handling.
  `PersonalProviderKeys.step.test.tsx` fails if the groups, the names or the focus return are lost.
- `authInputUIClassName` (grey focus ring) stays as it is until the owner decides; the field here does not
  depend on it.

## 45. Security ports of the 2026-12-21 intake: topics 2, 3 and part of 5

Owner approval 2026-12-20 (recorded in the intake folder). Nothing is merged; each piece is ported by hand
on top of LiTT's current code, and the next cycle shows these upstream commits without net change.

| Upstream | Disposition | What is in this change |
|---|---|---|
| `b6fd28439` (cookie session read once; a refresh in a handler may not change account) | **ported** | `middleware/auth.ts` and `lib/authSession.ts`, with LiTT's `authResolved`, terms gate, managed-account check and login second factor kept; the upstream test is reduced to the two behaviours and adapted to the terms gate (the stand-in answers `user_profiles`). |
| `a5b270bdb` (wrong second-factor codes per person) | **ported** | Both verify routes. The gateway part and `authGatewayHardening.test.ts` are not taken: LiTT's edge does not expose the identity service. `RATE_LIMIT_AUTH_MFA_USER_MAX` is raised in the browser-test workflow like the other auth lanes. |
| `a17d632ff` (exports budget), piece 5 of 5 | **ported** | `skipFailedRequests` on `exportLimiter`. The other four pieces of that commit were already in LiTT (regex shapes, list markers, tool-call scanning, sign-out failure) and stay as they are. |
| `35c4baa2d` (tool-marker filter), ASCII lowercasing | **ported** (the bounded scan of LiTT stays) | `TextToolMarkupFilter.feed`. |
| `d9dd7773b` (playbook sources and web PDFs in the isolated parser), admission before download | **ported** (partly: LiTT already parsed both in the isolated parser) | Playbook sources from an upload or the library. The cancellation check in the page reader and the refusal of a source with no text are deferred (LiTT stores a source without text on purpose). |
| `976dcfe63` (Drive PDF and Word through the common parser) | **left out for now** | LiTT's Drive reader already runs as the reader user with a filtered environment and a descriptor handed over; moving it to the common parser needs two new parser operations, a per-call timeout and expansion budget, and new Drive tests. Not cheap; stays in the list of deferred pieces. |
| `5343914fb` (operator OAuth clients for Google and Slack connectors) | **left out** | No operator client is configured in production. |

### 45.1 Watch

- A later upstream change to `requireAuth` or `createRequestSupabase` is applied on top of the single read and the verified-user refresh; `authCookieTokenBinding.routes.test.ts` fails if either is lost.
- A cycle that brings `app.ts` keeps `skipFailedRequests` on `exportLimiter` and the option in `makeLimiter`.

## 46. Skills published to the whole firm: who changes them, and writes from a skill that is not the person's own (2026-12-21)

Owner approval 2026-12-20 (topic 1 of the 2026-12-21 intake). Upstream `9eb75bfd0` is ported by hand; LiTT changed 53 of
the 55 files it touches, so nothing is merged. The next cycle shows the commit without net change.

| Upstream piece | Disposition | What is in this change |
|---|---|---|
| Only the creator or an organization admin changes a published skill | **adapt** | The creator or a firm **owner**, as the owner decided; LiTT's organization admins keep the member role on a published skill (they have never held the owner role on one). Any change by someone else is refused as «not editable» (no write), not only the title, instructions and columns that upstream guards. |
| `creator_authored` and the migration `20261214_04` | **adapt** | LiTT-named migration `20261221_01_litt_skill_creator_authored.sql`; the same column and defaults. |
| A skill that is not the person's own is a colleague's template (`<skill-template>`) | **adopt** | Server-chosen fence and one policy line in both prompts; fence tags extended in `contextBuilders.ts`. |
| Connector writes need approval while such a skill is in use | **adopt** | MCP, Drive, Gmail and Calendar, at planning and before the write; also rebuilt when a paused answer resumes. LiTT's connectors already ask by default (`20261126_95`); this applies to a connector the person set to write without asking. |
| A queued asset upload revalidates its destination | **already in LiTT** | `requireWritableDestination` runs before the copy and now uses the published-skill role; the batch copy from the library rechecks before it attaches. |
| Metadata (language, practice, jurisdictions) editable by any editor of a published skill | **not taken** | The owner's rule is that others use it; LiTT refuses every edit of a published skill by someone who is not its creator or a firm owner. |

### 46.1 Watch

- A later upstream change to `skills.crud.ts`, `skills.access.ts` or `access.ts` is applied on top of `allowEdit` / `allowPublish` and `skillContentRole`.
- The migration upstream calls `20261214_04_skill_creator_authorship.sql` arrives with a cycle: add the filename to `schema_migrations` in `schema.sql` (the column already exists; it is `add column if not exists`).
- Existing skills start as «not proven» (`creator_authored` false): the first run of one of them by its creator, with a connector set to write without asking, asks for approval once per answer. Saving a collaborator's text as the creator does not make it the creator's.

## 47. Image base, daily image scan and Node 22.24 floor: topics 4, 12 and 13 of the 2026-12-21 intake (2026-12-21)

Owner approval 2026-12-20 (recorded in the intake folder), including the one line of `AGENTS.md` for the Node
floor. Nothing is merged from upstream; each piece is ported by hand and the next cycle shows these upstream
commits without net change.

| Upstream | Disposition | What is in this change |
|---|---|---|
| `25698235f` (#1062) Debian 13 base and a patched LibreOffice | **adapt** | The three Dockerfiles move to `node:22-trixie-slim@sha256:45721e27…` (Node 22.24.0, Debian 13.8). The backend runtime stage keeps LiTT's two-package install (`libreoffice-writer-nogui`, `libreoffice-impress-nogui`) and adds the version guard on `libreoffice-core-nogui` (`dpkg --compare-versions … ge '4:25.2.3-2+deb13u7'`; upstream's guard on `libreoffice-core` would never match, because LiTT does not install the metapackage). LiTT's users (`litt-api`, `litt-reader`), `docker-entrypoint.sh`, the profile that refuses links and the extraction limits are unchanged. **Not taken:** the Landlock/seccomp launcher (`launcher.c`), `MIKE_OFFICE_LAUNCHER`, the jail's `/var/tmp` move and `scripts/test-office-conversion.cjs` (deferred in §41: LiTT has no jail and its reader already runs without capabilities). |
| `affedcf2f` (#1059) image vulnerability scan | **adapt** | `.github/workflows/image-scan.yml` (daily, manual, and pull requests that touch a Dockerfile or the scan), `.github/actions/scan-image/**` and `.github/grype.yaml`, actions pinned by SHA, GitHub-hosted runner only. LiTT has no `docker-images.yml`, so the job builds each image with `docker build --build-arg GIT_SHA`. The dated `apt-get upgrade` (`ARG PACKAGES_AS_OF`) is in the three Dockerfiles. |
| `0e48d100f` (#1084) Node 22.24.0 minimum | **adapt** | `engines` in the four `package.json` and their lockfiles' root entry, `check-node-version.cjs` (comment and message), `nodeEngines.test.ts` (expectations; the jsdom exception is gone because the new floor satisfies it), `check-latest: true` on every `setup-node`, and the Node lines of `README.md`, `CONTRIBUTING.md`, `docs/deployment.md`, `word-addin/README.md` and the one line of `AGENTS.md` above «LiTT fork». `desktop/` does not exist in LiTT. |

### 47.1 Watch

- A cycle that brings `backend/Dockerfile`, `frontend/Dockerfile` or `word-addin/Dockerfile` keeps the trixie digest, `PACKAGES_AS_OF`, the `libreoffice-core-nogui` guard, LiTT's two-package install and the users; it does not bring `mike-parser`, the launcher or `libreoffice-core`.
- A cycle that brings `.github/workflows/docker-images.yml` does not replace `image-scan.yml`: upstream's file stays out (LiTT has no CI image build); take only changes to the scan action, `grype.yaml` or the `watch` pattern.
- `deploy/prod/README.md` and `image-bytes.sh` assume the three images share one base: keep one digest in all three Dockerfiles.
- Fixed trixie LibreOffice version: if the first fixed package changes, update the guard and `docs/deployment.md` together.

## 48. Small screen fixes of the 2026-12-21 intake (topic 10, 2026-12-21)

Owner approval 2026-12-20 (topic 10 of the 2026-12-21 intake). Six upstream commits are ported by hand; nothing is merged,
and the next cycle shows them without net change. Each defect was checked on `origin/main` first.

| Upstream | Disposition | What is in this change |
|---|---|---|
| `270263c9a` (leave a chat's page once it is deleted from the sidebar) | **ported** | `SidebarChatItem.tsx` (`leaveRemovedChat`, shared with «leave chat», now also the project chat route) and `ChatHistoryContext.tsx` (clears the side chat; `removedChatId` tells the assistant and project chat pages to close the side panel that shows the removed chat). |
| `b915861b8` (name the uploader on a just-uploaded document) | **ported** | `uploads.processing.ts` and `projects.documents.ts`, through `loadCreatorProfiles` / `attachDocumentOwnerLabels`. |
| `417481e1e` (recent projects stay up to date) | **ported** | `projectChanges.ts`, the four project writes in `mikeApi.ts`, `AppSidebar.tsx`. LiTT's `deleteProject` notifies after its step-up. |
| `0e08e9f17` (a shared review's documents not shared with the reader) | **adapted** | `hidden_document_count` (a count only) and `TRTable` text through `t("tabular.documentsNotSharedWithYou")`, a plural in es-MX and en-US. |
| `1f9e73c80` (legacy `.doc` in the side panel), UI part | **ported** | `fileTypeForVersion` in `DocumentSidePanel.tsx`. The two conversion-test stabilisations in that commit are not part of the screen fix and are left out. |
| `be722910c` (audit a firm rename and a project's creation) | **adapted** | `org.renamed` and `project.created` as new rows, labels through `history.audit.*` keys; the MCP matter tool keeps its ids-only strict rows (`auditCreation: false`). |

### 48.1 Watch

- A later upstream change to `SidebarChatItem.tsx`, `DocumentSidePanel.tsx` or `AppSidebar.tsx` is applied on top of `leaveRemovedChat`, the `"doc"` branch of `fileTypeForVersion` and the project-changes subscription.
- `project.created` does not use upstream's `startsWith("project.")` subject rule: `project.donna_switch.changed` keeps its present presentation.

## 49. Topic 9 of the 2026-12-21 intake: Word and PowerPoint read in the browser (step 1, 2026-12-21; step 2, 2026-12-24)

Owner approval 2026-12-20 (topic 9). Upstream `44068a52c` (#1073, with its two follow-ups inside the same
squash) is ported by hand in two steps: the viewers (step 1), then no stored PDF for `.docx` and `.pptx`
(step 2). LiTT's frontend files for it differ from upstream's
(its own `markdown`, `image` and `audio` viewers, its translated strings), so nothing is merged.

What upstream did, read from its message: it stopped converting `.docx` and `.pptx` with LibreOffice on
upload, copy, replication, skill add-on import and generation (only `.doc` and `.ppt` still are); the display
route serves a `.docx` or `.pptx` as its own bytes; tabular review and skill add-on previews open Word in
`DocxView`; a new read-only `PptxView` on `@pptx-editor.dev` 0.9.1 opens decks everywhere, with citation
search, notes, a folded rail in narrow panels and a download when the viewer refuses a deck; the renderer
stays out of the server bundle.

| Upstream piece | Disposition | What is in this change |
|---|---|---|
| `PptxView`, `EigenpalPptxRenderer`, `pptxQuoteSearch` and the wiring in the document panels, tabular review and playbook runs | **adapt** | Same viewer and quote search. Words from the catalog: the library's whole message set except the namespaces of controls the viewer never shows: the toolbar and ribbon (not mounted), and the canvas, slide-rail and section menus (turned off with `contextMenu={false}` and `popups={{ railContextMenu: false, sectionContextMenu: false }}`; a right click on a thumbnail opens nothing, checked against the real editor by `EigenpalPptxRailMenu.test.tsx`) with the dialogs that only open from them (`documents.viewers.pptx.library.*`, 381 keys, es-MX and en-US), because the library falls back to English for any key it is not given. `EigenpalPptxLocale.test.tsx` reads the pinned library `en.json` and fails on a missing key or an unexplained es-MX value equal to the English one. The find bar stays (Ctrl+F), translated, and wider with its replace field on its own line so no placeholder is cut at 1366 or 390, and with the slide rail open on a phone the bar keeps at least 320 px and grows over the rail (`EigenpalPptxRenderer.module.css`). A finger pans a zoomed slide (`EigenpalPptxRenderer.module.css` overrides the library's `touch-action: none`). One click on a slide's hyperlink opens a read-only panel with the address; the viewer navigates only when the reader clicks the link in that panel (the same as LiTT's `.docx-hyperlink-popup`). A deck that is too large (> 50 MiB), refused or failed shows the PDF the display route serves (converted when opened, or stored before step 2), in place of upstream's download notice. The bytes come from the document's `/file` route only (`useFetchDocxBytes`), no `displayUrl`. The 50 MiB cap is enforced before the body is buffered: `Content-Length`, or the stream past the cap when none is declared (`maxBytes`, opt-in in the shared hook; `DocxView` unchanged). A catalog document read through its display URL, and skill add-on previews, keep the PDF. |
| `DocumentViewType` gains `presentation`; `resolvePanelDocumentType` | **adopt** | Same names. LiTT keeps its `markdown`, `image` and `audio` viewers, `legacyDocViewType` and `preferPdfForWord` (add-on previews). |
| `@pptx-editor.dev/core` and `/react` 0.9.1 | **adopt, pinned** | Apache-2.0 (compatible with AGPL-3.0-only), `CREDITS.md` row, `docxEditorNetwork.test.ts` covers the packages. The lockfile gains only the three `@pptx-editor.dev` entries; every other dependency was already resolved. |
| Word in tabular review from its own bytes (`TRSidePanel`) | **adopt, step 2** | A `.docx` always opens in `DocxView`, also when an earlier rendition is stored; it has no PDF fallback. A `.doc` stays a PDF (`legacyDocViewType`). |
| No LibreOffice for OOXML on upload, version, copy, replication, add-on import and generation | **adapt, step 2** | Only `.doc` and `.ppt` store a rendition (`requiresLibreOfficeTextExtraction`). `shouldConvertToPdf` still covers `.docx` and `.pptx` for what is converted when asked for. The web no longer sends `generate_pdf`: its one sender saved `.docx`. The upload session accepted it, unread, for one more release; since #687 it does not. Stored renditions are not deleted or migrated, and a copy carries one along. |
| The display route serving `.docx` and `.pptx` as their own bytes; skill add-on previews in `DocxView` | **not taken** | `/display` keeps converting them on demand: it is `PptxView`'s fallback and the only route an add-on asset has, so add-on previews stay PDF. |
| Desktop app size check | **not applicable** | LiTT has no desktop app. |

### 49.1 Watch

- A later upstream change to `documentViewType.ts`, `DocumentContent.tsx`, `DocumentSidePanel.tsx` or
  `TRSidePanel.tsx` is applied on top of the `presentation` branches; `PptxView.test.tsx` and the deck test in
  `DocumentContent.test.tsx` fail if a deck goes back to the PDF viewer.
- The viewer is for reading. Nothing here lets a deck be changed or saved.

## 50. Privacidad y datos: export and delete by function, and «Descargar todo» (2026-12-21)

Owner approval 2026-12-20 (topic 7 of the 2026-12-21 intake: adapt, without deleting the firm's library). Upstream
`ec429df5c` (#1091) and `307df4272` (#1092) are ported by hand; LiTT changed 43 of the files they touch, so nothing is merged
and the next cycle shows both commits without net change in the files listed here. Owner decision of 2026-12-09 (firms are never
deleted) and TD-008 hold: nothing here deletes a firm, its library, its matters' work or any evidence, and nothing deletes by itself.

| Upstream piece | Disposition | What is in this change |
|---|---|---|
| Export by function: projects, library, playbooks, skills | **adapt** | Each is a slice of LiTT's account export (`sliceFunctionExport`), so it leaves through the same readable-now filters (`keepReadableDerived`, held-back counts, only the person's own rows) and carries `library_folders`, which the account export lacked. Held-back counts shown are those of that function. |
| «Exportar todo» ZIP | **adapt** | One `export.build` job (`everything`) built from the account export once: `data/*.json` per function, chats, tabular reviews, memory, and the files of the documents that export lists, minus a pasante's unapproved draft (`assertVersionReleasable`). One archive, never split: past 2000 files or 2 GB, a file missing from storage or a draft pending approval goes to `manifest.json` → `not_included` and the export still finishes. Earlier versions travel as data, not as files. |
| The download streams the finished export | **adopt** | `lib/objectDownload.ts` (the helper `downloads.routes.ts` already had, moved) now also serves `GET /user/exports/:id/download`, which read the whole artifact into memory. Missing object is still «Export expired». |
| Delete by function: library, playbooks, skills | **adapt** | `DELETE /user/library\|playbooks\|skills` with the stack of the other bulk deletes (`ownDataRightsScope`, `requireMfaIfEnrolled`, the firm's switch for members). Library: the person's own documents outside matters and skills, through `deleteCollectionDocuments` (the library's own bulk delete). Playbooks and skills: one by one through `deletePlaybook`, `deletePlaybookRun` and `deleteSkill`, so the single-item rules, audit and storage cleanup are those routes'; 403, 404 and 409 are «kept». Answers 204, or `{ kept }`. |
| `deleteUserProjects` without the private-matter guard (#1092) | **rejected, the LiTT version stays** | Still `checkProjectAccess` + `mayDeleteContainer` in a firm; it now also returns `kept`. A matter closed to its creator stays. |
| Documents and matters with AI evidence | **adapt** | The evidence tables refer to them with `on delete restrict` (insert-only). A bulk delete asks first (`idsHeldByEvidence`) and keeps them, counted in `kept`, instead of failing half way. Applies to the library, skills' assets and matters. |
| Organization-wide purge of library and skills (#1091) | **left out** | Contradicts the 2026-12-09 decision and TD-008. `DELETE /orgs/:orgId/data/:kind` stays 405; `purgeContent.ts`, `orgs.dataCleanup.ts` and `OrganizationPrivacyData.tsx` are as in `origin/main`. |
| Skills and playbooks published to the whole firm | **LiTT rule** | A bulk delete keeps them (account erasure already hands them to a firm owner for the same reason). They go one by one from their own page. |
| «Borrar todos los datos» (one request for everything) | **left out** | Not asked for; every bulk delete stays its own button. |
| Cancelling running playbook work on delete, deleting the export files that copy what was deleted | **left out** | A running review is «kept» (single route answers 409); exports expire after 24 hours as before. Both need their own change. |
| `userDataInventory.ts` and its schema test | **left out** | A good control, not part of this topic; stays in the list of deferred pieces. |
| Playbook guide and reference files, skill assets added by co-editors, part-splitting at 2 GB | **left out** | The ZIP does not carry these files and `manifest.not_included` does not list them (it lists only the readable documents the export could not include); only their metadata is in `data/*.json`. No retention or storage decision is needed to add them later. |

### 50.1 Watch

- A later upstream change to `buildJsonExport.ts` is applied on top of `sliceFunctionExport`; `buildJsonExport.functions.test.ts` fails if a function export carries a row the account export would hold back.
- `dataCleanup.ts`: `deleteAllUserLibrary`, `deleteAllUserSkills`, `deleteAllUserPlaybooks` and `deleteUserProjects` keep the evidence check and the firm-published rule (`dataCleanup.test.ts`, «deletes by function»).
- No route may delete a firm's library, skills or playbooks in bulk; `orgs.routes` «unsupported organization endpoints» keeps 405.

## 51. Use of AI keys (2026-12-21)

Owner approval 2026-12-20 (last item of the 2026-12-21 intake order). Upstream commits `77c493546`, `505f4fa66`, `f87f85a3e`,
`192c5a041`, `be54e5f99`, `46de680ce`, `d52476abc`, `8e7cabd13` (the page and its seven fixes of 8 to 10 December). The hook is
rewritten at LiTT's single door; the rest is ported with LiTT's roles. Nothing is merged from `9b07fdd4d` (deleting idle keys):
rejected by TD-008 and governed BYOK.

| Upstream piece | Disposition | What is in this change |
|---|---|---|
| Daily totals `api_key_usage_daily`, `record_api_key_usage(batch, rows)`, batches table | **adapt** | One migration `20261221_02_litt_api_key_usage.sql` (both upstream migrations folded), no foreign key on the person (the evidence stays when an account is erased, like `ai_call_usage`), RLS on, service role only. |
| Recorder (buffer, 5 s flush, idempotent batches) and flush at shutdown | **port** | `usageRecorder.ts`; `flushModelUsage()` in `index.ts`, `worker.ts`, `workerThread.ts`. Log line is static: no key, text or name. |
| Hook at each call site | **rewritten** | `streamWithProvider` and `completeWithProvider` record each request (retries too). `usage` is required on `streamChatWithTools`/`completeText`; `null` means no person (Donna triage, counted in `ai_call_usage`). Pinned route, no silent fallback, is unchanged. |
| Tokens of a step whose tools fail, pause or are stopped (`192c5a041`) | **port** | `usageAtModelCallEnd`, `INTERRUPTED_FINISH_REASON`. |
| Price table, cost at list price | **port** | `modelPrices.ts`; `claude-fable-5-2` is listed as unpriced instead of invented. The page says «estimado a precio de lista». |
| `GET /usage` | **adapt** | A person reads their own usage (all workspaces, any key). Owners and administrators read a firm's usage on the firm's keys only (`key_source = 'org'`), by member; a plain member is refused; a non-member or a personal org gets 404. A member's own key use is not the firm's. |
| Page `/usage` and sidebar entry | **left out** | No new tab (`docs/settings-map.md`): a section in «Mis llaves de IA» and one in «Llaves del despacho». |
| Onboarding invitations step (in `77c493546`) | **left out** | Not part of this topic. |
| Account data | **adapt** | The person's own totals are in the account export (`api_key_usage`); no cascade deletes them. |

### 51.1 Watch

- A new call to `streamChatWithTools`/`completeText` fails to compile without `usage`; a new chat surface fails `usageSurfaces.test.ts`.
- `usage.service.test.ts` keeps «a person cannot read another's usage» and «a member cannot read the firm's».

## 52. LiTT only: firm key limit answers and LandingAI credits (2026-12-22)

Nothing from upstream. The owner's decisions of 2026-12-22 on the monthly limit on the firm's key, and LandingAI in the use of AI keys (§51). Migrations `20261222_05_litt_firm_key_job_release.sql` (places given back, beside the insert-only reservations) and `20261222_06_litt_api_key_usage_credits.sql` (a `credits` column in `api_key_usage_daily`; `record_api_key_usage` adds it). `20261222_07_litt_firm_key_job_release_lock.sql`: a release takes the lock of the take and never gives back a place a second start of the job took.

### 52.1 Watch

- A port that touches `record_api_key_usage` must keep `credits`.
- A new job that takes a place and can fail before its model call gives it back with `releaseFirmKeyJob`; never for a continuation, whose reference already ran. A queued job's worker takes the place again under the job's reference before its model call.

## 53. Security and operations debts without an owner decision (2026-12-23, #660)

| LiTT behaviour | Files | On conflict | Held by |
| --- | --- | --- | --- |
| Local error lines carry the redacted form; a connection that sends no headers is closed soon after the header timeout; queued text and rendition jobs wait while a document is in a Papelera and do nothing once it is deleted; a person who may not read a document is answered as for a missing one; a source of unstated size is not copied | **Shared with upstream:** `lib/observability/report.ts`, `lib/httpError.ts`, `middleware/internalErrorResponse.ts`, `lib/processLifecycle.ts`, `lib/log.ts`, `lib/storage/s3.ts`, `modules/documents/documents.{access,routes,indexing,textJobs,conversion}.ts`, `workers/conversion.transport.ts`, `word-addin/server.mjs` (paths under `backend/src/` unless named) | Keep `redactedError` on the local lines, the `documentStillWorkable` call of the three jobs, `not_found` from `ensureDocumentAccess` and the `sizeStated` check; take upstream's other lines | The tests named in TD-034 and TD-037, `documents.routes.test.ts`, `httpServerTimeouts.test.ts`, `replicateRenditionQueue.test.ts` |

## 54. Large files wait before their download; the assistant's PDF views are queued (2026-12-23)

| LiTT behaviour | Files | On conflict | Held by |
| --- | --- | --- | --- |
| A file over 25 MiB is downloaded once its turn comes (a tracked edit, a decision on changes, a playbook review and its sources); the PDF of a `.doc` or `.ppt` the assistant copies is made by the conversion queue, never in the turn (a `.docx`, `.xlsx` or `.pptx` it generates stores none, §49); the conversion worker runs whenever Redis is the driver; an error that arrives twice is one line in the log | **Shared with upstream:** `modules/documents/documents.{trackedEdits,edits,reviewPublication}.ts`, `modules/playbooks/playbooks.{operations,sources}.ts`, `modules/chat/engine/tools/{documentOps,toolDispatcher}.ts`, `modules/uploads/uploads.processing.ts`, `workers/registry.ts`, `lib/processLifecycle.ts` (paths under `backend/src/`) | Keep `withLargeFileTurn` around the download and the parse, and `enqueueConversion` as the only maker of those PDF views; take upstream's other lines | `largeFile.isolated.test.ts`, `documents.edits.test.ts`, `documentOps.generatedRendition.test.ts`, `replicateRenditionQueue.test.ts`, `workers/__tests__/registry.test.ts`, `processLifecycle.unexpectedError.test.ts` |

## 55. A playbook import reads its file in the isolated parser (2026-12-23)

| LiTT behaviour | Files | On conflict | Held by |
| --- | --- | --- | --- |
| The Word or PDF file of a playbook import is read by the `playbookStructure` op of the isolated parser, after its turn if it is over 25 MiB; a busy parser defers the job | **Shared with upstream:** `modules/playbooks/playbooks.word.ts` is `lib/extraction/playbookStructure.ts` here, with its tests; `modules/playbooks/playbooks.{operations,jobs,draft}.ts`, `lib/extraction/ops.ts` (paths under `backend/src/`) | Take upstream's changes to the parsing in the moved file; keep `readImportFile` and `findImportFile` as the only way an import reads its file | `playbookStructure.word.test.ts`, `playbookJobs.test.ts` |
