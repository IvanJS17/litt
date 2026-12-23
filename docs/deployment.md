# Manual and production deployment

Use this path when connecting LiTT to managed Supabase and S3-compatible
storage instead of the infrastructure bundled with Docker Compose.

## Prerequisites

- Node.js 22.24 or newer, the release with Node's security fixes of
  9 December 2026. The backend refuses to start on an older Node.
- npm and Git
- A Supabase project
- A Cloudflare R2, MinIO, or other S3-compatible bucket
- At least one supported model-provider API key, or an accessible Ollama server
- LibreOffice when DOC/DOCX-to-PDF conversion is required

## Database setup

Every LiTT database records the migrations it has applied in
`public.schema_migrations`, one row per file in `backend/migrations/`.
`backend/scripts/migrate.sh` reads that table and applies only the files it
does not list, in filename order, adding a row after each one succeeds. The
script needs bash and `psql`, and a `DATABASE_URL` for a role that owns the
`public` schema: on Supabase, the `postgres` direct or session-pooler
connection string (not the transaction pooler).

`20261201_01_litt_firm_key_member_limit` adds a nullable limit to the membership rows, an insert-only table of the
jobs run with the firm's key and two functions. There is no limit until an owner or administrator sets one.

### Fresh install

Run the contents of `backend/schema.sql` in the Supabase SQL editor (or with
`psql`). It contains the complete current database shape and records every
migration it already includes, so there is nothing to apply afterwards.

### Upgrading an existing deployment

Do not run the complete schema over production data. Back up the database,
then check and apply what is pending:

```bash
export DATABASE_URL='postgresql://postgres:<password>@<host>:5432/postgres'
backend/scripts/migrate.sh status   # lists pending files; exits 2 if any
backend/scripts/migrate.sh up
```

`up` stops at the first migration that fails; that file and everything after
it stay pending, so fix the cause and run `up` again. Each file runs in a
transaction with its ledger row, so a failed one leaves nothing behind. The
exceptions are files that manage their own transaction, use `create index
concurrently`, or carry a `-- migrate:no-transaction` line (`up` prints "(no
transaction)" for them): a failure there can leave part of the file applied,
so restore the backup, or finish that file by hand and record it with `mark`
(below).

A wrapped file holds its table locks until it commits. On a busy database,
set a lock timeout so a migration that cannot get its locks fails and rolls
back instead of queueing application queries behind it, then retry:

```bash
PGOPTIONS='-c lock_timeout=10s' backend/scripts/migrate.sh up
```

The runner holds a PostgreSQL advisory lock while it writes, so a second run
against the same database (Compose's `db-init` and an operator, or two deploy
jobs) waits for the first, then skips what it applied. A waiting run names the
session holding the lock (its sessions show as `migrate.sh` in
`pg_stat_activity`) and gives up after `MIGRATE_LOCK_WAIT` seconds (default
900). The lock needs a session connection, which is why the transaction pooler
will not do; the runner refuses a URL on its port, 6543.

`status` and `up` also warn about two kinds of mismatch. A file that "has
changed since it was applied" was edited after you ran it. A file "recorded as
applied but not in backend/migrations" was usually renamed after you ran it,
so its new name now shows as pending: if it is the same migration, record the
new name with `mark` instead of running it a second time.

To apply a migration some other way, such as in the SQL editor, record it
afterwards so the runner skips it:

```bash
backend/scripts/migrate.sh mark <file>.sql
```

or, in the SQL editor, `insert into public.schema_migrations (filename) values
('<file>.sql');`. To see what a database has run:

```sql
select filename, applied_at, checksum is not null as run_by_migrate_sh
from public.schema_migrations
order by filename;
```

### Install is behind on migrations

A backend started against a database that is missing some of
`backend/migrations/` keeps running, but anything that needs a missing
function, table or column fails. Requests answer `503` with code
`schema_out_of_date` ("The server's database needs an update"), and the
backend logs `[schema-out-of-date]` warnings naming the PostgREST/SQLSTATE
code (`PGRST202` function, `PGRST203` function signature, `PGRST204` or
`42703` column, `PGRST205` table, `42P01` relation). The local `[report]` line
carries `error_kind: schema_out_of_date` and the code as `failure_code`, with
the `operation` (for example `maintenance.document_text`) or, for a request,
its method, route and `503`. Each is written once per process per request
route or background operation (sweeps, upload-session deadline extension), so
the number of `[report]` lines does not measure how often it happens; while
the failures go on,
the log repeats a `[schema-out-of-date] <key>: still failing` line at most
once an hour with the number of failures since the last line, and each
repeated failed request (after the first, which the
`[schema-out-of-date] <key>` line already describes) logs an
`[http/schema-out-of-date]` warning. Run
`backend/scripts/migrate.sh status` to list what is pending, apply it with
`backend/scripts/migrate.sh up`, reload the PostgREST schema cache (`notify
pgrst, 'reload schema';`), and restart the backend. If `migrate.sh status`
shows nothing pending, a `schema_out_of_date` report is a bug in LiTT (a
query naming a column that does not exist, or a migration that left an old
function overload behind): report it.

### Supabase Auth (GoTrue) unreachable

When the backend cannot reach GoTrue (no answer, or a 502/503/504 from a
gateway in front of it), signed-in requests answer `503` with code
`upstream_unavailable` and `retry-after: 5` instead of signing anyone out;
the web app keeps the session and retries. A GoTrue `500` is GoTrue failing
on something of ours and stays a reported `500`. The log gets one
`[report]` line per process per failure class (no answer, 502, 503, 504),
again at most once per 15 minutes while that class keeps failing or keeps
coming back, and a class that returns after a quiet 15 minutes is reported as
a new outage. Every replica reports for itself, so the report count is
replicas × classes × 15-minute windows, not the number of failed
requests; the quiet repeats are counted in an `[upstream-unavailable] still
failing` log line at most once a minute.

### Before upgrading: secrets copied from the template

The backend refuses to start when `DOWNLOAD_SIGNING_SECRET` or
`USER_API_KEYS_ENCRYPTION_SECRET` still holds the `backend/.env.example`
placeholder, a whitespace-only value, or a value shorter than 32 characters
after trimming whitespace. A deployment that copied the template verbatim
was running with publicly known secrets: download and
blob tokens could be forged, and user-supplied provider API keys were
encrypted under a key derived from a public string. The startup error names
the variable; generate a real value for each and restart:

```bash
openssl rand -hex 32   # once per variable
```

With `NODE_ENV=production` both variables are required, and the backend also
refuses the published Supabase demo keys (the anon and service_role JWTs that
`supabase start` and the local compose file ship) in `SUPABASE_SECRET_KEY` and
`SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`). The startup error names
the variable, never its value. Outside production the two secrets may be left
unset; the download and API-key features then fail on first use. Plan for
these effects when replacing existing secrets; changing the environment does
not re-encrypt stored credentials:

- Changing `USER_API_KEYS_ENCRYPTION_SECRET` makes stored personal and
  organization provider credentials unreadable. Users must re-enter their
  personal API keys, and organization admins must replace their organization's
  saved provider credentials.
- When `MCP_CONNECTORS_ENCRYPTION_SECRET` is unset or empty, MCP connectors
  also use `USER_API_KEYS_ENCRYPTION_SECRET`. Rotating it then makes stored
  connector authentication configurations and OAuth tokens unreadable.
  Re-enter connector authentication credentials and reconnect OAuth connectors
  to authorize them again. A separately configured, unchanged
  `MCP_CONNECTORS_ENCRYPTION_SECRET` keeps those connector credentials usable.
- Changing `DOWNLOAD_SIGNING_SECRET` invalidates existing download links and
  blob capability URLs signed with the old secret, including persistent links
  in chat history. Request fresh download links from the application and
  replace any previously shared links; restarting does not re-sign old URLs.

### Upgrade order and rollback

For the SQL/backend/web/Word performance changes in PR #749, upgrade an
existing installation in this order:

1. Back up the database and retain the currently deployed image tags or Git
   commit. Let active assistant turns finish before restarting their backend;
   their resumable stream buffers live in that process.
2. Apply the new checkout's pending migrations with `migrate.sh up` above,
   then run `migrate.sh status` and require no pending files. Do not substitute
   `schema.sql` for this upgrade. The new project-directory search requires
   `search_project_directory`, and paginated participation requires the new
   `get_projects_overview` argument. Starting the new backend before these
   migrations makes those requests fail.
3. Reload the PostgREST schema cache after the migrations (`notify pgrst,
   'reload schema';` in SQL), run the skill sync release job described
   below, and deploy the backend and any separate workers.
4. Deploy the frontend and Word add-in. Check project-directory search,
   document conversion completion, and reopening an existing Word chat.

Compose's `db-init` and `skill-sync` dependencies perform the database and
catalog steps before starting the backend. Manual or independently hosted
components need the same ordering. A new frontend can poll an older backend
using individual document reads when its batch endpoint is unavailable.
Older API clients can still request `/projects?include=documents` without
pagination; new clients should send `limit` and `offset` explicitly.

The migrations in this release retain the previous backend's project RPC
call shapes. A backend rollback leaves the migration ledger and schema in
place; do not delete ledger rows or replay old migrations to undo an
application deployment. Validate a rollback against a copy of the database
before using it on a deployment that has accepted new writes.

