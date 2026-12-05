# Retainer panel

**Status:** In production since 2026-12-04 (Donna, layer 4, slice 2). No flag. The reading is computed on each request; the per-retainer cap (slice 4) is new and is the one thing stored (see below).

The panel is the firm's own reading of one retainer matter: how many requests it
brings by quarter, of what type and complexity, and how fast they close. It is
an input for deciding what the retainer is worth (the firm prices its retainers
by the value they give). It is **not part of the [retainer report](retainer-report.md)**
the client receives, it is not downloadable, and it is not a performance review
of anyone: the page says so on screen, in plain text, not in a tooltip (*"These
are the retainer's figures, not a performance review of anyone."*).

Everything is computed from the matter's own requests on every read (the same
dates and the same median as the firm's request counts: calendar days from
received to closed, the middle value, one decimal). The figures are not stored, exported
or sent, and no model is involved. The one exception is the optional cap of the
retainer (its record is described under *Cap of included requests*): it is stored, and it is never
part of the client's report.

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

## Cap of included requests

A retainer may carry an optional **cap of requests per quarter** (a whole number
from 1 to 500). The panel shows it under "Included requests" as *used of
included* for the quarter shown (`used_requests` is the quarter's received
count, or no data before the retainer's first request); without a cap it says
so and compares the retainer only with its own history.

- `PUT /projects/:projectId/matters/:matterId/report/cap` with
  `{ "included_requests": 40 }`, or `null` to clear it. Only the **matter owner**
  (an editor gets 403 `matter_owner_required`, a viewer 403
  `matter_write_required`, a person in training 403 `report_trainee`, a firm
  admin who is not on the matter 404). Anything but a whole number from 1 to 500
  or `null` is 400 `invalid_report`. Sending the value already in force changes
  and records nothing (`changed: false`).
- The panel (`cap` in `RetainerPanel`) carries it to owners and editors only;
  `can_set` is true for the owner. A viewer never reads it, and the firm's
  admins do not either (row-level security allows owner and editors only).
- **Never in the client's report**: neither the JSON, the Word file nor the sent
  history carries it (tests cover both languages and every period: 30d, 60d, 90d, quarter and current quarter).
- **Record.** `matter_retainer_cap_events` (`20261204_10_litt_retainer_cap.sql`)
  is insert-only: each change is one row with the previous and the new value and
  who made it; the cap in force is the newest row (`seq`). There is no column to
  update, so no change exists without its event. The events go only with the matter itself (a delete cascades, and the guard allows a delete only once the matter's row is gone), so erasing an account whose personal organization holds the retainer is never blocked; a single event is never deleted while the matter exists. The change also writes
  `matter.retainer_cap_changed` to the firm's audit log. Nothing holds hours.
- **Second factor.** The route does not use `requireMfaIfEnrolled`: setting the
  cap changes no one's access, membership, role, sharing or visibility and is no
  firm-wide setting, so it is outside rule 1 (a route named `/cap` is not
  matched by `membershipStepUp`). The owner is signed in, only the owner can
  change it, and the change is recorded twice.

## Not in this slice

Nothing else is planned for the panel.
