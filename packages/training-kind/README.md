# Shared training-kind cases

`cases.json` is the conformance suite for the fixed rules that propose whether
a pasante's message is a **criterion** question (it owes their own approach
first) or a **verification** task (mechanical checking: no approach owed; see
`docs/training.md`, "Verification tasks"). It is data, not code: it has no
build step and nothing imports it at runtime.

The rule exists twice, on purpose (the same pair holds `proposeTabularKind` and `proposeAssistantKind` below):

| Copy | Used for |
| --- | --- |
| `proposeMessageKind` in `packages/client/src/trainingKind.ts` | the composer shows the proposal before sending, without calling anything |
| `proposeMessageKind` in `backend/src/lib/trainingTurn/kind.ts` | authoritative: the server recomputes it and records `proposed_kind`; it never believes the client |

The backend builds with plain `tsc` and cannot import `packages/client`, so the
two copies are kept honest by this file: `packages/client/src/trainingKind.test.ts`
and `backend/src/lib/trainingTurn/kind.test.ts` both walk it, and both compare
their word lists with `lists`. Changing one copy without the other fails CI.

## The rule

The text is lower-cased, accents are removed and punctuation becomes a space,
so a word list entry matches whole words or whole phrases only. A one-word review verb also matches when one of the locale's `enclitics` closes it («revísalo» is «revisa» + «lo»: one rule, not a list of forms). Then:

```
verification  if  no judgment cue
              and ( (verbs >= 1 and objects >= 1)  or  (documents >= 2 and verbs >= 1) )
criterion     otherwise
```

When in doubt the answer is criterion: a wrong criterion costs one approach, a
wrong verification costs a chance to build judgment. `locale` picks the lists
(`en-*` uses en-US; anything else, es-MX).

## Format

`lists` holds the three word lists per locale (already normalised). Each case:

```json
{ "text": "...", "files": 3, "locale": "es-MX", "kind": "verification", "why": "..." }
```

`files` is the number of attached documents (in Word the open document counts
as one). A case may add `signals` (`files` and the matched list entries); the
signals are only list words and counts, never free text of the message.

## The tabular review's chat

`proposeTabularKind` (both copies) uses `lists.<locale>.tabularJudgment` and the
`tabularCases` of the same file: `criterion` when a judgment word matches,
`consultation` otherwise (docs/training.md, «The tabular review's chat»). Its
signals are the matched judgment words and the document count only.

## The assistant's look-up questions

`proposeAssistantKind` (both copies) uses `lists.<locale>.lookup` and the
`assistantCases` of the same file: `consultation` when the message has a look-up
word and no judgment word (`judgment` or `tabularJudgment`) and no review verb, a
review task (`verification`) when `proposeMessageKind` says so, `criterion` otherwise
(docs/training.md, «Look-up questions in the assistant»). Its signals are the
matched judgment words and the document count only; a consultation carries just the
count.
