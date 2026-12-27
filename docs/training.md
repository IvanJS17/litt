# Training: mentors, pupils, stages, supervision and criterion (layers 1 to 3)

**Status:** Shipped in production; no flag.

LiTT lets a firm mark the people it is training and change, for them only, how
the assistant answers. This document describes the behavior and the rules as
implemented. Nothing here changes anything for a person without a stage.

Training has three layers, all integrated into `main`:

- **Layer 1** (1a, 1b): mentors, pupils, per-practice stages, «Tu turno
  primero», and the seal on a pasante's output with its approval.
- **Layer 2**: the mentor supervises: the two-minute review, the oral defense,
  the urgency pass and promotion by evidence, with the mentor panel and the
  pupil's mirror.
- **Layer 3**: criterion: the thermometer and the verdict, hints and the
  counterparty's lawyer, the junior's accountability mode, the methodology
  annex, the bulk review designer, from correction to rule, the pupil's own
  map with calibration and retakes, the periodic full reading, the firm's
  criteria, the criteria contrast, authorship of the work and promotion v2.
- **Layer 4**: the gym: fictitious practice cases with seeded errors, assigned
  by the mentor and worked against a server-side clock, with hints and a
  result only the pupil and the mentor read; its outcome is promotion evidence
  (in production since `prod-20261113e`).

## Contents

