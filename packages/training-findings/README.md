# Shared training-findings cases

`cases.json` is the conformance suite for how the closing block of a
verification task, a fenced `litt-findings` block with a JSON list of
`{ where, finding, source }`, is read (see `docs/training.md`, "The findings of
a review task"). It is data, not code: it has no build step and nothing
imports it at runtime.

The rule exists in two places, on purpose:

| Copy | Used for |
| --- | --- |
| `readFindingsBlock` in `backend/src/lib/trainingTurn/verification.ts` | authoritative: the server stores the findings it reads and the status of the turn |
| the card's reader in `packages/client/src/trainingFindings.ts` | the assistant message shows the same list, never the raw block |

The backend builds with plain `tsc` and cannot import `packages/client`, so both
suites walk this file and compare their `limits` with it. Changing one copy
without the other fails CI.

Each case has a `reply` (or a `generate.count` for a long list), the expected
`status` (`parsed`, `unparsed` or `none`) and the expected `findings`.
