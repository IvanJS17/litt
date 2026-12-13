# Retainer report

**Status:** Shipped in production by deploy `20261117d` (PR #230); no flag.

The retainer report ("reporte de la iguala") is the document a lawyer sends to
the client of a retainer matter: what was handled in the last 30, 60 or 90
days, which facts of the [client profile](client-profile.md) were confirmed,
and which [radar](deadline-radar.md) dates fall in the next 30, 60 or 90 days.
**LiTT sends nothing.** The lawyer downloads a Word file, sends it by their own
means and then records, by hand, that it was sent. The client has no account.

It lives in the same matter and follows the same access rules as the
[requests](matter-requests.md), the profile and the radar. No model is
involved: every number and date is computed by code.

## What it says

The period is the last N calendar days **ending today** in America/Mexico_City,
both ends included (90 days: today and the 89 before it); the look-ahead is the
N days after today. N is 30, 60 or 90 (default 90).

| Section | Content |
|---|---|
| Requests handled | Requests received in the period, closed in it, or still open at its end; counted by type and state. |
| Closed in the period | One row per closed request: type, received and closed dates and **calendar days** to resolution, with the mean of days. |
| Open requests | Received on or before today and not closed: state and days open so far. |
| Client profile | Number of confirmed, not stale facts today, and the facts confirmed in the period. |
| Upcoming deadlines | Radar items with a date from today to N days ahead that are open or acknowledged. Items without a date, dismissed, done or overdue are left out. |

**Only confirmed data.** A pending, rejected or stale fact yields nothing, in
the profile numbers or in the radar (the radar derives items only from
confirmed, not stale facts). The report carries two fixed texts, in the report's
language, under the title and again at the end:

1. The planning-aid text (*"Ayuda de planeación. La fecha no es un término legal
   y LiTT no calcula términos procesales."*).
2. Right after it, the scope note (*"Solo incluye los datos que el despacho
   confirmó en los documentos revisados; puede haber vencimientos que no
   aparezcan."*), because an unconfirmed fact never appears.

**The client assistant's answers are not requests.** The report and the retainer's cap count requests only. What Donna answers in the client's WhatsApp group
is not one (owner decision O24): it has its own monthly cap per matter ([`client-library.md`](client-library.md), «The assistant's monthly cap of answers»), and
nothing in `retainer-report/` reads the assistant's records (`retainerReport.noAssistantAnswers.test.ts`; `retainerReport.routes.test.ts` gives the same matter a month of
answers and gets the same report). A question Donna hands to the lawyer **is** a request and counts as before.

**Results, never effort.** The retainer is priced on the value it gives, so
the client's document shows what was resolved and how fast, never the effort
behind it: no level of who handled a request, no complexity, no negotiation
rounds, no hours, no person (the effort figures stay inside the firm, for
pricing: the partner's panel). Tests scan the JSON and the Word text of every
period for them. The report counts requests and calendar days. No field, column or label of the report, the table or
the Word file names hours, time worked, rates or estimates; the tests scan the
JSON keys and the document text for them.

## Quarterly report

Besides the last 30, 60 or 90 days, the report can cover a **calendar quarter**:
`quarter` (the last full one) or `current-quarter` (the one in progress, up to
today). It is the same document and the same code, with these differences:

- It is titled "Quarterly report", names the quarter (`T3 2026` / `Q3 2026`)
  and adds a comparison with the quarter before it, as plain numbers: requests
  received, closed and still open on the last day of each quarter, the median
  and mean of calendar days to close, and counts by type. A past quarter says what was open on its last day, not today: its open requests carry the state `open_at_end` ("Open at the end of the period") and the days to the last day, and *by state* counts what was closed or cancelled by then plus `open_at_end`, so it matches the figures. The Word and the preview show that table too. The state history is not read: before the last day a request is just open. The MCP tool `get_retainer_report` covers the rolling 30/60/90 days only; the quarter is on the web.
  The look-ahead is the next 90 days from today.
- Sections: *What we handled*, *How we responded*, *What we watch*, *What is
  ahead and what we propose*. No amounts of money, no savings, no hours, no
  narrative written by a model: fixed sentences and the partner's own.
- **The comparison is only with the same matter**, never with other retainers,
  an average of the firm or an outside reference. It is made only when both
  quarters hold at least `MIN_REQUESTS_FOR_COMPARISON` (5) requests; otherwise
  only this quarter's numbers are shown, with a fixed sentence.
- **No data is not zero.** A quarter that ended before the retainer's first
  recorded request (the earliest of the requests' received or creation day)
  says "no data" and is not compared against.
- **The partner's own sentence** is typed before downloading and sent in the
  body of `POST /:period/docx`, never in a URL. It goes into the Word file
  (escaped like any text a person wrote) and nowhere else: it is not stored,
  logged, audited, copied into the note of "mark as sent" or sent to a model.
- **A person in training** (the training module's one definition) does not
  generate or download the report, quarterly or rolling, nor mark it as sent:
  403 `report_trainee`, before anything is computed. They read the sent history
  (`in_training: true`, `can_write: false`), and the page says why there is no
  report.

## API

All under `/projects/:projectId/matters/:matterId/report`, optional
`?locale=es-MX|en-US` (default `es-MX`; the Word file is written in that language).

| Route | Who | Answer |
|---|---|---|
| `GET /:period` (`30d`, `60d`, `90d`, `quarter`, `current-quarter`) | owner, editor | the report as JSON (`RetainerReport`, `@mike/contracts`) |
| `GET /:period/docx` | owner, editor | the report as a Word file (attachment `reporte-iguala-YYYY-MM-DD.docx`), written by `lib/markdownDocx` |
| `POST /:period/docx` body `{ sentence? }` | owner, editor | the same file with the partner's sentence (at most 500 characters; not stored) |
| `POST /:period/sent` body `{ note? }` | owner, editor | 201 with the record of `matter_report_sent_events` |
| `GET /sent` | any active member | who marked a report as sent, when and for which period, newest first |

Access is the matter's: a person who is not an active member of the matter (an
organization owner or admin without membership included) gets 404; a viewer or
technical operator gets 403 `matter_write_required` on the report and may read
the history. A matter that is not a private retainer answers 404 (report) or
an empty history (`retainer: false`), and 409 `matter_not_retainer` on `POST`.
Generating the report or the file writes nothing.

## Storage

`matter_report_sent_events` (`20261117_40_litt_matter_report_sent.sql`; the
period kind, `days` or `quarter`, comes from `20261204_06_litt_report_sent_quarter.sql`): one
insert-only row per mark (matter, period start and end, period length, kind, optional
note of at most 500 characters, actor, time). The period is recomputed by the
server from today, never taken from the client. A trigger refuses `UPDATE` and
`DELETE` and any matter that is not a private retainer; RLS shows the rows to
the matter's active roster; only the backend (service role) inserts. The actor
column has no foreign key to `auth.users`, so erasing an account is never blocked
by it. The report itself is never stored: it is computed on every read.

The account export carries the marks the holder made, in matters they can still
open (`matter_report_sent_events`), like the radar actions.

## UI

A **Reporte** page next to Requests, Client profile and Radar
(`/projects/:id/matters/:matterId/report`, also in the project's actions menu):
period selector (30, 60, 90 days, last full quarter, current quarter), a field for the partner's own sentence, the preview, **Download Word**, **Mark as
sent** (with an optional note) and the history of reports sent. Members who
cannot write see only the history. Texts live in `packages/i18n`
(`retainerReport.*`, es-MX and en-US).
