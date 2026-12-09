# Law alerts («Cambios de ley»)

**Status:** Integrated. The connection (N1), the client's giro and materias (N2), the daily sweep with its
storage and classification (N3), the screen with its routes (N4) and the per-iguala counts (N5) are built. The
feature is off by default and no real call to ContextLex MX or Jev has been made.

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
- **Taking the iguala mark off a matter** turns its radar off in the same step (audited, `reason: retainer_unmarked`).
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
5. **Jev** classifies each new (notice × iguala) pair, see below. A sweep sends at most 300 pairs to Jev **in all, for the whole firm**, not per titular; the
   rest are stored unclassified.
6. The sweep is recorded (`law_alert_sweeps`, insert-only): since when it asked, pages, notices, igualas
   served, ok or the failure code. An error nobody expected still leaves a failed row (`internal`), and the job
   runs again. The latest row is what the status reads.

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

## The screen and its routes (N4)

**Where it shows.** Inside the iguala's Radar page, as its own block «Cambios de ley» (anchor
`#cambios-de-ley`), and in «Hoy» of the firm's home, in the same list as the pending deadlines.

**Routes** (`lawAlerts.routes.ts`; `requireAuth`; team members of the iguala only, 404 outside; no MFA step-up
because nothing here changes who can reach a matter):

| Route | What |
|---|---|
| `GET /projects/:projectId/matters/:matterId/law-alerts` | status, titular, the query the last review sent, the alerts, the filtered list, who may act |
| `POST .../law-alerts/enable`, `POST .../law-alerts/disable` | the switch (Responsable, or owner/admin on the team; never a person in training) |
| `POST .../law-alerts/alerts/:alertId/accept` | «Revisar» |
| `POST .../law-alerts/alerts/:alertId/dismiss` | body `{ reason }`, 1 to 500 characters |
| `GET /orgs/:orgId/law-alerts/today` | pending `probablemente` and `tal_vez` alerts of the igualas where the caller is an active member |

**What it shows.** The status `lawAlertStatusFor` returns, in words:

- `off`: the radar is off; for who may turn it on, one line says it will be checked with their own ContextLex MX
  account every morning and notices arrive from today. Without a ContextLex MX connection (or with the firm's
  switch off, or no giro and materias) the screen says so and links to the place, before the button.
- `needs_profile`: links to «Giro y materias» of the client profile.
- `paused`: «Pausado: sin cuenta que lo revise», and who can fix it.
- `unreviewed`: «Sin revisar desde {fecha}» with the «no verificado: falla de ContextLex MX» label, the cause and
  who fixes it. It never says there are no changes.
- `waiting`: «La primera revisión será mañana a las 8:00»; nothing else is claimed. It is also the state of an
  iguala turned on after the latest review finished: that review did not cover it.
- `ok`: the last review's day. Only here, with nothing pending, does it say there is nothing to review.

The query is shown as sent («Buscó: avisos del DOF desde … · consultado el …»). The list shows pending
`probablemente` and `tal_vez` first, then `unclassified`, each with title, publication date, the official link
only when the notice is official (otherwise «enlace no oficial»), the materia, Jev's mark and the fixed line
«Un aviso no es el texto reformado ni prueba vigencia.». The alerts Jev classed `no`, and those outside the
client's materias, are in a folded list «Descartados por el filtro (N)»; they can only be reviewed, so an
omission can be caught. A person who cannot decide (a viewer, a person in training) reads the same screen with a
gray read-only line. A decision that lost a race (`law_alert_not_pending`) refreshes the list with a neutral
line, not an error.

**Counts (N5).** The `GET` payload has a `stats` object, with the same access as the rest of that route:
`{ accepted, dismissed, pending, filtered_out, unclassified }`, over **all** the iguala's alerts (not only the
500 listed). The lists use the same partition (status first, then the filter): «Ya decididos» holds every reviewed or dismissed alert, even one the filter had set aside, and the folded «Descartados por el filtro» holds only what is still undecided, so its size is `filtered_out`. Each alert is in exactly one bucket: `accepted` and `dismissed` whatever Jev or the filter said;
otherwise `filtered_out` (classed `no` or outside the client's materias), `unclassified` (Jev gave no valid
answer) or `pending`. Under the status the screen shows one plain line, «De {n} avisos: {a} revisados, {d}
descartados, {p} pendientes» (pending there includes the unclassified), plus «{f} dejados fuera por el filtro»
when there are any. It is information for the lawyer to judge whether the radar is worth keeping for this client.
**Nothing is turned off by it**, however low the rate: only a person switches the radar.

## In short, for the lawyer

**What it does.** Every morning it looks for Diario Oficial notices published since the day you turned it on and
tells you, per iguala, which may touch that client, with Jev's closed answer (`probablemente`, `tal_vez`, `no`)
and the official link. What Jev set aside stays in a folded list. You accept («Revisar») or dismiss, with a
reason; the counts line shows how it has done for that client.

**What it never does.**

- It sends **nothing to the client** or to anyone: no email, no WhatsApp, nothing in the client's portal, and
  accepting an alert creates no request.
- It makes **no legal judgment**: Jev answers only «does this notice probably touch a client in this giro and
  these materias?», and a wrong answer is possible in both directions.
- A notice is **not proof of validity** or that a law is in force, and it is not the reformed text.
- It does not turn itself off, or on, by its results.
- It never says «no changes» when a review failed or has not run.

**Who can turn it on.** The Responsable of the iguala, or a firm owner or admin on its team; never a person in
training. The firm's legal-sources switch must be on and the client's giro and materias filled in.

**Whose ContextLex MX account.** The person who turned it on (the *titular*): their own account, which the firm
or the person contracts separately ([connectors](connectors.md)). LiTT never uses a colleague's.

**What Jev receives.** Per notice and iguala: the notice's title and date, the law's name and materia, and from
the client only the giro and the ticked materias. Never the client's name, documents, facts or matter. See
«What goes to Jev» above.

## Limits

- The shape of `list_coverage`'s answer (the `materia` field) and the real volume of notices have not been
  checked against the live service; the materia reader is deliberately lenient and falls back to no tag.
- Jev's accuracy at this question has not been measured.
- The start of a day is Mexico City's; the 08:00 hour has no daylight saving (Mexico abolished it in 2022).
