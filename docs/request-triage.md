# Donna triage of requests

**Status:** Shipped in `20261119h` (#275); the daily limit per person shipped in `20261125a` (#319). On for every project; no feature flag.

When a new request is created in a retainer matter (docs/matter-requests.md), Donna
reads it and proposes: its **type**, **complexity** and **urgency**, the **candidate
lawyer**, and a starting **strategy**, **follow-up questions** and **documents to draft**
with the playbooks linked to the type. Everything is a proposal. The lawyer accepts,
edits or discards each item; Donna never assigns anybody, never writes a request field
by itself and this triage never sends anything to the client. The only thing Donna ever sends is the client assistant's reply in the matter's WhatsApp group (everyone in that group reads it), which is not this triage: the door sends only that reply, only while a lawyer has «Donna responde en este grupo» turned on for the matter (off by default), and only in answer to a message from an authorized person who mentions her or replies to her ([`whatsapp.md`](whatsapp.md), «Donna answers in the group»). The one other thing the worker sends is the answer a lawyer wrote in a «Consulta del cliente» request and **approved** (`whatsapp.md`, «The lawyer's answer to the group»); triage writes none of it.

## Who does what

| Part | Engine | Key |
|---|---|---|
| Type, complexity, urgency, candidate | **Jev** (TypeSafe, `jev-1.14.0`) through `lib/jev.ts` | The platform's `TYPESAFE_API_KEY` (the one the citation check uses). Never the firm's key |
| Strategy, questions, documents to draft | The firm's own AI route (same route and governance as the project chat and the S8 suggestions) | The person's or the firm's key. Never the platform's or the deployment's |
| Strategy, questions, documents to draft, **for a request an email sent by a direct rule created** (no person behind it) | The firm's **«Modelo de Donna»** (Ajustes del despacho › Modelos y búsqueda del despacho), alone | The firm's own saved key, never the rule creator's, the platform's or the deployment's. With no model or no firm key the request is still created and Donna does not work on it: nothing goes to any model (Jev included), and the card says why in one plain line (`not_run_reason`: `donna_model_missing` / `donna_key_missing`, docs/email-intake.md); «Analizar ahora» on such a request answers with the same reason until the firm sets them |
| Alarm words | Code (`ALARM_WORDS`, versioned) | None |

- **No silent fallback.** If Jev fails, the card says «clasificación no disponible»; the
  firm's key is never used to classify instead. If the firm has no AI key the drafts do
  not run and the classification does.
- Jev is asked with **Choice** (type, complexity, candidate) plus a companion **Noul**
  («ninguna aplica») for type and candidate, and **Score** (three levels) for urgency.
  Under 0.3 on the Noul nothing is suggested; under 0.7 the card says «confianza baja».
- **What Jev is sent about people:** only an opaque key per candidate (`abogado_1`…) and
  their function in the matter («Responsable del asunto», «Colabora en el asunto»). No
  name, email or id. Types go as index keys with the firm's own names.

## What it reads

The request's **title** and the text of **all the documents linked to it as rounds** (the
latest round of each document, newest first), up to `TRIAGE_TEXT_BUDGET_CHARS`
(80,000 characters, below Jev's 32k-token limit per question). The card always says
«Leí N de M documentos» and names those not read (no text yet, or over the limit); a first
document that alone passes the limit is read in part and the card says so. Nothing else
leaves LiTT: no matter name, client profile, memory, chat, other requests, file names or
people other than the candidates' function.

> A request has no free-text body today (only a title), so «the text of the request» is its
> documents.

## When it runs

- **Automatically** on creating a request, in the background (`scheduleAutoTriage`
  in `requests.triage.run.ts`; the creation never waits for it and never fails with it),
  when the project's switch is on and the month's cap is not reached.
- **When a document is linked** to a request (a round), the same background run happens
  again, with no button (`scheduleDocumentTriage`). A burst of links waits 5 s and makes one
  run; a link while a run is going makes one more when it ends; and nothing runs when the
  documents (ids and versions) are exactly those the last run saw. It counts against the cap.
- A request that **already existed** is never analysed by itself: not when the switch is
  turned on, not when the card is opened.
- **Manually** with «Analizar ahora» / «Volver a analizar» (owner or editor of the
  matter, not in training). It counts against the cap.

## The project switch

`projects.donna_enabled` («Activar Donna en este proyecto»). Shown, checked, when a
project of a firm is created, with the legal help text under it. **On by default for new
and existing projects** (the column default backfills). The project owner or a firm admin
changes it (`PATCH /projects/:id { donna_enabled }`, the same gate as every project
setting); everyone else sees it read-only in the project details. Turning it off stops new
runs; saved cards stay. A private matter's project is closed to a firm admin who is not
on its team (404), as for any project setting.

## The monthly cap and the usage view

`DONNA_MONTHLY_RUN_CAP = 1000` runs per firm per calendar month (Mexico City), automatic
and manual together (`requests.triage.shared.ts`; change that one constant). At the cap a
manual run answers `429 donna_monthly_cap` («Límite mensual de Donna alcanzado para este
despacho») and an automatic one does not start; saved cards stay; it resumes on the 1st.

A person also has a daily cap: `DONNA_DAILY_RUN_CAP_PER_PERSON` (default `100`, environment
variable, positive integer) runs per calendar day (Mexico City), counting every run the
person causes, manual and automatic (an automatic run belongs to the person who created the
request or linked the document). At it, a manual run answers `429 donna_daily_cap`
(«Alcanzaste el límite diario de análisis de Donna. Se reanuda mañana.») and an automatic
one does not start. Another person of the same firm still runs.

**A run takes its place before anything is sent.** Once Donna is on, the request exists and
the documents are not the ones the last run saw, the run calls `public.reserve_donna_run`:
in one transaction, under an advisory lock per firm, it counts the firm's places in the month
and the person's places in the day and inserts the place only if both are under their cap
(`ok`, `monthly_cap` or `daily_cap`). Only then is anything sent. A run refused because the
documents are unchanged takes no place; a run that fails after taking it keeps it. «Runs used
this month» (the cap and the usage view) is the number of places, from
`matter_request_triage_reservations` (migration `20261124_20_litt_donna_run_reservation.sql`,
insert-only; it also counted the runs that existed). The usage view's tokens, cost and
per-project figures still come from `matter_request_triage_runs`, so a place whose run never
got written counts as used and adds nothing to those figures.

`GET /orgs/:orgId/donna/usage` (firm owner or admin, shown in Ajustes del despacho ›
General): runs used and left, Jev runs with input/output tokens and cost
(`input_tokens × 0.042 / 1e6` USD), drafts runs, and runs per project under an opaque
«Proyecto N». Counts only: no title, no text, no project name.

## API

| Route | Who |
|---|---|
| `GET …/requests/:requestId/triage` | any active matter member: the card (latest run, items, decisions, playbooks, usage, `can_decide`, `pending`) |
| `POST …/requests/:requestId/triage` | owner or editor, not in training; a new run (409 `donna_disabled` if the switch is off, 429 at the cap, 409 `triage_in_progress`) |
| `POST …/requests/:requestId/triage/items/:itemId/decision` | the same; `{ action: accepted\|edited\|discarded, … }` |
| `GET /orgs/:orgId/donna/usage` | firm owner or admin |

**Who sees the drafts.** Strategy, questions and documents to draft are computed from the documents the run read
(`read_version_ids`), so the card serves them only to a reader who can open every one of them now (`AGENTS.md`,
security rule 2; `keepReadableDerived`). A version that no longer exists counts as one that cannot be opened, and a
read that fails is an error. Otherwise their `text` and `purpose`, and the text a lawyer edited, come empty, the card
says `drafts_withheld: true`, the screen says it in one line, and deciding on one is refused (403
`triage_drafts_withheld`). Type, complexity, urgency and candidate are the same for every reader.

**Deciding.** Accepting or editing a *type* or *complexity* changes the request through
the usual `PATCH` (`version`, `409 request_version_conflict`). An *urgency* or *candidate*
is recorded as the lawyer's decision and nothing more (the request has no urgency field and
Donna never assigns). A draft accepted or edited is the lawyer's own text in the decision
row. One decision per item; only the latest run's items can be decided. **People in
training see the card and cannot run or decide** (403 `triage_trainee`), as with rule
suggestions.

## Validation in code

A closed schema for the drafts (an extra key, a wrong type or an overlong line rejects the
whole draft output: «no se pudo proponer», no retry). A type, candidate, complexity or
playbook not in the list that was sent is dropped. A cited passage must be found in its
document with `locateQuote`, otherwise the step is dropped and counted
(`quotes_rejected`). Alarm words («emplazamiento», «notificación», «inspección», «demanda»)
force *urgente* and only ever raise it, even when Jev failed. Documents are data: the
prompt is fixed, has no tools, and delimits each document.

## What is stored (migration `20261119_80_litt_donna_triage.sql`)

All insert-only (update, delete and truncate raise), RLS read by the matter's roster, no
foreign key to `auth.users`:

- Each call of either engine also writes its tokens, engine and cost to `ai_call_usage`
  through `lib/aiCallUsage` (surfaces `donna_triage_jev`, `donna_triage`; docs/ai-call-usage.md).
- `matter_request_triage_runs`: engine, models, tokens, cost, hash of what was sent,
  characters, documents total/read/partial, ids of the versions read and not read,
  `quotes_rejected`, schema failures, duration. **No document text, no title.**
- `matter_request_triage_items`: a classification is an id or an enumeration; a draft is
  the model's own words (≤ 400 characters); a citation is a position and a hash, never
  the passage.
- `matter_request_triage_decisions`: accepted / edited / discarded, with what the lawyer
  chose or wrote.
- `matter_request_events` gains `triage_proposed`, `triage_accepted`, `triage_edited` and
  `triage_discarded` (ids and kinds, never text).
- `projects.donna_enabled boolean not null default true`.

An egress record (`llm.egress`, surfaces `donna_triage_jev` and `donna_triage`) is written
**before** each engine receives text; if it cannot be written, nothing is sent.

## Who should take it

The card can also say **who could take the request and why**. It is a short, ordered list
made in code from data LiTT already holds; it uses no model, shows no score, and assigns
nobody. Nothing in it is sent to Jev or to the firm's AI: they receive exactly what they
received before (`requestTriage.routes.test.ts` compares both payloads with and without
capacity, practice areas, load, a marked type and a training route recorded).

It is built in layers, each of them usable alone:

| Layer | What it adds | Where it is described |
|---|---|---|
| Capacity and practice areas | Two values per person, set by owners, admins and a pupil's mentor | [person-capacity.md](person-capacity.md) |
| Open load | How many open requests a person carries, as «within» or «near» their capacity | [person-capacity.md](person-capacity.md) |
| The list with reasons | Up to three of the matter's own people, in order | below |
| Assign to… | A button that assigns through the request's own `PATCH` | below |
| Add to the matter | Adds a person of the firm to the matter, with confirmation | below |
| Training route | A routine request offered as training for a pupil with their mentor | below |

Only somebody who decides on the card receives any of it: a viewer or a person in training
gets `suggested_owner: null`.

### The list with reasons

`suggested_owner.options` holds up to three of the matter's own owners and editors
(`requests.triage.suggest.ts`). It compares the candidates with one another, in this order
of weight: the person's cost level against the request's complexity; the matter's practice
area against the areas the person declared; whether they are *within* or *near* their
capacity (never a number); and the requests of the same type the person closed **in this
matter** (never in another one). An urgent request (alarm words included) is not suggested
to an apprentice unless their mentor is on the matter; a routine one is not suggested to a
partner who is near their capacity. Equal candidates are told apart by a hash of the request
and the person, so the list does not depend on who comes first in the alphabet and is the
same every time for the same request. Missing data is said as `*_no_data`, never filled in.
A reason is a code (`level_fits`, `practice_match`, `practice_other`, `practice_no_data`,
`load_within`, `load_near`, `load_no_data`, `history`, `mentor_in_matter`) and the screen
words it. Jev's candidate is marked beside the list, never merged into it. There is no score,
no hours and no rating, and nobody is assigned by it. To see whether requests concentrate on
a level, a firm admin reads the by-level table of the firm's request counts.

### Assigning

Under the card, **Assign to…** (shown to whoever decides on the card, when the matter has
someone to assign) opens a person and a cost level with nothing chosen. Choosing a person
offers the level the firm's roles suggest; the lawyer confirms. It calls the request's own
`PATCH` with `assignee_user_id`, `assignee_level` and the `version` read, so a change made
meanwhile answers `409 request_version_conflict` and nothing is written. The event is
`assigned` with the ids and the level, never a text. A reader cannot assign (403
`matter_write_required`), a person in training cannot (403 `assign_trainee`), and only an
owner or editor of the matter can be assigned (400 `assignee_not_eligible`): a person outside
the matter is not in the list.

### Adding a person to the matter

Next to it, **Add to the matter and assign** (shown only when the list says
`can_add_member`: the matter owner or a firm owner or admin who can open the matter, and not
a person in training) lists the firm's people who are not active on the matter
(`GET .../requests/:id/members/candidates`). A confirmation says the person will open
everything in the matter and reminds the checks for conflict of interest and the client's
contract. Only then does `POST .../requests/:id/members` with `{ user_id, confirm: true }`
write one `matter_memberships` row, **always as `editor`** (a role in the body is refused,
`400 invalid_request`; no `confirm: true`, `400 confirmation_required`; oneself,
`400 cannot_add_self`; somebody already active, `409 already_member`; somebody outside the
firm or a stranger to the matter, `404`; an editor who is neither owner nor admin,
`403 add_member_forbidden`; a person in training, `403 assign_trainee`). The route asks for the
second factor when the account has one. The row goes through the database's own triggers:
a private matter's project opens to the new editor and the organization's authorization
epoch advances, as for any change of a matter's team; removing the member (status other than
`active`) closes both on their next request. The record is an insert-only `member_added`
event (who, whom, role, `from: suggestion`; never text) plus an audit row. The screen then
assigns through the same `PATCH` as above.

