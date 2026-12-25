# Requests inside a retainer matter

**Status:** Shipped in production (shipped by deploy `20261117a`); no flag.

A retainer matter (an *iguala*) is a matter whose client sends the firm a
stream of small requests. LiTT keeps those requests inside the matter: what each
one is, its type, complexity, who has it and at what cost level, where it stands,
and the negotiation rounds of the documents that belong to it. The UI calls them
**Solicitudes** / **Requests**.

LiTT records **dates and a round count, never time worked**: no table, column,
API field or text holds hours, minutes or an estimate. The number of distinct
negotiation rounds is the effort measure.

## Decisions (S0)

- **The unit is the matter.** A request belongs to exactly one existing matter
  (`matter_requests.matter_id`). There is no client entity. A matter is marked as
  a retainer with `matters.is_retainer`; only a **private retainer** takes
  requests. A public matter fails closed everywhere: it cannot be marked, and a
  request insert into it is refused by a trigger. A matter that is not a
  retainer (a lawsuit, say) is an ordinary matter and nothing here applies.
- **Who reads and writes.** Both need the project gate (`checkProjectAccess`:
  private matters are closed to everybody outside their team, and leaving the
  organization ends access) **and** an *active explicit matter membership*. An
  organization owner or admin without a membership gets the same `404` as a
  stranger. Writing needs the `matter_owner` or `editor` role; `viewer` and
  `technical_operator` read and get `403 matter_write_required`. The marking of
  the retainer is the `matter_owner`'s alone. **A person in training** (a stage in any
  practice area, or a mentor assigned, in the organization: `isTrainingMember`) reads and
  edits a request but does not assign: giving it an assignee, changing or taking
  it off answers `403 assign_trainee` before anything is written, the same rule
  as deciding on Donna's card.
- **No cached decision.** Every request reads the current membership rows, so
  removing a matter member or an organization member ends their access on their
  next request. The tables hold no permission state and do not touch the
  authorization epoch. SQL read access (RLS) is
  `public.matter_role(matter_id) is not null`, the same helper the matter tables
  use.
- **Assignee.** An active `matter_owner` or `editor` who is still an
  organization member. Anyone else is refused (`400 assignee_not_eligible`). The
  **cost level** (`apprentice`, `junior`, `senior`, `partner`) is stored on the
  request, and is required whenever there is an assignee. The roles cannot name
  it alone, so the API only *suggests* it: a training stage (`pasante` is an
  apprentice, `junior` a junior) first, then the organization role (owner:
  partner, admin: senior), otherwise the lawyer chooses. A pasante can be
  assigned work, at the apprentice level; they cannot assign it themselves.
- **Export.** The firm-workspace account export (`account`, organization scope)
  carries `matter_requests` that **name the holder** (creator or assignee) and
  `matter_request_events` the holder recorded, only for matters whose project the
  holder can still open **and** where their membership is active. Other people's
  requests and matters the holder was removed from stay out. Personal's export
  carries none: requests live in a firm's matters.
- **Account erasure.** `created_by`, `assignee_user_id`, `actor_user_id` and the
  catalog's `created_by` have **no foreign key** to `auth.users` (the pattern of
  `audit_events`), so deleting an account is never blocked and the request,
  its history and its rounds stay with the firm. The person then reads as a
  former member. The Postgres test deletes an account named on a request.
- **No deletion.** A request ends as `closed` or `cancelled`. There is no
  `DELETE` for requests, and the database refuses one (events reference it).

## Data

Migration `20261116_30_litt_matter_requests.sql`.

| Table | Content |
|---|---|
| `matters.is_retainer` | the retainer mark |
| `matter_request_types` | the firm's catalog. A default has `seed_key` and no `name` (the app words it in the reader's language); renaming stores a name. Archived, never deleted |
| `matter_requests` | `title`, `type_id`, `complexity` (`routine`, `standard`, `complex`), `status`, `assignee_user_id` + `assignee_level`, `received_on`, `closed_on`, `version` |
| `matter_request_rounds` | an existing `document_versions` row linked to a request with `round_number` and `round_date` |
| `matter_request_events` | insert-only: `created`, `edited`, `status_changed`, `assigned`, `unassigned`, `round_linked`, `round_unlinked`, `member_added` (a person added to the matter from the request), and Donna's `triage_proposed`, `triage_accepted`, `triage_edited`, `triage_discarded` (docs/request-triage.md), with field names, states and ids only (never the title) |

The states are `received`, `in_review`, `with_client`, `with_counterparty`,
`closed` (signed or closed) and `cancelled`. `closed_on` is set exactly when the
state is `closed` or `cancelled`; reopening clears it. The default types are
contracts with clients, contracts with suppliers, intellectual property,
shareholder meetings, corporate books and other; they are created for a firm on
its first read.