Word's released device-only database remains at IndexedDB version 4, so an
older pane can still save an answer after another pane loads the new code.
Existing v4 databases retain their history-listing path; fresh v4 databases
include the optional recency index. PR preview builds used version 5: the
new add-in can read those databases in place, but a rollback to a released
v4-only bundle cannot. Keep a compatible add-in build for those devices.
Do not clear browser/add-in storage to resolve a version error: device-only
chats have no durable server copy.

### Theme migration rollback

Migration `20261114_10_litt_theme.sql` replaces the `dark_mode` boolean with `theme` (`light`,
`dark`, `system`) and drops `dark_mode`. Rolling back the application image does not restore
`dark_mode`, so a rollback does not bring back the Dark mode choices people made. How a build
from before the migration behaves against the new schema is not verified here. Do not delete
migration ledger rows to undo it (see the rule above).

### Playbook review publication upgrade

`20261107_01_playbook_review_publication.sql` adds atomic publication of a
review's document version, tracked edits and saved findings. Before deploying
its backend, stop accepting new playbook reviews and let old in-flight reviews
finish. Apply the migration, reload the PostgREST schema cache, and replace
**all** API and worker processes before accepting reviews again. The old
publisher bypasses the new transaction, so a mixed-version rolling deployment
does not provide this guarantee. Backend rollback restores that older behavior.

The migration does not reconstruct edits orphaned by an older interrupted
review: those versions lack the provenance needed to recover the exact findings.
An upload the database answered as unpublished is deleted; one whose
publication outcome is unknown (a lost response or timeout) is kept and may
remain an unreferenced object. Never remove an object merely because a review
row is missing after a timeout: history can be deleted after a successful
publication while its document version stays.

### Workflows renamed to skills

`20261210_02_rename_workflows_to_skills.sql` renames the workflow tables,
columns and functions to their skill names (`workflows` becomes `skills`,
`workflow_id` becomes `skill_id`, and so on) and converts the stored values
that used the old name. The backend before this release cannot find its tables
once the migration has run, and the backend from this release cannot find them
before it, so this upgrade is not a rolling one: stop the API and worker
processes, apply the migration, reload the PostgREST schema cache, then start
the new backend, frontend and Word add-in together. A backend rollback needs a
database restore; take the backup first.

The migration rewrites saved answers that applied a workflow, so on a large
`chat_messages` table it runs for as long as one pass over that table takes.

What changes for an operator:

- The API paths are `/skills` and `/skill-addons`. The old `/workflows` and
  `/workflow-addons` paths are gone: there is no redirect and no alias.
- The release job is `npm run sync:skills`, and the Compose service is
  `skill-sync`. `npm run sync:workflows` still runs the same job.
- `WORKFLOW_CONTRIBUTIONS_ENABLED` and
  `NEXT_PUBLIC_WORKFLOW_CONTRIBUTIONS_ENABLED` are now
  `SKILL_CONTRIBUTIONS_ENABLED` and `NEXT_PUBLIC_SKILL_CONTRIBUTIONS_ENABLED`.
  The old names are read when the new ones are unset.
- `MIKE_WORKFLOWS_REPOSITORY`, `MIKE_WORKFLOWS_REF` and
  `MIKE_WORKFLOWS_GITHUB_TOKEN` are now `MIKE_SKILLS_REPOSITORY`,
  `MIKE_SKILLS_REF` and `MIKE_SKILLS_GITHUB_TOKEN` (the catalog repository
  is `mike-skills`). The old names are read when the new ones are unset.
  Object-storage keys under `workflow-references/` and `mike-workflows/`
  are unchanged.

### Adopting the ledger on an older deployment

Deployments upgraded before `20261009_03_schema_migrations.sql` have no
ledger yet, and the runner refuses to guess what they contain. Run `baseline`
once with the last migration you applied, taken from your deployment records,
then apply the rest:

```bash
backend/scripts/migrate.sh baseline <last applied file>.sql
backend/scripts/migrate.sh up
```

`baseline` creates the ledger table if needed and records that file and every
file that sorts before it as applied, without running them. Choose the file
carefully: a migration recorded but never applied is skipped from then on.
Migrations are written for an expected starting schema, so do not try to
reach the same result by replaying the whole directory: a successful fresh
install from `schema.sql` is not evidence that an older database has
completed every upgrade step. The repository's schema-drift CI checks that a
pinned historical baseline, upgraded with `migrate.sh`, converges with a
fresh install.

Docker Compose needs none of this: its `db-init` service runs
`migrate.sh up` on every start, and adopts a volume created before the ledger
automatically on its first start.

If `baseline` was given a file that the database had not actually reached,
the files in between are recorded but were never run, and nothing reports it
until a later migration needs what they created. A migration that depends on
an earlier one in that way checks for it first and stops with the name of
the missing file, before changing anything:

```text
ERROR:  This database is missing objects from 20260917_02_memory_followup.sql
HINT:   Apply that file by hand ..., then run `migrate.sh up` again
```

Apply the named file with `psql` as the hint shows, then run
`migrate.sh up` again. To look for other gaps of the same kind, compare the
output of `backend/scripts/schema-fingerprint.sql` on the deployment with the
same script run against a database freshly installed from `schema.sql` at the
same commit; any line that differs is an object the deployment is missing or
has in an older form.

### After the organization-access upgrade: `tabular_review_legacy_shares`

`20260904_02_migrate_legacy_sharing.sql` converts the old roleless
`shared_with` arrays into real access grants. One shape has nowhere to go: a
tabular review that lives INSIDE a project now inherits access from that
project, so a share on the review alone cannot be reproduced without handing
the recipient the whole matter. That migration dropped
`tabular_reviews.shared_with` without recording those recipients.

`20260917_01_organization_access_followup.sql` creates
`public.tabular_review_legacy_shares` as the place those `(review, project,
email)` triples belong, and backfills it only if the `shared_with` column
still exists when it runs. On a deployment that already applied
`20260904_02` the column is gone, so the table lands EMPTY: the recipients
are recoverable only from a pre-upgrade backup. To recover them, restore the
old `shared_with` values into a scratch column named `shared_with` on
`tabular_reviews`, re-run `20260917_01` (it is safe to re-run), then drop the
scratch column. Fresh installs create the table empty and nothing writes it
at runtime. The table carries no foreign keys, so the record survives the
review or project being deleted. It is `service_role`-only; read it with the
service key:

```sql
select l.email, l.project_id, l.tabular_review_id, l.archived_at
from public.tabular_review_legacy_shares l
order by l.archived_at desc;
```

Each row is a person who could see that review before the upgrade and cannot
now. For each one, decide deliberately: grant them access to the project (or
add them to the organization) if they should still have it, and otherwise do
nothing. The table is a record, not a queue — nothing reads it, and rows may
be deleted once every recipient has been dealt with.

Apply the skill catalog migration before deploying the matching backend
release, then run the dedicated ingestion job from the built backend artifact:

```bash
cd backend
npm run sync:skills
```

The catalog repository was renamed from `mike-workflows` to
[`Open-Legal-Products/mike-skills`](https://github.com/Open-Legal-Products/mike-skills),
and that is now the default. The settings are `MIKE_SKILLS_REPOSITORY`,
`MIKE_SKILLS_REF` and `MIKE_SKILLS_GITHUB_TOKEN`; the earlier names
(`MIKE_WORKFLOWS_REPOSITORY`, `MIKE_WORKFLOWS_REF` and
`MIKE_WORKFLOWS_GITHUB_TOKEN`) are still read when the new ones are unset. A
deployment that sets
`MIKE_SKILLS_REPOSITORY=Open-Legal-Products/mike-workflows` should change
the value to `Open-Legal-Products/mike-skills`: the earlier name resolves only
while GitHub redirects it. The folders inside the repository
(`assistant-workflows/`, `tabular-review-workflows/`) keep their names.

The job resolves `MIKE_SKILLS_REF`, downloads and validates the raw
`Open-Legal-Products/mike-skills` archive, uploads reference assets to the
configured S3-compatible storage, and transactionally replaces the active
`mike_skills` catalog. Temporary archive and JSON files are deleted when the
job exits. Run this as a release job before directing traffic to the new
backend; backend startup itself only reads the database. Docker Compose runs
this sequence automatically for local/self-hosted deployments.

## Document parsing resources

Indexing, chat reads, tabular sources, and legacy text precomputation share one
parser process per calling thread. It stays warm between files and recycles
after 200 files or 60 seconds idle, matching #721's worker reuse. Failures and
timeouts also retire it. On POSIX, retirement kills the process group, including
LibreOffice descendants, and removes its temporary directory.

LibreOffice starts with a profile of its own for each conversion. The profile refuses
linked images, objects and sections of a document, never updates links, does not run
macros, and sends HTTP(S) to a proxy on the loopback's discard port, so the converter
has no network. The importer is chosen from the file's bytes (Word, PowerPoint or RTF, of
any generation), never from its name or from LibreOffice's own guess; any other file is
not given to LibreOffice and the conversion fails as `conversion_failed`.