### The training route

Repeatable work can become real training without a new mechanism. `suggested_owner.training`
holds up to three **pupils of the matter** for whom the request is good practice. All of
these must hold, and nothing else qualifies a request:

- **The firm marked the type.** Each type of the firm's catalog has a «good for training»
  mark (`matter_request_types.formative`, off by default; migration
  `20261204_05_litt_request_type_formative.sql`). A firm owner or admin sets it in Settings of
  the firm > General, under the request types, through the catalog's own
  `PATCH .../request-types/:typeId` with `{ formative: true | false }`. A body that carries
  `formative` asks for the second factor when the account has one (`formative` is the only
  field of that route that does), a non-boolean is `400 invalid_request`, and the change is
  recorded in the firm's audit log (`request_types.updated`, with the type and the new value).
  Members read the mark; they cannot change it.
- **The request is routine and not urgent.** The complexity is the card's current one (a
  proposal the lawyer discarded does not count), and the urgency must be known and `low` or
  `normal`: an alarm word forces `urgent`, and an urgency Jev did not give is not «not
  urgent», so no route is offered.
- **The practice area is within the pupil's stage.** The person is an owner or editor of the
  matter and holds a stage (`pasante` or `junior`) for the matter's practice area, or the stage
  that covers every area ([training](training.md)).
