# Organization offboarding

**Status:** Shipped in production (shipped by deploy `20261117a`); no flag.

Removing a member, leaving an organization and deleting an account use the
same organization content rules. Account deletion applies them to every team
organization before deleting personal workspace data and the authentication
account. An organization never acquires someone's personal workspace.

| State after departure | Result |
| --- | --- |
| Another item owner remains | Keep the item and its existing owners. |
| Public or shared with remaining members, without another owner | Transfer to one selected member; default to a remaining organization owner. |
| Private and unshared, without another owner | Archive for 30 days, then permanently delete. |

The rules cover projects, workflows, standalone chats, tabular reviews and
uploaded library documents. Project and workflow contents follow their parent.
Library files referenced by retained conversations or reviews are retained too.
Recovering archived work also recovers its archived library dependencies when
those dependencies are still within their recovery period.

Only organization owners can list, reassign or permanently delete archived
work, under **Organization settings → Members → Departed**. That view lists one
row per departure (the person, when they left, and when their work is deleted),
which opens into the types of work and then the items, so an owner can hand
over or delete everything a person left, one type, or a selection. A departed
member whose account has since been deleted is listed as a former member,
without a name. Reassigning assigns an owner and removes the expiry date.
Reassigning and deleting archived work both require the second factor when
the owner has enrolled one. Archived content is excluded from ordinary access,
including access by organization owners; it must be reassigned first. Removal previews show counts for private work and never
expose its titles to administrators.

Connectors a member added for the organization (MCP servers, Google Drive,
Gmail and Calendar) belong to them alone and are
deleted, with their stored credentials, when they leave or are removed. Their
Personal connections are unaffected.

Admins can remove ordinary members and transfer their shared work. They cannot
manage the private archive or remove organization owners/admins. The last owner
must appoint another owner or explicitly delete the organization, even when the
organization is empty. No editor is automatically promoted to organization
owner.

## Matters

A matter's work belongs to its team, not to the person who created it (owner
decisions of 2026-11-07). The rules above do not move or archive a matter's
project; instead:

- The active team of a private matter reaches its project with each member's
  matter role (matter owner → owner, editor → editor, viewer → viewer),
  whatever the project's own visibility. Nobody else does: being an
  organization owner or admin gives no access to a private matter. The
  database keeps this access in step with the team, so adding, promoting or
  removing a member changes it in the same transaction.
- A departing member leaves every matter team in the organization. When they
  were the last active owner of a private matter, the active teammate with the
  highest role becomes its owner (editor before viewer, the earliest member on
  a tie). With no teammate left, the successor chosen for the departure (by
  default an organization owner) becomes its owner.
- An organization owner or admin can name any current member of the firm,
  themselves included, as the owner of a matter **left without an active
  owner** (`POST /matters/:id/owner`). A matter that still has an active owner
  is refused (409 `matter_has_owner`) and nobody's role changes: naming never
  displaces or demotes an owner, so neither an owner nor an admin can take a
  private matter from its team by naming themselves. The database enforces
  this rule. Naming someone else gives the person naming nothing. A member of
  another firm, or one who is deleting their account, cannot be named.
- Owners and admins can list the firm's matters without an active owner
  (`GET /matters/without-owner?org=…`). The list shows the CM number, the
  creation date, the last owner and the team size, never the matter's title.
- Every succession (`matter.owner_succeeded`) and appointment
  (`matter.owner_assigned`) is an insert-only audit event with the
  organization, matter, new owner and reason, and no title or content. An
  appointment also records the matter's last owner (`last_owner_user_id`,
  null when it never had one).