`matter_request_events` has a `before update or delete` trigger that raises, like
`audit_events`. RLS is on every table: members read, nobody in the browser
writes (only `service_role`).

## Making an iguala (create from the app)

A person says «asunto» for a project. An iguala is that project bound to a
**private matter with a team**, marked as a retainer. Nothing in the app created
a `matters` row (nor a `workspaces` row) before; this is the path.

- **Where.** «Editar detalles» of the asunto has **Es iguala**. Turning it on opens
  one step, «Quién forma el equipo de esta iguala»: the asunto's owner (as
  `matter_owner`), the person marking and the people who already had explicit
  access to the asunto (`editor`, or `viewer` if their access was read-only).
  **Not** every member of the firm: anyone else is added from the picker. «La
  iguala es privada: solo su equipo abre el asunto, la ficha del cliente y las
  solicitudes.» Confirming is one server operation.
- **Who.** The asunto's owner (`projects.user_id`), or an owner or admin of the
  firm who reaches the asunto (it is open to the firm, or they hold an
  owner/editor role on it). Never a person in training (`retainer_trainee`), a
  member who only has access to the asunto, or someone from another firm
  (`404`). The asunto's owner, if still in the firm, must stay on the team.
- **What (one transaction, `create_retainer_matter`).** The firm's workspace (the
  first iguala of a firm creates it: the app never did), the private matter bound
  to the project with `is_retainer`, the team in `matter_memberships` (the
  existing triggers make the project private and write each member's project
  role), and the insert-only audit events `matter.created` and
  `matter.retainer_marked`, ids only. A refused team writes nothing.
- **The team afterwards.** «Editar equipo» (the matter owner) replaces the team in
  one transaction (`set_matter_team`): people added, role changed, removed (their
  membership is revoked and their access ends at once). The matter always keeps
  an active owner. Audited as `matter.team_changed`. Adding one person from a
  request («Agregar y asignar») still works and stays an `editor`.
- **People in training decide nothing here.** They cannot mark or unmark an
  iguala, change its team or be its Responsable (`matter_owner`): at most they
  edit. The database functions refuse it (`retainer_trainee`,
  `matter_team_trainee_owner`) and so do the services, with the check of adding a
  person from a request (`isTrainingMember`); a seat of that kind that
  already exists reads as «Edita» in the team step and cannot act. A pupil who owns the
  asunto is told «Quien está en formación no puede hacer este cambio; pídeselo a
  tu mentor o a un administrador» (one sentence for every action behind `retainer_trainee`; marking an iguala has its own line on the switch), and a mentor or admin who reaches it can mark
  it with the pupil on the team as editor. The retainer cap and report were
  already closed to them (`report_trainee`). The same holds for the two older ways of getting an owner seat:
  naming an owner (`assign_matter_owner`) refuses a pupil
  (`matter_team_trainee_owner`), and on a departure the succession skips a pupil
  and promotes the next valid person (or the firm's successor, or leaves the matter
  listed without owner). One SQL check, `matter_member_in_training`, serves all of
  them, and `matterOwnerWritesTrainee.test.ts` fails if a function that writes
  `matter_memberships` does not ask it.
- **Turning it off.** Only clears `is_retainer`; refused while the matter holds
  requests (the switch is disabled and says why, there is no error after a
  click). The asunto stays private with its team.
- **After.** Solicitudes, Ficha del cliente, Radar and Reporte appear as for any
  retainer; the email rules and the WhatsApp group assignment list it.

| Route | Who |
|---|---|
| `GET /projects/:projectId/matters/team-setup` | who is proposed for a new iguala's team (the asunto's owner, a firm owner/admin who reaches it), or the matter's team (its owner) |
| `POST /projects/:projectId/matters/retainer` `{ "team": [{ "user_id", "role" }] }` | as above; second factor when enrolled; `201`; `409 matter_exists`, `403 retainer_forbidden`/`retainer_trainee`, `400 matter_team_invalid`/`matter_team_owner_missing`/`matter_team_project_owner_missing` |
| `PUT /projects/:projectId/matters/:matterId/team` `{ "team": [...] }` | matter owner; second factor when enrolled |

## API