Background jobs share one source-loading slot and wait at most 60 seconds total
for admission and parsing capacity; longer waits defer to Postgres for 30 seconds
without spending retries. Parsing is capped at five minutes, below the ten-minute
claim lease. Inline indexing waits for capacity when the queue runner is disabled.
Interactive requests can download three sources concurrently, matching tabular
row concurrency (plus the one that holds the large-file claim, which does not
queue: [`document-ocr.md`](document-ocr.md)), and take priority over queued background parses. Background I/O
does not occupy the parser or the interactive admission queue (eight waiters).
Only parsing is serial; its deadline starts when parsing starts, as in #721.
Source downloads from S3-compatible storage abort after
`STORAGE_DOWNLOAD_TIMEOUT_MS` (default 120000), so a stalled read releases its
admission slot instead of holding it indefinitely.
Generic job concurrency does not create more parser slots.

Linux requires `prlimit` (util-linux), installed by Docker and Nixpacks. Missing
`prlimit` fails extraction; the backend and worker log a warning at startup when
it is not on `PATH`. Where the readers run as their own user (next paragraph), the
start-up check of that user is launched with the same util-linux tools (`prlimit`,
`setpriv`), so with `NODE_ENV=production` an image without them refuses to start
instead of warning. `EXTRACTION_ISOLATION=off` does not turn that check off
in production: it is itself refused there (see below).

On Linux the processes that read uploads for text extraction (the parser), convert
them with LibreOffice (every path, including the conversion of uploads to PDF) and read
linked Google Drive files can run as an unprivileged user of their own (`EXTRACTION_READER_USER`, set to `litt-reader` in the backend image),
started with `setpriv` after `prlimit`. That user has no capabilities, cannot gain
any, and cannot read the API process's environment or files; it owns only its own
temporary directory, which the API removes when the process ends (and, at start, the
directories an interrupted job left). The API holds no right to signal a process of
another user. It ends one in two ways, neither of which depends on the process: it
closes a pipe it gave it (which ends the group even when the API itself dies), and it
starts a small trusted helper (`src/lib/extraction/reaper.ts`) that takes the reader's
user as its effective user only and sends `SIGKILL` to the process group, which also
reaches a stopped process. A job whose process does not cooperate therefore still ends
at its deadline with the usual error, and frees its slot within a short bounded wait
(`REAPER_WAIT_MS`, 2 s). No job waits for the reader's scratch directory: making it is
bounded by 5 s (`READER_SCRATCH_CREATE_MS`; past that the job fails at once), and removing it
(bounded by 10 s, `READER_SCRATCH_REMOVE_MS`) happens after the job has settled and freed its
slot, is reported once if it fails and is not retried (the start-up clean-up removes what is
left). The longest a job holds its slot is therefore its deadline + 2 s + 5 s, whatever the
reader does. The processes of the reader user are limited in number
(`EXTRACTION_READER_PROCESS_LIMIT`, 256 by default, 0 for none), so that a runaway
reader cannot take the container's `pids_limit` from the API.

The reader's numeric user and group id in the image is 48217. The kernel counts the
process allowance per user id on the whole host (the container has no user namespace),
so the allowance is shared with every process of that user id on the host, in any
container, and two stacks of this image on one host share one allowance
(`EXTRACTION_READER_PROCESS_LIMIT` is per launch, the count is per host). When it is used
up from outside, readers start but cannot create their threads: uploads wait until their
deadline and fail, and the API stays up. Before the first deploy, and when uploads time
out for no visible reason, count the tasks of that id on the host (it should be 0, or far
below 256, with the stack idle):

```bash
ps -eLo uid= | awk '$1 == 48217' | wc -l
```

The launcher passes the reader's name to `setpriv`, and the group-ending helper is given
the number read from `/etc/passwd`, so changing the id in `backend/Dockerfile` is the only
change needed.

A process of the reader user that leaves its group (`setsid`) lives until the container
is restarted or recreated (a restart is enough). While it lives it can make every later
upload's reading fail (each still ends at its bound and frees its slot), hold the reader
user's whole process allowance, and read or change other jobs' scratch directories. An
operator sees uploads failing with time-outs and reader-user processes present while no
upload runs (list them inside the container: every `/proc/<pid>` whose `Uid:` is 48217),
and restarts the backend. There is no mechanism of its own for this. Known limits: all readers
share one user (a reader running foreign code can signal other readers and read their
scratch directories while it lives); the readers
share the container's network; what a reader returns (the PDF) is not size-bounded, as
before. Any other child process of the API is started with no capability at all;
one launcher (`launchChild`, `src/lib/extraction/readerUser.ts`) builds every command
and a test requires every file that starts a process to use it. The image runs the API as `litt-api` and keeps only the set-user and
set-group capabilities; the container has a third, `KILL`, held by its init alone so that
`docker stop` reaches the API and its own shutdown runs (`deploy/prod/README.md`). A linked
Drive file is handed to its reader as an open descriptor, so the API holds none of its bytes. Without the setting, or where the
switch is not possible (macOS, CI, a container without those two capabilities; the
entrypoint then says so in one line and exits), the
parser runs as the API's own user and startup logs a `[extraction]` warning;
`NODE_ENV=production` on Linux refuses to start instead. The check asks the switched process itself, once per
process start, with the arguments a reader launch uses: it prints its numeric user id,
group id and supplementary groups, and production also refuses when the answer is user
or group 0, the process's own user or group, any supplementary group, or cannot be
read (the readers would run as root or as the API with no warning). Outside
production the same answer makes the readers run as the process's own user, with the
start-up warning. The stand-alone
worker (`src/worker.ts`) makes the same start-up check with the same message. A worker
started separately must not share the temporary directory and the reader user with a
running API: each removes the reader's leftover scratch at its own start.

More known limits. The API process itself still opens document content in a few
operations, as `litt-api` (not root): applying or rejecting a tracked change in a
`.docx`, the assistant's document edits and their publication, and the import of a
playbook from a `.pdf` or `.docx`; these read document content inside the API process.
A scratch directory whose creation finishes just after its bound can stay, empty, until
the next start. The number of removals running at once is bounded only by how fast jobs
end, each for at most 10 s, and what a removal could not delete stays (readable by the
reader user only) until the next start. The helper that ends a reader's group takes the
reader's user as its effective user only, so the kernel also lets it signal processes of
the API's user; the code does not check who owns the group it is given, which is only ever
the group the API created for a reader. Outside production,
`EXTRACTION_ISOLATION=off` turns off the isolated
parser (text extraction then runs inside the calling process); with `NODE_ENV=production` the API and
the worker refuse to start with it. It does not turn off
the conversion with LibreOffice or the Drive reader, which still try the reader user. Defaults:

| Limit | Setting |
| --- | --- |
| Parser time | `EXTRACTION_TIMEOUT_MS=180000`, capped at 300000 |
| Writable data, including native buffers | `EXTRACTION_MAX_MEMORY_MB=1024` MiB |
| Virtual address space | Data budget + 2048 MiB for runtime reservations (address space, not RAM; `--data` and the cgroup stay the real cap). Each WebAssembly memory reserves at most the data budget (`--wasm-max-mem-pages`) |
| Source / returned text | 200 MiB / 16 MiB |

The JS heap keeps the configured memory budget (1024 MiB by default); glibc uses two malloc arenas to
avoid excessive virtual reservations. OS limits apply **per process**, including
conversion children, not to their aggregate usage. Set container/cgroup limits
for the whole service. macOS/Windows retain heap, input/output and time bounds,
but lack the Linux OS-memory guarantee. Decompression is covered by parser
memory/time limits; there is no separate ZIP preflight.

### Office conversion in the backend image

The image ships LibreOffice from Debian 13 (trixie), on `node:22-trixie-slim` pinned by digest, as do the
frontend and Word add-in images (one shared base, so the release size counts it once). Debian 12's
LibreOffice 7.4.7 is affected by CVE-2026-63278 and has no fixed package there. The build refuses a
`libreoffice-core-nogui` older than the first fixed trixie package (`4:25.2.3-2+deb13u7`, DSA-6512-1) and
allows later security updates. The three Dockerfiles also take Debian's security updates (`apt-get upgrade`)
behind `ARG PACKAGES_AS_OF`: build caches keep that layer, so change the date to pick up newer fixes when the
image scan reports one.

`.github/workflows/image-scan.yml` builds the three images on a GitHub-hosted runner every day (and on demand,
and on a pull request that changes a Dockerfile or the scan), scans them with Grype and fails on a high or
critical finding that has a fix; what has no fix is listed in the run summary for the decision
`.github/grype.yaml` describes. Before a deploy, build the images from the repository root with
`--build-arg GIT_SHA=$(git rev-parse HEAD)` as `deploy/prod/README.md` says, and check
`docker run --rm --entrypoint soffice litt-backend:<tag> --version`.

The deadline covers parsing, not storage/database I/O. No new migration is
needed beyond #721's `20261027_01_document_text_failed_jobs.sql`.
`EXTRACTION_ISOLATION=off` bypasses subprocess protection for local development and tests only; production refuses to start with it.

## Environment

Copy the maintained examples:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Edit both files with the credentials and URLs for your deployment. At runtime,
the frontend server needs only `API_BASE_URL`; browsers call the same-origin
`/api` gateway and receive no Supabase URL, key, or session token. The variable
is not needed while building the frontend.

Use:

