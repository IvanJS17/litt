# Error reporting and what leaves the deployment

LiTT writes every failure to its own server log as one sanitized `[report]`
line. A deployment may also send the same reports to **its own Sentry
project**. That second sink is off unless a DSN is set, goes only to the
project that DSN names, and is built from the same allowlist as the log line.
It is not an analytics or usage tool: nothing but failures is sent.

Decision of the owner (recorded 2026-12-14): errors may go to LiTT's own
Sentry account; where the data is stored is a legal question handled outside
the code. This replaces the earlier rule of no telemetry to third parties.

## Switch and configuration

| Runtime | Sentry project | Variable | Read |
| --- | --- | --- | --- |
| API, worker thread, standalone worker, WhatsApp worker, `sync:skills` | `litt-server` | `SENTRY_DSN` | at start |
| Next server and edge | `litt-frontend` | `SENTRY_DSN` | at start |
| Browser (web app) | `litt-frontend` | `NEXT_PUBLIC_SENTRY_DSN` | **at build** (inlined) |
| Word add-in pane | `litt-word-addin` | `REACT_APP_SENTRY_DSN` | **at build** (baked in) |

- **No DSN, no reporting.** With the variable empty or malformed the SDK is
  never started: nothing is initialised and no request is made. There is no
  default destination in the code; the DSN of each project lives in the secret
  store (`LITT_SENTRY_DSN_SERVER`, `LITT_SENTRY_DSN_FRONTEND`,
  `LITT_SENTRY_DSN_WORD_ADDIN`), never in the repository
  (`backend/src/__tests__/sentryPolicy.test.ts` fails on a project address).
  Test processes stay off even with a DSN unless `SENTRY_ALLOW_IN_TESTS=true`.
- `SENTRY_ENVIRONMENT` (`NEXT_PUBLIC_SENTRY_ENVIRONMENT`,
  `REACT_APP_SENTRY_ENVIRONMENT`): the environment name; `development` or
  `production` when blank, by build mode.
- **Release** is the commit the build embeds (`GIT_SHA`, in the browser
  `LITT_SOURCE_COMMIT`), the same one the "Código fuente" link shows.
- **Tracing:** `SENTRY_TRACES_SAMPLE_RATE` (`NEXT_PUBLIC_…`, `REACT_APP_…`);
  1.0 in development, 0.1 in production when blank. No profiling.
- **Quota protection:** at most 25 repeated events and 500 events a day per
  process (`SENTRY_MAX_REPEAT_EVENTS_PER_DAY`, `SENTRY_MAX_EVENTS_PER_DAY`),
  so a failure loop cannot spend the plan. The first occurrence of each
  failure always goes; repeats at the 2nd, 4th, 8th occurrence.
- **Browser reach.** The web page's content-security policy opens `connect-src`
  to the origin of the runtime `SENTRY_DSN` and nothing else
  (`frontend/src/app/lib/securityHeaders.ts`); the add-in pane's policy does the
  same from its own `SENTRY_DSN` (`word-addin/server.mjs`). The DSN in the
  bundle and the one in the container must be the same project's. With none, no
  origin is opened. There is no tunnel.

## What is sent, and what never is

The **transport boundary** (`sentryPrivacy.ts`, one copy in the backend and an
identical one in `packages/client/src`; `sentryMirror.test.ts` keeps them equal)
sits after every SDK processor and rebuilds each item from an allowlist. A field
it does not name is not sent, so an SDK feature or default added later cannot
add data.

| Sent | Never sent |
| --- | --- |
| Error events: severity, the exception **class** (`TypeError`, `AppError`…), a title built from labels | Exception and console **messages**, or any free text |
| Tags from `diagnostics.ts`: operation, component, stage, error kind, HTTP method, **route pattern** (`/projects/:id/documents/:id`), status, fixed error/Office/failure codes, provider and its error category, ids of known shape (UUIDs) | Any other tag or value: names, emails, titles, clauses |
| Code locations: repository-relative file, line, column, function name of our own code | Local variables, source lines, absolute paths of a machine |
| The stage trail (`markStage` labels) as breadcrumbs | Console, navigation, click or network breadcrumbs |
| Release, environment, runtime and browser name and version | Server or machine name, device, locale, timezone, user agent |
| Transactions (tracing): route pattern, operation names, timings, trace ids | Span descriptions (URLs, SQL), span data, measurements |
| | Request URL, **query string, body, cookies, headers**; response data |
| | Users: id, email, name, IP address (`dataCollection.userInfo` is off; SDK v11 replaced `sendDefaultPii` with this switch) |
| | Document names, document text, chat text, prompts, provider replies |
| | Sessions and release-health, **Session Replay**, profiles, structured logs, metrics, attachments, client reports, user feedback: dropped at the boundary |

The SDK is also configured not to collect any of this in the first place
(`dataCollection` all off, no local variables, no context lines), and the
integrations that gather it are left out. Session Replay is never imported;
`sentryPolicy.test.ts` fails on any replay or profiling API.

Not sent as JSON, but known to the receiving service: the network address of
the connection that posts the report (the server for backend events, the user's
browser for web and add-in events). Retention, access and region are settings of
the Sentry account, not of the code.

## How a report is made

- `reportError` / `reportMessage` (`backend/src/lib/observability/report.ts`)
  write the `[report]` line and, when Sentry is on, send one event with the same
  fields. They never throw. An error already reported is not reported again by
  an automatic capture. The call site keeps its own `console.error` line,
  where the error goes in the redacted form of `backend/src/lib/safeError.ts`
  (`redactedError`: category, class, allowlisted codes and stack locations, no
  message or field) on the HTTP boundary, in `bestEffort` and for a rejection
  that is not an `Error`.
- The SDK's own crash handlers are left out: `lib/processLifecycle.ts` already
  reports an uncaught exception or unhandled rejection as fatal and decides the
  exit, and flushes queued events before the process ends.
- Web app and add-in: `reportError`, `reportApiFailure` (a backend failure the
  backend marks as its own is not repeated), `reportNetworkFailure` (one report
  per outage window), `reportGatewayLimit`. The request id ties a browser
  report to the backend's.

## Not done yet

- **Readable stack traces in the browser and the add-in** need source maps
  uploaded at build time with `SENTRY_AUTH_TOKEN`. Until then the build
  generates and uploads none (`sourcemaps.disable`, `telemetry: false`), and
  frames point to minified bundles. The backend runs with `--enable-source-maps`
  and is readable.
- Structured logs and metrics are off: they would need the same allowlist.

## Verifying

`npm test` in `backend` (`src/lib/observability`, `src/__tests__/sentryPolicy`),
and the `errorReporting`, `securityHeaders` and `sentryPrivacy` tests in the
frontend and `packages/client` run the SDK against a stub or an in-memory
transport; none sends anything. Do not send test events from a laptop.