Public matters keep their rules, with one addition: when the creator of a
private project inside a public matter leaves, that project passes to the
matter teammate with the highest role (the earliest on a tie), or to the
successor chosen in the departure when the matter has no teammate left
(`20261108_10_litt_public_matter_project_succession.sql`). The matter itself
is unchanged and owners and admins do not inherit the project by their role.
While a matter is private its project is open only to the matter's team. When
the matter is made public nothing is rewritten: the project's own visibility
and the access entries on it stay as they are, and later
changes to the team no longer move them. What changes is that the team is no
longer the only door: the project's own rules decide, so its creator (while
still a member of the organization), an organization owner (when the project
is visible to the organization, or has no owner left) and anyone holding an
access entry that grants a role can open it. An entry that denies closes it to
its holder, unless the holder is its creator or such an organization owner.
When the project is visible to the organization, every other member of the
organization has the editor role, except a member holding an access entry of
their own, who has that entry's role (or none, when it denies). Before making
a matter public, review who those rules admit and remove what is not wanted.
The application has no function to change a matter's visibility; it is done in
the database.

The screens for these actions are pending
(TD-029). Apply these migrations, in order, before deploying the backend:

1. `20261107_70_litt_matter_succession.sql`: matter succession; it also gives
   the teams of existing private matters their project access.
2. `20261108_10_litt_public_matter_project_succession.sql`: the departure
   trigger that passes the private project of a public matter on.
3. `20261108_20_litt_public_matter_project_succession_audit.sql`: audits each
   such succession (`matter.private_project_succeeded`, ids only) and adds the
   `member.projects_succeeded` exit-log event. The exit log's
   `member.departed` `transferred` counts only the items handed to the
   departure's successor; projects passed to a matter team are reported in
   `member.projects_succeeded`, not in that count.

## Training data

Training (see [`training.md`](training.md)) is learning data of one person in
one organization. It follows the membership, not the work: when someone leaves,
is removed or erases their account, the database deletes with their
`org_members` row every `training_*` table that holds their learning (mentor
and pupil rows, stages, turn notes, work reviews, defenses, urgency passes,
backing checks, review audits, full readings, retakes, criteria contrasts and gym attempts),
Word and tabular notes included. Nothing of this is handed over or archived;
it is not part of the departure rules above. A mentor with pupils cannot leave
until they are released or moved (`training_mentor_has_pupils`).