| Route | Who |
|---|---|
| `GET /projects/:projectId/matters/:matterId/requests` | active matter member. Answers `retainer`, the requests (with `round_count`), the catalog, the assignable people (owners and editors only see them) and `can_write` |
| `POST` the same path | matter owner or editor; the matter must be a private retainer |
| `GET .../requests/:requestId` | member; with rounds and events |
| `PATCH .../requests/:requestId` | owner or editor; carries the `version` read, a stale one answers `409 request_version_conflict`; one event per kind of change, none for a no-op |
| `POST .../requests/:requestId/rounds` | owner or editor; links a live version of a document **of the matter's project**; the round number defaults to the next one; a version is a round of a request once (`409 round_already_linked`) |
| `DELETE .../requests/:requestId/rounds/:roundId` | owner or editor; unlinks the round, the document stays |
| `PUT /projects/:projectId/matters/:matterId/retainer` | matter owner; unmarking is refused while requests exist (`409 retainer_has_requests`) |
| `GET/POST /orgs/:orgId/request-types`, `PATCH .../:typeId` | read: any member of the team organization; write: owner or admin (audited) |
| `GET /orgs/:orgId/requests/counts?period=month\|quarter&date=YYYY-MM-DD` | firm owner or admin, **counts only** (see below). A member, a matter editor or viewer: `403 org_admin_required`; not in the firm, or a personal organization: `404` |
| `GET /orgs/:orgId/request-types/playbooks`, `GET .../:typeId/playbooks` | any member of the team organization: the open links and the ready playbooks that can be linked (`can_manage` says whether the caller changes them) |
| `POST .../:typeId/playbooks` `{ "playbook_id" }`, `DELETE .../:typeId/playbooks/:playbookId` | owner or admin, as for the catalog (`403 org_admin_required`); audited (`request_type_playbooks.linked` / `.unlinked`). See "Playbooks suggested for a type" |

Rounds reuse the documents' versions: this module only **reads**
`document_versions`/`documents` to check ownership and never writes a version row
(`modules/documents/` owns them).

The matter's project detail (`GET /projects/:id`) adds `matter_id` and
`matter_retainer` for a private matter, which is how the project page offers the
**Requests** entry (its header menu). The page is
`/projects/:id/matters/:matterId/requests`; the catalog is a section of
**Ajustes del despacho › General**.

## Playbooks suggested for a type

Donna's triage (slice P1) starts by linking each type of the firm's catalog to
the playbooks the firm uses for it. It is a person's choice, with no model
involved: an owner or admin ticks **Suggested playbooks** under a type in
**Ajustes del despacho › General**; members read the links.

- A type has zero or more playbooks; a playbook may serve several types.
- Only a playbook that is **ready** (never a draft; see `docs/playbooks.md`),
  **shared with the whole firm** (`visibility = 'organization'`) and of the
  **same firm** can be linked. Another firm's playbook, a private one and a
  missing one are `404`; a draft is `409 playbook_not_ready`; a playbook
  already linked is `409 request_type_playbook_linked`. A type of another
  firm is `404`, for members and non-members alike.
- **Unlinking never deletes.** Table `request_type_playbooks`
  (`20261119_50_litt_request_type_playbooks.sql`): `org_id`, `type_id`,
  `playbook_id`, `linked_by`, `linked_at`, `unlinked_by`, `unlinked_at`. Unlinking
  marks the row once; linking again writes a new row, so who linked and
  unlinked what stays. One open link per type and playbook (partial unique
  index). A trigger repeats the rule in the database (same firm, ready,
  shared) and refuses delete and any change other than the one unlinking.
  `playbook_id` and the actor columns have no foreign key, so deleting a
  playbook or erasing an account is never blocked; a link whose playbook is
  gone, private or no longer shared reads as absent.
- RLS: members of the firm read; every write is the backend's.
- Archiving a type keeps its links (its selector is hidden; the links are not
  deleted). Donna's triage card reads these links (docs/request-triage.md).

## Firm counts

An owner or admin who is not on a private matter's team cannot open it, so they
never read its requests. What they get is **numbers**: `GET
/orgs/:orgId/requests/counts`, drawn in **Ajustes del despacho › General**
(section "Request counts", owners and admins only, beside the type catalog).

- **Source.** The `security definer` function `matter_request_counts(org, user,
  start, end)` (`20261116_50_litt_matter_request_counts.sql`; ordinal 50 on
  purpose, another branch may add 40). Fixed `search_path`, `execute` for
  `service_role` only, and it re-checks that the user is an owner or admin of a
  team organization (`42501` otherwise), so a service bug cannot widen it.
- **No text, no names.** The answer holds counts, a day count and an opaque
  label per matter. A private matter's **name is not shown**: outside its team
  nobody sees it (not even the firm's owners; they already see ownerless matters
  without titles), so each retainer is **"Iguala N"**, N being its position among
  the firm's retainer matters by creation date. Types are the firm's catalog
  (visible to every member). No title, person, id of a request or matter.
- **Period.** `period` is `month` (default) or `quarter`; `date` is any day in
  it (default today in `America/Mexico_City`). The window is the whole month or
  quarter, both ends inclusive.
