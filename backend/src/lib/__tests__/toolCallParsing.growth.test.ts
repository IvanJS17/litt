import { describe, expect, it } from "vitest";

import { expectLinearCost } from "../../__tests__/helpers/linearCost";

import { families, growth, isRepairFamily, pairs, REPAIR_TIME_BOUND_MS, slowestOf, TEXT_READERS, ENTRY_POINTS, WRAPPERS, MARKER_NAMES } from "./toolCallGrowth";

// The reader of tool calls written as text takes the whole reply of a model that does not report
// them itself. This is the guard for the whole module: a table of generators of adversarial text
// (toolCallGrowth.ts), every entry point that receives model text, and a growth check. Each text is
// built at N, 2N, 4N and 8N characters and the best of three runs of each size must not grow faster
// than the text does (8 times the text may take at most 20 times as long; a quadratic reader takes 64).
// The families that make the repair library slow (names starting "repair:") are held to a ceiling on time
// instead: the repairs of one reading share one time budget, so no entry point takes longer than the
// ceiling, whatever the size of the text. The limits of the cases below are ceilings too: they end a run
// that never finishes and prove nothing about speed.
const CEILING_MS = 1_800_000;

describe("the reader of tool calls written as text grows with the text", () => {
    it("lists the markers it is built for", () => {
        expect(MARKER_NAMES.length).toBeGreaterThanOrEqual(40);
        expect(families.length).toBeGreaterThan(300);
    });

    describe.each(WRAPPERS)("%s", (_wrapper, wrap) => {
        const own = _wrapper === "plain" ? ENTRY_POINTS : TEXT_READERS;
        it.each(families.map((f) => [f.name, f] as const))("%s", (_name, family) => {
            const n = 8192;
            if (isRepairFamily(family)) {
                for (const size of [n, n * 8]) {
                    const [entry, ms] = slowestOf(own, wrap(family.text(size), size));
                    expect(ms, `${entry} at ${size} chars`).toBeLessThan(REPAIR_TIME_BOUND_MS);
                }
                return;
            }
            expect(growth(own, (size) => wrap(family.text(size), size), n)).toBe("");
        }, CEILING_MS);
    });

    // Text that holds many well-formed pieces of one kind keeps state that grows with the text; a reader that
    // looks through that state again for each piece is quadratic only once there are thousands of pieces, which
    // the small sizes of the table above do not reach.
    it.each([
        ["fields of one name, each closed", (n: number) => `<tool_call><function=f>${"<a>1</a>".repeat(Math.ceil(n / 8))}</tool_call>`],
        ["parameters of one name, each closed", (n: number) => `<|DSML|invoke name=a>${"<|DSML|parameter name=p>1</|DSML|parameter>".repeat(Math.ceil(n / 40))}</|DSML|invoke>`],
        ["invocations, each closed", (n: number) => "<|DSML|invoke name=a></|DSML|invoke>".repeat(Math.ceil(n / 36))],
        ["tool calls, each closed", (n: number) => '<tool_call>{"name":"n"}</tool_call>'.repeat(Math.ceil(n / 35))],
    ])("reads many pieces of one kind in time proportional to their number: %s", (_name, text) => {
        expect(growth(TEXT_READERS.slice(0, 2), text, 32_768)).toBe("");
    }, CEILING_MS);

    it("reads a reply with a megabyte of prose in front of the markup in the time of its size", () => {
        // The large size stays under the longest reply the readers take (1 MiB less the probe), or they would refuse it unread.
        const prose = (size: number) => "A plain sentence of the answer, without any markup. ".repeat(Math.ceil(size / 52));
        for (const family of families.filter((f) => /^probe:/.test(f.name))) {
            expectLinearCost(
                (size) => {
                    const text = prose(size) + family.text(8192);
                    for (const [, run] of TEXT_READERS) {
                        try {
                            run(text);
                        } catch {
                            // refused text
                        }
                    }
                },
                { small: 32_768, large: 1_000_000 },
            );
        }
    }, CEILING_MS);

    it("every pair of markers, alternated, grows with the text for the two readers of calls", () => {
        const failures: string[] = [];
        for (const pair of pairs) {
            const result = growth(TEXT_READERS.slice(0, 2), pair.text, 2048);
            if (result) failures.push(`${pair.name}: ${result}`);
        }
        expect(failures).toEqual([]);
    }, CEILING_MS);
});