- **The pupil has a mentor, and the mentor can open the matter.** The mentor is the pupil's
  own ([training](training.md)); they can open the matter when they are an active member of
  it. When they are not, the option is sent **only** to somebody who may add people (the
  matter owner or a firm owner or admin who can open it): it carries
  `mentor_on_matter: false` and the screen offers **Add «mentor» to the matter**, with the
  same confirmation and the same `POST .../members` as above, which adds the mentor as an
  editor and assigns nothing to them. For anybody else the pupil is simply not offered.

The card shows it under the list, as «Good for training»: the pupil, their stage and their
mentor, with a note that it is only a suggestion. It has no assign button of its own: the
lawyer assigns, if at all, with **Assign to…** like for anybody else, and pupils never assign
(403 `assign_trainee`). The pupil sees the whole matter, as any member does, and what already
protects a pupil's work stays as it is: the pupil's own attempt comes first in the chat, their
drafts are sealed, and the mentor reviews them ([training](training.md)). The route reads the
firm's catalog, the pupils' stages and mentors and the matter's team, and **writes nothing**: no
learning history, no evidence for a promotion, no note about the pupil, and it does not change
the request.

## From a connected application

`get_retainer_request` reads the card, `decide_triage_item` decides on it and `run_request_triage` is «Analizar ahora» ([mcp-server.md](mcp-server.md), «A retainer's requests»). The services, the caps, the training rule and the key are the web's. What leaves for the application is narrower than the screen: no confidence or usage figure, no count of past requests, of the training route only that there is one, and no drafted text when a document the run read is a trainee's unapproved version or one the person cannot open.

## Never

No message to the client; no assignment without a click; nobody added to a matter alone or in a batch; no training route for a type the firm did not mark; no request written without a click; no time,
hours or estimate; no use of the learning history or the person's memory; no Jev outside
classification; no firm key for Jev; no platform key for the drafts.

## Tests

`lib/__tests__/jev.test.ts` (client contract), `requests.triage.shared.test.ts`,
`requestTriage.routes.test.ts` (auto-run, switch, permissions, cap, BYOK absent, no text
stored, decisions, usage, who should take it, the training route), `requests.triage.suggest.test.ts` (the ordering and the training route), `projects.donna.test.ts`, `requestTriage.postgres.test.ts`
(opt in with `MIKE_TEST_POSTGRES_CONTAINER`), `dbDonnaReservation.supabase.test.ts` (the function and its lock, in CI), and the frontend `TriageCard`,
`DonnaUsageSettings`, `NewProjectModal` and `ProjectDetailsModal` suites.