What stays: the insert-only audit events (ids only), the approvals of document
versions (`training_version_approvals`, evidence about a document and not about
a person's learning), the firm's criteria (`firm_criteria`), whose author
shows as «usuario eliminado» when the account goes, and the mentors' gym cases
(`training_gym_cases`), whose `created_by` becomes null when the account goes. The same list decides what
the account export carries: `buildJsonExport.trainingCoverage.test.ts`
discovers every `training_*` table of the schema and fails when one is neither
exported under `training.*` nor excluded with a reason, nor deleted with the
membership.

Withdrawing an invitation (an organization's or the platform's) also removes
the sign-in account that invitation created, when that account is plainly
unused: invited by email, never confirmed, never signed in, a member of no firm (the personal
organization every account owns does not count as one), not an
administrator address and without another live invitation. Any other account
is left as it is. If the identity service cannot be asked, nothing is withdrawn
and the administrator can try again. An invitation that merely expires is not
swept: only a withdrawal retires the account.

An account whose invitation link was opened and that never finished (it has
accepted no Terms, has not finished onboarding, belongs to no firm, is not an
administrator address, has no other live invitation and was made through an
invitation rather than registered by the person) is blocked, not deleted,
when the invitation is withdrawn: the identity service bans it, which ends its
sessions and refuses its sign-in, and the account's `app_metadata` carries
`litt_blocked: "invitation_withdrawn"` (`lib/accountBlock.ts`). The block is
written before the invitation is removed; if it cannot be written nothing is
withdrawn. Once the invitation is removed (or, for a firm invitation, marked
cancelled) the same question is asked again with it gone, so that two
invitations for the address withdrawn at about the same time still leave the
account blocked; if that second look fails the request answers a failure, the
invitation is already gone and repeating the withdrawal is not possible, and the
account stays in the state the first look left it. An account that was already
blocked for another reason is left as it is: no mark and no audit row are
written for it, and the withdrawal goes on. Nothing the account stored is
deleted. Creating or resending an
invitation for the address lifts the ban only when that mark is present: the
invitation is written first and the ban lifted after, and if it cannot be
lifted the request fails and the account stays blocked (a firm invitation can
be re-sent; a platform invitation has no re-send, so the way through is to
withdraw it and invite again). A ban without the mark
is never lifted by an invitation. The sign-in of a blocked account is answered
as refused credentials are. A block or a lift that is written also writes an
audit row; if that row cannot be written the block or the lift still stands.

## Joining during signup

After signing up and verifying their email, a user can view and accept pending
organization invitations on a separate third onboarding screen, after profile
and legal practice details. Each invitation shows
the organization, offered role and inviter. Accepting selects that organization
for the end of setup; it does not complete onboarding or remove the user's
personal workspace. Users can continue setup without accepting and decide later
in Settings → My firms. Invitation details are never looked up from an
unverified email entered into the signup form.

## Transactions and operations

`remove_org_member` rechecks permissions under an organization lock. Its
membership-deletion trigger transfers or archives content and revokes the
departing member's ownership and grants in the same transaction.
`request_account_deletion` atomically offboards all team memberships, inserts
the account deletion job and sets `account_deletion_requested_at`. API
authentication refuses further access while deletion is pending. The worker
deletes personal data before the authentication account and can safely retry.

`org_departure_events` records transfers, archives, recoveries, deletions and
expiry in their database transactions. These organization records survive the
departing account's deletion and contain no copied email or private item title.

The worker maintenance sweep expires archives in batches of 100, beginning
30 seconds after worker startup and repeating on `STALE_SWEEP_INTERVAL_MS`.
Recovery stops at the expiry timestamp even if a sweep is delayed. Document
deletion uses the existing durable document-cleanup queue. Run a worker runtime
when the API uses `WORKERS_MODE=none`; otherwise scheduled expiry will not run.

Apply `20261013_05_org_departure_retention.sql` and
`20261013_06_org_departure_listing.sql` before deploying this backend.
Fresh installations already include it in `backend/schema.sql`. The migration
cannot recover private content deleted under the previous removal policy.

The PostgreSQL regression suite creates and drops its own disposable database:

```bash
MIKE_TEST_POSTGRES_CONTAINER=supabase_db_backend npm test --prefix backend -- \
  src/__tests__/integration/orgDepartureRetention.postgres.test.ts
```

## Organization audit log

Owners and admins open **Organization → Audit log**. It uses the
same table, date selector, type/status/application filters, search, scrolling,
event details and export modal as **Settings → My Activity**. It has no entry in the
account dropdown. CSV exports preserve the selected organization and filters,
include its ID, and contain up to 2,000 events; narrow the period for larger logs.
Authorization is rechecked when listing, queuing, building and downloading.

**Settings → My Activity** is the person's own actions across every workspace.
For someone with an organization, each row names its workspace (Personal or the
organization's current name, still shown after they leave it) and a workspace
filter narrows the list and its export to one. The CSV adds `workspace` and
`organization_id` columns. The organization audit log is one workspace and has
neither.

Events carry an immutable organization identifier independent of the actor's
current membership and the continued existence of a resource. Creation is
recorded after its owner membership succeeds. Deletion, restoration, purge and
member-departure events are recorded in their database transactions. The
migration backfills associations from recorded organization/resource IDs;
events whose source has already disappeared without recorded scope remain
unattributed. It does not guess from current memberships or invent past
creation events.

Audit access does not grant content access. Titles, details and links for
inaccessible private work are redacted before search, sorting and CSV export.
Account erasure removes personal history and anonymizes the actor on retained
organization events. It also withdraws every invitation addressed to the
erased address: pending organization invitations are cancelled and platform
invitations are deleted, so the address no longer appears in the platform
administrator's list and admits nobody.

## Deleting and restoring an organization

An owner can delete a nonempty team organization from its General settings.
This immediately removes it from workspace lists and blocks normal access,
including creator access, invitations and new content. Existing content,
memberships and settings remain recoverable for 30 days. Personal workspaces
cannot be deleted through organization endpoints.

Owners restore from **Settings → My firms → Recently deleted**. The
screen shows the exact recovery deadline. Restoration requires MFA when the
owner has enrolled it. Admins, members and outsiders cannot restore an
organization. Restoration preserves existing roles and item permissions;
previously archived departed-member work stays archived and its independent
expiry continues to apply. Repeating deletion does not extend the deadline.

After the deadline, restoration is refused even if maintenance is delayed.
The worker's regular maintenance sweep permanently removes expired
organizations in bounded transactions. It uses the same organization lock as
restore, so recovery cannot race a purge. Document-version deletion enqueues
existing durable storage cleanup; storage outages can be retried. A worker
runtime must be running to perform expiry and drain cleanup jobs.

Apply `20261014_03_organization_audit_lifecycle.sql` before deploying these
API/UI changes. The complete fresh-install schema includes the same changes.
No additional service or production dependency is required.


## Access to active private organization content

Owners open active private organization items from **Organization → Audit log →
Event details**, using the footer's Open button. There is no separate Private
Content page; its former URL redirects to the audit log. Projects, workflows,
chats, reviews and documents are supported. Personal workspaces are excluded.
Admins do not receive private access automatically; existing explicit private
content permissions continue to apply. The permissions API remains available,
but the UI for granting new admin permissions is intentionally omitted with the
removed Private Content page.

Permission allows discovery of organization item names and their owners. It
does not grant ordinary content access until the event's **Open** button is
selected. That action atomically saves a read-only opening and an audit event;
an audit failure leaves no opening. Existing sharing rights continue to apply.
Referenced documents are included only while they remain in the same
organization. Archived items still require the separate offboarding recovery
process.

**End access** removes the explicit opening. Permission revocation, demotion,
departure, item archival or ownership/scope changes and organization deletion
also remove openings; restoring a role or item does not restore old openings.
The server rechecks membership, permission and item scope on every read. Audit
entries record permission changes, openings and voluntary endings. Admins
without permission cannot see other actors' private-item titles in those events.

Apply `20261014_04_org_private_content_access.sql` and
`20261014_05_audit_private_content_access.sql` before deploying the backend.
The fresh schema includes the same changes. Verify the database rules in a
disposable local database:

```bash
MIKE_TEST_POSTGRES_CONTAINER=supabase_db_backend npm test --prefix backend -- \
  src/modules/orgs/__tests__/orgs.privateContent.postgres.test.ts
```


The audit pagination and lifecycle review fixes ship in
`20261014_07_org_lifecycle_review_fixes.sql` and
`20261014_08_paginate_organization_audit.sql`. Apply all pending migrations
before deploying the backend. Organization username searches stay within the
organization's audit actors, and ordinary pages resolve resource access only
for the selected events. Sensitive title searches and sorts redact first.

## Second factor on organization changes

Every change under `/orgs/:orgId` goes through `requireOrgMutation` in
`backend/src/modules/orgs/orgs.routes.ts`: sign-in, the personal-organization
refusal and `requireMfaIfEnrolled`. When the acting account has a second
factor enrolled and has not verified it in the current session, the API answers
`403 mfa_verification_required` and writes nothing. The web app then asks for
the code and repeats the action. Accounts without a second factor are not
asked. This covers renaming, the logo, roles, removing members (leaving the
organization oneself included), invitations (create, cancel, resend), archive
recovery and deletion, the scan classes and every firm setting. Reads keep
plain sign-in. `orgs.routes.stepUp.test.ts` fails if a write route is added to
that router without it; routes that other modules mount under `/orgs/:orgId`
are outside that test. The
platform invitation routes (`/platform/invitations`) follow the same rule.
