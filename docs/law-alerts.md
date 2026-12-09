# Law alerts («Cambios de ley»)

**Status:** In progress. The connection (N1), the client's giro and materias (N2) and the daily sweep with
its storage and classification (N3) are built. The screen (N4) is not: nothing here is visible to a person
yet, the feature is off by default, and no real call to ContextLex MX or Jev has been made.

A retainer client's lawyer wants to know when the Diario Oficial publishes a change that may touch the client.
«Cambios de ley» reads the notices ContextLex MX has already detected, keeps them for the firm, and, for each
iguala that has the radar on, makes one **alert** per notice with a closed, visible answer to «does it affect
this client?». It informs the lawyer. It **sends nothing to anyone**: no email, no WhatsApp, nothing to the
client's portal, and accepting an alert creates no request.

It is not the [deadline radar](deadline-radar.md), whose items are computed from the profile's facts on every
read. Law alerts come from an outside query, so they are stored.

## Who it runs as

Each iguala is reviewed **only with the ContextLex MX connection of the person who turned its radar on**, its
*titular*. Each person authorizes with their own account and each firm pays its own
([connectors](connectors.md)); LiTT keeps no key and never borrows a colleague's connection, even when someone
else on the team has one.

- **Who may turn it on or off:** the Responsable of the iguala, or a firm owner or admin who is on the iguala's
  team; never a person in training. The firm's legal-sources switch must be on, and the client's giro and
  materias ([client profile](client-profile.md)) must be filled in. Each on and off is audited (ids and
  dates only).
- **Turning it on** records the titular and the moment, and starts from **that day**: nothing before it is
  fetched back. If another person turns it on while it is on, they become the titular and the start day stays.
- **A titular who left the firm or is now in training** is not asked at all. Their igualas show «pausado: sin
  cuenta que lo revise» until another person turns the radar on.
- **A fetch that fails** (no connection, revoked, quota exhausted, service down, an answer that does not read)
  is recorded, stores nothing, and shows «Sin revisar desde {date}» with the «no verificado: falla de
  ContextLex MX» label, only on that titular's igualas. It is never shown as «no changes».

## The daily sweep

A timer in the worker's jobs role asks every 15 minutes; from 08:00 America/Mexico_City, each firm with a radar
on and no sweep recorded today gets one `db_jobs` job (`law_alerts.sweep`, `dedupeKey` = firm + day, two
attempts). The job is idempotent.

For each titular of the firm:

1. **One fetch** of `list_dof_notices` with that titular's connection, shared by all their igualas: since the
   day before their last good sweep (a day's overlap catches late notices), or the earliest start day of their
   igualas when there is none; pages of 100, at most 20 pages. A longer list is a failure
   (`too_many_notices`), never a silent cut.
2. The notices are stored once per firm (`law_alert_notices`, unique firm + event key): title (up to 500
   characters), dates, the law it names, the official link (a notice is «official» only with an `https` link).
   **No law text.**
3. The **materia** of the notice's law is read from `list_coverage` with the same connection, once per law per
   titular per sweep. No law, no answer or a value outside the eleven materias is no tag.
4. For each of the titular's igualas whose start day is on or before the notice's publication day, one alert
   (`law_alerts`, unique notice + iguala). A notice outside the client's materias is **marked**
   (`outside_materias`) and **kept**; nothing is dropped.
5. **Jev** classifies each new (notice × iguala) pair, see below. A sweep sends at most 300 pairs to Jev; the
   rest are stored unclassified.
6. The sweep is recorded (`law_alert_sweeps`, insert-only): since when it asked, pages, notices, igualas
   served, ok or the failure code. The latest row is what the status reads.

A repeated sweep creates no second alert and asks Jev nothing new. An iguala with the radar on and no giro or
materias does not run.

## What goes to Jev

One closed question per (notice × iguala), with three answers: `probablemente`, `tal_vez`, `no`. Jev is the
platform's classifier (the same key and pinned model as the request triage); no model or key of the firm is
used and nothing generative is asked.

Sent: the notice's **title and publication date**, the **name of the law** if it resolved, that law's
**materia**, and from the client **only the giro** (one line, 120 characters at most) and the **materias** the
lawyer ticked. Not sent: the client's name, documents, facts or the matter.

The title, the law's name and the giro are text from outside: each goes in a fenced block with a nonce drawn
for the call, and the question tells Jev to ignore any order inside a block. An egress record (`llm.egress`,
no content) is written before anything leaves; if it cannot be written, nothing is sent.

An answer outside the three, no key, or Jev failing in any way is `unclassified`: stored and visible, never
guessed. Classifications are written once and never changed.

## What is stored

| Table | What | Access |
|---|---|---|
| `matter_law_alert_settings` | per iguala: on or off, titular, when, start day | read by the iguala's team; written by the backend |
| `law_alert_runs` | each query to ContextLex MX (N1), insert-only | backend only |
| `law_alert_sweeps` | each titular's sweep, insert-only | backend only |
| `law_alert_notices` | the firm's notices, insert-only | backend only |
| `law_alerts` | notice × iguala: materia, outside-materias mark, Jev's answer, decision | read by the iguala's team; written by the backend |

A decision only moves forward, once: `pending` to `accepted`, or to `dismissed` with a reason of 1 to 500
characters (the database refuses anything else). The Responsable, an editor or an owner/admin on the team may
decide; a person in training or a viewer may not. Each decision is audited with ids, not content. Alerts are
never deleted. Nothing here has a foreign key to an account or a firm, so erasing either is never blocked.

## What the screen (N4) will read

`lawAlertStatusFor(matterId)` returns `off`, `needs_profile`, `paused`, `unreviewed` (with the last good day,
the failure code and its label kind), `waiting` (on, nothing has run yet: no claim) or `ok`. The list shows
`probablemente` and `tal_vez` first; the alerts Jev classed `no`, and those outside the client's materias, are
kept in a folded list so a lawyer can catch an omission. Every alert carries the fixed line «Un aviso no es el
texto reformado ni prueba vigencia».

## Limits

- The shape of `list_coverage`'s answer (the `materia` field) and the real volume of notices have not been
  checked against the live service; the materia reader is deliberately lenient and falls back to no tag.
- Jev's accuracy at this question has not been measured.
- The start of a day is Mexico City's; the 08:00 hour has no daylight saving (Mexico abolished it in 2022).