| Part | Section |
|---|---|
| Foundations | [Concepts](#concepts), [Who sees what](#who-sees-what), [Data](#data), [Rules](#rules), [API](#api), [Settings](#settings) |
| Layer 1 | [«Tu turno primero»](#tu-turno-primero), [The pasante seal and its approval](#the-pasante-seal-and-its-approval-layer-1b) |
| Layer 2 | [Supervision data](#supervision-data-layer-2): [two-minute review](#the-two-minute-review), [urgency pass](#urgency-pass), [oral defense](#oral-defense), [promotion by evidence](#promotion-by-evidence), [mentor panel](#the-mentor-panel-and-lo-que-mi-mentor-ve-de-mí) |
| Layer 3, the turn | [Criterion: verdict, thermometer and basis](#criterion-verdict-thermometer-and-basis-layer-3), [Hints and the counterparty's lawyer](#hints-and-the-counterpartys-lawyer-layer-3), [Verification tasks](#verification-tasks-layer-3-tu-postura), [Methodology annex](#methodology-annex-junior), [Accountability mode](#accountability-mode-layer-3-junior), [Criteria contrast](#criteria-contrast-layer-3-junior) |
| Layer 3, the pupil | [Own map, calibration and retake](#own-map-calibration-and-retake-layer-3), [Periodic full reading](#periodic-full-reading-layer-3), [Bulk review designer](#bulk-review-designer-layer-3), [Authorship of the work](#authorship-of-the-work-layer-3) |
| Layer 4 | [Layer 4: gym](#layer-4-gym) |
| Layer 3, the firm | [From correction to rule](#from-correction-to-rule-layer-3), [The firm's criteria](#one-mold-of-criterion-the-firms-criteria-layer-3) |
| Surfaces | [Word](#the-word-add-in), [Language and privacy](#language-and-privacy) |

## Concepts

- **Stage.** `pasante` or `junior`. It belongs to one person in one
  organization, for one practice area or for all of them. Without a stage the
  person is a lawyer and LiTT behaves exactly as before.
- **Practice area.** The existing `practice` field of a project (or, when the
  project has none, of its linked matter). Stages store it normalized as
  `lower(btrim(practice))`; a stage with `practice = null` covers every
  practice area.
- **Effective stage** for (person, organization, project), resolved only by
  `resolveTrainingStage` in `backend/src/lib/training.ts`:
  1. the stage for the project's exact practice area;
  2. otherwise the stage for every practice area;
  3. otherwise none.

  In the personal space it is always none. A read failure fails the turn
  instead of answering "no stage".
- **Word.** A Word add-in chat has no project and so no practice area. This is a
  deliberate deviation from "the personal space is always none": without it,
  Word would be a way around the requirement. The effective stage there is the
  stage for every practice area (`practice null`) that is the most junior among
  the person's organizations (`pasante` before `junior`; a tie goes to the
  lowest organization id), ignoring deleted organizations. It is resolved by
  `resolveWordTrainingStage` in the same file; a stage for one practice area
  alone never applies in Word. The note of a Word turn belongs to the
  organization whose stage was applied.
- **Skills.** A skill and its assets have no project or matter, so no
  practice area. In an organization's skill the effective stage is the
  stage for every practice area (`practice null`) in that organization, and a
  stage for one practice area alone never applies there. A personal skill
  has no organization, so nobody has a stage in it (see Seal for the copies it
  refuses). The skill's own `practice` label is a catalog tag, not a
  practice area for this rule. This holds both for sealing a version written
  into a skill asset and for who may approve one: a junior whose only
  stage is for one practice area may approve a skill asset as a lawyer
  would. Making any stage in the organization count inside skills would
  be a product decision; it would harden sealing too, since both use the
  same effective stage.
- **Mentor.** Designated by an owner or admin of the organization, who may be a
  mentor themselves. Each pupil has exactly one current mentor per organization,
  and is never an owner or admin.

## Who sees what

One rule decides who reads a person's learning data
(`training_can_read_learning`, and `assertCurrentMentor` in the services): **the
person themselves and their current mentor**, both members of the organization.
Everybody else gets the same `404` as for an id that does not exist: an owner
or admin by role, a previous mentor, another mentor, another member, an
outsider, and the pupil on a mentor's route. The mentor reads work done inside a
matter only while they can open that matter; the rest is counted, never shown.
The person reads their own work the same way: the passages of their backing
checks and the machine's findings and comparison of their readings come from a
matter's documents, so they are withheld (`404` for the backing, empty
`machine_findings` and `comparison` for a reading) once the person can no longer
open that matter. The machine's findings and comparison of a reading are also
withheld, from the person and the mentor alike, once the reading's document is
gone. What the person wrote stays. A matter that cannot be checked
is an error, never an open matter.
The stage grants nothing: it never adds access to a document, a chat or a
matter.

| Data | The person | Their current mentor | Anyone else |
|---|---|---|---|
| Stage and mentor | yes | yes (their pupils' stages) | owners and admins see who mentors whom, never the stage; anyone else gets `404` |
| Turn notes: approach, contrast, mark, verdict, hints | yes | yes, in matters they can open | no: `200` with an empty list |
| Work reviews, defenses, urgency passes | yes (a defense's questions once its outcome is recorded) | yes, they write them | no: `404` |
| Map, calibration, retakes | yes | yes, only from notes and retakes in matters they can open | no: `404` |
| Gym cases (fictitious) | no | only their own: each mentor reads and manages only the cases they wrote | no: `404` |
| Gym attempts | yes; until submitted, only paragraphs, deadline, findings and hints already asked; after, the seeded errors with their explanation and the result | yes, always with the seeded errors | no: `404` |
| Accountability checks (junior) | yes | yes, in matters they can open | no: `404` |
| Review audits | yes | yes, they evaluate them | no: `404` |
| Full readings | yes | yes, in matters they can open | no: `404` |
| Criteria contrasts | yes, with the two analyses | the routes, the explanation and the comparison | no: `404` |
| Authorship of a version | a sealed draft: its author; another version: its owner when they have a stage | the current mentor of that person | whoever may approve the sealed draft also reads it; for any other version nobody; the rest get `404` |
| Promotion proposal | no: it is the mentor's decision, computed from the person's own evidence above | yes, they decide | no: `404` |
| The firm's criteria (`firm_criteria`) | every member of the firm reads | every member reads | not learning data: a non-member gets `404`, a member reads it |

### What a person in training cannot do

**Who is in training** (owner decision 2026-12-09): a person with a stage in any practice area **or** with a mentor assigned (`training_pupils`), stage or not. One definition: `isTrainingMember` / `listTrainingMemberIds` (`backend/src/lib/training.ts`) and `public.matter_member_in_training` in SQL (migration `20261209_09`); every rule below uses it, none re-implements it.

Beyond the turn rules, a person in training (above: a stage in any practice area, or a mentor
assigned; the rules below are per person and firm, not per practice area) cannot:

- request or decide the AI's rule suggestions of a retainer matter (Radar), nor
  propose or decide rule proposals from a law text: `403`
  `rule_suggestions_trainee`. They still see the Radar and those results,
  read-only. Deciding which legal terms apply to a client is a responsible
  lawyer's judgment (owner decision 2026-11-19; see
  [`obligation-rules.md`](obligation-rules.md)).
- confirm or reject a fact of a retainer's client profile (alone or in a batch): `403`
  `retainer_trainee` (`refuseTrainee`). They still capture a cited fact; it is born pending and a
  lawyer decides it.
- create, import (from a file, a saved document or with questions), edit, copy into the firm,
  share, or publish (mark ready or as a model) a **firm playbook**: `403`
  `playbooks_firm_trainee`. The firm's playbooks fix what the firm accepts, as its criteria do, so
  the same check governs both: a person in training in the firm
  (`isTrainingMember`, `backend/src/lib/training.ts`, the one the firm's criteria use). Their
  **personal** playbooks stay fully theirs (create, import, edit, share, copy a firm playbook into
  the personal space), and running or reading a firm playbook stays open. They may still delete
  a firm playbook they created. Firm playbooks a pupil created before this rule are left as they
  are (no data change); the pupil cannot edit them until a mentor or a lawyer does. No MCP tool
  writes playbooks (its seven playbook tools find, read, run and review), so none needed a change.
  The playbooks page shows «Nuevo playbook», «Importar» and «Crear» off in the firm, with the
  reason and a way to the personal space (`canWriteFirm` in `GET /playbooks/configuration`).
- use MCP outside mode A (the workspace is mode A for them).

## Data

Migration `backend/migrations/20261106_50_litt_training.sql` (also in
`backend/schema.sql`):

| Table | Key | Notes |
|---|---|---|
| `training_mentors` | `(org_id, user_id)` | FK to the `org_members` row, `on delete cascade` |
| `training_pupils` | `(org_id, trainee_user_id)` | FK to the pupil's `org_members` row (cascade); FK `(org_id, mentor_user_id)` to `training_mentors`, `on delete restrict`; `trainee_user_id <> mentor_user_id` |
| `training_stages` | unique `(org_id, trainee_user_id, coalesce(practice, ''))` | `stage in ('pasante','junior')`; `level in (1,2)` (own date and author, never `updated_at`); `practice` normalized or null; FK to `training_pupils`, cascade |

RLS is on and there are no policies or browser grants: every read and write
goes through the backend (`modules/training/`, and `modules/training-notes/` for
the notes).

| `training_turn_notes` | `id` | a pasante's private notes on their chat turns: `attempt` (60–4,000 characters), `contrast`, `contrast_status in ('pending','ready','failed')`; FK `(org_id, trainee_user_id)` to the pupil's `org_members` row (cascade); one FK per surface to its chat (`chat_id` → `chats`, `word_chat_id` → `word_chats`, `tabular_chat_id` → `tabular_review_chats`, all cascade, exactly one set); `message_id` is the user message, unique |

The attempt and its contrast are learning data. They are **not** stored on the
chat message, so the people who can read the chat never see them.

### Every training table

Layers 2 and 3 add tables; this is the complete list. A `training_*` table
holds one person's learning data unless it says otherwise. The account export
(`POST /user/exports`) is checked against the schema:
`buildJsonExport.trainingCoverage.test.ts` discovers every `training_*` table
and fails when one is neither exported under `training.<key>` nor excluded here
with a reason, nor deleted with the membership. The export never carries
another person's id (the mentor who corrected a verdict, generated or reviewed
something, granted a pass or set a stage) nor a credential reference; the one
mentor id it keeps is the holder's own mentor in `as_pupil`.

Work done inside a matter carries the matter's confidentiality, and a record
follows the sources of what it was made from. In the export:

- A row made from a matter the holder can no longer open (its project, or the
  project of its chat or review) is left out.
- A row made from a chat is left out when the answer it was made from is not
  readable under the rule the export applies to chats: a turn note (the
  person's message and the answer that follows it), a backing check and a
  criteria contrast (their message), a work review (it records only the chat:
  every answer of the chat must be readable). This covers assistant and
  tabular-review and Word chats, listed in the export or not.
- A reading is of a document and goes through that document's access. One
  whose document was deleted keeps what the person wrote and its result, not
  the passages and comparison drawn from the document.
- A defense keeps its outcome and the person's results but loses its questions
  and note unless the work review it records is itself exported. One that
  records no review has no recorded source (a practice-area defense is drawn
  from several works that are not recorded, and a deleted review leaves the
  same trace), so it loses them too.
- A retake built from a withheld note is left out; one whose notes no longer
  exist loses its question and contrast and keeps the person's answer and its
  result.
- Urgency passes and review audits hold no text drawn from a source (a matter
  reference and a note of the mentor; digests and marks) and follow the matter
  only. Mentors, pupils, stages and gym rows have no source.

| Table | Layer | Export key (`training.…`) | When the holder leaves |
|---|---|---|---|
| `training_mentors` | 1 | `mentor_designations` | deleted with the membership |
| `training_pupils` | 1 | `as_pupil` | deleted with the membership |
| `training_stages` | 1 | `stages` (with `level` and its date) | deleted with the pupil row |
| `training_turn_notes` | 1 | `turn_notes` | deleted with the membership and with the chat |
| `training_turn_kinds` | 3 | `turn_kinds` | deleted with the membership and with the chat |
| `training_verification_findings` | 3 | `verification_findings` (the mentor's verdict and note, never who gave them) | deleted with the membership, with the turn and with the chat |
| `training_work_reviews` | 2 | `work_reviews` | deleted with the membership and with the chat |
| `training_defenses` | 2 | `defenses` | deleted with the membership |
| `training_urgency_passes` | 2 | `urgency_passes` | deleted with the pupil row |
| `training_backing_checks` | 3 | `backing_checks` | deleted with the membership and with the chat |
| `training_review_audits` | 3 | `review_audits` | deleted with the membership |
| `training_readings` | 3 | `readings` | deleted with the membership |
| `training_retakes` | 3 | `retakes` | deleted with the membership |
| `training_criteria_contrasts` | 3 | `criteria_contrasts` | deleted with the membership and with the chat |
| `training_gym_attempts` | 4 | `gym_attempts` | deleted with the membership |
| `training_gym_cases` | 4 | `gym_cases` (the author's) | the mentor's content: stays with the firm, `created_by` becomes null when the account is erased |
| `training_version_approvals` | 1b | **excluded** | stays (below) |

`training_version_approvals` is evidence about a document version (its content
hash and who approved it), not the holder's learning data: it has no trainee
column, hangs from no membership, is insert-only and records another person's
decision. It is not exported and not deleted on departure, as stated for the
seal. `firm_criteria` is not a `training_*` table: it belongs to the firm, and
neither the export nor the departure touches it (see «The firm's criteria»).
The same rules are in [`organization-offboarding.md`](organization-offboarding.md#training-data).

### When membership ends

The rows hang off `org_members`, so leaving or being removed deletes the
person's pupil row, stages and mentor row. A mentor who still has pupils cannot
leave: the trigger `org_members_training_departure` raises `LT001`, which the
API answers as `409 training_mentor_has_pupils`. The exceptions are the
cascades that are not a choice: account erasure
(`prepare_account_org_departures`), the deletion of the account row itself and
the deletion of the organization row release that mentor's pupils instead.
Audit events are insert-only and stay.

The product never deletes a firm (`organizations_no_team_delete`). If an
operator's purge lifts that guard, every `training_*` row and every note of the
organization goes with it, Word and tabular notes included, through the
membership cascade; `training.postgres.test.ts` covers this. Such a purge must
delete the organization's chats first: `chats.org_id` is `on delete restrict`.

## Rules

Enforced in `training.service.ts` and covered by
`training.service.test.ts`:

| Action | Who |
|---|---|
| Designate or retire a mentor | an owner or admin; a mentor with pupils is not retired (`409 training_mentor_has_pupils`) |
| Take a member as pupil | a mentor, for themselves, when the member has no mentor; an owner or admin, for any mentor of the firm (`mentor_user_id`) |
| Move a pupil to another mentor | an owner or admin only (`409 training_pupil_has_mentor` for anybody else); never to themselves |
| Set, change or remove a stage | the pupil's current mentor only |
| Release a pupil (mentor and stages) | their mentor, or an owner or admin |
| Read | the pupil: their mentor and stages; a mentor: their pupils' stages; an owner or admin: who mentors whom, never the stages |

Nobody is their own pupil. **An owner or admin can be a mentor but never a
pupil.** Taking or moving one is refused (`400`), and a pupil who is promoted to
admin or owner stops being one in the same statement: the trigger
`org_members_training_role_change` (`20261113_50_litt_training_role_rules.sql`)
deletes their `training_pupils` row, and their stages go with it. It acts on
every path that changes the role, not only `PATCH …/members/:userId`. A mentor
who is promoted stays a mentor. The rest of their learning data (notes,
readings) stays, as it does when a pupil is released. One insert-only audit
event, `training.pupil_ended_by_role`, is filed under the promoted person with
ids and roles only.

**A mentor can still tell that a member already has a mentor.** The list of
members a mentor may take (`candidates` in `GET …/pupils`) leaves out those who
have one, and taking one of them answers `409 training_pupil_has_mentor`. Owners
and admins now assign pupils to any mentor from Settings of the firm →
Formación, but a mentor still takes free members from their own «Mis
aprendices», so the list stays. What can be inferred is only that somebody has a
mentor: never who, never a stage, never a note. Only designated mentors see it
(`candidates` and the `POST` require being one); owners and admins already see
who mentors whom. **Stages stay the current mentor's alone**; an owner or admin
assigns and moves, never grades.

Each change writes one insert-only audit event, with
ids and labels only: `training.mentor_designated`, `training.mentor_removed`,
`training.pupil_assigned`, `training.pupil_released`, `training.pupil_ended_by_role`, `training.stage_set`,
`training.stage_removed`, `training.level_set`, `training.level_suggestion_snoozed`.

## Criterion: verdict, thermometer and basis (layer 3)

All of this lives in the private note of the turn (`training_turn_notes`, new
columns in `20261108_60_litt_training_criterion_turns.sql`); it is learning
data with the same readers as the rest of the note (the pupil and their
**current** mentor, never an owner or admin), goes with the membership, and the
notes of layers 1 and 2 keep every new column null.

**The thermometer.** A turn that owes an attempt also owes `confidence`, an
integer from 1 to 4 («casi adivino», «dudo», «bastante seguro», «seguro»):
`400 training_confidence_required` otherwise, checked after the attempt and
before anything is written. One mark per approach, not per conclusion (an
approach is two or three lines and usually one thesis). Where no attempt is
owed (a junior, a lawyer, an urgency pass) the mark is ignored and not stored.
`GET /training/stage` says `confidence_required` (the same as
`attempt_required`). Web, Word and the server ship together: an older client
that sends no mark gets that `400`, whose message tells the person to reload.

**The verdict.** The contrast ends with up to four labelled lines that the
server parses (`parseContrastTrailer`, `lib/trainingVerdict.ts`) and does not
store in the contrast: `Veredicto: coincide | parcial | no coincide`,
`Fundamento: sólido | débil | equivocado`, `Temas:` (up to three, 80
characters each) and `Pregunta:`. Only the block at the end counts, a bulleted
line never does, and a value outside the list is null. A contrast without them
stays `ready` with a null verdict. What this measures is a **coincidence with
the AI's answer, according to the AI contrast**, never a hit: the answer can be
wrong. The verdict that counts (`effective_verdict`) is `parcial` when the
contrast says `coincide` with a `wrong` basis («acertaste por la razón
equivocada»); a mentor's verdict counts as written.

**«Te faltó» and «qué hacer».** The same call adds two more trailer lines,
`Te faltó:` and `Qué hacer:`: one sentence each, at most 160 characters
(`TRAINING_STEP_TEXT_MAX_CHARS`), stored in `training_turn_notes.missing` and
`next_step` (migration `20261205_15`; a column check holds the same bound). A
value over the bound, empty, «Nada» or bulleted is null, never cut; one that
names a legal reference neither the approach nor the answer names is dropped
(`acceptStepText`, like the basis question). They are computed from the matter's
documents, so they are read behind the same open-matter rule as the contrast.
Notes without them read as before and the model is asked nothing extra: no new
call. The note read model adds `level` (the level the turn ran at, from
`training_turn_kinds`) so the strip can fold them.

**The basis question.** When the verdict is `coincide` and the basis `weak` or
`wrong`, the contrast may add one question about what the conclusion rests on.
The server drops it (and keeps the verdict) if it names a legal reference
(`legalReferences`) that neither the pupil's attempt nor the answer names, or
if it is over 500 characters.

**Answering the basis question: «Contestar aquí».** The question is optional and
is not a new query. Under it the note says so («Para afinar tu criterio ·
opcional», «No es una consulta nueva…», «No tienes que contestarla para seguir
usando el chat»), and «Contestar aquí» opens a box inside the note: it never
reaches the composer, asks for no approach or mark, makes no turn and calls no
model. `PUT /training-notes/:noteId/foundation-answer` with `{ answer }` (10 to
2000 characters, trimmed) stores it in `training_turn_notes.foundation_answer`
with `foundation_answered_at` (migration
`20261205_01_litt_training_foundation_answer.sql`). Only the note's author may
write it, and only on a note that has a `foundation_question`
(`409 training_note_no_question`). It can be edited until the mentor marks the
work reviewed (`409 training_answer_locked`); anyone else, or a matter the
author can no longer open, gets the same 404 as an unknown note. The audit event
`training.foundation_answered` carries ids only (`org_id`, `note_id`), never the
text. `GET /training-notes/chats/:chatId` returns both fields to the author and to
the current mentor, as for the rest of the note; the account export carries
them. The mentor's two-minute review adds a computed line to `proposed` per
answered note (`source: "foundation_answer"`, «Contestó: …» with the question),
never generated. A `weak` or `wrong` basis also gets one fixed line in the note
(`training.criterion.turn.noteFoundationWhy`), text only.

**`answer_unverified`.** Computed when the turn ends from the citations
persisted with the answer (a citation with `verified: false`, or a quote whose
verification failed): such a turn is not evidence for the map or for
calibration. It is recorded even when the contrast fails.

**The mentor corrects a verdict.** `PUT
/orgs/:orgId/training/pupils/:userId/notes/:noteId/verdict` with
`{ verdict }` (module `training-criterion`): only the pupil's current mentor,
only for a work in a matter they can open, the same `404` for everybody else
(the pupil, a previous mentor, an owner, an admin, another member, an outsider,
an unknown note). It stores `verdict_source = 'mentor'` and `verdict_by`. A
turn with nothing to compare (a hint, `contrast_status = 'skipped'`) answers
`409 training_note_not_judgeable`. The audit event `training.verdict_overridden`
carries the chat and the ids (`org_id`, `target_user_id`) and never the verdict.

**Models.** The contrast is the same single call as before, on the
conversation's own provider, model and credential, with no fallback; a failure
leaves the note `failed` and never fails the turn. Nothing new calls a model.

Product decisions applied while the open questions of layer 3 are unanswered
(each is the plan's recommendation): one mark per approach, and a «hit» is the
coincidence according to the AI contrast, excluding answers with unverified
citations, with the mentor able to correct it.

## Hints and the counterparty's lawyer (layer 3)

A **pasante who owes an approach** (not under an urgency pass, not a junior, not
a lawyer) has two helps. The **round with the counterparty's lawyer** is a mode
of the turn: an ordinary chat turn on the same surfaces, the same pinned route,
`llm.egress` and citation check; the request names it with `training_mode`
(`counterpart`, `counterpart_close`) and the server does the rest. The **hint is
not a turn**: `training_mode: "hint"` does not exist (it answers `400
training_mode_not_allowed` like any unknown mode, on every surface and with or
without a chat), so a hint can never take the pupil's question with it. It is
asked from the card (see «Hints without a turn»). Nothing is audited: hints and
rounds are learning data and go with the membership.

**Rules common to the modes**

- They only restrict. The plan (`lib/trainingTurn/modes.ts`) adds a system text
  and withholds the tools that write documents, `ask_inputs` and subagents
  (`allowDocumentMutation: false`, `includeAskInputs: false`,
  `noSubagents: true`). The engine neither advertises nor runs a writer even if
  the model names one. The stage grants nothing: the same chat is open to the
  same people.
- They read the turn's rule: an urgency pass lifts the approach and with it
  the modes (`400 training_mode_not_allowed`). So does any other stage, no
  stage, a mode the server does not know, and a chat the server keeps no notes
  of (Word with `storage: "local"`).
- A mode still owes the approach and the thermometer mark (the hint, asked from
  the card, is not rated and sends no mark).
- The note of the turn keeps `mode` and `step`. A counterpart turn (and a hint
  from the card, which writes the same kind of note) has nothing to compare, so its
  note is `contrast_status = 'skipped'` and it is never contrasted.

**The ladder is the server's.** `step` is never read from the request. A hint's
rung (counted from the notes of the hints given from the card) is the next one after the run of `hint` notes at the end of the chat (the
person's own notes of that chat only): 1 *enfoque* (what figure is at stake and
what to ask), 2 *dónde buscar* (names of the statute and the chapter), 3 *qué
revisar* (articles or passages of the matter's documents). None gives the
conclusion. A fourth is `400 training_hint_limit_reached`. Any other turn (the
full answer) starts the ladder over. Only delivered turns count as a rung: a
hint or counterpart note is written `pending` and settles as `skipped` when the
turn completes, so one that failed or was aborted gave the person nothing and
does not advance the ladder (two aborts leave the first rung next). The server
settles it after delivering, without awaiting it, so a screen that reads the
note right after the turn would see `pending`. `useTrainingTurnNotes` holds such a
note back and looks it up again for about 10 s (`TRAINING_NOTES_DELIVERY_GRACE_MS`),
counted from the end of the turn, or from the note's creation when the chat is
opened later; only past that does it show «No entregada». A round's closing
`counterpart_close` note that is still `pending` after the time the server
uses to call a contrast lost (`CONTRAST_STALE_MS`, ten minutes) is shown the
same way, with no further lookups. The first
full turn after a hint does not count as an event of the map or of the
calibration (`countedTurns`, see «Own map, calibration and retake»).

**The counterparty's lawyer.** A round is up to three `counterpart` turns
(`COUNTERPART_MAX_ROUNDS`): the AI plays the other side, with up to three
objections anchored to what the person wrote and the matter's passages, and
resolves none. A fourth is `400 training_counterpart_rounds_done`.
`counterpart_close` ends the round (it needs at least one turn, else
`training_mode_not_allowed`): the AI states which objections were held, conceded
and left undefended, and a second call, on the conversation's own provider,
model and credential (no fallback, never fails the turn), produces the note's
`contrast` with the sections «Sostuviste», «Concediste», «Faltó defender»
(`lib/trainingCounterpart.ts`). The next counterpart turn opens a new round.

**«Sin verificar».** LiTT has no corpus of laws. In a mode turn, if the answer
names a legal reference that no citation the server verified in that turn
holds, the engine appends a fixed line («Sin verificar: … Confírmalos en la
fuente oficial.») to the stored answer. The comparison is by reference (`legalReferences`, as in the accountability and
methodology annex). The law of a citation is its document, never read from the
text; the mentor judges it. The model does not
decide what is verified.

**What the mentor sees.** The two-minute review gains computed lines in
`doubts`, ahead of the model's (`source` `hint`, `confidence`, `foundation`,
`counterpart`, `ref` = the note; they carry no text of the hint or the
objections) and counts in `signals` (`hints_used`, `max_hint_level`,
`counterpart_rounds`, `counterpart_closed`). A mark that the AI contrast did not
bear out (a «Seguro» that did not coincide, a «Casi adivino» that did) and a
matching conclusion on a weak basis are also lines; they say «según el contraste
de la IA» and rank nothing.

**`GET /training/stage`** with `chat_id` adds `modes` (those open now, empty
when no approach is owed), `next_hint_level` and `counterpart_next_step`,
counted as the turn counts them. The server decides again on every turn.

## API

| Route | Purpose |
|---|---|
| `GET /training/me` | the caller's mentor, stages and mentor role, per organization; with the mentor's `mentor_display_name` (the name only, never the email: a pupil may not be able to list the members), null when the mentor has set none |
| `GET /training/stage?org_id=&project_id=` or `?surface=word[&storage=local]` | the caller's effective stage where a turn would run, whether a turn there needs their attempt (`attempt_required`) and their thermometer mark (`confidence_required`, layer 3), the urgency pass in force there (`urgency_pass`, layer 2), whether their mentor left them the option of verification tasks (`verification_allowed`, «Tu postura»), whether a mark makes review the default there (`review_marked`, «Review marks») and, with `&chat_id=`, the modes open now (`modes`, `next_hint_level`, `counterpart_next_step`, layer 3 hints; the server cannot tell a local Word chat, so the Word client sends `storage=local` and gets no modes; `criteria_contrast` and `criteria_explain` are announced only for the chat and the project chat, never for `surface=tabular` or Word); the client only uses it to decide what to show |
| `PUT /training-notes/turns/:messageId/attempt` | the author gives the stance a turn owed and was sent without (`{ attempt, confidence }`, validated as one sent with the question; 409 `training_attempt_given` once, 409 `training_attempt_not_owed`; «Mientras LiTT trabaja») |
| `PUT /orgs/:orgId/training/pupils/:userId/notes/:noteId/verdict` | the current mentor corrects the verdict of a turn (layer 3) |
| `GET /training/me/criterion?org_id=` | the caller's own map, calibration, hint counts and retakes (layer 3) |
| `POST /training/me/retakes`, `PUT /training/me/retakes/:id/answer` | the caller asks for the retake of a weak topic and answers it (layer 3) |
| `GET/POST /orgs/:orgId/training/gym/cases`, `PUT/DELETE …/cases/:caseId`, `POST …/cases/draft` | a designated mentor's own cases (layer 4); the draft is an AI proposal that is not saved |
| `GET/POST /orgs/:orgId/training/pupils/:userId/gym/attempts` | the current mentor lists and assigns (`{ case_id }`; assigning again is giving another attempt) |
| `GET /training/me/gym/attempts?org_id=`, `GET …/:id`, `POST …/:id/start`, `PUT …/:id/findings`, `POST …/:id/hint`, `POST …/:id/submit` | the pupil's own attempts |
| `GET /orgs/:orgId/training/pupils/:userId/criterion` | the pupil's current mentor reads the same, only from works in matters they can open (layer 3) |
| `GET /training/me/chats/:chatId/backing`, `PUT …/backing/:checkId/conclusions/:conclusionId`; `GET /orgs/:orgId/training/pupils/:userId/backing` | the junior marks their own checks; the current mentor reads (accountability mode) |
| `GET/POST /training/me/readings`, `…/readings/:id` (`document`, `swap`, `findings`, `compare`); `GET /orgs/:orgId/training/pupils/:userId/readings` | the person; the current mentor reads (full reading) |
| `GET/POST /tabular-review/:reviewId/training-audit` (`cells/…`, `complete`); `GET /orgs/:orgId/training/pupils/:userId/review-audits`, `PUT …/review-audits/:id/evaluation` | the junior; the current mentor evaluates (bulk review designer) |
| `GET /training/me/criteria-contrasts`; `GET /orgs/:orgId/training/pupils/:userId/criteria-contrasts` | the person; the current mentor (criteria contrast) |
| `GET /single-documents/:documentId/versions/:versionId/authorship` | who may ask is in «Authorship of the work» |
| `GET/POST /orgs/:orgId/firm-criteria`, `PUT/DELETE …/:criterionId` | the firm's criteria (everybody reads; those without a stage write) |
| `GET/POST /orgs/:orgId/training/mentors`, `DELETE …/mentors/:userId` | owners and admins |
| `GET/POST /orgs/:orgId/training/pupils`, `DELETE …/pupils/:userId` | mentors (and owners or admins to move or release) |
| `PUT/DELETE /orgs/:orgId/training/pupils/:userId/stages` | the current mentor; `DELETE` takes `?practice=`, none for every practice area |
| `PUT /orgs/:orgId/training/pupils/:userId/stages/level` | the current mentor; `{ practice, level }`, `level` 1 or 2, for a pasante stage; never touches the stage's own date (see «Levels») |

Payloads are declared in `packages/contracts` (`Training*`); the codes the
client acts on are in `CODE_KINDS`.

## «Tu turno primero»

Every user turn whose author's effective stage is `pasante` in that chat:

- carries `attempt`, at least 60 characters after trimming (counted as
  characters, not UTF-16 units) and at most 4,000; otherwise the server answers
  `400 training_attempt_required` before writing anything or calling a model,
  with a different message for "too short" and "too long";
- gets the same answer a lawyer would get. The attempt is **not** injected into
  the prompt and the message is stored as it is;
- leaves a private note (`training_turn_notes`, `contrast_status = 'pending'`)
  tied to the user message, with the attempt;
- once the final answer is persisted, triggers one more model call that
  produces the contrast. It runs on the **same provider, model and credential**
  the conversation is fixed to (governed BYOK, no fallback; not the title
  model), receives the attempt and the final answer fenced as data with a
  nonce, and answers in Spanish with three short sections: «Coincide», «No
  coincide», «Faltó». The result is stored in the note (`ready`). If the call
  fails or its answer lacks the sections the note is marked `failed` and the
  turn is unaffected. A contrast still `pending` ten minutes after the turn is
  reported as `failed` (its call was lost, for example in a restart).

The contrast runs in the same process right after the turn instead of as a
queued job (`lib/dbq`): a job would have to carry the decrypted credential, and
losing an in-flight call costs only a note that reads as failed.

For a junior or a lawyer, `attempt` is ignored and nothing is stored. The
surfaces are the web chat (`POST /chat`), the project chat
(`POST /projects/:id/chat`), the Word chat (`POST /word-chat`) and the tabular
review chat (`POST /tabular-review/:reviewId/chat`, which resolves the stage in
the review's organization and project). Answering an ask-inputs question
continues a turn and is not a new one (for a pasante, the model gets the conversation as the server stored it, up to the paused
assistant message, one fixed line, and the stored documents the answers attach, named as stored; of the request, only the answers themselves reach it, matched to the questions the paused turn asked); a turn paused by ask-inputs gets its
contrast from the answer so far. A Word chat with `storage: "local"` has no
server-side transcript: the attempt is still required but no note is kept.

### One wiring for the four surfaces

The four surfaces do not repeat this logic: each calls `lib/trainingTurn`
(`backend/src/lib/trainingTurn/`), which is in `lib/` and imports nothing from
`modules/`.

- `beginTrainingTurn` resolves the stage (`resolveTurnTraining`, or the one
  Word rule for Word), applies the behaviors listed in `index.ts` and returns
  either the `400` above or a plan (`stage`, `passActive`, `attempt`, `orgId`,
  `toolPolicy`, `afterTurn`). It throws if the stage cannot be read, and each
  surface answers its own internal error.
- `recordTrainingNote` writes the pending note once the user message is saved
  (nothing without an attempt, an organization or a persisted message) and,
  for a pasante's turn, the row of its kind (see «Verification tasks»).
- `finishTrainingTurn` launches the contrast once the answer is durable and the
  turn did not end in an error.
- `readTrainingBody` reads the training fields of a request body and ignores
  the rest. `trainingEnginePlan` turns the plan into the engine's single
  `trainingPlan` argument (extra system text, narrower tool limits, the
  organization whose firm criteria the turn may read (see «One mold of
  criterion»), the `methodology` flag below, and the limits of a mode for a hint
  or a counterpart turn, see below); it asks nothing of the engine for an
  ordinary turn.

A new training behavior is a file in that folder plus one line in `BEHAVIORS`;
it does not touch the surfaces again.

### Reading the notes

`GET /training-notes/chats/:chatId` (optionally `?message_id=`) returns
`{ notes }` for a chat of any surface. Only the author and the author's
**current** mentor (`training_pupils`) can read a note; owners, admins, other
participants of the chat and a previous mentor cannot. The mentor reads the
notes of a chat inside a matter only while they can open that matter's project
(`checkProjectAccess`), as with the layer-2 reviews. Any other case, and any
chat without readable notes, is the same `200` with `{ notes: [] }`: "no notes"
is not an error, and a caller cannot tell a chat with notes they may not read
from one without. A malformed id is still `404`. Notes are deleted with the
membership, with the chat, and with the account.

Beside a message the panel finds its note by the message id. A message sent
in this session has no saved id in the client yet (the web leaves it out, the
Word add-in gives it one of its own), so it takes the unclaimed note whose
attempt is exactly the one it was sent with, newest with newest
(`matchTrainingNotes`). A message whose note was never created stays bare. The
one case left ambiguous is two turns just sent in the same chat with the
identical attempt **and the same mode**: their notes may be shown swapped, and
they differ in what the turn produced (the contrast, its verdict and question,
the step of a hint or counterpart turn), not in the attempt. After a reload every message has its id and the match is exact.
Using the id instead would mean the stream announcing the saved user message
id and each client (the web turn registry, the tabular panel and the Word
add-in, whose local chats keep their own ids) adopting it mid-turn, a change to
three separate stream pipelines that this narrow, read-only case does not
justify.

### «Tu postura»: the composer is a normal composer

The composers (web and Word) used to carry, over the question, a block with the
approach field and its counter, the thermometer, the hint and the counterparty
controls. A pupil found the assistant almost unusable because every message
opened a screen asking for many things at once. Now the composer is the plain
question box, and what is owed is **one card with one decision**.

- **Before sending.** Nothing but the question box: the empty composer carries no
  fixed line about the position (it used to say «Al enviar, LiTT te pedirá tu
  postura…», which the kind line says again, with its reason, as soon as there is
  something typed). Typing or clicking opens nothing; the kind line (review tasks,
  consultations) and the level-2 line behave as before.
- **Sending holds the send.** Sending a question that owes a position (the
  server's `attempt_required`, unchanged) does not send it: it opens
  `TrainingBetCardUI` (`packages/ui`) with the question still in the box, and the
  send is held until the position is given. The card is above the field, in the
  composer, not in the thread: until the server accepts a question first and the
  position later (phase 3 of the redesign), the question cannot be in the thread
  yet. The hold lives in `ChatInput` (web and Word), which already owned the send
  and the stage; `useAssistantChat` is unchanged. (Phase 3 changes this on the
  web chat and the project chat: see «Mientras LiTT trabaja». The review chat and
  Word keep this behaviour.)
- **The thread never sits under the header.** On a phone the chat page's header floats and wraps to a second row when a pupil's «Pasante · Nivel N» chip, + and … do not fit beside the workspace name; the thread starts below wherever the header ends (`useFloatingHeaderInset`).
- **It opens at its title.** The card (both the one that holds the send and the one
  of «Mientras LiTT trabaja») is at most 60 % of the window high (28 rem at most),
  scrolls inside itself and, when it opens, scrolls itself to its top and into view
  (`revealOnOpen`, `TRAINING_CARD_CLASS` in `ChatInput`). In the matter chat and
  at 390 px the title used to be cut off by a composer short of room. (Word keeps
  its own bound, below.)
- **The card.** «Antes de ver la respuesta: ¿tú qué dirías?» with one line that
  says why, four **sentence starters** that are the thermometer («Ni idea,
  pero…» 1, «Creo que…» 2, «Casi seguro que…» 3, «Sin duda,» 4: a native radio
  group of 44 px chips, a check mark besides the fill), the position field, a
  **bar with no number** (a `progressbar` whose value text is the guiding line:
  «Una o dos líneas…», «Sigue…», «Ya casi: agrega el porqué.», «Bien. Falta elegir
  cómo lo dices.», «Lista.») and «Ver la respuesta». Choosing a starter writes it at the
  start of the position and sets `confidence`; writing it by hand chooses it. The
  server's contract does not change: `attempt` (60 to 4000 characters, the starter
  included) and `confidence` are owed together; a server that asks for no mark
  draws no starters.
- **It never fails in silence.** «Ver la respuesta» looks unavailable
  (`data-complete="false"`, still an enabled button: a disabled one cannot be
  pressed to be told why) while the position is incomplete, and pressing it (or Enter in the composer) says what is
  missing: «Para ver la respuesta, escribe tu postura completa…», then «Elige
  cómo lo dices…». The card has no counter and no «0/60».
- **The hint, inside the card.** Level 1 offers it with a line («Si no sabes por
  dónde empezar, hay una pista.») and a button; level 2 has only the button, on
  request. It is not a turn (see «Hints without a turn»): it needs the
  position and no mark, and the position stays after it, so asking before the
  position is written says what to do. After one, «¿Te sirve otra?» and «Ver pista
  2 de 3»; «Ya usaste las 3 pistas.» at the end. From a chat that exists the hint is no turn: see «Hints without a turn».
- **The counterparty's lawyer** is out of the card: `TrainingModesUI` draws only the round. It is offered **under a criterion answer** (like
  the result strip), as the next step, and nowhere else: not in the empty composer
  (before there is anything to defend), not after a review task or a consultation
  (they leave no position) and not after a hint or a turn of a round. The hosts say
  so with `counterpartOffer` (`offersCounterpart`, `packages/ui`: the last message is
  an answer whose question has its plain note); `ChatInput` draws the offer just above
  the sheet as **one optional line** («Opcional: probar tu postura con el abogado de la
  contraparte»), with what it is folded behind «¿Qué es esto?» (`TrainingModesUI`
  `compact`): the end of the thread stops above it. Asked with nothing written it says «Escribe primero tu pregunta.» and
  sends nothing. A round already open (the server's `counterpart_close` is among the
  `modes`) keeps its next turn and «Cerrar la ronda» beside the composer, offer or
  not. Asking for it opens the card and the round goes out in its mode once the
  position is given; the round's turns owe a position and a mark like any turn. The
  server's rules for the round (`modes`, three turns, the close) are unchanged. In
  Word the round stays folded under «Más formas de practicar» (see below).
- **Leaving and returning.** «Cambiar mi pregunta» closes the card and keeps
  everything; a sent turn (but not a hint) closes it and the next question opens a
  fresh one. The server's `training_attempt_required` /
  `training_confidence_required` put the card open (`markTrainingStageStale`); in
  Word a refused turn restores what was typed and opens it again. Level 2's
  «Fijar mi postura de todos modos» opens it at once, titled «Tu postura, porque
  quisiste fijarla».
- **Words.** `training.criterion.bet.*` in es-MX and en-US (`trainingBetText`);
  `useTrainingText` in each app builds them. The private note, drawn under the
  answer (see «The result under the answer»), adds the mark, the verdict
  («según el contraste de la IA», «corregido por tu mentor» when the mentor wrote
  it), the basis and, when there is one, the optional basis question with
  «Contestar aquí», which answers inside the note (see «The basis question»). The
  server decides either way. A composer in a project chat, including one opened
  from the assistant's chat list, asks with that project (`project_id`), so it
  shows the stage for the project's practice area. Neither the position nor the
  mark survive in the composer draft of the side chat.

### «Mientras LiTT trabaja»: the question first, the stance while LiTT works (phase 3)

The pupil sends the question at once; LiTT starts the answer and holds it; the
pupil gives the stance in the card; the answer is shown, and contrasted, only
after the stance is stored. The pedagogy is the same rule as before (the pupil
commits to a position BEFORE seeing the answer), now enforced on the server for
a turn whose stance comes later: **the answer must not reach the pupil by any
road until the stance is stored** (not the stream, not the stored message, not a
replay for a reader who attaches later). LiTT may generate it meanwhile.

**The request.** A turn that owes a stance may carry `attempt_later: true` and no
`attempt` (`lib/trainingTurn`: `attemptBehavior`). Then the plan is `holdAnswer`:
`attemptOwed` stays true, `attempt` is null, no note is made, and the turn's kind
row (`training_turn_kinds`) says `attempt_owed` and not `attempt_given`. Only a
pasante's plain criterion turn qualifies, on a chat the server keeps, and not in
Word: with an `attempt` it is taken as before (nothing is held); in a mode (a round) it is not deferrable and the stance is required as before; a verification
task, an urgency pass, a junior and a level-2 question after the first owe none, so
nothing is held for them; without the flag the server answers 400
`training_attempt_required` exactly as it always did. A held turn is restricted
(only restricts): `allowDocumentMutation: false`, `includeAskInputs: false`,
`noSubagents: true`, so no document, question, approval or subagent row can carry
the held answer out through a side door.

**The hold** (`lib/trainingTurn/hold.ts`, used by the chat, project chat and
review chat turns). The engine writes into `hold.write`, not into the run: only
the frames that carry no answer pass (`chat_id`, `chat_title`, keep-alive
comments); every other frame is kept in memory, in order. The hold says
`training_hold` with `state: preparing` (and the user `messageId` the stance is
for) when it starts and `ready` when the answer is made; neither carries a word of
it. The stored message is the surface's reserved assistant row, which holds no
content (and is not shown) until the turn saves it, and the turn saves it only
after the stance. When the generation ends, `awaitStance` polls (1.5 s) for the note of the user message and the run is **held** (`run.hold(true)`, streamRuns.ts): see «If the stance never comes».
When it exists, the hold says `released`, lets the kept frames out in order and the
turn ends as any other: the same save, the same contrast (which needs the stance:
`finishTrainingTurn` receives the note the stance made), the same `[DONE]`. A turn
stopped, or failed, before the stance saves what the turn says and never the held
text (`withoutHeldText`). The stream is the run of the turn, so a reload resumes it
and replays only the frames the hold let out.

**The stance** (`PUT /training-notes/turns/:messageId/attempt`,
`putTurnAttempt`). By the turn's author only (anyone else, and an id that is not a
turn of theirs, gets the 404 of an unknown turn, writes nothing), while the matter
can be opened. Validated exactly as one sent with the question (60 to 4000
characters, the starter included; a mark 1 to 4). It makes the turn's private note,
pending, the same one a stance sent with the question makes, and sets
`attempt_given`. One stance per turn (the note is unique per message): a second is
409 `training_attempt_given`; a turn that owed none is 409
`training_attempt_not_owed`. `training.stance_given` is audited with ids only. No
migration: `training_turn_notes` and `training_turn_kinds` already hold everything.

**«Era tarea de revisión»** (`PUT /training-notes/turns/:messageId/kind`,
`putTurnKind`). The kind rule is cautious and a review task written in a way it does
not read (a pronoun the lists miss) is held for a stance. The held card offers
«Era tarea de revisión» (only where the mentor left the option,
`verification_allowed`; the server decides again): the turn's author only (404 as an
unknown turn for anyone else), only while the turn still owes its stance
(409 `training_attempt_given` / `training_attempt_not_owed`), body
`{ "message_kind": "verification" }`. The turn's kind row becomes `verification`
with `attempt_owed` false and no findings promised (`findings_status` stays `none`: the answer was written as a judgment answer, with no findings block to read); the hold (`readHeldSwitch`) lets the
held answer out with no note to contrast. Without the option: 403
`training_verification_not_allowed`. `training.turn_marked_review` is audited with ids
only. The card says so in neutral words when the switch fails. While the card waits,
the composer is read-only and its placeholder says why.

**If the stance never comes** (TD-008: nothing real is deleted automatically). What a
held run keeps is the made answer, in the memory of the process (`kept` in the hold,
bounded by the run's byte ceiling); no stream is open for it and nothing of it is
stored. The pupil's question, their hints and their stance draft are theirs and stay. A
held run is **not generating**, so it does not count toward the live limit
(`MAX_LIVE_RUNS_PER_USER`, 8, which answers 429 `rate_limited` only while eight answers
are really being made) and nothing the hold does keeps it alive: neither its poll nor
keep-alives extend it. While a reader is connected (the card is open) only the lifetime
(4 hours) ends it; with no reader, the held idle limit (`HELD_RUN_IDLE_MS`, 30 minutes)
runs from the moment the last reader left and restarts if one comes back. It ends at the
first of: the stance (the run goes back to live and finishes the turn), Stop, that idle
limit, the person's held cap (`MAX_HELD_RUNS_PER_USER`, 8: the 9th held answer releases
the oldest one nobody is connected to, and only if all are open, the oldest), the
lifetime or a restart. In short: if the card is abandoned, LiTT keeps the answer 30
minutes; after that the question shows the notice and the pupil asks again. A released run (`stop("held_released")`) ends its
readers with `training_hold` `state: "lost"` and no red error, saves nothing (the
reserved row stays empty) and is audited as cancelled. The answer is gone, nothing that
was ever shown or stored is lost, the pupil's question and any stance given stay, and
they ask again. The chat says so instead of showing nothing: `GET /chat/:chatId` marks
with `training_answer_lost: true` each of the reader's questions whose turn kind still
says `attempt_owed` and not `attempt_given` (`withLostHeldAnswers`), except the chat's
last question while a turn of the chat is live (it is the one being held). The answer is
saved only after the stance, so such a question has no answer by construction. Under it,
one line: «La respuesta se perdió antes de que dieras tu postura. Vuelve a preguntar.»
(`assistant.userMessage.answerLost`). The answer itself is deliberately not persisted
for recovery: a stored answer would be one more road to it before the stance.

**A held card opened again** (a reload, a second tab). The question is in the thread and
the card comes back from the turn's hold. The hints it already gave come back too:
`GET /training-notes/chats/:chatId/hints` returns `{ hints: [{ step, text }], next_hint_level }`
for the pupil's own open ladder (the run of hint notes at the end of the chat, in rung
order; a rung reserved and still being written counts, it is not shown), and the shared
hook `useTrainingCardHints` (`load`, packages/ui; web and Word) shows them and goes on
with «Ver pista N de 3». The stance being written is kept per chat and turn in this tab's
`sessionStorage` (`useTrainingStanceDraft`, packages/ui; Word keys it on the chat) and is
forgotten when the field is emptied, which sending the stance does. The note of a stance given
to a turn that has no live hold stays `pending` and is reported as failed after the
usual 10 minutes (it has no answer to contrast). Memory consolidation of a held turn
runs when it is released, like any other turn.

**On screen.** `ChatInput` (`stanceLater`, web chat, project chat and the first
message of a new chat) sends the question with `attempt_later: true` and no position
(the empty composer says nothing fixed about it; the kind line speaks once there is a
message). The card (`TrainingBetCardUI`, `working`) is drawn
only while the turn's record says it is held (`useTrainingStanceHold`, from the
`training_hold` frames, so it is true after a reload and in a second tab): «LiTT ya
está trabajando…» for `preparing`, «La respuesta ya está lista» for `ready`,
«Postura guardada. Mostrando la respuesta…» after the PUT. The line «Al enviarla,
LiTT responde» and the way back to the question («Cambiar mi pregunta») go while the
card is held, since the question has gone; nothing says LiTT is working before the
server says so.

**A chat started from a skill.** «Usar» a skill and «Iniciar chat»
(`UseSkillModal`) creates the chat and hands its first message to the chat page,
which sends it for the person. That message goes the way the composer's send goes:
it carries `attempt_later: true`, so where a stance is owed the server holds the
answer and the card takes the stance while LiTT works, and where none is owed
(a lawyer, a junior, level 2 after the first position) the server ignores it. Before
this the message went with no stance and the server answered `400
training_attempt_required`, which the chat showed as a red «No fue posible obtener una
respuesta» with «Contactar soporte». The turn stays a **criterion turn** whatever the
skill does (a draft too: deciding what a letter must say is judgment); only the
words change. The bubble carries the skill's name (its chip) and only what the person
added: the fixed instruction `implement skill`, which the model reads, is not drawn
(`UserMessage`). The card, held for a message that has a skill, is about its work:
«Antes de ver lo que prepara LiTT: ¿qué debería decir?», «LiTT ya está preparando el
trabajo del flujo…», «El trabajo ya está listo…», «Postura guardada. Mostrando el
trabajo…» (`training.criterion.bet.skillRun.*`, `stanceSkillRun`).

The review chat (`TRChatPanel`) and Word keep today's behaviour (the
send waits for the stance): Word because its turns run client tools that edit the
document through the pane, which cannot be held without hanging the tool loop, and
because a local chat has nowhere to store the stance.

### The result under the answer («La respuesta primero»)

The note used to be drawn under the user's own message, between the question
and the answer; when the contrast arrived it pushed the answer down, and on a
phone off the screen. Now `UserMessage` (web and Word) paints no note, and the
result is `TrainingResultStripUI` (`packages/ui`), drawn **after the answer**:

- **One plain line**, built from the verdict that counts and the basis, with no
  grade: «Coincidiste, con un apoyo flojo.», «Coincidiste, con buen apoyo.»,
  «Coincidiste en parte.», «Tu conclusión coincide, pero no su apoyo.», «Esta
  vez no coincidiste.» A contrast still being made says «LiTT está comparando
  tu planteamiento con la respuesta…» (a `role="status"` line); a failed one,
  a hint or a round turn, say so in one line as well (`trainingStripLine`). The
  words are `training.criterion.turn.strip.*`, es-MX and en-US.
- **«Te faltó: …» and «Qué hacer: …».** At level 1 (and where the level is not
  known) both sentences sit in the strip, under the line and outside the fold.
  At level 2 the strip is its line alone and they are the first thing inside
  the fold. A note without them draws nothing (`trainingStripSteps`).
- **A native disclosure.** A `<button type="button">` («Ver en qué» / «Ocultar»)
  with `aria-expanded` and `aria-controls`, a visible focus ring and a 36 px
  touch height. Closed by default. The detail is the unchanged
  `TrainingNoteUI`: the approach, the mark, the contrast, the verdict, the basis,
  the fixed «why» line and the optional basis question with «Contestar aquí».
  It stays mounted while closed (`hidden`), so a half-written answer survives
  closing the fold. Opening it is the person's own action and scrolls the strip
  into view above the floating composer; nothing else ever scrolls.
- **Where.** The strip is the last child of `AssistantMessage` (web and Word),
  inside the same `minHeight` box as the answer, so while the last answer is
  shorter than the pane the strip fits in space that was already reserved. The
  hosts pass the note of the **preceding** user message
  (`trainingNotes.get(i - 1)`; `TRMessageBubble` for the tabular chat). It is not
  drawn while the answer streams (the notes are read when a response ends).
- **No jump.** The line has a minimum height of two lines (`min-h-14`) from the
  moment it exists, so the pending line becoming the result moves nothing below
  it, and nothing above it ever moves: the question and the answer are where
  they were before the note arrived. `e2e/training-answer-visible.spec.ts`
  measures it at 1440 and 390 px (the notes request is held until the whole
  answer is on screen, then released).
- **One sentence, not two.** The fixed «why» line under «Fundamento: …» already
  says «tu conclusión coincide, pero…»; it now also shows for the right-for-the-
  wrong-reason case (`right_for_wrong_reason`, effective verdict `parcial`)
  when there is a question to point at. The older «acertaste por la razón
  equivocada» sentence is drawn only when the «why» line is not (no question).
- **Privacy unchanged.** The same note, the same readers (the author and their
  current mentor), the same `GET /training-notes/chats/:chatId`; only where it
  is drawn changed.

The strip is level-aware: at level 1 «Te faltó» and «Qué hacer» show without
opening anything; at level 2 they sit inside «Ver en qué» and only the line
shows. The Word pane's old scroll that kept
the note's buttons clear of the composer was removed: it moved the answer.

### Hints and the counterparty's lawyer on screen (layer 3)

The composers (web chat, project and tabular chat, and Word) show the modes
the server opened when `GET /training/stage?chat_id=` says `modes`: the hint
inside the «Tu postura» card, and the round with the counterparty's lawyer beside
the composer (`TrainingModesUI` draws only the round; the words are
`training.criterion.modes` and `training.criterion.bet`). They never decide
anything: the rung of a hint (`next_hint_level`) and the turn of a round
(`counterpart_next_step`) are the server's, shown in words («Ver pista 2 de 3»,
«Turno 2 de 3»), never by colour alone. `modes` lists only turn modes: a hint is
open when `next_hint_level` is not null. `TrainingModesUI` has no hint and no
three-rung ladder: the card says the rung («Pista n de 3»).

- **«Pedir una pista»** is no turn (`useTrainingCardHints`, `POST
  /training-notes/hints`): it needs the question and the approach, not the
  thermometer mark, and the question and the position stay where they are.
- **«Probar con el abogado de la contraparte»** sends a `counterpart` turn: a
  whole turn, so it owes the approach and the mark, and clears them like any
  send. **«Cerrar la ronda»** sends `counterpart_close`; with nothing written it
  sends its own line (`training.criterion.modes.closeMessage`).
- A mode (or a hint) asked for with no question never fails in red: it says what to do
  in neutral words (`needsQuestion`: «Escribe tu pregunta y vuelve a pulsar.»,
  `role="status"`, normal text colour), and the optional round's offer, clicked with
  nothing written, **opens the composer** with «Escribe con qué quieres defender tu
  postura y pulsa Enviar.» (`counterpartArmed`, «Mejor no» takes it back); plain
  Enviar then goes in the round. Rule for the class: nothing the training UI says
  after a click is red (the save failure of a stance and every refusal use normal
  text with `role="alert"` or `status`).
- **A round that is open** keeps its controls beside the composer. The button
  names the turn it answers («Responder a la contraparte (turno 2 de 3)») and plain
  Enviar is that turn (the composer's placeholder says so). At level 1 a round
  turn opens the stance card as «Responde a la objeción: ¿cómo la defiendes?»
  («Enviar mi respuesta»; a round has no comparison per turn). **«Cerrar la ronda»
  asks for no stance, at any level**: the server (`attemptBehavior`, `modesBehavior`)
  takes it as a turn that owes nothing, inherits the chat's held stance for its note
  and contrasts the round's own defenses (`roundAttempts`); one that brings a stance
  is taken as before. The close line under the answer says «Cómo salió la ronda»
  (`strip.roundReady`), not «LiTT comparó tu postura con la respuesta».
- The composer reads the stage again for its chat when a turn of that chat ends
  (a hint from the card moves the ladder one rung, which the card itself reads) and when the server refuses a turn for
  `training_mode_not_allowed`, `training_hint_limit_reached` or
  `training_counterpart_rounds_done` (`isTrainingRefusalCode`), so a stale
  button disappears instead of failing again. The modes are counted per chat
  and wait for their own reading when the chat changes; the approach field does
  not flicker while a new chat is given its id.
- A send refused for want of a question, while an approach is already written,
  says so under the input («Escribe tu pregunta en «¿En qué te ayudo?»»)
  instead of doing nothing; it goes away when the person types.
- The chat id is the raw one (the side chat's draft key uses the
  same), and the side chat's draft store keeps only the question, never the
  approach or the mark.
- **Word.** A chat kept on the device (`storage: "local"`) has no notes the
  server can count, which answers `training_mode_not_allowed`: no mode is
  offered there, and no `chat_id` is sent to the stage.
- **Word, the lines of the composer.** Everything the Word composer says about
  training sits **inside the composer sheet** (`data-testid="word-training-lines"`,
  above the question box, on the sheet's own background), never floating over
  the thread: at most one line at a time (the level-2 line when no position is owed,
  else the review-task line; the empty composer says nothing fixed, as on the web), and the hint and
  counterparty controls folded under «Más formas de practicar» (a native
  disclosure; it opens by itself when a refusal needs to be read). The card
  itself stays above the sheet with a bounded height (60 % of the pane, at most
  26 rem) and scrolls inside itself, so it opens at its title at 350 px.
- **Word, a chat kept on the device compares nothing and says so.** The stance
  is still asked (there it is practice only: the position is never sent to the
  server, so it is not compared and the mentor does not see it; the device keeps
  it with the message and does not read it back). The card says so (`bet.whyLocal`: «Este
  chat se guarda solo en este equipo: no habrá comparación y tu mentor no lo
  verá. Escribirla igual te ayuda a pensar antes de leer.») instead of promising
  «después verás en qué coincidiste», and under the answer one line says it again
  (`turn.noComparison`: «Sin comparación: el chat está solo en este equipo. Para
  verla, guarda los chats en la nube en Ajustes.»). The line shows for an answer
  whose question carried a position in this session; a device-only chat reopened
  later does not remember it, as it keeps no notes.
- The private note names a hint's rung («Pista 2 de 3») and a counterpart
  turn; a closed round's contrast is headed «Cómo salió la ronda». A saved
  message is matched to its note by id. One just sent is named by the server: the
  `chat_id` frame of the stream carries `userMessageId`, which the turn record gives to
  the sender's own copy of the question (`identifyUserMessage`), so a level-2 round
  turn and its close (which carry no stance) draw their note live. Only a message
  that was never named falls back to approach **and mode**, since a hint keeps the
  approach for the turn after it.

### Methodology annex (junior)

A junior's turn is offered one extra tool, `compute_methodology`
(`modules/chat/engine/tools/methodologyTool.ts`), so the model does no
legal-financial arithmetic in prose. `lib/trainingTurn/methodology.ts` sets
`toolPolicy.methodology` only for the `junior` stage without a pass; a
pasante, a turn with no stage and every other author get nothing, and the
engine never offers it to a subagent. It is a tool policy, not a permission:
it reads only documents the turn already holds and writes nothing but the
annex, and only when the caller says explicitly that the turn may write
documents (`allowDocumentMutation === true`; left out, the steps come back as
text).

- **Calculations (closed list):** simple interest (by periods, or by dates and
  a 360/365/366 day basis), compound interest, index update (final index over
  initial index) and proportion/percentage. They live in `lib/methodology/`
  and use exact decimal arithmetic on `BigInt` scaled integers (no float, no
  dependency). Inputs are plain decimals; money has at most 2 decimals. The
  figures are exact and only the published ones are rounded, half away from
  zero (money to 2 decimals), so the annex states the rule.
- **No rates or indices ship with LiTT.** Each input carries a source: a
  verbatim quote from a document (located with `locateQuote`; a quote that is
  not found reads «sin verificar»), «Dato dado por la persona» (only when the
  value is written in the person's message of that turn, ignoring spaces and
  thousands commas; otherwise «No encontrado en tu mensaje (sin verificar)»),
  or «Sin fuente». A figure reaches the tool as text: a JSON number that is
  not a safe integer is rejected, never truncated.
- **The annex** (a Word document) lists the inputs and their sources, the
  formula, every step with its value, the rounding rule, the result and who
  generated it and when (the day in `America/Mexico_City`), and says it is
  arithmetic support, not a legal opinion. It is written in the person's
  `ui_locale` (`es-MX` when none), with the dates in that language's format
  and the figures without thousands separators in both. The words live in
  `packages/i18n`, namespace `training.criterion.methodology` (en-US and
  es-MX); the backend has no `use-intl`, so `lib/methodology/messages.ts` reads
  the two JSON files (`/packages/i18n/messages` in the image, copied by
  `backend/Dockerfile`) and fills the `{name}` arguments, which is all these
  messages use. A legal basis is printed as written and marked «sin verificar»
  unless a verified source quote names the same reference
  (`legalReferences`).
- **No model call:** the calculation runs in the process; the BYOK route of the
  conversation is the only model involved (the one that invoked the tool).

## Verification tasks (layer 3, «Tu postura»)

A pasante's message is one of two kinds. A **criterion** question owes their own
approach first («Tu turno primero»). A **verification** task (checking
spelling, an RFC, cross-references or a transcription across documents) owes
none: mechanical checking builds no judgment, and asking for 60 characters of
approach before it only teaches people to type filler. On screen it is
«Tarea de revisión»; in code it is `verification`, because «review» already
names the two-minute review, the reviewed works and `training_review_audits`.

Only a **pasante** has the choice. A junior's or a lawyer's turn is unchanged,
and a `message_kind` they send is ignored.

### What the server decides

- The body may carry `message_kind`: `"criterion"`, `"verification"` or (in the
  tabular review's chat, see «The tabular review's chat», and in the assistant's
  chat and the matter chat, see «Look-up questions in the assistant»)
  `"consultation"`. **A
  missing or unknown value is a criterion turn**, so a client that does not show
  the choice behaves as before. The pasante may always choose criterion (it
  asks for more training, never less). Choosing `verification` needs the option,
  and without it the answer is `400 training_verification_not_allowed`
  (listed in `CODE_KINDS`; the composer reads the stage again, as for the other
  refusals).
- **The option** is `training_pupils.verification_allowed` (on by default). The
  current mentor can remove it (a later slice); `GET /training/stage` tells the
  pasante through `verification_allowed`, false for anybody who is not a
  pasante. Without the option the fixed rules stop proposing verification.
- **What a turn owes** is one pure function, `owesAttempt` in
  `lib/trainingTurn/attempt.ts`: a pasante, no urgency pass in force, a
  criterion turn, and, at level 1, always; at level 2, only before the chat
  holds a criterion approach (see «Levels»). A verification turn reads no `attempt` and no
  `confidence` and leaves no note and no contrast. `attempt_required` in
  `GET /training/stage` keeps the meaning clients that predate the kinds know
  («a criterion turn there owes the approach»).
- **Modes.** `counterpart` and `counterpart_close` are for criterion
  turns: in a verification turn they answer `400 training_mode_not_allowed`.
- **The seal does not change.** The plan still says `pasante`; a draft written
  in a verification turn leaves sealed and needs approval like any other
  (`trainingUrgencyPass.lock.test.ts`).
- **A proposal.** The server recomputes what the fixed rules propose and
  records it (`proposed_kind`), so the proposal can be measured; it never
  believes a proposal sent by the client. The order is: a scope that marks
  verification (a review mark, see «Review marks») → the fixed rules, only if
  the pasante has the option → criterion.

### Connected apps (MCP)

The chat tools of a connected app (`start_chat`, `send_chat_message`,
`start_project_chat`, `send_project_chat_message`, `send_tabular_chat_message`,
`run_skill`, `run_quick_action`) go through the same server rules, so a
pupil asking from Claude is not treated differently from the web:

- They accept an optional `message_kind` (`criterion`, `verification`,
  `consultation`) and send it as the body's `message_kind`. The server decides
  as above (no new policy): a review task or look-up marked `verification` owes
  no position; where the mentor removed the option the call is refused with
  `training_verification_not_allowed` (`training_consultation_not_allowed` for
  a tabular consultation of a judgment question). A missing kind is a criterion
  turn.
- `attempt` is 60–4,000 characters, the server's own limits, and `confidence` is
  1–4. The tool descriptions tell the model the position is the person's own
  words: it asks for it and does not write it.
- A refusal (`training_attempt_required`, the two codes above) carries a
  `suggested_action` in the same field the other codes use: ask the person for
  their own position, do not write it for them.
- A completed answer carries `training_result` for the pupil whose note it is,
  and for nobody else: the strip's one line («Coincidiste…», «Esta vez no
  coincidiste.»), «Te faltó» and «Qué hacer» when ready; while the comparison
  is still being made it says it will appear in LiTT (and `get_chat_turn`
  returns it once ready). It is the data the pupil already sees under the answer
  in LiTT; a hint or a turn with nothing to compare gives none. The lines are in
  `mcp.training.ts` and a test keeps them equal to the es-MX catalog.
- **No hold over MCP.** The «Mientras LiTT trabaja» flow (`attempt_later`, the
  answer held until the stance is stored) is not offered: these tools are
  synchronous, so the position always comes before the answer.

### Review marks

«Tu postura», D3-C. Routine work (spelling, share titles against bylaws, RFC or
numbers mistyped, cross-references) is review work: no position is asked and the
pasante confirms or discards each finding. LiTT proposes it with the fixed rules
(above); a **mark** lets the firm say it once for a whole matter or a type of
request.

- **Who marks.** A mentor, an owner or an admin of the organization, for a
  matter they can open (`PUT /orgs/:orgId/training/review-marks/projects/:projectId`
  `{ marked }`) or a type of request of the firm (`…/request-types/:typeId`).
  `GET …/review-marks` lists what is marked, for them only. A pasante, a member
  who mentors nobody and anybody who is somebody's pupil get `403
  training_review_mark_forbidden` and nothing is written; somebody outside the
  organization, `404`. Idempotent; a bad body is `400 training_review_mark_invalid`.
  **No second factor** (`requireMfaIfEnrolled`, AGENTS rule 1): the mark does not
  change who can reach a matter, who mentors whom or who is a pupil; it changes
  what one matter asks of a pasante, and only eases it (the same reason as a
  pupil's level, `membershipStepUp.test.ts`). Audit `training.review_mark_set` /
  `training.review_mark_removed` with `{ org_id, scope, project_id | request_type_id }`,
  only when something changed.
- **What it changes: the default, nothing else.** Where a pasante's turn runs in
  a marked matter and the body names no `message_kind`, the turn is a review task
  (the assistant and the matter chat) or a consultation (the tabular chat). It is
  decided in `lib/trainingReviewMarks.ts` (`resolveReviewMark`) and applied in the
  one place the kind is decided (`lib/trainingTurn/messageKind.ts`), so the
  assistant, the matter chat, the tabular chat and the connected apps' chat tools
  (which call the same routes) cannot differ. The turn's `proposed_via` is
  `scope` and `scope_id` is the mark's row, so supervision can tell a mark from a
  rule. A look-up consultation of the assistant stays what the rules proposed.
  Word has no matter: a mark never applies there.
- **A request type.** A chat belongs to a matter, not to a request. A
  request-type mark applies in a matter where the pasante holds at least one open
  request assigned to them and **all** the open ones are of marked types; with
  one of an unmarked type open, the turn keeps its default.
- **The pasante still decides how to work.** One click on the kind line switches
  to «Es pregunta de criterio» (the composer then names `criterion`; without that
  the server's default would apply); switching to a judgment question is always
  allowed. The mentor can remove the option per pupil («Puede marcar tareas de
  revisión y consultas»): where it is off, **the mark is not applied to that pupil**
  (removing wins; the stage says `review_marked: false`) and asking for
  `verification` is refused as before.
- **What the pasante sees.** `GET /training/stage` says `review_marked`, and the
  composer shows one plain line, «En este asunto, tu mentor marcó el trabajo como
  revisión.», above the kind line.
- **Where it is set.** Matter: its Details (a switch that saves on its own, shown
  only where the server lets the person mark). Request type: Ajustes del despacho
  › General, one switch per type. Storage: `training_review_marks`
  (migration `20261207_01`); a removed mark keeps its row (`removed_at`,
  `removed_by`) so past turns still point at it.

### Hints without a turn

The hint is asked in **one or two plain sentences** (`hintAddendum`), and the card
draws it with the answers' safe Markdown renderer (`withSafeMarkdownImages`), so
bold or a list a model writes anyway is never shown raw. «Ver la respuesta» and
«Pedir una pista» share one row at the foot of the card (sticky inside its own
scroll), so neither is below a scroll. A refusal («escribe antes tu postura») is
guidance, not an error: the field keeps a neutral border.

«Tu postura», G2 and F2 of the production audit. A hint asked from inside the
card is **not a chat turn**: no message is written, nothing is held, the
question stays in the composer and the position in the card. It is still one rung
of the ladder of three, counted by the server.

- **Route.** `POST /training-notes/hints` `{ chat_id, attempt, question }` →
  `{ id, step, text, next_hint_level }` (+ `chat_id`, `model` on the first question, below) (`modules/training-notes/trainingHint.ts`).
  The same people as the round: a pasante with no urgency pass, in their own
  chat, in a matter they can open (`404` otherwise); `400 training_mode_not_allowed`
  for anybody else. The position is the pupil's own words (60 characters, the same
  `400 training_attempt_required`) and the question is required
  (`400 training_hint_question_required`). A fourth hint is `400
  training_hint_limit_reached`.
- **Reserved before the model, so the limit is atomic.** The rung is taken by
  inserting its note first, with `hint_after` naming the ladder (the note just before
  the run of hints) under a unique index on (chat, `hint_after`, `step`): concurrent
  asks that pick the same rung collide, the loser counts again, and exactly the
  remaining rungs are given; the others are `400 training_hint_limit_reached` and
  call no model. When the route or the model fails the reservation is deleted. The
  client says «Ya usaste las 3 pistas.» on that code, never «inténtalo de nuevo».
- **The rung is a number, not a count.** The reservation takes the **lowest free**
  rung of 1..3 in the ladder and the limit is how many are held (three), never the
  highest. A reservation released below another one (a model or route failure
  among concurrent asks) leaves a gap that the next ask fills. What the hint says
  follows the rung it takes (1 approach, 2 where to look, 3 what to review), so a
  filled gap gives that rung's kind of hint, never an out-of-range step.
- **Counting.** The hint is written as a turn note with `mode = 'hint'`, `step`,
  `contrast_status = 'skipped'` and its text in `training_turn_notes.hint_text`
  (migration `20261207_02`; no reader shows the text yet besides the card), so the ladder (`lib/trainingHint.ts`), `GET
  /training/stage`, the mentor's signals and the account export read it
  from these notes. Hints from the card are the only hints: there is no hint turn. A
  failure (no pinned model, the model fails) writes nothing: no rung is spent
  (`409 training_hint_unavailable`, said calmly in the card).
- **What it is made from.** The question, the pupil's position and the rung's
  instruction (`hintAddendum`). It cannot read the matter's
  documents, so it says where to look and never quotes a passage; a law it names is
  marked «sin verificar» by the server. It goes to the conversation's own pinned model
  and credential, with its egress recorded first (`llm.egress`, surface
  `training_hint`).
- **Where.** The held «Mientras LiTT trabaja» card at level 1 (G2) and the card
  opened by «Fijar mi postura de todos modos» at level 2 (F2), in the assistant, the
  matter chat, the tabular chat and the Word task pane (`ChatInput`,
  `TrainingBetCardUI`, `useTrainingCardHints` in `packages/ui` for both hosts). The
  hint shows inside the card under «Pista n de 3», drawn with each host's Markdown.
  Same behaviour on every surface: no turn, the composer and the position untouched.
- **The first question: one path, the server starts the chat.** The ladder is counted
  on a chat's own notes, so a hint on the first question of a chat that does not exist
  yet does not wait for a turn and is not a turn: the request carries no `chat_id` but
  says where to start one (`surface` `chat` with `project_id` or the workspace's
  `org_id`, `tabular` with `review_id`, `word` with `document_id`) and the route to
  pin (`model`, `credential_ref`). The server (`trainingHintStart.ts`) makes the chat
  **empty (no message, no turn), the pupil's own, and pinned with the same
  selection and `pinChatRoute` a first turn uses** (rule 7: provider, model and
  credential are fixed with the conversation; a person's key is never exposed
  to another, a missing key is the same `422 chat_route_credential_required`), then
  gives rung 1 on it with the same atomic reservation, and answers `chat_id` and
  `model` next to the hint. The host keeps that chat: the next hints name it (one
  ladder, never a second route or a draft apart), and the question is later sent into
  it (`chat_id` in the turn, on the model it was pinned to; the route picker is fixed
  from the hint on). A hint that is not given (refused, no key, the model fails) leaves
  **no chat and no rung**. Privacy: the same people and rules as a hint on an existing
  chat; the question and position are fenced as content (`promptFence`) and only the chat
  id is logged. A pupil who asks a hint and never sends the question is left an
  empty chat of their own, like any chat started and abandoned. No migration: the chat
  and note tables are the ones that exist.
- **It is brought into view.** The card keeps its actions in a footer that sticks to
  the bottom of the card's own scroll, so whatever arrives above it (the new hint, **read from its first line when it is too tall to fit with the line that follows it**: `revealInScroll(..., { keepStart: true })` aligns its start instead of its end,
  «LiTT está buscando una pista…», its failure line, the position's refusal) is
  scrolled into view with `useRevealInScroll` and the footer's own height as clearance (it is taller where its buttons wrap)
  (`packages/ui/src/revealInScroll.ts`): the one helper for anything that appears in
  answer to a click inside such a card. A new such element uses it too.

### The fixed rules

`proposeMessageKind({ text, fileCount, locale })` is a pure function with no
model call. The text is lower-cased, accents are removed and punctuation is
read as a space, and the lists match whole words or phrases only. A one-word review verb also matches with a pronoun closing it (`enclitics` of the locale: «revísalo», «corrígelas», «cotéjalo» are «revisa», «corrige», «coteja» + «lo», «las»…): one rule, linear (one `includes` per verb and pronoun), not a list of forms. It proposes
verification when no **judgment cue** matches and either a **verb** and an
**object** match, or a verb matches and the message carries two documents or
more. Anything else is criterion. «Revisa este contrato» with one document stays
criterion on purpose: in doubt, criterion (a wrong criterion costs one approach;
a wrong verification costs a chance to build judgment). In Word the open
document counts as one of the message's documents.

There are two copies, `packages/client/src/trainingKind.ts` (the composer shows
the proposal before sending) and `backend/src/lib/trainingTurn/kind.ts` (the
server's own); `packages/training-kind/cases.json` holds the word lists and the
cases, and both test suites walk it, so the copies cannot drift. The server does
not know the person's language: it proposes verification when either locale's
lists do.

### On screen: the line above the composer

A pasante who has the option (`verification_allowed`) sees a status line above
the composer, in the web chat composers and in the Word pane (`TrainingKindLineUI`),
once the composer holds text or a document. The client runs the same fixed rule
as the server (`proposeMessageKind`) every time the text or the documents change,
without calling anything; in Word the open document counts as one.

- **Review task** («Tarea de revisión: sin postura»): the line says why («LiTT lo
  propone por 3 documentos y «revisa», «rfc»…»; at most four words of the lists,
  verbs first, and the document count, never text of the message). «Tu turno
  primero» does not open, no `attempt` or `confidence` is sent, and the request
  carries `message_kind: "verification"`.
- **Judgment question**: the line says the position will be asked, and offers
  «Es tarea de revisión» (the rule is deliberately cautious: «Revisa este
  contrato» stays a judgment question until the pasante says otherwise).
- **Level 2, a later judgment question.** One line, never two: when the chat's
  position is already held, the line says «Pregunta de criterio: en nivel 2 LiTT
  responde directo» and keeps both ways out («Fijar mi postura de todos modos»
  and «Es tarea de revisión»). The level line («Nivel 2: ya fijaste tu postura…»)
  shows only while nothing is written (or the kind line is not shown), so the
  composer never says LiTT *will* ask for the position and that it will *not*.
- **One button** switches in either direction; its name is the kind it switches
  to. The switch belongs to the message being written: it is forgotten when the
  message is sent or the composer is emptied. A judgment question is sent
  without `message_kind` (absent means criterion).
- **No line** without the option (the mentor removed it, an older server, a
  junior or a lawyer): the composer behaves as before. If the server refuses
  `training_verification_not_allowed` the stage is read again and the line goes.

### The findings of a review task

In a verification turn the server adds to the system prompt
(`VERIFICATION_ADDENDUM`, `lib/trainingTurn/verification.ts`) the request to
close the answer with ONE fenced block labelled `litt-findings`: a JSON list of
`{ "where", "finding", "source" }`, at most 50, and to say what was verified,
because some of what LiTT lists is not an error. The lesson of the task is to
verify, not to trust the AI.

- **What is read.** After the answer is saved, the `findingsHook` reads ONLY the
  last `litt-findings` block of the **assistant's reply** (`readFindingsBlock`).
  The reply is first bounded with `modelJsonFence` (security rule 4) and the scan
  is plain `indexOf`, so it costs in proportion to the length; no regular
  expression. The user's message, the attached documents and earlier turns are
  never scanned, so a block a document carries has no way in, and one the
  assistant quotes earlier in its reply loses to the one it closes with. The
  opening fence must start its own line; a block that never closes is not read.
- **Outcome**, in `training_turn_kinds.findings_status`: `parsed` (one or more
  findings, stored in order), `unparsed` (the last block is not JSON, is not a
  list, holds an item with no `finding` or a field that is not text, holds more
  than 50, or does not close) and `none` (no block, or an empty list). A field
  over its limit (`where` 200, `finding` 1,000, `source` 200 characters) is cut,
  not refused. `pending` stays on a turn that did not finish. A hook never fails
  the turn; if the rows cannot be written the status says `unparsed`.
- **The cases are shared** with the card: `packages/training-findings/cases.json`
  holds the limits and the cases, and the server copy (and, in a later slice,
  the card's copy) walk it.
- **Rows.** `training_verification_findings` (`turn_kind_id` with cascade, the
  one chat, `message_id` = the assistant message, `ordinal` 1..50, `location`,
  `finding`, `source`, `decision` in `correct` / `not_error` / `other` or null
  with `decided_at`, `note` ≤ 500 characters, and the columns the mentor's
  verdict will use: `mentor_verdict` `agree` / `disagree` on a dismissed
  finding, `mentor_by`, `mentor_at`, `mentor_note`). Learning data like the
  turn kinds: from `org_members` with `on delete cascade`, RLS on, no browser
  grant, exported (without `mentor_by`) as `verification_findings`.
- **Routes** (`modules/training-verification/`, mounted at `/training/verification`):
  - `GET /findings?answer_message_id=` the findings of one answer with the
    decisions; the person and the pupil's **current** mentor read, nobody else.
  - `PUT /:turnKindId/findings/:ordinal` `{ decision, note? }`: only the author
    pupil. A note (trimmed, at most 500 characters) rides with the decision and
    leaving it out clears it. It can be changed until the mentor gives a verdict
    on that finding (`409` after). An unknown decision or field, or a longer
    note, is `400 training_finding_invalid` (`CODE_KINDS`).
  - Every other case (somebody else's, a mentor on the PUT, an owner or an
    admin, a malformed id, an ordinal that is not there, a matter the reader can
    no longer open) is the same `404` body. A finding's text is computed from
    the matter's documents, so the work is judged again on every read and write
    (security rule 2, `judgeWork`).
  - The audit trail (`training.finding_decided`, only when the decision changes)
    keeps ids: organization, pupil, turn and ordinal. Neither the finding nor the
    note is written to it.
- **A Word chat kept on the device** leaves no turn row, so its findings are not
  stored and have no route: the card lets the pupil decide and says the
  decisions are not saved.

### The mentor's view of verification work (layer 3, R6)

A chat with verification turns is a **work** for the mentor even with no turn
notes (`trainingSupervision.verification.ts`; `notes` is 0 and `last_note_at`
is the date of the last turn). The works list orders by date, newest first,
never by performance, and compares no pupils.

- **`TrainingPupilWork.verification`** counts what the pupil decided: tasks,
  findings, decided, correct, dismissed («Descartó»), other, dismissals still
  without a verdict, mistakes (verdict `disagree`), `quick_confirm` (a turn
  whose findings are all «Correcto» with less than 3 s between one decision and
  the next, `METRICAS.md` §2), `self_marked` (`proposed_kind` was `criterion`)
  and `reviewed_at`. The mentor's panel words these as reasons: «Tarea de
  revisión», «Revisó X de Y», «Descartó N», «N sin revisar», «Un descarte era
  error», «La marcó el aprendiz; LiTT proponía criterio», «Confirmó todo en
  segundos».
- **Por revisar.** `needs_mentor` is true while a dismissal has no verdict, or
  while any of the other reasons holds and the mentor has not marked the work
  reviewed. A `disagree` («Sí era error») clears the mark of its turn, so the
  work stays pending until the mentor marks it again. Every work with a dismissal
  therefore reaches «Por revisar».
- **Routes** (the pupil's current mentor only; everyone else, the pupil
  included, gets the same `404`; the matter rule is asked again on every call):
  - `GET …/works/:surface/:chatId/findings`: the findings and the pupil's
    decisions, with each finding's `id`.
  - `PUT …/pupils/:userId/findings/:findingId/verdict` `{ verdict:
    "agree" | "disagree", note? }` (note trimmed, at most 1000 characters; a
    bad body is `400 training_verdict_invalid`). Only on a finding the pupil
    dismissed (`409` otherwise). It closes the pupil's decision on that finding
    (the pupil's `PUT` answers `409`) and the pupil reads it under the finding
    in the findings card (`mentor_verdict`, `mentor_note`). Audit
    `training.verification_verdict_set`, ids only (organization, pupil, turn,
    ordinal, finding), only when the verdict changes.
  - `PUT …/works/:surface/:chatId/review/reviewed` also marks the work's
    verification turns (`training_turn_kinds.mentor_reviewed_at`, migration
    `20261205_13`: a work with no notes has no review to carry the mark). It is
    refused with `409 training_findings_pending` while a dismissal has no
    verdict. `204` when there is no review to return.
  - `PUT …/pupils/:userId/verification-allowed` `{ allowed }`: «Puede marcar
    tareas de revisión» (`training_pupils.verification_allowed`). Audit
    `training.verification_allowed_set` with `{ org_id, target_user_id, allowed }`.
- **The pupil sees the verdict in the findings card** under the finding:
  «Tu mentora: bien descartado.» or «Tu mentora: sí era error.», with the
  mentor's note. That finding's buttons and note are closed (the server answers
  `409` to a change). The card reads it when the chat opens, as it reads the
  decisions; a verdict given while the chat is open shows on the next open.
- **The account export** carries the verdicts (`mentor_verdict`, `mentor_at`,
  `mentor_note`) and when a turn was marked reviewed, never who gave them
  (`mentor_by`, `mentor_reviewed_by` are not exported).

### The findings card

Under the answer to a review task, the web chats (assistant, project chat,
tabular review) and the Word pane draw the findings as a card
(`TrainingFindingsUI` in `packages/ui`) instead of the `litt-findings` block.

- **The block is never drawn.** The host splits it from the answer before
  anything reads the text (`splitTrainingFindings` in `packages/client`: the
  same rule and the same shared cases as the server). The Markdown renderer,
  the streaming smoothing, the copy and the download only get the prose. While
  the block arrives, even a half-written opening fence is cut off.
- **States.** While it arrives the card says «LiTT prepara los hallazgos…». When
  the block ends unreadable (not JSON, not a list, an item without a finding,
  more than 50, never closed) it says LiTT could not prepare the list and shows
  nothing else; the prose above stays. An empty list shows no card.
- **Each finding** shows where, what and its source, and three buttons:
  «Correcto», «No es error» and «Otro» (toggle buttons with `aria-pressed`, a
  visible focus ring, the arrows move the focus among the three of one finding,
  Enter or Space decide). «Otro» opens the note at once, with the focus in it;
  the other two offer «Agregar nota». The note (at most 500 characters) is saved
  with the decision; Escape or «Cancelar» closes it without saving and gives the
  focus back to the decision. Changing the decision keeps the note.
- **Progress and closing.** «Revisaste N de M» is a polite live region. Until
  every finding is decided the card says the chat can go on and what is not
  reviewed shows to the mentor as «sin revisar»; at the end it says «Listo.»
  with the counts. It also says the seal does not change and, for a saved chat,
  that only the person and their mentor see it.
- **Saving.** `useTrainingFindings` reads the decisions with
  `GET /training/verification/findings?answer_message_id=` once the answer is
  final (looking again for a few seconds when the card saw the answer arrive,
  because the server writes the rows after saving it) and saves each decision
  with the `PUT`. A decision shows at once and goes back, with the person's own
  error message, if the server refuses it. A decision made before the rows are
  stored looks once more and fails if they are still not there.
- **A Word chat kept on the device** keeps no rows: the person can decide, the
  decisions stay in memory, nothing is read or sent, and the card says so
  («Este chat solo está en este equipo…»); its closing line does not promise the
  mentor will see them.
- **Texts** are the catalog's `training.criterion.review.*` (es-MX and en-US),
  shared by the web app and the Word pane.

### Levels (per practice area)

A pasante has a **level**, 1 or 2, in each practice area where they hold a stage
(`training_stages.level`, default 1). It decides how much the first step of a
criterion turn asks:

- **Level 1:** every criterion question owes the approach and the mark.
- **Level 2:** only the **first criterion question of a chat** owes them. A
  chat "holds a criterion approach" when the pasante's own notes of it
  (`training_turn_notes`, any mode) include one; a verification task leaves no
  note. In a Word chat kept on the device the server has no notes, so the first
  turn **of the body** (no earlier user turn in it) owes it and the later ones
  do not.
- **A voluntary approach (level 2, later questions).** The pasante may still
  give one: if the body carries a non-blank `attempt`, it is validated like an
  owed one (60 to 4,000 characters, with its mark, `400` otherwise), kept in a
  note and contrasted. It counts as evidence like any other. The kind row says
  `attempt_owed = false`, `attempt_given = true`. A blank `attempt` is none.
- A verification task, an urgency pass and a junior are as before, at either
  level.

The level of a turn is the level of the very stage row that gives its stage
(the practice area of the project first, then the stage that covers every
practice area; in Word, the stage that covers every practice area of the
organization whose stage applied): `resolveTrainingLevel` in `lib/training.ts`.

**Who sets it.** The pupil's **current mentor**, through
`PUT /orgs/:orgId/training/pupils/:userId/stages/level` with
`{ practice, level }` (`practice: null` is the stage that covers every practice
area). Anybody else gets the same answers as for a stage (`403` for the
organization's owners and admins and the pupil, `404` for the rest); a level
other than 1 or 2 is `400`; a practice area with no stage is `404`; a junior
has no level (`400`). The route is not behind the second factor, like the
stage's: a level changes neither who mentors whom nor who is a pupil, and only
eases what a turn asks. It writes one audit event, `training.level_set`
(`{ org_id, target_user_id }`, no text), and nothing when the level is already
the one asked.

**The level is not the stage.** Changing it writes `level`, `level_updated_at`
and `level_updated_by` and **never touches** `training_stages.updated_at` or
`updated_by`: the promotion by evidence counts what the pupil did since the
stage last changed, and moving to level 2 must not erase that evidence. A
change of stage (`setStage` to another stage) puts the level back to 1 and
clears its date and author.

`GET /training/stage` tells a pasante their `level` (null for anybody else) and
`criterion_attempt_owed`: whether a criterion question owes the approach in the
chat named by `chat_id` (always at level 1; at level 2 only before the chat
holds one; false under an urgency pass; true for a Word chat with
`storage=local`, which the client lowers from its own transcript).
`attempt_required` keeps the meaning clients that predate the kinds know.

### On screen: level 2

At level 2, once the chat holds its first criterion approach
(`criterion_attempt_owed: false` from `GET /training/stage` with the chat's id),
the web chat composers and the Word pane (`TrainingLevelLineUI`) do not open
«Tu turno primero». A line says why («Nivel 2: ya fijaste tu postura en este chat,
así que LiTT responde directo.») and offers «Fijar mi postura de todos modos»,
which opens the block for that question only: the approach (with its mark) is
sent, validated and contrasted like an owed one, and the next question is direct
again. With a question written, the kind line carries this (see «On screen: the line
above the composer»). Level 1, the first question of a level-2 chat, and a server that sends
neither field (older) behave as before. A review task shows no level line. In a
Word chat kept on the device the server says «owed» and the pane lowers it when
its own transcript already holds a user turn.

### The level suggestion and «Ahora no» (N3)

LiTT suggests; the mentor decides. `GET …/pupils/:userId/promotion` answers,
besides `proposals`, `levels: [{ practice, level, attempts, suggestion, snoozed }]`,
one entry per **pasante** stage of the pupil (a junior has no level), computed
on every read by the pure `proposeLevelChange` (`lib/trainingLevel.ts`); nothing
is stored but the snooze date. The field is additive: `proposals` and
`without_access` are unchanged.

`suggestion` is `{ to: 2, attempts, window: 10, solid_coincided, evidence }` or
`null`. It exists only at level 1 and when, counting the pupil's criterion
attempts **in that practice area** since the level (or the stage) last changed
(the stage with no practice area counts any):

1. there are at least **10** of them, and
2. of the **last 10**, at least **8** have a verdict of `coincide` and a
   `solid` foundation.

The verdict is the one that counts: the mentor's when they corrected the AI's.
An attempt with an unverified citation, a hint round, a counterpart round or a
contrast not ready is not an attempt (the same `countedTurns` as the map and
the calibration). Attempts in a matter the mentor cannot open are never
weighed: they only count in `without_access.turns`. **There is never a
suggestion to go down**, none at level 2 and none for a junior.

**«Ahora no».** `POST …/pupils/:userId/promotion/level-snooze` with
`{ practice }` (the current mentor only; the uniform `404` for anybody else; a
bad practice is `400`; a practice with no pasante stage at level 1 is `404`)
stores `training_stages.level_suggestion_snoozed_at` (migration
`20261205_14_litt_training_level_snooze.sql`) and writes one audit event,
`training.level_suggestion_snoozed` (`{ org_id, target_user_id }`, no text). The
suggestion then comes back as `suggestion: null, snoozed: true` until **5** new
attempts arrive after that moment. A change of stage or of level clears the
snooze. Neither the snooze nor the level touches `updated_at`.

**On screen** (`supervision/LevelCards.tsx`). The card «<Nombre> podría pasar a
nivel 2 en <materia>» shows the evidence as counts of the pupil's own attempts
(«Coincidió en 8 de sus últimas 10 posturas con buen fundamento desde que está
en nivel 1») and three buttons: «Pasar a nivel 2» (the existing
`PUT …/stages/level`), «Ver su ruta» (the pupil's Promoción tab) and «Ahora
no». The same tab lists every pasante stage's level with «Pasar a nivel 2» /
«Volver a nivel 1», so the mentor can change it with or without LiTT's
suggestion. «Por revisar» (below) carries the card too.

### «Por revisar», the mentor's inbox (M1)

Works of one chat share the chat's title, so each work carries the **first line
of its first question** («Empezó con: «…»», `first_question`, at most 90
characters, read only for a work the mentor can open; none when unreadable, and none for a Word chat, whose messages only the known readers read).
Never an internal string: a chat that began with a skill (first message
`implement skill`) shows «Empezó con el flujo «<title>»» (`first_skill`,
the title the message already stores), and with no stored title only what the pupil
added after the instruction, or nothing.

At the top of `/settings/training/mentor`, one list per organization:
**works, not messages**, each with its reason, and the level suggestions, as
**one list ordered by date, the most recent first** (a work by its last turn, a
suggestion by the last attempt it weighs; a tie breaks by pupil id). Nothing
ranks or compares pupils, and a pupil who does better never moves up
(`workQueue.ts`, `inboxItems`). The reasons of a work are the R6 ones for a
review task («Tarea de revisión», «Revisó X de Y», «Descartó N», «N sin
revisar», «Un descarte era error», «Confirmó todo en segundos», «La marcó el
aprendiz; LiTT proponía criterio») plus, for any work, «Aún sin resumen
revisado», «Hay trabajo nuevo desde tu última revisión» and «N borradores
sellados esperan tu aprobación». «Revisar» opens that pupil's Trabajos. A **finished cell audit** (a pasante's
or a junior's, `status complete`, no evaluation yet) is one more item, dated by
when it was finished, with the reasons «Auditoría de celdas terminada: espera tu
evaluación» and, if any, «N celdas marcadas incorrectas o incompletas» (counts
only); its «Revisar» opens the pupil's Criterio tab, where it is evaluated. An
open or expired audit is not listed. If the audits cannot be read the list
still loads without them. Works in
matters the mentor cannot open are only counted. If the levels cannot be read
the list still loads, without suggestions.

### «Tu ruta»: the pupil's level and progress toward junior (N4)

`GET /training/me/supervision?org_id=` adds `progress` (D2: the pupil sees their
progress toward junior as counts of their own evidence, with «Lo decide tu
mentora»):

```json
{ "has_mentor": true,
  "levels": [{ "practice": "corporativo", "level": 1 }],
  "stages": [{ "practice": null, "stage": "pasante", "to": "junior",
    "reviewed_works": 2, "approved_defenses": 0,
    "required": { "reviewed_works": 3, "approved_defenses": 2 },
    "also_seen": { "solid_last": { "count": 8, "of": 10 },
                   "sure": { "coincided": 3, "marked": 4 },
                   "findings_reviewed": 5, "discards_marked_error": 1 } }] }
```

- **Required** (`reviewed_works`, `approved_defenses`, with `required`): what
  `proposePromotions` counts since the stage last changed, so the pupil reads the
  same numbers the mentor's Promoción tab shows. **Without a minimum** (`also_seen`):
  how many of the last 10 attempts coincided on a solid foundation, how many of the
  «Sin duda» marks coincided, the findings of review tasks the pupil decided and the
  dismissals the mentor marked as an error (`lib/trainingProgress.ts`, pure).
- **Never in what the pupil reads:** `blocked_by`, the proposal, a level suggestion
  or the snooze. Those are the mentor's. There is no percentage and no comparison.
- **Through the eyes of the current mentor** (`trainingSupervision.progress.ts`):
  what the mentor cannot open does not count. **Without a mentor** nobody reads the
  defenses and reviews, so `has_mentor` is `false` and nothing of the mentor's is
  counted (`reviewed_works`, `approved_defenses`, `findings_reviewed`,
  `discards_marked_error` are 0); the pupil's own attempts still are. Only the pupil
  reads this route; anybody else gets the uniform `404` of the learning gate.
- A junior or a pupil with no stage has no entry in `stages` (progress toward
  junior is a pasante's); `levels` lists the pasante stages only.

**On screen** (`components/training/route/`). The chat header carries
«Pasante · Nivel N» (`TrainingRouteChip`, one `<TrainingRouteChip>` line in
`ChatView.tsx`'s header group; nothing for a junior, a lawyer or outside an
organization). One click opens «Tu ruta» (`TrainingRouteSheet`, the web `Modal`,
a sheet on a phone), which reads `progress` (and, to know whether to link it, the
pupil's gym attempts) when it opens, never before: what is
expected in this chat now (level 1: in every judgment question; level 2: in the
first of each chat), what changes at each level, the level of each practice area,
«Tu avance hacia junior» as bars with `n de m` and what the mentor also sees,
«Lo decide tu mentora. También cuándo cambias de nivel.», the next step (the first
required count still missing, in plain words) and who sees it. It has no button
but «Cerrar»: no decision and no suggestion. Without a mentor it says so. When
the mentor assigned gym practice that is not submitted yet, one link
«Práctica asignada» goes to Ajustes › Formación › Mi formación › Gimnasio; it is
only a link, and if reading the attempts fails the sheet simply omits it.

### What is recorded

Every turn of a pasante in a chat the server keeps leaves a row in
`training_turn_kinds` (one per message), with or without an approach:

| Column | Meaning |
|---|---|
| `message_id` (unique), `org_id`, `trainee_user_id`, one of `chat_id` / `word_chat_id` / `tabular_chat_id` | as `training_turn_notes` |
| `kind`, `proposed_kind`, `proposed_via` | what was used (`criterion`, `verification` or, in the tabular chat and for a look-up question in the assistant, `consultation`), what the server proposed, and `rules` or `scope` |
| `scope_id` | the scope that marked it, once scopes exist; null |
| `signals` | words of the fixed lists and counts only (`{"files":3,"verbs":["revisa"],"objects":["rfc"],"judgment":[]}`), never text of the message |
| `level` | the pasante's level (1 or 2) at the time of the turn |
| `attempt_owed`, `attempt_given` | to measure approaches asked and given |
| `findings_status` | `none` (no findings, or a criterion turn or a consultation), `pending` (a verification turn whose answer is not read yet), `parsed` (the findings were stored) or `unparsed` (the block could not be read) |

It is learning data like the notes: it hangs from `org_members` with
`on delete cascade`, has RLS on and no browser grant, goes with the chat, and is
exported as `turn_kinds`. A Word chat kept on the device leaves no row, as it
leaves no note. A row that cannot be written fails the turn (500) instead of
hiding it.

## Layer 4: gym

Migration `backend/migrations/20261109_10_litt_training_gym.sql`; code in
`backend/src/modules/training-gym/`, pure logic in `lib/trainingGym.ts`. A
mentor writes a **fictitious** case (every screen says «Caso ficticio de
práctica»; it is linked to no matter, document or client) and the pupil marks,
against a clock, the paragraphs they think hold an error.

- **A case**: title, `practice` (normalized as `training_stages`), numbered
  paragraphs (from 1), `time_limit_minutes` (1 to 240) and seeded errors
  `{ paragraph, kind, explanation, hint? }`, at most one per paragraph. Kinds:
  `superseded_thesis`, `repealed_article`, `wrong_jurisdiction`,
  `invented_citation`, `other`. The server checks the shape and the length of
  every text; the database only stores it.
- **Authorship.** A designated mentor writes the case or asks for an AI draft
  (`practice`, `topic`, `error_count` 1 to 5). The draft runs on the mentor's
  own route, never a fallback model (`409` when their key no longer serves);
  its answer is read strictly and, if it cannot be read, the call fails (`503`):
  nothing is repaired. A draft is never saved. Each mentor sees and manages only
  their own cases.
- **Assigning.** The pupil's current mentor assigns one of their cases; the
  attempt keeps a copy, so editing or deleting the case changes no history.
  Giving another attempt is assigning again, and is refused (`409
  training_gym_attempt_open`) while an attempt of that case is not submitted.
- **The clock is the server's.** `start` fixes `deadline_at = started_at +
  minutes`. The pupil's findings (`[{ paragraph, kind, note }]`) are saved as a
  whole list. Every read and write of an attempt first runs `closeIfExpired`:
  past the deadline the attempt becomes `submitted` with what was saved
  (`submitted_at = deadline_at`), by a conditional update; there is no cron. No
  write is accepted afterwards (`409 training_gym_closed`). Responses carry
  `server_now` so the browser can compute its clock offset.
- **No errors before submitting.** Until `submitted` the pupil receives only the
  paragraphs, the deadline, their findings and the hints already asked for.
- **Before the clock.** The pupil's list opens an assigned attempt on a brief,
  not on the case: «Encuentra los errores sembrados: marca el párrafo, di el tipo
  y entrega. Tienes N min.» (N is the case's `time_limit_minutes`) and
  «Empezar ahora». Only that button calls `POST …/start`; going back from the
  brief starts nothing. An attempt already in progress opens directly.
- **Hints.** `POST …/hint` reveals the next hint the mentor wrote, in the order
  of the errors, skipping paragraphs already marked (`409 training_gym_no_hint`
  when none is left). Never the explanation; the AI writes nothing in the gym.
- **Scoring** (`scoreGymAttempt`) is by paragraph number only: an error is found
  when there is a finding in its paragraph; whether the kind matches is a
  separate fact (`kind_matches`); findings in a paragraph with no error are
  `extra` («aquí no había error sembrado»). No text is analyzed.
- **Result.** Found, missed (with the explanation) and extra, and the hints
  used. Read only by the pupil and their current mentor
  (`training_can_read_learning`); an owner or admin gets `404`.
- **Promotion.** The proposal adds `gym` by practice area since the stage last
  changed: submitted attempts, seeded errors, found and hints. It is evidence
  only: no rule blocks on it.
- **ARCO.** Attempts are learning data (deleted with the membership, exported as
  `training.gym_attempts`); cases are exported as the author's
  (`training.gym_cases`). The audit gets ids only
  (`training.gym_case_created|updated|deleted`, `training.gym_assigned`,
  `training.gym_submitted`).

## Settings

- **The firm's settings → Formación** (`/organizations/:id/settings/training`,
  the one place of the firm for training). An owner or admin, on one screen:
  names or retires mentors (the «Mentor» switch, any member, themselves
  included), **assigns each member to a mentor, moves them or frees them** (a
  «Su mentor» choice per member; an owner or admin row offers none, since they
  are never pupils), sees who is a mentor of whom, and below it the firm's
  criteria. Stages are not shown or changed here. A member who is not an owner or
  admin sees only the criteria (the tab is offered to every member): they read
  them, and write them when the server allows it (no stage), unchanged.
- **Settings → Formación** holds only what is the person's own: «Mi formación»
  shows a pupil their mentor and stages and, per organization, «Lo que mi
  mentor ve de mí» (layer 2, below); «Mis aprendices» lets a mentor take members
  who have no mentor, set their stage per practice area, and release them, and
  links to the mentor panel. Each stage line says what it changes: a pasante
  tries first, before the AI answers; a junior gets the AI's answer with its
  methodology and in accountability mode.
- **Stage subjects.** The stage editor offers «Todas las materias», the practice
  areas of the firm's profile (`organizations.firm_profile.practice_areas`,
  [`firm-profile.md`](firm-profile.md); the whole list when the profile names
  none, or cannot be read) and «Otra materia». Every area, and every saved
  practice, is shown with its translated label (`practiceAreaLabel`); what is
  stored stays the normalized English name.
- **Settings → Formación → Panel del mentor** (`/settings/training/mentor`,
  layer 2, below).
- **Settings → Formación**, layer 3, per organization: «Mi criterio» (the map,
  the calibration and the retakes), the notice and the page of the monthly full
  reading (`/settings/training/reading/[readingId]`), and the criteria contrast
  (`/settings/training/contrast`). A tabular review's menu offers «Revisar
  una muestra» (`/tabular-reviews/[id]/audit`) to a pasante or a junior.
- **Firm's settings → Formación → Criterios del despacho**: the firm's criteria, read by everybody in
  the firm and written by those without a stage. `/settings/firm-criteria` no longer
  exists as a tab; it redirects to the active firm's page.

## The pasante seal and its approval (layer 1b)

Migration `backend/migrations/20261106_51_litt_training_output_lock.sql` (also
in `backend/schema.sql`).

### Seal

`document_versions` has `training_author_user_id` and `training_stage`
(`'pasante'` or null; both set or both null). A sealed version is a pasante's
draft. Every insertion declares whose content it holds
(`VersionAuthorship` in `modules/documents/documents.lifecycle.ts`), and the
facade decides the seal before calling `create_document_version`:

| Paths | Authorship | Seal |
|---|---|---|
| A1 upload, A2 new version uploaded as a file, A6 generated file | the actor | sealed with the actor as author when the actor's effective stage (`resolveTrainingStage`, in the document's organization and project) is `pasante` |
| A2 through a connected application (`request_document_upload` with a document) | the actor, made from the version its file was worked on (`base_version_id`) | the rule of the next row; the connection opens no upload on a held base, nor for a person in a training stage |
| A4 assistant edit (first edit of a turn), editor save (the application's own Word (DOCX) or Markdown editor; the Word add-in has no editor save, and its only version write is a new file uploaded for a skill asset, which is A2) | the actor, made from the version the actor started from (`base_version_id`) | when that version is held (sealed and not approved for its bytes), the new one keeps its seal and author, whoever saves it, and needs its own approval; when it is approved or was never sealed, the actor's stage decides: sealed with the actor as author when the actor is a `pasante` |
| A3 version from another document, A5 replicate, A8 copy to skill assets, A9 copy to another project | a copy of the source version | the source's seal and author, whoever copies |
| A7 skill add-on from the catalog | catalog | never |
| A10 approved AI review report | the reviewer | the backend always states `training_stage` (`'pasante'` or `null`); `append_ai_review_export` refuses a contract without it |
| U1 accept/reject an edit, U2 same-turn edit, U3 replacement of a version's file (document table, skill assets) | the actor (`updateDocumentVersion` requires `actorUserId`) | on a version not yet sealed, a pasante seals it in place; on a sealed version the change is written as a new version that keeps that version's seal (below) |
| U4 conversion (rendition only) | — | no change |

The stored content of a sealed version never changes: `updateDocumentVersion`
refuses a change of its file or content hash at the database call (the update
is conditioned on the version being unsealed) and answers `sealed: true`.
Accepting or rejecting a change, and replacing a version's file, then create a
new version based on the sealed one. It keeps the seal of that version (the
same training author and stage, whoever makes the change) and needs its own
approval because its content is new; the response names that version.
Conversion, comparison and split refuse a version that is held (`409`), so
what they produce is made only from approved or unsealed content.
The assistant's later edits within one turn follow the same rule: while the turn's version is unsealed they are
written to it, and when it is sealed each one makes a new version.

A seal is never removed or handed to somebody else: the trigger
`document_versions_training_seal_keep` restores it on every update, so a
lawyer's change to a pasante's version leaves it sealed. The author has no
foreign key on purpose; the seal outlives the account. A read failure while
deciding a seal fails the write, and so does a copy whose source version is
not found. A sealed copy is made only into a document with an organization,
where it can be approved: a skill asset takes its skill's
organization, and a copy that would have none (a chat or a skill outside
an organization) is refused. Copying into a personal skill answers `409`
with code `training_copy_needs_organization`, and the client says why. The
database holds the same rule for every writer
(`20261106_52_litt_training_seal_org.sql`):
`document_versions_training_seal_org` refuses a sealed version in a document
without an organization, and `documents_training_seal_org` refuses taking
the organization away from a document that holds one. Versions written
before 1b have no seal.

### Approval

`POST /single-documents/:documentId/versions/:versionId/training-approval`
(`modules/documents/documents.trainingApproval.ts`, payload
`TrainingVersionApproval` in `packages/contracts`) records the approval of
the version's **current** `content_sha256` in `training_version_approvals`.
It can be given by a member with `content.edit` in the document's project
(or, for a skill asset, its skill) whose effective stage there is none, or by the author's current mentor; never
by the author, a pasante or a junior. A person who can read the document but
may not approve gets `403`, whatever the reason; one who cannot read it gets
`404`. Approving the same bytes again returns the first approval. Each new
approval writes the audit event `training.version_approved` with
`{ org_id, target_user_id }` only.

`training_version_approvals` is insert-only (`ai_append_only_guard`), has RLS
with no policies, only `select, insert` for `service_role`, and no foreign
keys: deleting the document, the organization or an account leaves the
evidence in place.

### Releasable

`backend/src/lib/trainingRelease.ts` holds the one rule for an output
(`heldVersionIds`, with `assertVersionReleasable` for a loaded row and
`assertReleasable` for a version id): a version is releasable when it has no
seal, or when an approval exists for its current `content_sha256`. Changing
the bytes in place therefore needs a new approval. Otherwise the output
answers `409 { code: "training_approval_required" }` (in `CODE_KINDS`, shown
with the server's sentence and no Retry). A failed read never releases.

### The lock on outputs

The check runs on the version row each output actually resolves, so
`?version_id=` naming an older or non-current version is checked too.

| Output | With a pasante's unapproved version |
|---|---|
| `POST /single-documents/download-zip` | `409` for the whole archive when any selected document's current version is held |
| `GET /single-documents/:id/url` | `409`: no signed URL is issued. A URL already issued cannot be revoked and counts as released |
| `GET /single-documents/:id/file?download=file` or `=viewer` (the view's route, asked for the file to keep it: [document-export.md](document-export.md)) | `409`: nothing is sent and no download is recorded |
| `GET /download/:token` | `409` after the access check, on the resolved row. This one gate covers every token: chat events, accepted or rejected edits, generated and replicated files, playbook reviews, and the tokens kept in chat history or a chats export |
| `documents-zip` export (`POST /user/exports`) | the version is left out and named, with the reason, in `OMITIDOS.txt` inside the zip; a zip with only that list is still produced |
| `GET /projects/:projectId/ai-executions/:executionId/review/approved-report` | `409` while the report of a pasante reviewer (sealed when produced) is not approved |
| Drive publication of the approved report, and its reconcile | `409` before any claim or upload, although publication already fails closed outside the fake transport |

**On screen, the lock is said, never silent.** In a document's menu (row
menu, right-click menu and tab menu) a held version shows «Descargar»,
«Convertir…» and «Comparar con…» **disabled**, with «Necesita la aprobación de
tu mentor» as tooltip, accessible description and, in the row menu, a visible
line (touch has no tooltip). Convert and Compare are listed only for the file
types that have them. The server rules above are unchanged. Beside the mark
«Borrador de pasante, pendiente de aprobación» one line says who decides: «Lo
aprueba tu mentor.» to whoever may not approve; whoever may approve gets
«Aprobar esta versión» as a secondary (white pill) button, with «Aprueba el
contenido de esta versión» under it. In the document viewer at phone width the
mark and that line also sit on the «Documento» tab, not only on «Detalles».

**Not locked (viewing inside LiTT):** `GET /single-documents/:id/display` and
`GET /single-documents/:id/file` without `download` (the pasante's own DOCX editor needs it)
answer `200` with `Content-Disposition: inline` and, for an unapproved
version, `Cache-Control: no-store`. Playbook sources and catalog add-on assets
are not document versions and carry no seal. Metadata (version lists, the
project manifest, the account and chats exports) carries no document bytes.

**Who approves:** see Approval above (a member with `content.edit` and no
stage in the project, or the author's current mentor; never the author, a
pasante or a junior). The approval binds the bytes, not the version id.

**What the lock is not:** it is the firm's governance control over what
leaves LiTT as a deliverable, not DRM. Whatever can be seen in the app (a
viewed PDF, an open editor, a screenshot) can be captured by the person who
sees it.

## Authorship of the work (layer 3)

`GET /single-documents/:documentId/versions/:versionId/authorship`
(`modules/documents/documents.authorship.ts`, the rule in
`lib/documentAuthorship.ts`, payload `DocumentAuthorship` in
`packages/contracts`) answers how much of a version's text came from the
assistant. It is an **estimate computed when asked**: nothing is stored (no
table, no migration, no audit event) and no model is called. It is not an AI
detector and it never guesses.

The rule, which the panel also states:

1. The version's extracted text (`read_document_text`, the same text the agent
   reads) is split into sentences (lines, and `. ! ? … ;` followed by a
   capital, so «art. 5» stays whole). A sentence is compared lower-cased with
   white space collapsed, and otherwise character for character.
2. **From the AI:** the sentence appears in the text of an assistant edit that
   a person *accepted* (`document_edits.inserted_text`, `status = 'accepted'`,
   of this version or any earlier one), or in the starting text of the version
   when that was generated (`source = 'generated'`) and its bytes are still the
   generated ones (`storage_path` is still the `generated/…` key the assistant
   wrote; every in-place replacement, editor save or resolved edit moves it to
   `documents/…`). A generated start that was replaced in place is read as
   «unknown»: its current text may be a person's.
3. **Undetermined:** it appears in a *pending* assistant edit; it appears in a
   starting text that came in as an uploaded file (`upload`, `user_upload`:
   LiTT does not know who wrote a file); it has fewer than three words yet
   equals assistant text (chance cannot be told from copying); or the starting
   text cannot be read or was replaced after the assistant generated it, so only accepted assistant text is placed. Pages
   without a text layer are reported, not attributed.
4. **Written by a person:** everything else, i.e. text that entered through
   edits made in LiTT and matches nothing the assistant produced. A sentence a
   person rewrites stops matching and is theirs. The label says «a person», not
   the pupil: others with edit rights can touch the same version.

The starting text is the latest version at or before the one asked about that
was generated or uploaded. Shares are percentages of the analyzed words,
rounded to multiples of 5 that add up to 100; a part with any words never
shows as 0 %. Text above 200,000 characters, not yet extracted, failed or empty
answers `status` `too_large`, `text_pending`, `text_failed` or `empty` with no
figures, and the screen says «undetermined».

**Who may ask** (the stage is not a permission: the caller must already read
the document, and everybody else gets the same `404` as a document they cannot
read):

| Version | Who |
|---|---|
| A pasante's sealed draft | its author, the author's current mentor, and whoever may approve it (`mayApproveTrainingVersion`) |
| Any other version | the document's owner when they have a stage where the document lives, and that owner's current mentor |

An organization owner or admin gets nothing by role. The version list
(`GET …/versions`) carries `training_authorship` per version with the same
answer, so the viewer's title row and the document panel offer a collapsed
«Autoría estimada» panel only to those people
(`DocumentAuthorshipPanel.tsx`; it asks again each time it is opened). It is
not compared across people and has no ranking or average.

## Supervision data (layer 2)

Migration `20261107_60_litt_training_supervision.sql` adds the data a mentor
keeps while supervising a pupil. It is learning data, like the turn notes.

| Table | Key | Notes |
|---|---|---|
| `training_work_reviews` | `id` | the two-minute review of one piece of work: exactly one of `chat_id` / `word_chat_id` / `tabular_chat_id` (cascade with its chat, unique per chat); `status in ('pending','ready','failed')`; `proposed`, `ai_corrected`, `doubts`, `unverified` (JSON lists of `{ source, text, ref? }`, required when `ready`); the mentor's route (`model_provider`, `model`, `credential_ref`: identifiers only); `reviewed_at` / `reviewed_by` |
| `training_defenses` | `id` | an oral defense: `practice` (normalized or null), optional `work_review_id` of the same pupil (set to null if that review goes); `questions` ready = five, exactly one `cambio_de_hechos`; `outcome in ('approved','not_approved')` with `held_at` and `outcome_reason` (closed list), `outcome_note` up to 500 characters, recorded once (`LT002` on a change; `20261107_90`) |
| `training_urgency_passes` | `id` | a mentor's pass for one `project_id`: `starts_at < expires_at`, `reason_code in ('plazo','audiencia','cliente_urgente','otro')`, `reason_note` up to 500 characters, `revoked_at` / `revoked_by`; FK to `training_pupils` (cascade) |

**Who reads it.** One rule, in the database:
`training_can_read_learning(actor, org, trainee)` is true only for the person
themselves and for their **current** mentor (`training_pupils`), both members
of the organization. No role grants it: an owner, an admin, a previous mentor,
another mentor or another member get the same `404` from every route that
serves this data (`assertLearningAccess` in `modules/training-supervision/`).
RLS is on, with no policies or browser grants.

**When it goes.** Reviews and defenses hang off the pupil's `org_members`
row, so leaving the organization or erasing the account deletes them;
releasing the pupil keeps them (a new mentor sees them) and ends the pupil's
urgency passes. When a mentor's account goes, the ids of what they did
(`generated_by`, `reviewed_by`, `recorded_by`, `granted_by`, `revoked_by`)
become null and the pupil's rows stay. Audit events stay (insert-only).

`GET /training/me/supervision?org_id=` returns what the caller's mentor keeps
about them there: their work reviews, defenses and urgency passes. A
defense's questions, reason and note reach the pupil once its outcome is
recorded (before that they see that a defense exists), here and in the
account export (`training.work_reviews`, `training.defenses`,
`training.urgency_passes`).

The rule's role matrix, deletion and a generic check of every
`public.training_*` table with `trainee_user_id` run against PostgreSQL in
`backend/src/__tests__/sql/performance.litt-training-supervision.sql` (CI,
schema-drift workflow) and `trainingSupervision.postgres.test.ts` (local, with
`MIKE_TEST_POSTGRES_CONTAINER`).

### The two-minute review

A **work** is one chat of the pupil with turn notes, on any surface. Its
review has four lists, each line with its `source`:

| List | Source | Model? |
|---|---|---|
| `proposed` | the pupil's attempts, as written (`attempt`) | no |
| `ai_corrected` | the contrasts' «No coincide» and «Faltó», put in order (`contrast`) | yes |
| `doubts` | inferred from the counted signals and doubt in the attempts (`inferred`) | yes |
| `unverified` | citations the server did not verify (`citation`), the pupil's sealed drafts from that chat still without an approval for their bytes (`version`), and the contrasts' «Faltó» (`contrast`) | no |

The model sees only the attempts, the contrasts and the counts
(`signals`), never the transcript or a document's text, each in a block fenced
with a per-call nonce (`lib/promptFence.ts`); it must answer strict JSON
(`lib/trainingSupervisionAi.ts`), or the review is `failed`.

| Route | Who |
|---|---|
| `GET /orgs/:orgId/training/pupils/:userId/works` | the current mentor: the pupil's works (a chat with notes or with verification turns), newest activity first, with their review, `has_new_work` and `verification`; `works_without_access` counts the works in matters the mentor cannot open, which are not listed; `generation` says whether the mentor can generate and on which keys |
| `POST …/works/:surface/:chatId/review` | the current mentor: generate or regenerate (`{ credential_ref? }`); `surface` is `chat`, `word` or `tabular` |
| `PUT …/works/:surface/:chatId/review/reviewed` | the current mentor, on a `ready` review and/or the work's verification turns (see «The mentor's view of verification work») |

The pupil gets the same `404` on these; they read their reviews through
`/training/me/supervision`.

**Model.** A review runs on the **mentor's** route, never the pupil's
conversation route: the mentor's selected model on the key they choose (or
their default key), pinned with `pinChatRoute` and stored on the row. A
regeneration reuses that route; when it no longer serves the caller (another
mentor, a rotated key) the answer is `409 chat_route_credential_unavailable`
and no other model or key is tried. A mentor with no usable key is not offered
generation (`generation.available: false`) and a request answers
`400 training_review_key_required`. `llm.egress` (`surface:
"training_supervision"`) is recorded before the text is sent.

**States.** `pending` while the call runs (a second request gets
`409 training_review_in_progress`; a row pending for over ten minutes reads as
`failed` and can be generated again), then `ready` or `failed`. The lists are
filled, and returned, only when `ready`. Regenerating clears «reviewed»: the
mentor marks the new review again. The audit gets
`training.work_review_generated` and `training.work_review_marked` with the
chat id and `{ org_id, target_user_id }` only.

### Urgency pass

A pupil's **current** mentor may lift «Tu turno primero» for one matter's
project and a limited time (specification §6.3; open questions 1 and 2 of the
layer-2 plan, decided with their recommendation):

| Route | Who | Purpose |
|---|---|---|
| `POST /orgs/:orgId/training/pupils/:userId/passes` | the current mentor | `{ project_id, duration_minutes?, reason_code, reason_note? }` |
| `GET …/passes` | the current mentor | the pupil's passes, newest first |
| `DELETE …/passes/:passId` | the current mentor | revoke (again: `204`, nothing changes) |

- Anybody else (the pupil, a previous mentor, another mentor, an owner, an
  admin, another member) gets the uniform `404` of `assertLearningAccess`; the
  pupil sees their passes in `GET /training/me/supervision`.
- 30 minutes to 72 hours, 8 hours when omitted, at most 5 in force per pupil
  (`lib/trainingPass.ts`). The end is rounded down to the minute; the same
  grant twice is `409 training_pass_duplicate`, a sixth pass
  `409 training_pass_limit_reached`, a bad duration, reason or note
  `400 training_pass_invalid`.
- The mentor and the pupil must both be able to open the project, which must
  belong to the organization: one the mentor cannot open is a `404`, one the
  pupil cannot open `409 training_pass_pupil_no_access`.
- `reason_code` is one of `plazo`, `audiencia`, `cliente_urgente`, `otro`.
  The audit event `training.urgency_pass_granted` keeps who granted it
  (`user_id`), to whom (`target_user_id`), the project (`project_id`),
  `expires_at` and `reason_code`; `training.urgency_pass_revoked` keeps the
  project. The free `reason_note` is learning data: it stays on the row and
  goes with the pupil.
- The grant itself is `training_grant_urgency_pass`
  (`20261107_61_litt_training_urgency_pass_grant.sql`): it re-checks the
  current mentor and the project and counts the passes in force under a lock
  on the pupil's row. `performance.litt-training-urgency-pass.sql` and
  `trainingUrgencyPass.postgres.test.ts` prove that nobody else can grant.

**What a pass changes.** `resolveTurnTraining` (`lib/trainingPass.ts`) tells a
turn whether it needs the attempt: `attemptRequired = stage === "pasante" &&
!passActive`. While a pass is in force in the chat's project the turn needs no
attempt, keeps no note and makes no contrast call; the answer is the same as
ever (the attempt is never in the prompt). A pass is read at every turn, so
one that expires or is revoked asks for the attempt again; the web composer
reads `GET /training/stage` again at the pass's end and after a refused turn,
and shows «Pase de urgencia vigente hasta …» in place of the field. A failed
read of the passes asks for the attempt (a failed read of the stage fails the
turn).

**What it does not change.** The stage. `resolveTrainingStage` still decides
the seal, the approvals and the AI review's approved report, so a document a
pasante produces during a pass is sealed and its outputs answer
`409 training_approval_required` until it is approved. Any later behavior that
depends on the stage for the AI (layers 3 and 4) reads `resolveTurnTraining`;
the seal and the approvals read `resolveTrainingStage`.
`trainingUrgencyPass.lock.test.ts` holds this contract.

**Where it applies.** The web chat, the project chat and the tabular review
chat, in the chat's project. A chat without a project has no matter, so no
pass. The Word chat has no project either: Word never honors a pass, and a
pupil with one still sees the field there.

**When the mentor changes.** A pass is the mentor's who granted it. When the
pupil gets another mentor, every pass still in force for them ends at once:
a trigger on `training_pupils` (`20261107_90_litt_training_defense_outcome.sql`)
revokes them in the same statement that changes the mentor. `revoked_by` is
whoever moved the pupil (`20261107_91_litt_training_pass_revoked_by.sql`): the
session's user (`auth.uid()`) when the statement runs in one; otherwise, as
for the service role the app writes with, the `assigned_by` that same
statement writes. `assignPupil` sets `assigned_by` to the actor in the update
that moves the pupil, and any other service-role path that changes a mentor
must do the same: a change with neither a session user nor `assigned_by`
fails (`LT003`) rather than record a revocation nobody made. The new mentor
grants their own if they want one. Releasing the pupil deletes their passes
(cascade).

### Oral defense

The current mentor prepares and records an oral defense (specification §6.2):

| Route | Who | Purpose |
|---|---|---|
| `GET /orgs/:orgId/training/pupils/:userId/defenses` | the current mentor | the pupil's defenses, newest first, and `generation` (as for reviews) |
| `POST …/defenses` | the current mentor | create one: `{ practice?, work_review_id? }` |
| `POST …/defenses/:defenseId/questions` | the current mentor | generate (or regenerate) the questions: `{ credential_ref? }` |
| `PUT …/defenses/:defenseId/outcome` | the current mentor | record `{ outcome, reason, note? }`, once |

- Anybody else, the pupil included, gets the uniform `404`; the pupil reads
  their defenses through `GET /training/me/supervision`.
- The list shows the questions and the note only while the mentor can open
  every matter they were drawn from: the linked work's matter as it is now, or
  for a practice-area defense the matters recorded in `source_project_ids` and
  the Word chats recorded in `source_word_chat_ids` when the questions were
  written. A Word chat is judged as any other training work: the pupil and the
  mentor read the questions and the note only while they can open what its
  answers drew on, and the Word chats of all the defenses of a list are judged
  in one pass. A defense whose matters or Word chats are not recorded (written
  before that) loses its questions and note for every reader. The outcome stays. Recording an
  outcome answers with the defense as the list shows it, so the questions and
  the note of work in a matter the mentor cannot open are not returned there
  either. An urgency pass in a matter the mentor cannot open is listed as a
  pass with its dates and whether it was revoked, but without its matter, reason
  or note (`details_withheld`).
- Migration `20261122_21_litt_training_defense_sources.sql` adds
  `source_project_ids` and fills nothing: a defense that already exists over a
  practice area, with questions or a note, has no recorded matters and is
  withheld from every mentor, the one who wrote it included. Questions cannot be
  generated again once an outcome is recorded, so this does not come back for
  such a defense. A defense on one linked work is judged by that work and is
  not affected.
- Migration `20261127_01_litt_training_defense_word_chat_sources.sql` adds
  `source_word_chat_ids` (nullable, no default, nothing rewritten). An existing
  defense over a practice area, with questions or a note, has no recorded Word
  chats: its questions and note stop being shown to the mentor and to the
  pupil, and nothing is deleted. New questions record their Word chats (an
  empty list when none was used). The account export is unchanged: it already
  keeps a practice-area defense's outcome and drops its questions and note, and
  it does not list this column.
- `practice` omitted: the practice area of the linked work's matter, or every
  practice area (`null`) without one. A linked work in a matter the mentor
  cannot open is a `404`.
- **Questions.** Five: four that ask the pupil to justify their own
  reasoning and one change of facts («¿y si X hubiera sido distinto?»,
  `kind: "cambio_de_hechos"`), each with `listen_for`, what the mentor should
  hear. The model sees only the attempts and the contrasts of the linked
  work, or of the pupil's works in the defense's practice area the mentor can
  open (the newest notes), fenced with a per-call nonce. The answer must be
  strict JSON with exactly that shape, and it fails if it names an article, a
  fraction of an article, a thesis or a registry number that the pupil's text
  and the contrasts do not (`legalReferences` in
  `lib/trainingSupervisionAi.ts`). Each number of an enumeration counts on its
  own («artículos 1949, 2000 y 2001», «registros 2021234 y 2021235»), and a
  range («1949 a 1951») names every number in it (one wider than 100 names
  only its ends and itself). No work to rest on: `400`.
- **Model.** The mentor's route, exactly as for a review (stored on the
  defense, no fallback, never the pupil's key; `llm.egress` first with the
  defense's id), and the same states: one generation at a time
  (`409 training_review_in_progress`), `pending` → `ready` | `failed`.
- **Outcome.** `outcome` is `approved` or `not_approved`; `reason` is one of
  `razonamiento_solido`, `razonamiento_incompleto`,
  `cambio_de_hechos_no_resuelto`, `sin_sustento`, `otro`; `note` up to 500
  characters. It can be recorded without questions (the AI may be
  unavailable; a defense really held is not lost). It is recorded once: a
  second request, or asking for questions afterwards, is
  `409 training_defense_already_recorded`. A correction is a new defense.
- **Audit.** `training.defense_created` and `training.defense_recorded` with
  `{ org_id, target_user_id, defense_id }` only: never the outcome, the
  reason, the note or the questions.

### Promotion by evidence

LiTT proposes, the mentor decides (specification §6.4 and §10). The
proposals are computed on every read and never stored
(`proposePromotions` in `lib/trainingPromotion.ts`, a pure function).

| Route | Who | Purpose |
|---|---|---|
| `GET /orgs/:orgId/training/pupils/:userId/promotion` | the current mentor | one entry per stage the pupil holds, with its evidence |
| `POST …/promotion` | the current mentor | accept a proposal: `{ practice, to: "junior" \| "abogado" }` |

- For each stage (the general one first, then each practice area), the next
  step is proposed (`pasante → junior`, `junior → abogado`) when, **since that
  stage last changed** (`training_stages.updated_at`), there are at least
  `PROMOTION_MIN_APPROVED_DEFENSES` (2) approved defenses, no defense not
  approved after the last approved one, and at least
  `PROMOTION_MIN_REVIEWED_WORKS` (3) works the mentor marked reviewed
  (layer-2 plan, open question 3). A practice area counts only its own
  evidence; the general stage counts any.
- The answer lists the evidence (ids and dates of the defenses, the reviewed
  works and the pupil's drafts a mentor or a lawyer approved, which are shown
  but not required) and the two required counts: never a score, and nothing
  about other pupils. Works and drafts in matters the mentor cannot open do
  not count.
- Not proposed, with `blocked_by`: `not_approved_after`, or
  `general_stage_remains` for `junior → abogado` in a practice area while a
  general stage exists (removing the practice stage would leave the general
  one, not a lawyer). `blocked_by` says what would stop a proposal even with
  the counts met, so it is set whether or not they are met yet: the mentor
  learns about it before collecting more evidence, and the counts next to it
  say what is still missing.
- **Layer 3 (promotion v2).** The same function also weighs the confidence
  calibration and lists new evidence, all of it of that one person and since
  the stage last changed, in the stage's scope:
  - `calibration`: counts of the pupil's marked turns (`marked_turns`) and, of
    those marked «Seguro» (level 4), how many coincided with the AI's answer
    (`sure_coincided` of `sure_marked`). Never a percentage.
  - `blocked_by: "overconfident"` when there are at least
    `PROMOTION_MIN_MARKED_TURNS` (10) marked turns, at least
    `PROMOTION_MIN_SURE_TURNS` (4) of them «Seguro», and fewer than 3 of every
    4 «Seguro» coincided. With fewer than 10 the proposal is not blocked and
    the tab says there are few data, so what layer 2 proposed is still
    proposed. It ranks after the other two blocks and, like them, is reported
    before the counts are met.
  - `evaluated_audits` (bulk-review audits the mentor evaluated, with their
    outcome) and `readings` (full readings handed in): shown, not required.
  - `without_access`: turns, audits and readings in matters the mentor cannot
    open are only counted, never dated, assigned to a practice area or
    described, the rule of the criterion map. A review outside any matter is
    the pupil's own, so its audit is counted there too.
  - **The mentor decides with or without the proposal.** `blocked_by` blocks
    only the proposal (`POST …/promotion` answers 409); the stage changes
    through the usual route and the tab says so, in both languages.
- Accepting recomputes the proposal and requires it to still hold
  (otherwise `409 training_promotion_not_proposed`), then changes the stage
  only through `setStage` (to `junior`) or `removeStage` (to `abogado`) of
  the training module, so "only the current mentor" applies and
  `training.stage_set` / `training.stage_removed` is written as for any stage
  change, followed by `training.promotion_accepted` with
  `{ org_id, target_user_id }` only. The new stage starts its evidence
  again.
- Layer 3 added the confidence calibration and the new evidence above as
  further inputs of the same function; layer 4 added the gym (below).

### The mentor panel and «Lo que mi mentor ve de mí»

The web app's screens for layer 2 (`frontend/src/app/components/training/supervision/`,
client calls in `mikeApi.ts`). They are bilingual from the start (en-US and
es-MX, namespace `training` of `packages/i18n`); the learning data itself (the
pupil's attempts, the contrasts, the AI's lines, the questions and every
note) is shown as written and never translated.

**Panel del mentor** (`/settings/training/mentor`, also in the settings
search). For each organization where the caller is a mentor it lists their
pupils, most recent work first (never by performance), each with how many of
their works wait for review (no review, not marked reviewed, or new work since
the review) and the end of an urgency pass in force. There are no totals,
charts or comparisons between pupils. «Supervisar» opens one pupil in six
tabs (Trabajos, Defensa oral, Pase de urgencia, Promoción, Criterio and
Gimnasio, in that order; the first four are described here, the last two in
their own sections):

| Tab | What the mentor does |
|---|---|
| Trabajos | Each work's four rows (propuso / corrigió la IA / dudó / sin verificar), lines from the model marked «inferido», when and with which model it was generated, «Generar resumen» / «Regenerar» and «Marcar como revisado». The works in matters the mentor cannot open are only counted. A sealed draft still held is counted, and its line in «Qué quedó sin verificar» carries `ref` (the version) and `document_id`, so the mentor can approve it in the row with «Aprobar esta versión» after a `ConfirmPopup`, through the existing `POST /single-documents/:id/versions/:versionId/training-approval` (no new route; the same rule decides who may approve). The pupil's own list shows the line without the button. A review generated before `document_id` existed has no button until it is regenerated; its document is where «Aprobar esta versión» already lives. |
| Defensa oral | Create a defense (from a reviewed work, which takes its matter's practice area, or for a practice area), generate the five questions (the change of facts named in text, with what to listen for) and record the outcome, reason and note. Recording asks for confirmation (`ConfirmPopup`) because it is final. A defense can be recorded without questions. |
| Pase de urgencia | Grant a pass on one of the organization's matters for 30 minutes to 72 hours (8 by default) with a reason and an optional note, list the passes (in force until, ended, revoked) and revoke one in force, with confirmation. The matter selector offers only matters the pupil can open too (`GET …/passes?project_ids=` answers `grantable_project_ids` with the grant's own test); the grant still refuses the rest with `training_pass_pupil_no_access`. The screen says that a pass does not apply in Word. |
| Promoción | Each stage with its proposal: the pupil's own counts against the required ones («Defensas aprobadas: 1 de 2»), the approved drafts, what blocks it (`blocked_by`) and «Aceptar propuesta», with confirmation. |

**Key and model.** The Trabajos and Defensa oral tabs read `generation`: with
no usable key they say so and offer no generation (a defense can still be
recorded); with more than one key a «Llave» choice appears, and with no
default the mentor must pick one before generating. The client never retries
on another key: `chat_route_credential_unavailable`, `training_review_in_progress`
and the other codes of these routes (all in `CODE_KINDS`) reach `notifyError`
with a sentence of their own.

**«Lo que mi mentor ve de mí»** (in «Mi formación», one per organization)
renders `GET /training/me/supervision` with the same components the mentor
sees: the reviews' four rows, the defenses (before the outcome only «Hay una
defensa programada»; questions and note afterwards, as the server sends them)
and the passes. It has the same data as the mentor's tabs, no more and no less: the server
lists only the reviews of works whose matter the pupil's CURRENT mentor can
open (the test behind the Trabajos tab's «works without access» count), and
none while the pupil has no mentor.

**Word.** The add-in is not changed by layer 2: Word does not honor a pass
(above), so its composer keeps asking for the attempt, and the panel is used
on the web.

## Accountability mode (layer 3, junior)

After every answer a **junior** receives, LiTT lists the conclusions the
answer makes and the source it can show for each. It is the junior's
counterpart of «Tu turno primero»: a pasante writes first, a junior answers
for what they keep. It is always on for juniors and nothing blocks an output
(a junior's work is not sealed); the server skips answers that have nothing to
account for (under 400 characters and no citations). A pasante, a lawyer and a
person without a stage get nothing, and an urgency pass (a pasante's) does
not touch it.

**Statuses are the server's.** One model call proposes the conclusions (up to
12, as the answer words them) and the citation number each one rests on. The
server then decides, from the citations persisted with the message:

| Status | Meaning |
|---|---|
| `backed` («Respaldada») | the proposed citation was verified (`verifyCitations`): the exact passage the server found in a document in LiTT is shown beside the conclusion |
| `citation_unverified` («Cita sin verificar») | the citation names a quote the server could not find in the document |
| `unbacked` («Sin respaldo») | no citation: the conclusion rests on nothing LiTT can show |

LiTT has no corpus of laws, so **a law cited from memory is `unbacked`**, and a
legal reference a conclusion names that the shown passage does not
(`legalReferences` in `lib/legalReferences.ts`: articles, fractions, theses,
registry numbers) is listed on that conclusion as «Sin verificar: art. 27, fr.
IV. Confírmalo en la fuente oficial.» The law of a passage is the document it comes from, never read from the text:
the panel (web and Word) shows the document's name next to the passage and the
mentor judges it.
A
conclusion whose passage does not show every reference it names is `unbacked`
(not `backed`), both when it is written and when it is displayed. A conclusion naming a reference the answer itself
never named is dropped. The AI only proposes the link; the panel says so and
the person checks the passage. The passage is not stored: it is read from the
message's citations each time it is shown, and a `backed` conclusion whose
passage can no longer be shown reads as `unbacked`. Tabular citations are never
verified, so they are `citation_unverified`.

**What the person does.** For each conclusion they mark «Lo verifiqué» and, for
one that is not `backed`, write why they keep it (up to 500 characters). That
is what the mentor reads («qué errores atrapó»).

**Data.** Migration `20261108_64_litt_training_criterion_backing.sql` adds
`training_backing_checks` (one row per assistant message, `pending` → `ready` |
`failed`, `conclusions` as JSON). It is learning data like the turn notes: the
person and their **current** mentor only (`training_can_read_learning`), never
an owner or an admin, no totals or rankings, deleted with the membership,
kept when the pupil is released, in the account export
(`training.backing_checks`). The row goes with its chat. The audit gets
`training.backing_verified` with `{ org_id, target_user_id }` and the chat id
when the person marks a conclusion verified; never the conclusion, the status
or the reason.

**Model.** The check runs after the answer is durable, in the same process, on
the conversation's own provider, model and credential (governed BYOK; no
fallback, never another model), and cannot fail the turn: on any failure the
check is `failed` and the panel says so. A check still `pending` after ten
minutes reads as `failed`. The check writes its own `llm.egress`
(`surface: training_backing`) before the call, with the turn's route, so the
destination is the same, and makes no call if that record cannot be written. The
answer and the citation list go in nonce-fenced blocks, the system prompt says
they are content to evaluate, and the output is strict JSON.

| Route | Who |
|---|---|
| `GET /training/me/chats/:chatId/backing[?message_id=]` | the person: their own checks of that chat (any surface); a chat with none of theirs is the same 404 as anybody else's |
| `PUT /training/me/chats/:chatId/backing/:checkId/conclusions/:conclusionId` | the person: `{ person_verified?, person_note? }`; `400 training_backing_invalid` for anything else |
| `GET /orgs/:orgId/training/pupils/:userId/backing` | the current mentor: the ready checks of the works in matters they can open (the others are only counted in `works_without_access`) |

**Where it shows.** Under the junior's answer in the web chat, the project
chat and the tabular review chat, and in the Word task pane for cloud chats
(a device-only Word chat keeps no transcript, so it has no checks). The panel
(`BackingPanelUI` in `packages/ui`) takes its texts from the host
(`training.criterion.backing` in the catalog) and shows each status as a word
and an icon, never by colour alone. The mentor's section
(`frontend/src/app/components/training/criterion/BackingSection.tsx`) is
mounted in the mentor panel's «Criterio» tab (see «Own map, calibration and
retake»). A message shows its panel once the client knows the saved message
id and the check exists: on reload, or live (the tabular review takes the run's
id, which is the message id, from the stream's `chat_id` event) once the server
has saved the answer and written the check. The mentor's view has its own
privacy line («solo la persona y tú…»).

The hook point is `lib/trainingTurn/accountability.ts`: a junior's plan carries
its `afterTurn` hook, and the four surfaces pass the saved turn
(`finishTrainingTurn`'s `turn`).

### The tabular review's chat: consultation by default

In a tabular review the table is the AI's work, and what a pasante does with it
is **verify** it (the cell audit, see «Bulk review designer»). Asking a question
about the table is a **consultation**, and asking for a position before every
one of them teaches people to type filler. So, in `POST
/tabular-review/:reviewId/chat`, a pasante's message is a `consultation` unless
its words ask for judgment, which is a `criterion` question. Table generation
has no position at all (as before).

- **A third kind, not `verification`.** `verification` asks LiTT to close its
  answer with a `litt-findings` block and stores the findings for the pasante
  to decide on, and the mentor's supervision of verification work reads
  `kind = 'verification'`. A consultation owes nothing **and requests
  nothing**, and must not appear in that supervision. So `consultation` is its
  own kind: `owesAttempt` is false for it (it is not `criterion`), no addendum
  and no findings hook are added, and `modesBehavior` refuses the
  counterparty round (`training_mode_not_allowed`), as for a verification.
  `training_turn_kinds.kind` and `proposed_kind` accept it (migration
  `20261205_17_litt_training_consultation_kind.sql`); the other checks already
  fit (`attempt_check`: only criterion owes or reads an approach;
  `findings_check`: only verification carries findings).
- **The rule** is `proposeTabularKind({ text, fileCount, locale })`, a pure
  function with no model call, in the two copies of «The fixed rules»
  (`packages/client/src/trainingKind.ts`, `backend/src/lib/trainingTurn/kind.ts`),
  and `packages/training-kind/cases.json` drives both (`lists.*.tabularJudgment`
  and `tabularCases`). It proposes `criterion` when a judgment word matches
  (es-MX: riesgo, riesgoso, conviene, recomiendas, recomendarías, procede,
  deberíamos, qué harías, opinión, mejor opción…; en-US: risk, risky, should we,
  recommend, advisable, best option…), as whole words after removing accents,
  and `consultation` otherwise. The signals are only the judgment words matched
  and the document count. The server does not know the person's language: it
  proposes criterion when either list does.
- **What the server decides.** Only for a pasante, only on the tabular surface
  (a junior or a lawyer is unchanged; on the other surfaces `consultation` is no
  choice, like an unknown value).
  - `message_kind: "criterion"` is always allowed (more training, never less).
  - `message_kind: "consultation"` on a message whose words do not ask for
    judgment is **always allowed, whatever the mentor's option says**: it is
    not judgment, so it owes nothing.
  - `message_kind: "consultation"` on a message that does ask for judgment skips
    a position the pasante would owe. That needs the mentor's option
    (`verification_allowed`, named «Puede marcar tareas de revisión y consultas» in the
    mentor's panel, whose help text now also says it governs this): it covers
    every way of skipping a position the rules say is owed. Without it: `400 training_consultation_not_allowed`.
  - No `message_kind` (an older client) is a criterion turn, as before, and a
    `verification` from an older client is read as a consultation here (a table
    chat has no findings to read).
  - The server recomputes the proposal and records it with the turn
    (`proposed_kind`), never believing the client's.
- **On screen.** The line above the composer (`TrainingKindLineUI`, the same one
  with the other kinds) is shown to every pasante in the tabular chat once there
  is text, and says what is expected: **«Consulta: sin postura»** («Pregunta
  sobre la tabla, no pide tu criterio.», button «Es pregunta de criterio»), or
  **«Pregunta de criterio: LiTT te pedirá tu postura»** with the words that
  prompted it (button «Es una consulta», only where the mentor left the option;
  otherwise no button). Sending a consultation opens no card and the request
  carries `message_kind: "consultation"`; sending a judgment question opens
  «Tu postura» as in the assistant and carries no `message_kind`. Level 2 rules
  are unchanged for criterion turns. If a refusal arrives
  (`training_consultation_not_allowed`) the composer reads the stage again and
  the person sees why in a message.
- **No line** for a junior, a lawyer, or from a server that does not say
  `verification_allowed`: the composer behaves as before.

### Look-up questions in the assistant: a consultation, with criterion as the default

The owner's rule is «postura solo cuando la tarea pide juicio». In the assistant (the
general chat and the matter chat) most questions ask for judgment, so the default stays
**criterion**; but a question that only looks a fact up («¿Cuál es la renta mensual?»,
«¿Cuándo vence el contrato?») forms no judgment, and asking for a position before it
teaches people to type filler. So the fixed rules also propose `consultation` there,
**only** when all of this holds:

- the message has a **look-up word** (`lists.<locale>.lookup`: es-MX cuál es, cuáles
  son, cuándo, quién, cuánto, dónde, lista, extrae, dime…; en-US what is, when, who,
  how much, where, list, extract, tell me…);
- it has **no judgment word** from either list (`judgment` or `tabularJudgment`);
- it has **no review verb** (`verbs`), and the review-task rule does not propose
  `verification` (a review task wins over a consultation).

Anything else is `criterion`. When in doubt, criterion: a wrong consultation costs one
question's worth of position, and the pupil flips it with one click.

- **The rule** is `proposeAssistantKind({ text, fileCount, locale })` in the two copies
  (`packages/client/src/trainingKind.ts`, `backend/src/lib/trainingTurn/kind.ts`),
  with `lists.*.lookup` and `assistantCases` in `packages/training-kind/cases.json`,
  which both copies' tests walk. Its signals are list words and the document count,
  never free text; a consultation carries none but the count. The server does not know
  the person's language: it proposes a review task when either list does, otherwise
  criterion when either finds a judgment word or a review verb, otherwise a
  consultation when either finds a look-up word.
- **What the server decides** (`kindBehavior`, only for a pasante, only on `chat` and
  `project_chat`; Word reads `consultation` as no choice): exactly as in the tabular
  chat. `message_kind: "consultation"` on a message the rules propose as a consultation
  is always allowed, whatever the mentor's option says; on one they propose as
  criterion (a judgment word, or no look-up word at all) it skips a position and needs
  the option (`verification_allowed`), else `400 training_consultation_not_allowed`.
  Without the option the rules stop proposing a review task but still propose a
  consultation. A consultation owes no approach and asks for no findings, and refuses
  every mode (`training_mode_not_allowed`). No `message_kind` is a criterion turn, as
  before. The proposal is recorded with the turn (`proposed_kind`).
- **On screen.** The same line as the tabular chat's, with its own reason: **«Consulta:
  sin postura»** and «Busca un dato; no pide tu criterio.» (`kind.consultationWhyLookup`),
  with «Es pregunta de criterio» to flip it. A criterion line keeps «Es tarea de
  revisión» where the mentor left the option; where they removed it, a criterion line
  has nothing to switch to and is not drawn (a consultation line is, because it needs no
  option). Sending a consultation opens no card and carries `message_kind:
  "consultation"`; no counterparty round is offered after it.

## Bulk review designer (layer 3)

A pasante or a junior who works on a tabular review gets a review of its
questions and audits by hand a sample of its answers: the table is the AI's
work, and checking a sample is how a pasante learns to verify it. It applies to
a review the person can open and whose matter gives them the stage `pasante` or
`junior`; the sample, the marks, the mentor's evaluation, the privacy and the
audit trail are the same for both. The stage is not a
permission: it adds no access, and the review keeps the permissions it
already has. For anyone else the read answers `applies: false` and the writes
answer 404. No model is involved: the design review and the sample are code
(`backend/src/lib/trainingReviewAudit.ts`), so there is no key, no
`llm.egress` and no `chatLimiter`.

- **Design review (`lintColumns`).** Repeated or empty names, empty
  instructions or ones under 20 characters, columns without an answer format.
  They are notes, never blocks.
- **Sample.** `n = clamp(ceil(10 % of the finished cells), 5, 20)` (never more
  than exist), stratified by column: columns come in a seeded order and each
  gives one cell per round, so every column has at least one while `n`
  allows. The server draws it with a random seed stored on the row; the same
  seed draws the same sample. The person does not choose. Cells whose source
  documents the person cannot read are never drawn.
- **Marks.** For each sampled cell the person sees the answer and its cited
  passages and marks «Correcta», «Incompleta» or «Incorrecta», with an
  optional note (500 characters). When every cell is marked they finish the
  audit and see their own counts per column, never a figure of a group. A
  finished sample is read, not asked for: the section is titled «Tu resultado»
  alone (no «Muestra para revisar a mano» above it) and the page drops the
  entry text that asks to review by hand.
- **Expiry.** If a sampled cell changes or disappears (the review was
  regenerated, edited or cleared) the audit becomes `stale` the next time
  anyone reads it, and the person draws another. The row keeps a keyed digest of
  each sampled cell (`digest`, an HMAC-SHA256 of 128 bits keyed with the
  audit's own `digest_salt`, which is never exported or sent to the client, so
  a short cell cannot be guessed from it) to tell, not the cell: a `generation_id` does
  not survive the end of a run (cells are stamped with it only while the run
  lasts), so it cannot say that a review was regenerated afterwards.
- **No cell content in the row.** `training_review_audits.sample` holds
  `row_id`, `column_index`, `digest`, `mark`, `note` and `mentor_mark`, and
  nothing else (`training_review_audit_sample_ok`, a column check). The
  content is read from the review when it is shown.
- **The mentor** (the pupil's current mentor, `assertCurrentMentor`) lists the
  pupil's audits and evaluates a finished one: «Adecuado» or «Por mejorar»
  with a note (500 characters, learning data), and may correct a mark; the
  correction is stored as `mentor_mark` and the person's own mark stays. The
  current mentor may change it again or take it back (`mark: null` removes the
  key); every save leaves the same event, naming ids only. A
  review is shown only if the mentor can open its matter (`judgeWorks` in `lib/trainingWork.ts`;
  a review outside any matter: if the mentor can open the review itself); the
  rest are counted. Cells whose sources the mentor cannot read are withheld.
  Nothing here blocks anything; it is evidence.
- **Privacy.** `training_review_audits` is a `training_*` table with
  `trainee_user_id`, a cascade from `org_members`, RLS and no browser
  privilege, so the generic checks of `performance.litt-training-supervision.sql`
  cover it. Owners and admins read none of it. The routes return counts of one
  person, no score, rank or average.
- **Audit trail.** `training.review_audit_started`, `_completed` and
  `_evaluated` carry `org_id`, `target_user_id` and the review (`review_id`
  column) only: never marks, notes, the outcome or any cell text.

| Route | Who |
|---|---|
| `GET/POST /tabular-review/:reviewId/training-audit` | the pasante or junior: the design review and the audit; start (200 if one is live, 201 if drawn) |
| `PUT …/training-audit/cells/:rowId:columnIndex` | the pasante or junior: `{ mark, note? }` while the audit is open |
| `POST …/training-audit/complete` | the pasante or junior, once every cell is marked |
| `GET /orgs/:orgId/training/pupils/:userId/review-audits` | the current mentor |
| `PUT …/review-audits/:id/evaluation` | the current mentor: `{ outcome, note?, corrections? }` on a finished audit |

`training_review_audit_stale` (409) is the only code the client acts on. In the
web app the page is `/tabular-reviews/:id/audit`, offered in the review's
menu («Revisar una muestra») only when the read says `applies`. The read also
says `stage` and `sample_size` (how many cells a new sample would hold; null
when nothing can be drawn or an audit is already live).

**The offer to a pasante.** Once the table has finished generating (the page
asks again when a run ends), a pasante sees one line on the review, above the
table: «Revisa una muestra de N celdas: así aprendes a verificar lo que extrajo
la IA. Opcional.», with «Revisar la muestra» (a link to the audit page; it
starts nothing: the sample is drawn there) and «Ahora no» (closes it for good on
this device, per review, like a guide hint). It is optional and blocks nothing. The page is titled «Revisa una muestra de tu
tabla»; one name everywhere. `sample_size` and the sample the page then shows
are both `sampleSize(candidates.length)`, so the offer's N is the page's N. For
a pasante the page folds «Observaciones sobre tus preguntas (N)» (opens on
click) so the sample comes first; a junior sees them open.
It is not shown to a junior, with an audit already started or finished, or
without finished cells. The mentor's
section is `MentorReviewAudits`, mounted in the mentor panel's «Criterio» tab.

## From correction to rule (layer 3)

A mentor can turn their corrections of a pupil's work into rules proposed for
a playbook. The mechanics (route, limits, origin and attribution) are in
`docs/playbooks.md`, "From a mentor's corrections"; what matters for learning
data is here.

- **Who.** An Editor or Owner of the playbook who is the pupil's *current*
  mentor (`assertCurrentMentor`, the one gate in front of learning data). Not
  an owner or admin by role, not a previous mentor, not a pupil: all get the
  uniform `404`. The stage grants nothing.
- **What is kept.** The corrections (the pupil's text, the mentor's text and
  comment) and the pupil's id live on the playbook import row until the job
  ends, then they are erased; the failure and interruption paths erase them
  too (an interrupted batch is cleared when its attempt is read, or at the
  latest at the next batch). No table of this feature keeps the pupil's text or a column for the
  pupil. The one place that keeps the pupil's id is the insert-only audit
  (below), which stores ids and counts only and no text. What stays is the
  rule, which belongs to the firm, and the mentor's name as its attribution; if the mentor's account
  is erased the attribution on the change goes to null.
- **Copies.** A copy of the playbook carries no attribution and no note from
  a correction: the rule is "suggestion without backing, review".
- **Audit** (insert-only, ids and counts, never text): `training.correction_proposed`
  (organization surface, like the other training audit rows: it keeps
  `org_id`, `target_user_id`, `playbook_id`, `import_id` and the `corrections`
  count, so the pupil is identified by id only) when a batch is sent, and `playbook.corrections_ready` when it
  ends.
- **Interface.** The playbook page has a **Corrections** panel for Editors who
  supervise someone: the pupil, up to ten corrections, the model, and the
  proposed changes with their accept and reject buttons. Strings are in the
  `training.criterion.corrections` namespace of the catalog.

## Own map, calibration and retake (layer 3)

Migration `backend/migrations/20261108_78_litt_training_retakes.sql` (also in
`backend/schema.sql`), module `backend/src/modules/training-criterion/`
(`trainingCriterion.view.ts`, `.retakes.ts`), pure logic in
`backend/src/lib/trainingMap.ts`, `trainingCalibration.ts` and
`trainingRetake.ts`. A pasante
sees where they are strong and weak by topic, how often their own confidence
matched the AI's answer, and can retake a weak topic. All of it is **learning
data** of one person: it is shown only to them and to their **current** mentor,
and goes with the membership.

**Computed on read.** There is no table of topics and no stored score. A
*topic* is a short label the contrast proposed for a turn (up to three per
note, `training_turn_notes.topics`); the map groups them by a normalized key
(no accents, lower case, single spaces). To keep them from scattering
(«prescripción cambiaria» / «prescripción de letras») the contrast is shown,
in a fenced block, the labels the person already uses (up to 30, most used
first, from their own notes in the same organization) and asked to reuse them.

**What counts as an event** (`countedTurns`): a turn whose contrast is `ready`
and has a verdict that counts (`effectiveVerdict`: the mentor's as written; the
contrast's `coincide` with a `wrong` basis counts as `parcial`), whose answer
had **no unverified citation**, that has **no mode** (a hint or a counterpart
round has nothing to compare) and that did **not** follow a hint in the same
work (the next full turn after a hint, and only that one, does not count). An
answered retake is one more event. A «hit» is a `coincide`; `parcial` is not.
What it measures is a coincidence with the AI's own answer, according to the AI
contrast, never that the person was right.

**States** (constants named in `trainingMap.ts`): over the last 4 events of a
topic, **few data** (fewer than 3 events in all), **strong** (≥ 75 % coincided
and the last one did), **weak** (≤ 50 %) or **middle**. A weak topic whose last
event is 14 days old or more (`RETAKE_AFTER_DAYS`) has `retake_due`. Topics come
back most recently worked first, then by name: never ordered by how they went.

**Calibration** (`computeCalibration`): per thermometer level, how many counted
turns the person marked there, how many coincided and how many partly
(«cuando marcas “Seguro”, coincidió 5 de 8 veces»). A level with fewer than 3
marked turns says `enough: false` («aún pocos datos»). Counts of one person;
no percentage, average, ranking or comparison anywhere.

**Reading it.** `GET /training/me/criterion?org_id=` (the person) and
`GET /orgs/:orgId/training/pupils/:userId/criterion` (`assertCurrentMentor`).
Both answer the topics, `calibration`, `hints` (how many hints and the highest
rung, from the notes of mode `hint`) and the retakes. A previous mentor, an
owner, an admin, another member, an outsider and the pupil on the mentor's
route get the same `404` as an unknown id. The mentor reads only the notes of
works in **matters they can open**; the rest are counted
(`notes_without_access`) and never used. A retake is about a topic, with no
matter, so the mentor gets it only when its topic shows in the notes they can
open. A retake is built from specific notes, so the mentor gets its text, topic,
status and verdict **only if every one of its `source_note_ids` is in a matter
they can open today** (the same filter as the notes, `visibleToMentor`). One
whose sources include a note outside that set, a note that no longer exists, or
none recorded is **only counted** (`retakes_without_access`): no label (the
model wrote it from notes the mentor cannot read), status, verdict or date, and
it feeds neither the map nor `open_retake_id`. A topic that also appears in a
reserved matter does not open a retake whose sources are all openable to
anything else, and does not leak one whose sources are not. Only the person's
response carries `generation` (whether they can retake and on which of their
keys).

**The retake.** Nothing is scheduled; it is generated when the person asks, so
no decrypted credential is ever kept for a background job.

1. `POST /training/me/retakes` with `{ org_id, topic_key, credential_ref? }`
   (under `chatLimiter`). The topic must be on the person's map, weak and due
   (`409 training_retake_not_due`); only one retake is `pending` or `open` per
   person and organization (a partial unique index; `409
   training_retake_in_progress`; a `pending` row older than 10 minutes is
   settled first: back to `open` if it had a question, `failed` if not). The
   model makes **one question** from the person's own latest planteamientos on
   the topic and the lines their contrasts marked «No coincide» and «Faltó»,
   fenced with a per-call nonce, with an instruction to generalize (no names,
   amounts, dates or matter data). The answer must be exactly `{"question":…}`.
2. `PUT /training/me/retakes/:id/answer` with `{ answer, credential_ref? }`
   (60 to 4000 characters; under `chatLimiter`). A second call contrasts the
   answer with those same lines and the question, in strict JSON (three lists
   and a verdict from the closed set); the server writes the contrast with the
   three usual headings. The answer, contrast and verdict are written **once**
   (a trigger refuses any later change, `LT002`), `status` becomes `answered`
   and the map gains an event. A PUT that loses the claim to another one
   answers `409 training_retake_not_open`. The contrast reads **exactly the
   notes the question was made from** (`source_note_ids`, stored on the row when
   the question is made): notes written on the topic afterwards are never
   added, since they may sit in matters the mentor cannot open. If some of
   those notes were deleted meanwhile, the contrast uses the ones that remain;
   if none remain it fails closed with `409 training_retake_source_gone`, no
   model is called, and the retake is closed as `failed` so it does not hold the
   person's slot (they can ask for a new one). A retake whose notes the person
   can no longer open is listed on their map without its text or its verdict
   (`text_hidden`), is never the open one (`open_retake_id`), and cannot be
   answered (`409 training_retake_not_open`); asking for a new retake closes it
   as `failed` and goes ahead. If the
   contrast fails the retake stays `open`,
   **the answer is not saved** (`503`) and the person may try again.

**Model route.** The person's own, governed BYOK, the same rule as the full
reading: `pinChatRoute` on their selected model and the key they pick (or the
default) when the question is made, stored on the row (`model_provider`,
`model`, `credential_ref`, three or none), reused to judge the answer unless
they explicitly pick another of their keys. When the stored route no longer
serves them the answer is `409 chat_route_credential_unavailable` with no other
model tried; with no usable key the start answers `400
training_review_key_required` (the same code as reviews and questions; its
text names retakes too) and nothing is written. `llm.egress`
(`surface: training_retake`, `retake_id`, `step`) is recorded before each call
that sends text. Never the mentor's route.

**Legal references.** LiTT has no body of statutes, so the server, not the
model, decides what is verified. A question that names a legal reference (an
article, thesis or registry number, read with `legalReferences`) that none of
the person's texts name is **dropped** and the retake fails. A contrast that
names one keeps its text and the server appends «Sin verificar: … confirma en la
fuente oficial». If the references of a text cannot be read it is treated as
unverified, never as verified. The comparison is in one function
(`namesUnlistedReference`) and is by reference (`legalReferences`).

**Audit** (insert-only, `surface: organization`, `{ org_id, target_user_id,
retake_id }` only): `training.retake_generated` and `training.retake_answered`.
The topic, question, answer, verdict, calibration and hints are never audited.

**Data.** `training_retakes` is a learning table like the rest: `training_*`
with `trainee_user_id`, RLS with no browser grant, a cascade from `org_members`
(it goes with the membership or the account), covered by the generic discovery
in `performance.litt-training-supervision.sql` and by
`performance.litt-training-retakes.sql`. The account export carries the
holder's retakes (`training.retakes`) with their `source_note_ids` (the ids of
the holder's own notes, which the export carries with their ids) and without the credential reference; the
notes it already carries hold the rest of the map's evidence, with no mentor
id.

**Product decisions taken without the plan** (each the simplest that complies):
a weak topic is retaken only once it is due (14 days), as the plan says; the
retake row keeps no practice area (nothing reads it yet: the plan's column can
be added when calibration by practice area needs it); the labels offered to the
contrast are the person's across all their notes in the organization, not per
practice area; a retake that cannot be judged goes back to `open` instead of
being discarded; the states are `pending | open | answered | failed` (the plan's; there is no
`settled`); the codes added are `training_retake_in_progress`,
`training_retake_not_due`, `training_retake_not_open` and
`training_retake_source_gone`.

### On screen: «Mi criterio» and the «Criterio» tab

Components in `frontend/src/app/components/training/map/`, bilingual under
`training.criterion.map` (the learning data itself is never translated).

**«Mi criterio»** (`MyCriterion`, in «Mi formación», one per organization,
before «Lo que mi mentor ve de mí») reads `GET /training/me/criterion`:

- *By topic*: the label, its state in words (never by color: «Coincide
  seguido», «Intermedio», «Por reforzar», «Aún pocos datos»), «coincidió 1 de
  las últimas 4 veces», how many times it was worked and when last, and
  «Listo para retomar» when `retake_due`. Most recent first, never ordered by
  how it went.
- *Tu seguridad*: per thermometer level, «cuando lo marcas, coincidió 5 de 8
  veces», the partial ones, and «aún pocos datos» when the level has not
  reached the minimum. Counts only: no percentage or average.
- *Pistas* and *Retomas*. «Retomar este tema» appears only on a weak topic that
  is due, with no retake already open and a usable key (a «Llave» choice when
  there is more than one, none when there is a single default). The retake
  shows its question; the answer (60 to 4000 characters, sent once) is judged
  by the AI and shown with the three-heading contrast and its verdict. If the
  key the question was made on is gone
  (`chat_route_credential_unavailable`) the answer form offers the person's
  other keys; otherwise the stored route is reused and no key is sent.
- No key: one line says so and nothing is offered.

**The «Criterio» tab** of the mentor panel (`supervision/CriterionTab.tsx`) is
a container of sections. Each section takes `orgId` and `pupilId`, draws its
own heading, skeleton and failure message, and reads only what the pupil's
current mentor may read. To add one, add an import and a render line:

1. `MentorCriterionMap`: the pupil's map, calibration, hints and retakes
   (`GET …/criterion`; read only, with the count of notes and of retakes
   of matters the mentor cannot open, `notes_without_access` and
   `retakes_without_access`; a pupil whose only retakes are of those matters
   reads that count, never «no tiene retomas»).
2. `BackingSection` (accountability, card 8).
3. `MentorReviewAudits` (bulk review designer, card 9).
4. `MentorReadings` (full reading, card 10).
5. `MentorCriteriaContrasts` (criteria contrast, card 13): what the pupil wrote
   about why two analyses diverge and how it compared with the AI's
   explanation (`GET /orgs/:orgId/training/pupils/:userId/criteria-contrasts`,
   see «Criteria contrast»).

The panel now has five tabs: Trabajos, Defensa oral, Pase de urgencia,
Promoción and Criterio.

## Periodic full reading (layer 3)

Migration `backend/migrations/20261108_68_litt_training_criterion_readings.sql`
(also in `backend/schema.sql`), module `backend/src/modules/training-full-reading/`,
pure logic in `backend/src/lib/trainingReading.ts`, screens in
`frontend/src/app/components/training/reading/`. Once a month a **junior** reads
one whole document **without the assistant**, writes what they found, and only
then sees what a model found in the same text and how the two lists compare. It
is evidence for the mentor, never a promotion requirement, and it adds no
score: the comparison is three lists.

**When.** `GET /training/me/readings?org_id=` answers `eligibility`: the person
holds the junior stage in the organization, has no reading open, and 30 days
(`READING_INTERVAL_DAYS`) have passed since their last reading was *sent*. There
are no reminders and no scheduled work: «Mi formación» shows the notice when it
is opened (`ReadingNotice`, only for a person with a junior stage), and
`POST /training/me/readings` starts the reading (409 `training_reading_not_due`
otherwise). A second start returns the reading already open; one reading is
open at a time per person and organization (a partial unique index).

**Which document.** LiTT proposes one at random from the matters where the
person worked in the last 60 days (their turn notes in a chat, a project chat or
a tabular-review chat), that belong to the organization, that they can open
(`openMatters`) and where their effective stage is junior
(`resolveTrainingStage`), among the documents of the project with a stored text
(`document_version_texts`, read with `read_document_text`) of between 200 and
60 000 characters. That is all the stage does: *it chooses what is proposed, it
grants nothing*. The text is read under the person's own access to the
document, whatever their stage. With nothing to propose the start answers
`400 training_reading_no_document`. `POST …/:id/swap` changes the document once
(`409 training_reading_swap_used`), only before sending. The row keeps the
project, document and version identifiers (null if they are deleted), **never
the title**; the page shows the file name from the live version.

**Reading without the assistant.** `/settings/training/reading/[readingId]` is a
page with the document's text (`GET …/:id/document`, never stored on the row)
and a form, and no assistant. It cannot be enforced technically: the page says
that the reading is the person's own statement. `PUT …/:id/findings` records
what they found (20 to 4000 characters) **once**: a trigger refuses any later
change (`LT002`, `409 training_reading_findings_recorded`), so the comparison can
never be matched to a rewritten answer.

**The machine and the comparison.** `POST …/:id/compare` (under `chatLimiter`)
runs only after the findings were sent, on **the person's own pinned route**
(governed BYOK, `training_readings.model_provider/model/credential_ref`, three
columns or none): fixed the first time, reused on a retry unless they pick
another of their keys, and when it no longer serves them the answer is `409
chat_route_credential_unavailable` with no other model tried; with no usable key
the page offers no comparison (`training_review_key_required`). `llm.egress`
(`surface: training_reading`, `reading_id`, `step`) is recorded before each of
the two calls that send text:

1. The model reads the stored text (fenced with a per-call nonce; the system
   prompt says it is content, not instructions) and lists up to 8 findings, each
   with a **literal quote**. Each quote is checked with `locateQuote` (the same
   check citations use) against the text; a finding whose quote is not found is
   **discarded and counted**, and what is stored is the document's own passage,
   never the model's wording. A finding therefore only exists if its quote does.
2. Unless nothing survived, a second call pairs the person's lines (their text
   split by `personItems`) with the machine's findings. The pairing is the only
   thing the model decides, validated (valid indexes, each side used once); the
   three lists «Coincidieron / Solo lo viste tú / Solo lo vio la máquina» are
   computed from it, and the screen marks the pairing «inferido».

States: `assigned` → `submitted` → `comparing` → `compared`, or `failed` (the
call failed or its answer was not the required JSON; nothing else is written
and it can be tried again). One comparison at a time (the claim uses the row's
previous state); a `comparing` row older than 10 minutes reads as `failed`. The
log of a failure carries only the reading's id.

**Who sees it.** The person (their rows only) and their **current** mentor
(`GET /orgs/:orgId/training/pupils/:userId/readings`, `assertCurrentMentor`,
uniform 404 for everybody else: a previous mentor, an owner, an admin, another
member, the pupil on the mentor's route). The findings come from a client
document, so the mentor sees a reading only if they can open its matter; the
others are counted (`readings_without_access`), never shown. The table is a
learning table like the rest: `training_*` with `trainee_user_id`, RLS with no
browser grant, a cascade from `org_members` (it goes with the membership or the
account), covered by the generic discovery in
`performance.litt-training-supervision.sql` and by
`performance.litt-training-readings.sql`. No score, average or ranking is
returned anywhere. The account export carries the holder's readings
(`training.readings`), without the credential reference.

**Audit** (insert-only, `surface: organization`, `{ org_id, target_user_id,
reading_id }` only): `training.reading_assigned` and `training.reading_submitted`.
The findings, the machine's list and the comparison are never audited.

**The mentor's section.** `MentorReadings` (`orgId`, `pupilId`) is a section of
the panel's «Criterio» tab, where it is mounted.

**Product decisions taken without the plan** (the simplest that comply): the
person's findings take at least 20 characters; the compare step is a separate
action after sending (so the person never sees the machine's list in the same
step); a reading that cannot be compared stays `failed` and can be retried
instead of being discarded; `swapped`, `version_id`, `updated_at` and the
`comparing` state were added to the row of the plan.

## One mold of criterion: the firm's criteria (layer 3)

Migration `backend/migrations/20261108_76_litt_firm_criteria.sql` (also in
`backend/schema.sql`), module `backend/src/modules/firm-criteria/`, shared logic
in `backend/src/lib/firmCriteria.ts`, the tool in
`backend/src/modules/chat/engine/tools/firmCriteriaTool.ts`, the turn behavior
in `backend/src/lib/trainingTurn/criteria.ts`, the screen in
`frontend/src/app/components/training/firmCriteria/` (the firm's settings → Formación → «Criterios del
despacho», `/organizations/:id/settings/training`) and the panel in
`packages/ui/src/FirmCriteriaConsultedUI.tsx`. Strings are in the
`training.firmCriteria` namespace of the catalog.

A person of the firm writes a **position** under their name: a `criterio`
(practice area, topic, text) or a `voto_particular`, which also names the
playbook rule it disagrees with. LiTT ships none: it has no corpus of laws,
theses or dissenting opinions, only what the firm writes here or loads as
documents. A criterion is **a position, not law**: nothing in the screen, the
panel or the prompt gives it legal authority, and LiTT stores no legal source
for it.

**It is the firm's content, not learning data.** `firm_criteria` has no pupil
column, does not hang from a membership and is not a `training_*` table, so the
learning rule (`training_can_read_learning`) and the generic discovery never
apply to it. It is closed to the browser roles (RLS on, no policy, no grant;
the backend is `service_role`) and every query is scoped by `org_id`.

| | Who |
|---|---|
| Read | every member of the (team) organization, trainees included |
| Write, change | a member with **no training stage** in the organization, their own criteria only |
| Remove | the author, or an owner or admin |

A person who is not a member, a personal workspace, an id of another
organization and an unknown id all get the same `404`. A trainee gets `403` on a
write. `GET /orgs/:orgId/firm-criteria` also says what the caller may do
(`can_write`, `can_manage`) so the screen offers only that. An organization
holds at most 500 (`409 firm_criteria_limit_reached`). A dissenting opinion's
playbook must be one the author can open, in the same organization, and the rule
must be in it (`400 firm_criteria_rule_not_found`); a deleted playbook leaves the
opinion with its rule id and no link.

**Attribution reuses layer 3's correction attribution** (`docs/playbooks.md`,
«Origin»): the author's profile name, shown with the date, with no new model
for who said what. `author_user_id` is `on delete set null`: when an account is
erased the criterion **stays with the firm** and reads «usuario eliminado»
(the retention rule: work inside a firm stays with it). Leaving the firm does
not remove it either. For the same reason it is not in the member handover
(`ORG_CONTENT_TABLES` is the inventory of what blocks deleting an organization,
and an organization is only ever soft-deleted), and the account export does not
carry it.

**The tool.** `list_firm_criteria` (`practice`, `topic`, both optional) is
advertised **only** in a turn whose training plan names the organization, which
is any turn of a person with a stage (`pasante` or `junior`), on the four
surfaces; never in a subagent's. It reads with the caller's own membership,
calls no model, and returns at most 8 criteria: those of another practice area
are left out, a topic needs a shared word of four letters or more (heading
before text, accents and case ignored), and without a topic the most recently
changed come first. The text goes to the model fenced as untrusted content with
the turn's nonce. When the table cannot be read the model is told only that the
consultation failed.

**The event and the panel.** For each call the **server** emits a
`firm_criteria` event with the criteria exactly as stored, with author and date
(`FirmCriteriaEvent`, persisted with the message). The web shows it under the
answer as «Criterios consultados», a disclosure with each criterion's topic,
kind, practice area, text, author and date, and an honest line when the firm had
written nothing or the consultation failed. So «según Fulano» never depends on
what the model writes. Word receives the same event and shows the same
panel under the answer (`FirmCriteriaPanel` in the task pane, the shared
component of `packages/ui`, the same catalog).

**The system instruction.** The training plan (`trainingPlan.systemAddendum`,
added by the behavior in `lib/trainingTurn/criteria.ts`) tells the model, for
everyone with a stage: present every reasonable position and never declare one
the only one; separate what is documented (the matter's documents and the
criteria the tool returned) from what it knows by memory, marking the latter
«sin verificar»; attribute each criterion to its author as the tool returns it;
and never invent a criterion, a dissenting opinion, an author or a date. It can
only narrow the turn: the text asks for more care and the tool only reads. A
person with no stage gets neither.

**Audit** (insert-only, `surface: organization`, `{ org_id, criterion_id, kind }`
only): `firm_criteria.created`, `firm_criteria.updated` and
`firm_criteria.deleted`. The topic and the text are never audited. The
consultation costs no model call, so it adds no `llm.egress`; BYOK governance is
unchanged because the tool runs inside the conversation's own turn.

**Product decisions taken without the plan** (the simplest that comply; open
question 5): anyone in the firm with no training stage writes and edits their
own criteria, with their name; everyone in the firm reads them; the author or an
owner or admin removes one; only the author edits. Removal asks for a second
confirmation instead of opening a modal.

## Criteria contrast (layer 3, junior)

The same assignment goes to **two subagents**, the junior reads the two
analyses side by side, writes **why they think the analyses diverge before
seeing the AI's explanation**, and the AI's explanation is compared with theirs.
It trains judgment between two readings; nothing is scored and nobody is
compared with anybody.

**Two modes of the turn** (`lib/trainingTurn/criteriaContrast.ts`, registered with the
other modes in `modes.ts`), both ordinary chat turns on the chat and the project
chat, with the conversation's pinned route and its `llm.egress`:

| `training_mode` | What it does |
|---|---|
| `criteria_contrast` | The system text obliges the answer to start **exactly two** subagents with the same assignment and return both analyses as «Análisis 1» and «Análisis 2», **without comparing them**. The first call also carries `criteria_routes` (two route names) when the person has two or more routes. |
| `criteria_explain` | Carries `criteria_explanation` (60 to 4000 characters, the person's own words) in the same conversation. The answer is the AI's explanation (the two analyses come from the row, fenced as content to evaluate; no subagents); afterwards a separate call compares the two explanations. |

**Only a junior, only where subagents run.** The modes need stage `junior` in an
organization, no urgency pass, a chat the server keeps, a surface with
subagents (chat and project chat; not tabular review or Word) and
`LITT_CHAT_SUBAGENTS=enabled`. Anything else is `400 training_mode_not_allowed`
with its reason, and nothing replaces the missing subagents. Only one contrast
waits for its explanation in a conversation. They only restrict, like every
mode: no document writing, no `ask_inputs`, no methodology calculator, and the
accountability call (Accountability mode) is not made for these two turns.

**Which routes.** The server decides, never the model.

- With **two or more usable routes** in Settings > Subagents, the person picks
  two (`criteria_routes`, distinct). The `delegate` tool offers only those two,
  each analysis runs on its own, and whatever route the model names is ignored.
- With **exactly one** usable route, both analyses run on that same route, one
  with a literal and one with a systematic **approach**. The conversation's model
  is never used when the person has a route: the subagents of the chat only run
  on the named routes the person configured, or on the conversation's model
  when there are none.
- With **none configured**, the same two approaches run on the conversation's
  model (never a route's). Routes configured but none usable (for example the
  only one left the catalog) fail closed with a message: nothing replaces them.
  The approaches are the server's instructions (`delegateTools.ts`) and carry
  no legal content. The page says which case applies before the person starts.
- A route that **cannot run** (no key, a model the organization does not allow,
  a model that left the catalog) fails visibly, as every subagent route does,
  and is **not replaced**: the contrast is recorded as `failed` and the page says
  which analysis did not run.
- **Routes that cannot be read** are not «no routes». A failed read of
  `user_profiles.subagent_routes` makes the user's settings carry
  `subagent_routes: null` (a missing column in a database not yet migrated
  still reads as none). The contrast is then refused before anything is written
  (`400 training_mode_not_allowed`, «No pude leer tus rutas de subagentes…»),
  and in any other chat turn every `delegate` call is refused with a clear
  message instead of running a subagent on the conversation's model; a chat
  that starts no subagents is unaffected. Both chat and project chat do this
  (`subagentRoutePlan` returns a plan marked `unreadable`).
- The engine enforces the rest (`runCriteriaDelegateCall`): a third subagent or a
  continuation is refused, and what each one ran on is recorded. Without the
  subagents, or with the assignment not decided, the turn fails closed before
  any model call.

**Egress of the comparison.** The comparison of the two explanations is a second
model call on the conversation's own route. It writes its own `llm.egress` with
`surface: training_contrast` (not `training_backing`) before the call, and makes
no call if that record cannot be written. The label is free text in
`audit_events.surface`: no enum, list or database check, so it needs no migration.

**Data.** `training_criteria_contrasts` (migration
`20261108_82_litt_training_criterion_contrasts.sql`), one row per contrast:
`routes` (name, approach, provider, model and status of each analysis:
identifiers only, never a credential), `briefs` (the two analyses),
`status` (`awaiting_person` | `explained` | `failed`), `person_explanation` and
`comparison` (the same three sections as every contrast: «Coincide», «No coincide»,
«Faltó»). It is learning data: the person and their **current** mentor read it
(`training_can_read_learning`); owners and admins do not; it goes with the
membership (`org_members` cascade) and with its chat; the ARCO export carries
the holder's rows (`training.criteria_contrasts`) with no mentor id. The mentor
sees the routes, the person's explanation and the comparison, for works in
matters they can open (the others are counted); the two analyses stay in the
person's chat. `training.criteria_contrast_started` is audited with
`{ org_id, target_user_id }` and the chat id: no text.

| Endpoint | Who |
|---|---|
| `GET /training/me/criteria-contrasts[?chat_id=&org_id=]` | the person, with the analyses |
| `GET /orgs/:orgId/training/pupils/:userId/criteria-contrasts` | the current mentor |

`GET /training/stage` offers `criteria_contrast` to a junior where it is open,
and `criteria_explain` (instead) while a contrast waits for the explanation of
that `chat_id`.

**Screen.** Settings → My training → Criteria contrast
(`/settings/training/contrast`): the assignment and the two routes (or the note
about the two approaches), then each contrast with its two analyses in two
columns (stacked on a phone), the explanation field first, then the comparison
and a link to the AI's explanation in the conversation. Text and labels in
en-US and es-MX (`training.criterion.contrast`); the analyses and the
explanations are never translated. The mentor's section is
`MentorCriteriaContrasts`.

## The Word add-in

The Word task pane is a fourth surface of the same turn
(`POST /word-chat`, one wiring in `lib/trainingTurn`) and shows the shared
components of `packages/ui` with the web app's catalog (`useTrainingText`,
`training.criterion.*`; the pane speaks es-MX and en-US from one catalog). What
it shows, and what it does not:

| Surface | In Word | Notes |
|---|---|---|
| «Tu postura» card (starters, position, bar) | yes, holding the send (no «Mientras LiTT trabaja»: client tools and local chats cannot hold an answer) | for a pasante with an approach owed; the Word stage is the most junior one with practice «all» (see «Concepts»); the urgency pass is never honored there |
| Hints and the counterparty's lawyer | yes, for a chat saved in the cloud, **including the first question** (the server starts the chat the hint is counted on: `surface: "word"`, `document_id`) | a chat with `storage: "local"` has no notes the server can count: no mode and no hint is offered and the stage is read with `storage=local` and no `chat_id` |
| Result under the answer (one folded line; mark, verdict, basis, hint rung inside) | yes, for a cloud chat | read from `/training-notes/chats/:chatId`; a local chat keeps none; the same `TrainingResultStripUI` as the web |
| «Criterios consultados» | yes | the same panel and the server's `firm_criteria` event; a local chat keeps the event on the device with the message |
| Accountability panel | yes, for a junior's cloud chat | `useWordTrainingBacking`; a local chat keeps no transcript, so no check |
| Authorship of the work | no | the web viewer and document panel only |
| Map, retakes, full reading, bulk review audit, firm criteria screen, criteria contrast, mentor panel | no | web only; the criteria contrast needs subagents, which Word has not |

`storage: "local"` means the server keeps no transcript and no note: the
approach and the mark are still required for the turn, nothing of it is
stored, and nothing is offered that needs the server to remember a previous
turn.

## Language and privacy

Every text of the training screens is in the catalog (`packages/i18n`, namespace
`training`, en-US and es-MX, same keys in both) and follows
[`i18n.md`](i18n.md) and the glossary: address the person as «tú», and write a
count as an ICU plural when its noun changes with it (`{count, plural, one {# vez} other {# veces}}`),
never «{n} veces». The learning data itself (an approach, a contrast, an AI
line, a question, an explanation) is shown as written and never translated.
Nothing of it is audited beyond ids and counts, and none of it is returned
with a score, an average or a ranking.

A pupil who creates a project of the firm does not carry it: their mentor does (`user_id`), and the pupil keeps editor access (migration `20261209_06`, same organization lock as `setStage`). Nobody in training carries an asunto by any path.

A person in training is never a mentor, and a mentor is never put in training (migration `20261209_05`, same organization lock): a pupil's new project is carried by their mentor, who is therefore never in training.