- `NODE_ENV=production` so startup enforces HTTPS and secure-cookie invariants
  (the backend Docker image sets this by default; see
  [Running the backend image](#running-the-backend-image));
- the Supabase project URL for backend `SUPABASE_URL`;
- the anon/publishable key for backend `SUPABASE_PUBLISHABLE_KEY`;
- the service-role key for backend `SUPABASE_SECRET_KEY`; and
- the internal LiTT backend origin for frontend `API_BASE_URL`.

Set backend `API_PUBLIC_URL` to the browser-reachable frontend gateway, including
its `/api` prefix (for example, `https://app.example.com/api`). OAuth providers,
including MCP connectors, must return through that public gateway; never use an
internal container hostname such as `http://backend:3001` for callbacks.

Never expose Supabase session tokens, the service-role key, model-provider
keys, or storage secrets in frontend JavaScript.

Optional platform settings (all off or unset by default):

- `LITT_CITATION_CHECK=enabled` and `TYPESAFE_API_KEY` turn on the silent
  citation support check. The key is the platform's, not a person's or a
  firm's; every person can opt out in Settings. See
  [Citation support check](citation-support-check.md).
- Numeric settings read by `envInt` and the MCP server (every `RATE_LIMIT_*` setting, the numeric
  `LITT_MCP_*` settings and `AUTH_HANDOFF_TTL_SECONDS`, among others) are taken only as a whole number in plain
  digits (at most 15, no sign, separator, exponent, decimal point or leading zero; spaces around it are
  ignored). Anything else, such as `10,000` or `10k`, uses the setting's default, and the backend writes one
  line at the first read that names the setting (never its value).
- The window of a request limiter (its `..._WINDOW_MINUTES` or `..._WINDOW_HOURS` setting) longer than about
  24.8 days (35,791 minutes, 596 hours) is cut to that length, the longest window such a limiter can hold. The
  per-connection budgets of the MCP server (`RATE_LIMIT_MCP_GRANT_*`) keep no timer and are not cut.
- `LITT_MCP_SERVER=enabled` and `LITT_MCP_PUBLIC_URL` turn on the MCP server's
  OAuth authorization server and `/mcp` endpoint. `LITT_MCP_UNAPPROVED_CLIENTS_MAX`
  (default 10000) caps client rows that no connection refers to now, and
  `RATE_LIMIT_MCP_AUTHORIZE_MAX` / `_WINDOW_HOURS` (120 / 1) limit authorization
  requests per address. See [LiTT MCP server](mcp-server.md).
- `GOOGLE_WORKSPACE_OAUTH_CLIENT_ID/_SECRET`, `GOOGLE_DRIVE_OAUTH_CLIENT_ID/_SECRET`,
  `GOOGLE_DRIVE_PICKER_API_KEY`, `GOOGLE_DRIVE_PICKER_APP_ID` and
  `GOOGLE_WORKSPACE_DISABLED_PROVIDERS` configure the Google connectors. With
  the last one unset, Google Drive stays off. See
  [Google Workspace](google-workspace.md).
- Other optional settings. Each is read by the backend, has the default shown, and is not set in
  `deploy/prod/compose.yaml` unless noted:
  - `RATE_LIMIT_AUTH_ACCOUNT_WINDOW_MINUTES` (15): the window of the password sign-in limits per account
    (`backend/src/app.ts`).
  - `RATE_LIMIT_UPLOAD_SESSION_IP_WINDOW_MINUTES` (15): the window of the per-address count of anonymous
    `/upload-sessions` requests (`backend/src/app.ts`).
  - `RATE_LIMIT_MCP_REGISTER_MAX` (60 per hour), `LITT_MCP_HEAVY_PER_USER` (2) and `LITT_MCP_GRANT_MAX_DAYS`
    (90): see [LiTT MCP server](mcp-server.md).
  - `DONNA_DAILY_RUN_CAP_PER_PERSON` (100): see [Donna triage of requests](request-triage.md).
  - `LITT_CITATION_CHECK_DAILY_MAX_PER_PERSON` (2,000): see
    [Citation support check](citation-support-check.md); `deploy/prod/compose.yaml` passes it.
  - `LLM_MAX_OUTPUT_TOKENS` (unset: each provider's own ceiling) and `LLM_PROVIDER_DATA_RETENTION` (`deny`):
    see [Direct provider models](direct-provider-models.md).
  - `DISPLAY_SEND_IDLE_MS` (60000): how long a document sent to a display may make no progress before the
    response ends (`backend/src/lib/documentDisplay.ts`).
  - `STALE_SWEEP_INTERVAL_MS` (600000): how often the worker's periodic sweep runs
    (`backend/src/workerRuntime.ts`; see [Organization offboarding](organization-offboarding.md)).
  - `REDIS_PRODUCER_TIMEOUT_MS` (5000, at least 50): the command budget of a request thread's queue
    connection (`backend/src/lib/queue/connection.ts`).
  - `PLAYBOOK_COMPILATION_TIMEOUT_MS` (300000; falls back to `LLM_REQUEST_TIMEOUT_MS` when that is set): the
    time a playbook compilation may take (`backend/src/modules/playbooks/playbooks.operations.ts`).
  - `HTTP_HEADERS_TIMEOUT_MS` (60000), `HTTP_REQUEST_TIMEOUT_MS` (300000), `HTTP_KEEP_ALIVE_TIMEOUT_MS`
    (125000) and `HTTP_MAX_CONNECTIONS` (10000): the limits of the HTTP server of the API
    (`backend/src/lib/runtimeConfig.ts`) and of the Word add-in host (`word-addin/server.mjs`). Each is a whole
    number above zero and at most 2147483647 (the longest time a Node timer holds); anything else stops the
    API and the Word add-in host at start. The first two are Node 22's own defaults: the request timeout covers receiving the request,
    not an answer streamed back, and must not be shorter than the header timeout. A connection whose headers have
    not arrived by then is answered 408 and closed at the server's next check, made every quarter of the header
    timeout and at most every 5 s. The proxy reaches the web
    application and the Word add-in host; the web application reaches the backend with `fetch`, which
    follows the keep-alive hint the backend sends. So the keep-alive timeout of the add-in host must stay
    above the idle time of the proxy in front of it (Caddy keeps an idle upstream connection for 2 minutes
    unless told otherwise); the backend uses the same default. The connection cap only stops a runaway
    count (a new connection above it is closed without an answer); set it below the open-file limit of the
    container.

Production web auth cookies are `Secure`, `HttpOnly`, `SameSite=Lax`, path `/`,
and use the `__Host-` prefix. Word task-pane cookies additionally use
`SameSite=None` and `Partitioned` so an HTTPS pane embedded in Word on the web
can authenticate without exposing tokens to JavaScript. The add-in serves and
proxies `/api` from one origin; the backend still validates the original
`Origin` header. Terminate TLS at both public origins, and set `FRONTEND_URL`
plus `WORD_ADDIN_URL` to their exact values.

When `WORD_ADDIN_URL` is configured, also set a dedicated, high-entropy
`AUTH_HANDOFF_ENCRYPTION_SECRET`. Google OAuth transfers from its Office dialog
to the task pane using a request-bound, encrypted, single-use database ticket
that expires after two minutes. Apply
`20260825_01_auth_handoff_tickets.sql` before enabling this flow.

#### Client address behind a reverse proxy

The per-IP rate limits key on the client address the backend derives from
`X-Forwarded-For`. The backend trusts exactly one hop in front of it
(`TRUST_PROXY_HOPS`, default `1`): the web server or the Word add-in server,
which forward a single client address. Those two servers accept an address from
their own caller only when the request carries the `X-Litt-Edge` header and its
value equals their `LITT_EDGE_SECRET` environment variable (compared in
constant time). Otherwise they use the address of the connecting peer, ignore
any `X-Forwarded-For` they received and remove `X-Litt-Edge` before calling the
backend.

- **No proxy in front of the web server or the add-in server** (for example
  local development, or Compose publishing the port directly): configure
  nothing. With `LITT_EDGE_SECRET` unset nothing is trusted and the connecting
  peer is the client.
- **Your own reverse proxy**: choose a random value for `LITT_EDGE_SECRET`
  (`openssl rand -hex 32`), set it on the web server and the add-in server, and
  make the proxy overwrite (not append to) the headers it sends to them:
  `X-Forwarded-For` with the single client address it observed, and
  `X-Litt-Edge` with the same value. For example, in nginx:
  `proxy_set_header X-Forwarded-For $remote_addr;` and
  `proxy_set_header X-Litt-Edge <secret>;`; in Caddy:
  `header_up X-Forwarded-For {client_ip}` and
  `header_up X-Litt-Edge {env.LITT_EDGE_SECRET}`. Do not use
  `$proxy_add_x_forwarded_for`. If a CDN sits in front of your proxy, tell the
  proxy which CDN ranges to trust and which header carries the visitor address,
  so that the single address it forwards is the visitor's.
- If the secret differs between the proxy and the servers, or is missing on one
  side, the servers fall back to the proxy's own address: every visitor shares
  one rate-limit budget. That is safe but disruptive; fix the value.
- Leave `TRUST_PROXY_HOPS` at `1` unless you add another hop between the web
  server (or add-in server) and the backend.

The first deployment intentionally signs out sessions created by older builds:
the web app deletes legacy Supabase local/session-storage entries and the Word
add-in deletes legacy OfficeRuntime access/refresh tokens. Users authenticate
once to establish the new cookie; tokens are not copied through JavaScript.

### Browser protection headers

The web app and the Word add-in server send a Content Security Policy, HSTS,
`X-Content-Type-Options`, a referrer policy and (web app only) frame denial on
every response; see `frontend/src/app/lib/securityHeaders.ts` and
`word-addin/server.mjs`. The policy lets the browser connect to the storage
origin taken from `R2_PUBLIC_ENDPOINT_URL` (falling back to `R2_ENDPOINT_URL`),
so the frontend process needs the same value the backend signs URLs against
(the bundled `docker-compose.yml` passes it). `LITT_CSP_REPORT_ONLY=true` makes
the policy report instead of enforce; `deploy/prod/README.md` has the details.
The only third-party hosts the web app's policy names are Google's, for the
Drive file chooser; the PDF viewer reads its fonts, image decoders (CCITT, JBIG2, JPEG 2000),
character maps and colour profile from the app's own origin (`/pdfjs/standard_fonts/`,
`/pdfjs/wasm/`, `/pdfjs/cmaps/` and `/pdfjs/iccs/`, copied from the installed `pdfjs-dist` by
`frontend/scripts/copyPdfViewerAssets.mjs` before `next dev` and `next build`). They need no
directive beyond those already allowed (`'self'`, `'wasm-unsafe-eval'`).
The document viewers are exercised under the enforced policy by
`e2e/document-viewers-policy.spec.ts`, which fails on any
`securitypolicyviolation` event. Verify a change to the policy in a production
build, because `next dev` allows more (`'unsafe-eval'`) than a deployment does.

Independently of that policy, the Markdown renderers (web app and Word add-in) draw an
image from another site as a link that opens in a new tab, never as an image the
browser loads on its own; one shared rule, `MarkdownImageUI` in `packages/ui`,
applies it. An architecture test (rule 6 in `frontend/src/__tests__/architecture.test.ts`)
checks each production file whose text names a Markdown package. It fails when a
`react-markdown` element is added without that rule (a type-only import of the
shared function does not count), when a plugin or option is set that the test does
not list, or when production code imports (also with a query or hash suffix on the
module name) another library that turns Markdown, MDX or HTML text into elements,
including the MDX compilers and the rich-text editor packages, and the test does not
list it. It does not stop code written to get around it (a computed module name, a
renamed `require`, a module name written with escapes, changing an imported plugin
or the shared image component at run time by assigning to its properties or
prototype), `dangerouslySetInnerHTML`, a caller's own renderer for an element other
than `img` that draws an image, a rendering library whose name is in none of the
tested families, the body of a listed plugin, or files outside the folders it scans;
the review of a change covers those.

### Object-storage CORS for direct uploads

LiTT's upload-session API gives an authenticated browser a short-lived signed
`PUT` URL for one specific staging object. The bucket must therefore allow
browser `PUT` requests from each deployed frontend origin. Configure the
equivalent of this CORS policy in Cloudflare R2, MinIO, RustFS, or the selected
S3-compatible provider:

```json
[
  {
    "AllowedOrigins": ["https://your-mike.example"],
    "AllowedMethods": ["PUT", "HEAD"],
    "AllowedHeaders": ["Content-Type", "x-amz-*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

List exact trusted origins; do not use `*` for a production deployment. The
signed URL authorizes only its generated object key and expires independently
of the CORS cache.

With Docker Compose, two settings in the compose-root `.env` decide whether
browser uploads work from anywhere other than the machine running the stack:

- `FRONTEND_URL`, `WORD_ADDIN_URL` and `ALLOWED_ORIGINS` decide which origins
  the bundled storage bucket allows: exactly the origins the backend's own
  CORS trusts. On every `docker compose up` the `storage-cors` job runs
  `docker/storage-cors.mjs` in the backend image, with the backend's
  `env_file`s and overrides, through the backend's own origin parser
  (`backend/src/lib/origins.ts`), and `createbucket` installs the result. So
  an extra trusted client listed in `ALLOWED_ORIGINS` (a second hostname, or a
  developer's `http://localhost:3000` against a public deployment) can upload
  as well as call the API, and changing any of them and re-running `up`
  updates the bucket. `FRONTEND_URL` and `WORD_ADDIN_URL` are reduced to their
  `scheme://host[:port]`. If either is not an absolute http(s) URL with a DNS
  or IP host (no scheme, or an underscore host such as `mike_app`), or the
  backend image predates `origins.ts`, the job does not stop the stack: it
  logs a `storage-cors:` line naming the value and installs a policy that
  allows only the loopback development origins (plus any valid ones), so
  uploads from that origin are refused until it is fixed. Read it with
  `docker compose logs storage-cors`.
  An `ALLOWED_ORIGINS` entry must be an exact origin such as
  `https://review.example.com` (no path, lower-case host), because the
  backend matches it byte for byte; any other entry is skipped with a warning
  in the job's log. Outside `NODE_ENV=production` the backend also trusts
  `http://localhost:3000` and `https://localhost:3200` when `FRONTEND_URL` or
  `WORD_ADDIN_URL` is unset, and so does the bucket.
- `R2_PUBLIC_ENDPOINT_URL` is the storage URL the backend signs for browsers.
  It defaults to `http://localhost:${STORAGE_PORT:-9000}`, which is correct
  only when the browser runs on the same machine. For any other host, set it
  to a URL that reaches the storage service from users' browsers: a
  dedicated https host such as `https://storage.mike.example` on the reverse
  proxy in front of LiTT, forwarded to `storage:9000` with the `Host` header
  preserved (the signature covers it). Do not use a path on the app's host
  (`https://mike.example/storage`): the URL is signed path-style, so the
  prefix is part of the signature, and a proxy that strips it breaks the
  signature (403) while one that keeps it makes storage look for a bucket
  named `storage` (404). The storage port itself is bound to `127.0.0.1` because it carries the
  default admin credentials; do not publish it directly.

On boot the backend logs a `[storage]` warning when `FRONTEND_URL` is not a
loopback address but the public storage endpoint is loopback, a bare service
name such as `storage`, or `http` under an `https` front end. Each of those
makes every upload fail in the browser with a bare network error.

The backend still verifies the uploaded byte count and
copies accepted bytes to a non-signed, sealed key before queuing processing.
Each file is verified and queued as soon as its individual `PUT` completes;
the remaining files in the same session may continue uploading while the
worker creates documents or document versions from earlier files. Success and
definite transfer failure are both reported through the file's idempotent
completion endpoint. The client retries that control request and then polls the
session, whose status is derived from its file rows; there is no separate
session-wide completion request.

A session's owner may write to its destination (project, skill, document
or own space) only while their access holds, not only when the session was
opened: completing a file, signing new upload URLs and the worker, right
before it writes the document, the new version or the replacement, each ask
again and answer as the opening would. A file whose owner lost access fails
for good with `destination_unavailable` (not retried), writes nothing, and its
uploaded bytes are removed with the other failed files by a cleanup job that
runs no sooner than the period after which a running upload job is reclaimed,
and that, when it runs, skips every object a stored document version points at
(a retried job that refuses after an earlier attempt stored its version leaves
that version and its objects alone; if the lookup fails the job deletes nothing
and is retried). An attempt that no longer holds its job checks this before
each storage write and again immediately before creating the version, and ends
without writing and without queueing a cleanup: the attempt that holds the job
writes under the same storage keys, so nothing is removed while the job can
still store. Only whoever ends the job queues a cleanup, for the keys the job
writes under (recomputed from the session and the file, source and rendition):
the attempt whose failure is final (refusal, or the last attempt spent), and
the sweep that retires a running job whose attempts are spent. It is the same
cleanup job, which skips every object a stored version points at. A job that
goes on to another attempt queues nothing, and a worker that is still running
for a job that has ended is refused at its next job check. The version
itself is written only while the job is held: the document version is created
or replaced by a database function that locks the job row (running, held by
that worker) and writes in the same transaction, and refuses with
`upload_job_not_held`, writing nothing, once the job has ended or moved to
another worker; the attempt then ends as a lost job. Whatever ends the job
waits for that transaction, so the cleanup that follows sees the stored
version's objects and skips them. Migration
`20261128_01_litt_upload_version_holds_job.sql` adds the two functions; the new
backend needs it, and the previous backend keeps working on the migrated
database. Objects a job copied before it lost its turn, and that no later
attempt stores, stay in storage unreferenced until the job ends and its cleanup
runs. A
session nobody completes is swept when it expires. A check whose own database read
failed is not a refusal: the worker retries the job and the HTTP steps answer a
server error. A retried job never rewrites the owner or placement of a
document row an earlier attempt created.

Upload sessions accept at most 50 supported files and 2 GB in total. The limit
per file is by type: PDF 200 MB; Word, Excel, PowerPoint and Markdown 50 MB;
pictures 20 MB; recordings 25 MB (`maxBytesForDocumentType`; the database checks
only the largest, 200 MiB, and the app enforces the rest). Users may run multiple independent upload sessions concurrently and,
by default, may create at most 50 sessions per hour. Upload-session mutation,
polling, and hourly creation limits can be overridden with the
`RATE_LIMIT_UPLOAD_SESSION_*` environment variables documented in
`backend/.env.example`; missing or invalid values use the documented defaults.
`/upload-sessions` requests without a signed-in user are also counted per
client address before the router (`RATE_LIMIT_UPLOAD_SESSION_IP_MAX`, default
300 per 15 minutes, the general lane's ceiling). Signed-in calls, including
status polling, are bounded only by the per-user limits.

Before a caller is authenticated the API reads only a JSON body of at most
1 MB, and it never reads a compressed request body (`415
unsupported_content_encoding`). A larger body (up to 50 MB) is read only after
the caller has been authenticated. Password sign-in failures are limited per
(account, client address) (`RATE_LIMIT_AUTH_ACCOUNT_MAX`, default 10) and, much
more loosely, per account across clients (`RATE_LIMIT_AUTH_ACCOUNT_GLOBAL_MAX`,
default 100); only a refused email/password counts. Once the account-wide
ceiling is reached, sign-in for that account answers 429 from every address
until the window ends.
The account's owner keeps a way in by email: when the answer is 429 the sign-in
page links to the password reset, and a password set through the emailed link
(a session whose sign-in record shows an emailed link within the last hour, not
an ordinary signed-in password change) clears the refusals counted for that
address, both the account-wide count and the count of the client that sets the
password. These counters are in memory, per process: a restart clears them too.

Anonymous password-reset and sign-up requests make the auth service send mail
from its single hourly budget, which invitations and confirmations also use.
In any span of 60 minutes they are capped per target address (3 for each kind
of request, password reset and sign-up counted apart, the address compared
trimmed and lowercased) and for the whole instance, shared by both kinds
(`AUTH_ANONYMOUS_MAIL_HOURLY_CAP`, a whole number from 1 to 1000, default 15).
What is counted depends only on the route, the mode and the address typed,
never on who the address belongs to or on what the auth service answers, so
the counts say nothing about either. Every password reset counts, as does every
sign-up; in invitation-only mode a sign-up counts unless the same address was
already counted for a sign-up in the last 10 minutes (the span of the
invitation's own repeat rule): such a repeat counts nothing and gets the fixed
answer. The count is taken once per request, after the origin check and the
validation of the body and before anything is looked up; a request refused
earlier or by the per-client lane counts against neither cap. Because of this,
in invitation-only mode sixteen sign-ups for distinct addresses that are not
admitted fill the instance count, the same power fifteen password resets for
unknown addresses already have. An address at its cap for a kind gets the
usual answer of the route and no mail (in invitation-only mode, no
invitation). The instance count is decided first, then a repeat, then the
address count. While the instance cap is reached, anonymous resets and sign-ups
answer 429 `rate_limited` for everyone, whatever was counted for their
address, with `Retry-After` set to the time until the oldest counted request
leaves the span; invitations and signed-in
flows continue. An operator may see such 429 answers while few mails go out,
because requests count whether or not a mail follows. The counts are kept in
memory by the single API process, so a restart starts them again.

Password recovery in invitation-only mode. A recovery mail is requested from the
auth service only for an administrator's address, an address with a current
invitation (pending and not expired, from a firm or from the platform), and a
confirmed account that is not an unfinished invitation: one that no invitation
created, or one that shows it was finished (a password set through LiTT, which is the
invitation's own password step, a recovery or Settings; the terms accepted,
onboarding done, or a place in a firm other than its own personal space). The
password is recorded when the change succeeds, on a best-effort basis: if the
record cannot be written the change still stands and a warning without the
address is reported. An account that set its password before this release and
never set it in Settings has no such mark until it sets a password again. Anyone
else, such as a person whose invitation ran out or who opened the invitation
link and never finished, gets no recovery mail and needs a new invitation. The
screen says the same as always: the route answers `204` first, with the same
headers and no cookie for every address, and only then decides and asks, so the
answer and its timing do not depend on the address. The count above is taken
exactly as before, for every request. When the decision cannot be made (the
auth service or the database cannot be read), no mail is requested and a
warning without the address is reported. Outside invitation-only mode nothing
changes. Before deploying, the accounts this leaves without a recovery mail can
be counted with the read-only query in the change's description.

Storage quota. Opening an upload session is refused (HTTP 413, code
`storage_quota_exceeded`) when its declared total would take the space over its
limit: a firm's space is `STORAGE_QUOTA_BYTES_PER_MEMBER` (default 10 GiB) for
each member who has accepted, shared by the whole firm (pending invitations add
nothing), and a personal space is `STORAGE_QUOTA_PERSONAL_BYTES` (default 2 GiB).
A total exactly equal to what is left is accepted. The session decides which
limit applies by what it creates: a session that creates documents
(`document_create`, and the older skill-file purpose) is checked against the
limit; a session that adds a new version to an existing document (the purposes
`document_version_create` and `document_version_replace`, which name a document
the person may edit and cannot create one) is checked against the limit plus a
margin, `STORAGE_QUOTA_VERSION_MARGIN_PERCENT` (default 10, 0 to 100) of the
limit, so saving an edit keeps working when the space is full. Past the margin
the save is refused like any upload (`storage_quota_exceeded`). These saves go
through an upload session and get the margin: the web editor's save of a Word
document, an uploaded new version of a document, the replacement of a version,
and the Word add-in's version upload. The Markdown save and documents the
assistant generates are direct writes; they ask the same limit before they write
(see below).
Opening a session also says whether the space the files go to is almost full:
the answer of `POST /upload-sessions` carries `storageLevel` (`"ok"`, or
`"almostFull"` from 80 % of the limit, counting the use before the new files; a
limit of zero is `almostFull`) and `storageSpace` (`{ kind: "personal" | "firm",
id }`), never a figure, so a plain member of a firm learns nothing of the firm's
numbers. Both are said only to a person whose space it is, their own personal
space or a firm they belong to: someone who adds a version to another person's
document gets neither field.
The web shows one notice per batch and per space until the page is reloaded,
and the new files are not held back by it; the Word add-in and the MCP upload
tool ignore both fields. When the use cannot be read the level is `"ok"`.
Copying a document into a project or into skill assets, taking a new
version from another document, the assistant's copies of a document and the
import of a skill add-on are asked at the same door: before any object is
copied the destination space must have room for the stored size of everything
the request adds (all the copies of one request are asked once; a move that
stays inside one space is not asked, because its source is deleted right
after), with the same limit, the same margin for a new version and the same
`storage_quota_exceeded` answer (HTTP 413; the assistant is told the copies
were not made because the storage space is full); a figure that cannot be read
refuses the copy. A copy records the size it was asked with. The copy into a
project, the new version taken from another document and the copy into
skill assets are made inside the object store; the assistant's copies and
the import of a skill add-on download the bytes and upload them again. The
question is not atomic against an upload opened at the same moment. When a space is full, opening a new upload is refused at the limit; saving work already in the product (an edited document, a text edit, a document the assistant generates or a document derived from one already stored) is allowed up to `STORAGE_QUOTA_VERSION_MARGIN_PERCENT` (10 % by default) above the limit and only then refused, with the same message as an upload; a rewrite in place counts only what it adds. These writers ask before they write: the files the assistant generates, the Markdown save, the assistant's tracked edits, the publication of a review's edits and the approved review report export, the documents made by conversion, comparison, split or a note, and accepting or rejecting a tracked change, which replaces the edited version in place or, when that version is sealed, writes a new one. A refused review fails with the same message and publishes nothing; run it again after freeing space.
Two reads report the figures of the use without refusing anything: `GET /user/storage` answers a
person's own personal space, and `GET /orgs/:orgId/storage` answers a firm's space
only to an accepted owner or administrator of that firm; both return
`{ usedBytes, limitBytes }`, the same two numbers the upload check uses.
What counts is the stored file of every document version that still has one,
previous versions included. LiTT has no trash for documents: deleting a document
removes its rows and queues the removal of its files, and deleting a version
clears its stored file and queues its removal, so neither counts any more; PDF
copies and exports do not count. A document archived when its author left the
firm keeps its files and still counts for the firm. A row filed under a
person's personal organization counts in that person's personal space.
Bytes promised by sessions that are still open count until those sessions
finish, are cancelled or expire. One person cannot hold a space for everybody:
what they hold promised and not yet stored is bounded to 2 GiB (one session's
cap) in a firm's space and to a quarter of the personal limit in somebody else's
personal space (HTTP 409, code `uploads_in_progress_limit`: wait for the uploads
in progress or cancel them); in their own personal space only the limit applies. The check and the creation of the session run
in one transaction under a lock on the space, so two sessions opened at the same
moment cannot both pass when together they exceed it. Only a new upload is
refused: opening, downloading, editing, documents the assistant generates and
deleting keep working, saving an edit keeps working up to the margin, and nothing
is deleted.
Playbook source files and the playbook import are not upload sessions and are
not counted. Versions with no recorded size count as zero until
`node dist/jobs/fillVersionSizes.js` has been run by hand at deploy time: it is a
dry run that only reads each stored file's real size and prints counts (found,
object missing, could not read); add `--write` to record the sizes. It sets only
sizes that are empty, deletes nothing and can be run again.

Sessions that update the same mutable document version remain mutually
exclusive. Sessions
expire after 30 minutes, extended by a further 30 minutes each time a file
completes so a slow batch is not destroyed mid-upload, up to four hours from
creation; individual signed URLs expire after 15 minutes and can
be refreshed while the session is pending. These limits are enforced atomically
in PostgreSQL, not only in the browser.

The Express process also runs a durable upload-processing pool. By default,
each backend replica claims up to 8 jobs concurrently while PostgreSQL limits
each user to two active jobs across all replicas. Override these defaults with
`UPLOAD_PROCESSING_CONCURRENCY` (capped at 64) and
`UPLOAD_PROCESSING_MAX_RUNNING_PER_USER`. One loop per replica claims for the
whole pool, so the pool size does not change idle query load. When the API and
the worker share a process (`WORKERS_MODE=thread` or `inline`), the API signals
the worker as it queues a job and the worker signals itself when a retry comes
due, so jobs are claimed at once and the empty queue is only polled as a
backstop, slowing from once a second to once every 15 seconds. A standalone
worker process (`WORKERS_MODE=none`) hears no signal and polls once a second.
With several replicas, a job is claimed at once by the replica that queued it;
only when that replica's pool is full does it wait for another replica's next
poll, at most 15 seconds. Workers claim jobs
with database leases, retry a failed file up to three times, and clean expired,
cancelled, and terminally failed temporary objects. A single document
conversion is killed after `UPLOAD_CONVERT_TIMEOUT_MS` (default 120000, clamped
to 10000-600000) and a worker stops renewing its lease after
`UPLOAD_JOB_WALL_CLOCK_MS` (default 900000, clamped to 60000-3600000) so a
wedged job is recovered by another worker instead of holding its slot. Terminal session metadata is retained
for seven days so clients can inspect outcomes, then deleted in bounded cleanup
batches.
Deployments must therefore run `backend/src/index.ts`
(the normal `npm start` entry point), rather than importing the Express app
without starting its worker.

Model-provider keys can be configured globally in `backend/.env` or per user
under **Settings > API Keys**. A personal key takes
precedence over the matching globally configured key; removing the personal
key restores the global key as the fallback.

### Error logging

The backend, web app and Word add-in send no telemetry to third parties other than error reports to LiTT's own Sentry projects, only when a DSN is set (`docs/observability.md`).
Failures are written to each process's own log through the redaction helpers
in `backend/src/lib/safeError.ts`, and users see the classified message from
`userFacingError`.

## Authentication email

Supabase Auth sends signup, email-change, and password-recovery messages.
Configure production SMTP in the Supabase dashboard; LiTT does not require a
Resend API key for these messages.

In **Authentication > URL Configuration**, set the Site URL to the deployed
frontend origin and add that origin's `/auth/callback` URL to the redirect
allow list. For example:

```text
https://your-mike.example/auth/callback
```

Enable email confirmation for production signups. Keep secure email change
enabled so Supabase requires confirmation from both the current and proposed
addresses. Set the minimum password length to 10; this applies when passwords
are created or changed and does not invalidate existing shorter passwords. The
same callback handles signup confirmation and confirmed email changes before
sending the user to the appropriate LiTT page when the stack uses GoTrue's
default templates (the local stack). In production the recovery, signup
confirmation and email-change templates do not use it: they link to
`/auth/confirm?token_hash=…&type=recovery|signup|email_change`, which the person
confirms with a button and the backend verifies server-side
(`POST /api/auth/verify-otp`), so the link works in any browser. A `signup`
value opens a session only for an account that registered itself: one an
invitation created is refused as a wrong value is, and in invitation-only mode
`signup` is refused before GoTrue is asked, so after switching to invitation-only
mode, sign-up confirmation mails sent before the switch no longer open a session
(the person needs an invitation). GoTrue caches
templates for up to 10 minutes: restart `auth` after deploying new templates.

Every link GoTrue mails carries a value derived from a numeric one-time code.
The stacks in this repository set `GOTRUE_MAILER_OTP_LENGTH=10` (`otp_length`
in `backend/supabase/config.toml`), the longest code GoTrue v2.189.0 accepts;
its default is 6. The validity (`GOTRUE_MAILER_OTP_EXP`, 24 hours by default)
is left unchanged because invitations are often opened hours after they are
sent. Links mailed before the setting changed keep working until they expire.

Review the Supabase email templates after changing the public Site URL, and
test every link against the deployed frontend before inviting users. Existing
deployments must also apply the latest migration so confirmed email changes are
mirrored into `user_profiles`.

## Google authentication

Create a **Web application** OAuth client in Google Auth Platform. Its
authorized redirect URI is the Supabase Auth callback shown on the Google
provider page, not LiTT's frontend callback. For hosted Supabase it normally
has this form:

```text
https://<project-ref>.supabase.co/auth/v1/callback
```

Enable Google under **Supabase > Authentication > Providers**, then enter the
Google client ID and secret. In **Authentication > URL Configuration**, allow
both deployed LiTT clients:

```text
https://your-mike.example/auth/callback
https://your-word-addin.example/oauth-dialog.html
```

The Word add-in completes authentication in an Office Dialog. The dialog gives
the task pane only an opaque, short-lived, single-use handoff ticket. The task
pane redeems it through the same-origin add-in proxy, and the backend writes its
HttpOnly cookie. No Supabase access or refresh token enters add-in JavaScript or
OfficeRuntime storage. The add-in also does not retain Google's provider access
token or request Google Drive or Gmail access.

The login and signup pages show "Continue with Google" unless the auth service
has Google off. The backend asks GoTrue's own `GET {SUPABASE_URL}/auth/v1/settings`
(`external.google`, 2-second timeout, a real answer cached for one minute), so
the setting is `GOTRUE_EXTERNAL_GOOGLE_ENABLED` (or the Supabase provider
switch) and nothing else needs to match it. The public `GET /api/auth/providers`
passes on only that boolean, or `null` when GoTrue can't be asked; the button is
hidden only on `false`, and while the answer is pending, `null` or unreadable it
stays. With both Google and SSO off, the "or" divider goes too.

## Enterprise SSO (SAML)

Self-hosted LiTT can use SAML providers registered in Supabase Auth (GoTrue),
including Okta, Microsoft Entra ID, and Google Workspace SAML. The login page
offers an SSO entry point; the backend permits the flow only when SSO is
enabled. The existing email/password and Google methods remain available; this
feature does not enforce SSO-only access.

### Configure GoTrue

For the Compose GoTrue service, uncomment the SAML environment entries in
`docker-compose.yml`. Set `GOTRUE_SAML_ENABLED=true`, provide
`GOTRUE_SAML_PRIVATE_KEY`, and set `GOTRUE_SAML_EXTERNAL_URL` to the public Auth
base URL, for example `https://auth.example.com/auth/v1`. The `/auth/v1` suffix
is required behind the Compose gateway: GoTrue appends `/sso/saml/acs` and
`/sso/saml/metadata` to this base. Keep `SUPABASE_PUBLIC_URL` as the gateway
origin. Configure these values in the root Compose `.env` or shell environment;
`backend/.env` is loaded by the backend service, not the Auth service.

The pinned GoTrue version expects a standard base64-encoded **PKCS#1 DER RSA
private key** (at least 2048 bits), not PEM or PKCS#8. With OpenSSL 3:

```bash
umask 077
openssl genrsa -traditional -out saml-private.pem 2048
openssl rsa -in saml-private.pem -traditional -outform DER -out saml-private.der
openssl base64 -A -in saml-private.der -out saml-private.base64
```

Put the base64 file's contents in `GOTRUE_SAML_PRIVATE_KEY` using your deployment
secret store. Keep the key stable across restarts and replicas; rotating it
requires updating the IdP's trust configuration. Keep all key files outside the
repository. Restart the Auth service after configuring SAML.

In GoTrue, set `GOTRUE_SITE_URL` to the deployed frontend origin and restrict
`GOTRUE_URI_ALLOW_LIST` to the frontend's `/auth/callback` URL (plus existing
required callbacks). Replace the permissive local Compose allowlist for a
public deployment. For hosted Supabase, use its SAML provider setup and URL
configuration instead of configuring GoTrue container variables.

### Register an identity provider

Import the service provider metadata from:

```text
https://auth.example.com/auth/v1/sso/saml/metadata
```

Use its entity ID/audience and assertion consumer service (ACS) URL in your
IdP. The ACS is `https://auth.example.com/auth/v1/sso/saml/acs`, not LiTT's
frontend callback. Configure the IdP to supply an email attribute and assign
the intended users or groups to the application.

For example, create a SAML 2.0 application in Okta, set its Single sign-on URL
to the ACS and Audience URI to the metadata entity ID, and add an `email`
attribute containing the user's email. Obtain the IdP metadata URL. Entra ID
enterprise applications and Google Workspace custom SAML applications use the
same service provider metadata; export their IdP metadata XML if they do not
provide a publicly fetchable HTTPS metadata URL.

Register the provider through GoTrue's admin API from a trusted administrative
machine. Replace these placeholders; the bearer token must be an administrative
`service_role` JWT, never a browser credential:

```bash
curl --fail-with-body --request POST \
  'https://auth.example.com/auth/v1/admin/sso/providers' \
  --header 'Authorization: Bearer <SERVICE_ROLE_JWT>' \
  --header 'apikey: <SERVICE_ROLE_JWT>' \
  --header 'Content-Type: application/json' \
  --data '{
    "type": "saml",
    "metadata_url": "https://idp.example.com/app/metadata",
    "domains": ["example.com"],
    "attribute_mapping": {"keys": {"email": {"name": "email"}}}
  }'
```

Use `metadata_xml` instead of `metadata_url` when importing XML. Match the
attribute mapping to the IdP's actual attribute name. The `domains` field maps
an exact domain to this provider; add all domains your users will enter. List
providers with `GET /auth/v1/admin/sso/providers`; use
`PUT /auth/v1/admin/sso/providers/<provider-id>` to update an existing provider
instead of repeating creation. Keep admin access restricted.

### Enable LiTT and verify sign-in

Set these in `backend/.env` (or the backend service environment), then restart
the backend. No frontend rebuild is needed:

```dotenv
SSO_ENABLED=true
SSO_ALLOWED_DOMAINS=example.com
```

`SSO_ENABLED` defaults to false and enables only with `true` (case-insensitive).
The login page asks the public `GET /api/auth/providers` (`{ "sso": boolean,
"google": boolean | null }`, nothing else) and hides "Continue with SSO" only when it answers `false`; while
the answer is pending, or if the read fails, the button stays. The SSO screen
asks for a company email and uses its normalized domain to find the matching
provider; the email itself is not sent to GoTrue during provider
discovery. `SSO_ALLOWED_DOMAINS` is an optional comma-separated list of exact
domains. Use DNS names, or punycode for international domains, without URLs or
wildcards. Invalid domain settings fail closed. Omitting the allowlist permits
any domain registered in GoTrue.
The allowlist controls LiTT's sign-in initiation, not account authorization or
direct access to GoTrue; enforce membership and access policy at the IdP and
Auth service.

LiTT calls GoTrue's `/sso` API using the server-side Supabase SDK, which sends
`skip_http_redirect: true` and a PKCE challenge. After IdP authentication,
GoTrue redirects to LiTT's existing `/auth/callback`; the backend exchanges
the code using its HttpOnly verifier cookie and establishes the normal session.
Start sign-in from LiTT in the same browser; IdP-initiated flows are outside
this integration. The Word add-in's existing authentication remains unchanged.

Before inviting users, verify the metadata contains the public ACS URL, try
both an assigned and an unassigned IdP user, confirm return to onboarding or
the app, and confirm logout and an unapproved domain behave as expected. SAML
identities can be separate accounts from existing email/Google identities; do
not assume matching emails link accounts or transfer project access.

Cloudflare Access or IAP in front of LiTT is complementary perimeter access
control. It does not establish LiTT's Supabase session and is not a substitute
for this SAML integration. Ensure the IdP/browser can reach the required SAML
endpoints through any perimeter controls.

References: [Supabase signInWithSSO](https://supabase.com/docs/reference/javascript/auth-signinwithsso),
[GoTrue SSO API](https://github.com/supabase/auth/blob/v2.189.0/internal/api/sso.go),
[SAML configuration](https://github.com/supabase/auth/blob/v2.189.0/internal/conf/saml.go),
and [provider administration](https://github.com/supabase/auth/blob/v2.189.0/internal/api/ssoadmin.go).

## Install and run

Install dependencies:

```bash
npm install --prefix backend
npm install --prefix frontend
npm install --prefix word-addin
```

For development, start the packages in separate terminals:

```bash
npm run dev --prefix backend
```

```bash
npm run dev --prefix frontend
```

For production, build both packages and run their `start` scripts through your
process manager or deployment platform:

```bash
npm run build --prefix backend
GIT_SHA=$(git rev-parse HEAD) npm run build --prefix frontend
```

A production frontend build needs the full commit SHA in `GIT_SHA` for the
"Código fuente" link (AGPL §13); build from a clean, committed tree so the
link points at the code that runs. See `deploy/prod/README.md`.

If port 3001 (or `PORT`) is already taken, for example by the Docker Compose
backend, the backend reports the bind failure and exits instead of starting
without a listener.

### Running the backend image

The backend image sets `NODE_ENV=production`, so it refuses to start unless
`FRONTEND_URL` and `API_PUBLIC_URL` are set to `https` URLs (and
`WORD_ADDIN_URL`, when set, is too). That default is deliberate: an image
deployed without `NODE_ENV` must not quietly issue non-`Secure` cookies.
Docker Compose overrides it with `NODE_ENV=development` and local `http` URLs,
which is why `docker compose up` works without TLS.

The image contains no `.env` file. Pass the backend environment explicitly:

```bash
docker build -t mike-backend --build-arg GIT_SHA=$(git rev-parse HEAD) \
  -f backend/Dockerfile .
docker run --rm -p 3001:3001 --env-file backend/.env \
  -e NODE_ENV=production \
  -e FRONTEND_URL=https://app.example.com \
  -e API_PUBLIC_URL=https://app.example.com/api \
  mike-backend
```

To try the image on your own machine over plain `http`, pass
`-e NODE_ENV=development` with `http://localhost` URLs instead. When required
settings are missing, the fatal startup message lists each variable and
repeats this choice.

The repository includes Dockerfiles for the backend, frontend, and Word add-in.
Build and run the production add-in host with its public URLs baked into the
static bundle and its private backend origin supplied only at runtime:

```bash
docker build -t mike-word-addin \
  --build-arg GIT_SHA=$(git rev-parse HEAD) \
  --build-arg REACT_APP_WEB_APP_URL=https://app.example.com \
  --build-arg WORD_ADDIN_PUBLIC_URL=https://word.example.com \
  -f word-addin/Dockerfile .
docker run --rm -p 3200:3200 \
  -e WORD_ADDIN_BACKEND_ORIGIN=http://backend:3001 \
  mike-word-addin
```

Put an HTTPS ingress or reverse proxy in front of port 3200. The included host
serves `dist/` and streams `/api/*` to the backend while preserving cookies,
`Set-Cookie`, `Origin`, request bodies, and SSE responses. If the proxy should
supply the client address for rate limiting, it must send one address and the
shared `LITT_EDGE_SECRET`; see
[Client address behind a reverse proxy](#client-address-behind-a-reverse-proxy).

## Background jobs and Redis

LiTT runs durable background jobs (document conversion, tabular extraction,
audit recording, account deletion, storage cleanup, export builds) through one
of two interchangeable transports:

- **With Redis** (`REDIS_URL` set): jobs are delivered instantly through
  BullMQ, and tabular reviews stream live progress over Redis pub/sub. The
  bundled Docker Compose stack ships a Redis service and enables this by
  default for new installs.
- **Without Redis**: the same jobs run through a Postgres-backed queue
  (`db_jobs`, created by the schema/migrations) with a polling worker. No
  extra infrastructure is required — an existing deployment that upgrades in
  place keeps working with no configuration changes and no Redis. Progress
  streaming falls back to short database polls.

The transport is selected automatically; `QUEUE_DRIVER=postgres` forces the
database queue even when `REDIS_URL` is set.

By default, workers run in a worker thread inside the backend process, so no
extra process management is needed. To run them on separate hardware, start
`node dist/worker.js` (any number of instances — work is partitioned safely)
and set `WORKERS_MODE=none` on the API process. The compose file contains a
commented `worker` service demonstrating this.

### Document lifecycle migration

Apply `20260914_01_document_lifecycle.sql` before deploying the backend that uses
its version RPCs. Fresh installs include it in `backend/schema.sql`;
`backend/scripts/migrate.sh up` and Compose's `db-init` service apply it
during upgrades. Do not remove pending
`document.cleanup` jobs: they retain the object keys needed to finish erasure.
The migration makes both queue claim paths recover failed cleanup jobs, including
ones rejected by an older worker during rollout, and exhausted stale claims.
Keep failed cleanup rows as well as pending ones; upgraded workers reclaim them.

Backend and frontend Docker build contexts are now the repository root, so both
can compile against `packages/contracts`. For a manual backend image build use
`docker build -f backend/Dockerfile --build-arg GIT_SHA=$(git rev-parse HEAD) -t mike-backend .`
from the root of a clean checkout (the build fails without a full `GIT_SHA`).

Each image reads only what its Dockerfile copies: the frontend image contains
`frontend/`, `packages/contracts`, `packages/ui` and `packages/client`; the
add-in image holds `word-addin/`, the same three packages,
`frontend/public/icons` and `frontend/src/app/fonts`, which its bundle includes. In the frontend image
`next build` type-checks `frontend/tsconfig.build.json`, which excludes test
files, so test fixtures and sibling applications never become build inputs. LiTT
CI builds no images (to limit Actions usage): build every image you deploy
from the repository root before the deployment (LiTT's production package
builds the backend and frontend in
[`../deploy/prod/README.md`](../deploy/prod/README.md) §1), so a source change
that reaches outside a build context fails there instead of on the target.
`frontend/src/__tests__/architecture.test.ts` is the fast check that runs on
every change.

## Deployment safety

- Generate unique, high-entropy signing and encryption secrets.
- Use production Supabase credentials rather than the local demo values.
- Keep backend secrets out of `NEXT_PUBLIC_*` variables.
- Configure spending limits for model-provider keys where supported.
- Confirm LibreOffice is available to the backend and worker if document
  conversion is enabled. The backend Docker image and `backend/nixpacks.toml`
  install it; elsewhere the backend looks on `PATH`, in the usual Linux
  locations, and in `/Applications/LibreOffice.app` on macOS. Set
  `SOFFICE_BINARY_PATH` to the `soffice` executable for any other location.
  Without it, Word and presentation uploads are kept without a PDF rendition
  and the worker logs `conversion_unavailable` once per upload.
- Confirm the backend can reach the object store with the configured `R2_*`
  credentials before accepting uploads. When it cannot, completing an upload
  answers 503 and the server log names the failing storage operation and the
  store's own error (for example `ECONNREFUSED`, `InvalidAccessKeyId`, or
  `NoSuchBucket`); clean-up deletes of temporary upload objects are reported
  once per upload as warnings.
- Review storage, logging, retention, and deletion behavior before processing
  confidential documents.

See [Safe local testing](safe-local-testing.md), the [security policy](../SECURITY.md),
and [Troubleshooting](troubleshooting.md) for related guidance.
