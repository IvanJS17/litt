# Capacity and practice areas of a person

**Status:** Donna layer 3, slice C3-1. Stores and shows the values; nothing
reads them yet to suggest or count (the slices after it do). No flag.

A person of a firm has two values the firm records about their work:

- **Capacity:** how many open requests (see [matter requests](matter-requests.md))
  they can carry at once, a whole number from 1 to 50, or none.
- **Practice areas:** up to five of the practice areas in the firm's profile
  ([firm profile](firm-profile.md)). A name the profile does not have is refused.

Capacity counts **requests, never hours**. No column or field holds time,
rates or ratings, and the values are not sent to any AI (a test compares the
tables and the replies).

## Who sees and who changes

| Who | Reads | Writes |
| --- | --- | --- |
| The person | their own values, and who changed them and when | nothing (a member does not edit their own) |
| An owner or admin of the firm | everyone's | everyone's, their own included |
| A pupil's current mentor ([training](training.md)) | their pupils' | their pupils' |

Anybody else gets `404` for another person's values. A member who tries to
change their own gets `403 capacity_not_editable`. Changing them asks for the
second factor when the account has one, like the firm's other settings.

Where it shows: Settings of the firm > General, section «Mi capacidad» (My
capacity), under the request types. It says the values are work data of the
firm, that they use fixed rules and no AI, and that it is not a performance review.

## API

- `GET /orgs/:orgId/capacity`: the reader's own values (`mine`), their
  changes (`history`, newest first, at most 20, each with who and when), the
  firm's practice areas (`practice_area_options`) and the people the reader may
  change (`people`; empty for a plain member).
- `PUT /orgs/:orgId/capacity/members/:userId` with
  `{ "open_cap": 1..50 | null, "practice_areas": [...] }`. `400` with
  `capacity_out_of_range`, `capacity_area_unknown`, `capacity_too_many_areas`
  or `invalid_request`.

## Storage

`person_capacity` (current values) and `person_capacity_history` (one row per
change: who, when, the values after it), both written only through
`set_person_capacity`, which does the two writes in one transaction and writes
nothing when the values did not change. The history is **insert-only**: an
`UPDATE` is always refused and a `DELETE` is refused while the person is a
member of the firm. Both go with the membership (leaving, removal, account
erasure or deleting the firm). RLS is on and the browser roles have no grant.
Each change is also an event in the firm's audit log (`person_capacity.set`,
with the firm and the person, never the values).