- **What is counted.** Every breakdown (per matter, type, complexity, assignee
  level, and state) counts the requests **received in the period**, in their
  state today (`total`, `open`, `closed`, `cancelled`; `unassigned` is a level).
  The totals add `open_at_end` (not closed or cancelled when the period ended),
  `closed_in_period` and `cancelled_in_period` (by `closed_on`, whenever
  received), `rounds` (distinct negotiation rounds of the received requests) and
  `median_days`: the **median of calendar days** `closed_on - received_on` of the
  requests *closed* in the period (never hours; cancelled ones are left out;
  `null` when none).
- **Audit.** Every read writes `request_counts.read` to `audit_events` (insert
  only) with the organization and period, **before** the numbers are returned;
  if the event cannot be written the read fails (`500`) and hands nothing over.

## Tests

- `src/__tests__/integration/matterRequests.routes.test.ts`: the permissions
  matrix (owner, editor, pasante, viewer, technical operator, stranger, firm
  admin, other firm, removed member), the lifecycle and its events, rounds, the
  catalog.
- `src/__tests__/integration/matterRequests.postgres.test.ts` (opt in with
  `MIKE_TEST_POSTGRES_CONTAINER`): the migration twice over the final schema,
  the retainer guard, constraints, insert-only events, RLS, no browser write,
  account deletion with no foreign key to `auth.users`. CI does not run the
  `*.postgres.test.ts` suites (they are opt-in; CI runs `*.supabase.test.ts`):
  run them by hand before a release that touches their migration (the same goes
  for `requestTypePlaybooks.postgres.test.ts` and `radarSuggestAll.postgres.test.ts`).
- `src/__tests__/integration/matterRequestCounts.routes.test.ts`: owner and admin allowed (no matter membership), editor, viewer, stranger, other firm and personal organization refused, nothing but numbers in the answer, audit before the answer, bad period/date. The function's grouping, medians, privileges and the absence of any title or matter name are in `matterRequests.postgres.test.ts`.
- `src/application/exports/__tests__/buildJsonExport.matterRequests.test.ts`.
- `frontend/src/app/components/requests/*.test.tsx`.

## From a connected application

With LiTT connected to Claude or another MCP client, the same requests can be read and worked on: the list and one request with Donna's card (`litt.read`), and creating and changing a request, deciding on a proposal, asking for a new analysis and adding a person to the matter (`litt.write`; the second factor is asked of the connection, as the web asks it of the session). The tools call the services above, so who may do what, the `version` rule and the audit are the same. Adding a person is by their email, in two steps with a confirmation; rounds are linked in LiTT only. Details: [mcp-server.md](mcp-server.md), «A retainer's requests».

## What the client sees of the requests (C7-5b)

A client with an account (docs/client-accounts.md) sees, in their portal, the **kind, the day received and the state** of the retainer's requests that came in
through a door of the client: an escalation of Donna (`origin = 'client_donna'`) and a request of the assigned WhatsApp group (`intake_key` starting with
`whatsapp:`, W-3). The state is told in four values (`received`; `in_review`, `with_client` and `with_counterparty` as `in_progress`; `closed` as `answered`;
`cancelled`), with `closed_on` when there is one. The ones that came in by email and the ones made by hand are not shown in v1. **Nothing else of a request
leaves** (no title, question, reason, urgency, assignee, notes, rounds, documents or playbooks): `GET /client/requests`, `requests.client.ts`.

## Not here

Hours, estimates or time tracking; a client entity; the public request form;
notifications; the client's own detail of a request (only kind, date and state, above). (Classification of requests by a model is
Donna's triage: docs/request-triage.md.)

## A capability flag uses the predicate its write uses

Every flag a page uses to offer an action (`can_write`, `can_decide`, `can_switch`, `can_edit`…) is computed with the
same «in training» predicate the server's write refuses with: `isTrainingMember` / `listTrainingMemberIds` (a stage OR a
mentor assigned), through `refuseTrainee` where the write uses it. `resolveTrainingStage` answers which stage somebody is
at (release of work, approvals) and is never the question for a flag: a pupil without a stage would be offered a form the
save then refuses. `capabilityFlagsTrainingPredicate.test.ts` keeps the modules to it, and `inTrainingPupils.supabase.test.ts`
checks the flags against the real writes. Putting someone in training while they lead the TEAM of an iguala (without
carrying the asunto) is refused with `trainee_owns_iguala_team` (and `params.iguala`), which sends to «Editar detalles › Es iguala
› Editar equipo»; carrying an asunto stays `trainee_carries_asunto` («Quién lleva el asunto»).
