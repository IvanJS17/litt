# Retainer panel

**Status:** In production since 2026-12-04 (Donna, layer 4, slice 2). No flag: it only reads.

The panel is the firm's own reading of one retainer matter: how many requests it
brings by quarter, of what type and complexity, and how fast they close. It is
an input for deciding what the retainer is worth (the firm prices its retainers
by the value they give). It is **not part of the [retainer report](retainer-report.md)**
the client receives, it is not downloadable, and it is not a performance review
of anyone: the page says so on screen, in plain text, not in a tooltip (*"These
are the retainer's figures, not a performance review of anyone."*).

Everything is computed from the matter's own requests on every read (the same
dates and the same median as the firm's request counts: calendar days from
received to closed, the middle value, one decimal). Nothing is stored, exported
or sent, and no model is involved.

## What it shows

| Block | Content |
|---|---|
| Last four quarters | Received, closed, open on the last day, median and mean calendar days to close, for the four calendar quarters ending at the quarter shown. A quarter before the retainer's first recorded request says **no data**, never zero |
| What changed | Fixed sentences with the two numbers that support them (*"Requests received fell from 14 to 6 compared with the previous quarter"*): total received, median days, and requests of one type or one complexity. A sentence appears only for a change of at least 40 % (`OBSERVATION_MIN_CHANGE`), only between full quarters that each hold at least 5 requests (`MIN_REQUESTS_FOR_COMPARISON`), and for a type or complexity only if the previous quarter held at least 5. Never about a level or a person |
| Quarter shown | Counts by type and by complexity, negotiation rounds of the closed requests (total and by type), routine types that repeat at least 5 times (candidates for self-service), and counts by level |
| What is watched | Number of confirmed facts of the client profile and of deadlines with a confirmed date in the next 90 days |

The quarter shown is the last full one by default; `?quarter=current` (in
progress, up to today, never compared) or `?quarter=2026-Q2` choose another; a
future quarter is a 400 `invalid_report`.

**Fewer than 5 requests** in the quarter shown: the numbers are shown, nothing
is compared and no level is shown.

## Levels, persons and effort

The level of whoever handled a request appears only as a **bare count of the
quarter shown** (apprentice, junior, senior, partner, unassigned). It is never
placed next to days to close, rounds or any other measure of speed or effort,
never compared with another quarter, never in the series, never in an
observation, and there is no name, no per-request row and no way to navigate from
a number to a person. A firm administrator who is not on the matter sees none of
this: they keep reading the firm's counts (`GET /orgs/:orgId/requests/counts`),
which give `by_matter` and `by_level` separately and never cross them.

## API

`GET /projects/:projectId/matters/:matterId/report/panel[?quarter=]` (`RetainerPanel`,
`@mike/contracts`), `Cache-Control: no-store`.

Access is the report's: only an owner or editor of the private retainer matter
who is not in training. A person who is not an active member (an organization
owner or admin without membership included, or somebody from another firm) gets
404; a viewer or technical operator gets 403 `matter_write_required`; a person
in training gets 403 `report_trainee` before anything is read; a matter that is
not a private retainer answers 404. Membership is checked on every read, with no
cache: whoever leaves the matter stops seeing the panel on their next request.

## UI

A **Panel** page next to Report (`/projects/:id/matters/:matterId/panel`) with a
quarter selector. Texts live in `packages/i18n` (`retainerPanel.*`, es-MX and
en-US). Next to the title there is a «¿Qué es esto?» that opens the guide
`donna_retainer_report`.

## My retainers

`GET /orgs/:orgId/my-retainers` (`MyRetainers`, `@mike/contracts`),
`Cache-Control: no-store`, drawn on the home of a firm's workspace under "Today"
(**My retainers**). One row per private retainer of that firm where the caller is
the **matter owner or an editor**: the last full quarter's received count and
median days to close, the panel's own observations (the same sentences, the same
40 % rule and the same minimum of requests) and the deadlines in the next 90 days,
linking to the panel. The retainers are found from the caller's own active
memberships and each one is read through the panel's gate, so:

- a firm owner or admin who is not on a matter gets an empty list, never a way in;
- a person in training gets 403 `report_trainee` (the home shows nothing);
- a viewer or technical operator gets an empty list; a person outside the firm, 404;
- there is no cross of retainer with level or person: a row holds counts of the
  retainer only, no title, no name of anyone and no level.

It lists at most 50 retainers (`truncated` says when more exist). Nothing is
stored, and reading one's own matters writes nothing.

## Four quarters for owners and admins

In **Settings > Firm > General**, under the firm's counts, a firm owner or admin
can ask for the last four full quarters. It makes four calls to the existing
`GET /orgs/:orgId/requests/counts?period=quarter&date=` (one per quarter, on
request, not on opening the page), so every quarter read is recorded in the
audit log **before** the numbers are handed over, exactly like any read of the
counts, and a member who is not an owner or admin gets 403 `org_admin_required`.
The chart shows only the requests received by each "Retainer N" per quarter: no
matter name, title, person, level, rounds or days, and no way to open a matter.

## Not in this slice

The cap of requests included in the retainer (used/included) comes in a later
slice.
