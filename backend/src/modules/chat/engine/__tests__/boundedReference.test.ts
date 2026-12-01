import { describe, expect, it } from "vitest";
import {
    boundedReference,
    buildMessages,
    spotlight,
    spotlightAppMessage,
    spotlightAsync,
    spotlightFilename,
    spotlightWorkflow,
    spotlightWorkflowAsync,
    withDocumentList,
} from "../contextBuilders";
import { FENCE_SLICE_UNITS, fenced, fencedAsync, neutralizeFence } from "../../../../lib/promptFence";

// A reference (a title, a filename, a folder path) is shortened to one fixed length where it is fenced,
// whatever its writer allowed, and the cut is shown to the model. A reference under the length reads as
// stored. The builders that fence a text synchronously refuse one that takes the asynchronous form.
const LIMIT = 8_000;
const NONCE = "0123456789abcdef";
const CUT_MARK = " […]";
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const userMessage = (extra: Record<string, unknown>) => [{ role: "user" as const, content: "Question", ...extra }];
const userText = (extra: Record<string, unknown>, nonce?: string) =>
    String((buildMessages(userMessage(extra) as never, [], undefined, undefined, nonce)[1] as { content: string }).content);

describe("a workflow or playbook title is shortened where it is fenced", () => {
    const kinds = [
        ["workflow", (title: string) => ({ workflow: { id: "w-1", title } }), (shown: string) => `[Workflow: ${shown} (id: w-1)]`],
        [
            "playbook",
            (title: string) => ({ playbook: { id: "p-1", title } }),
            (shown: string) => `[Playbook: ${shown} (id: p-1).`,
        ],
    ] as const;

    it.each(kinds)("a %s title over the length is cut and marked inside the fence", (_kind, extra, line) => {
        const text = userText(extra("t".repeat(LIMIT + 500)), NONCE);
        expect(text).toContain(line(spotlight("t".repeat(LIMIT) + CUT_MARK, NONCE)));
        expect(text).not.toContain("t".repeat(LIMIT + 1));
    });

    it.each(kinds)("a %s title over the length is cut and marked without a nonce", (_kind, extra, line) => {
        const text = userText(extra("t".repeat(LIMIT + 500)));
        expect(text).toContain(line("t".repeat(LIMIT) + CUT_MARK));
        expect(text).not.toContain("t".repeat(LIMIT + 1));
    });

    it.each(kinds)("a %s title at the length reads as written", (_kind, extra, line) => {
        const title = "t".repeat(LIMIT);
        expect(userText(extra(title), NONCE)).toContain(line(spotlight(title, NONCE)));
        expect(userText(extra(title))).toContain(line(title));
    });

    it.each(kinds)("a %s title is cut on a code point, not between the two units of a pair", (_kind, extra) => {
        const title = "t".repeat(LIMIT) + "😀" + "tail";
        for (const nonce of [NONCE, undefined]) {
            const text = userText(extra(title), nonce);
            expect(text).not.toMatch(LONE_SURROGATE);
            expect(text).toContain("t".repeat(LIMIT) + CUT_MARK);
        }
    });
});

describe("spotlightFilename shortens in both forms", () => {
    it("with a nonce", () => {
        expect(spotlightFilename("f".repeat(LIMIT + 10), NONCE)).toBe(spotlight("f".repeat(LIMIT) + CUT_MARK, NONCE));
    });

    it("without a nonce", () => {
        expect(spotlightFilename("f".repeat(LIMIT + 10))).toBe("f".repeat(LIMIT) + CUT_MARK);
    });

    it("a name at the length reads as written", () => {
        const name = "f".repeat(LIMIT);
        expect(spotlightFilename(name, NONCE)).toBe(spotlight(name, NONCE));
        expect(spotlightFilename(name)).toBe(name);
    });
});

describe("the document list shortens a long folder path and filename", () => {
    const docs = [{ doc_id: "doc-0", filename: "Contract.docx", folder_path: "Folder ".repeat(2_000) }];

    it("shows the label cut and marked, and still names the document by its id", () => {
        const system = String((buildMessages(userMessage({}) as never, docs, undefined, undefined, NONCE)[0] as { content: string }).content);
        const label = `${docs[0].folder_path} / ${docs[0].filename}`;
        expect(system).toContain(`- doc-0: ${spotlight(label.slice(0, LIMIT) + CUT_MARK, NONCE)}\n`);
        expect(system).not.toContain(label);
    });

    it("keeps the id and the cut without a nonce", () => {
        const system = String((buildMessages(userMessage({}) as never, docs, undefined, undefined)[0] as { content: string }).content);
        expect(system).toContain(`- doc-0: ${`${docs[0].folder_path} / ${docs[0].filename}`.slice(0, LIMIT)}${CUT_MARK}\n`);
    });

    it("withDocumentList shortens a long filename", () => {
        const store = new Map([["doc-1", { filename: "g".repeat(LIMIT + 50) }]]) as never;
        const out = withDocumentList("Prompt", store, NONCE);
        expect(out).toContain(`- doc-1: ${spotlight("g".repeat(LIMIT) + CUT_MARK, NONCE)}\n`);
    });
});

describe("a synchronous builder refuses a text that takes the asynchronous form", () => {
    const over = "x".repeat(FENCE_SLICE_UNITS + 1);
    const exact = "x".repeat(FENCE_SLICE_UNITS);
    const builders: Array<[string, (text: string) => string]> = [
        ["spotlight", (text) => spotlight(text, NONCE)],
        ["spotlightWorkflow", (text) => spotlightWorkflow(text, NONCE)],
        ["spotlightAppMessage", (text) => spotlightAppMessage(text, NONCE)],
        ["fenced", (text) => fenced(text, "answer", NONCE)],
    ];

    it.each(builders)("%s refuses one unit past a slice, at once, and says which form to use", (_name, build) => {
        const started = performance.now();
        expect(() => build(over)).toThrow(RangeError);
        expect(() => build(over)).toThrow(/asynchronous/);
        expect(performance.now() - started).toBeLessThan(50);
    });

    it.each(builders)("%s accepts a text of exactly a slice", (_name, build) => {
        expect(build(exact)).toContain(exact);
    });

    it("the asynchronous builders accept the long text", async () => {
        expect(await spotlightAsync(over, NONCE)).toContain(over);
        expect(await spotlightWorkflowAsync(over, NONCE)).toContain(over);
        expect(await fencedAsync(over, "answer", NONCE)).toContain(over);
    });

    it("the pure function stays the reference for a long text", () => {
        expect(neutralizeFence(over, NONCE, ["untrusted-content"])).toBe(over);
    });
});

describe("boundedReference counts code points, as promptLine does, and gives the same value when applied again", () => {
    const points = (text: string) => [...text].length;

    it("keeps a text of 8,000 code points whole, whatever its length in UTF-16 units", () => {
        const text = "😀".repeat(LIMIT);
        expect(boundedReference(text)).toBe(text);
    });

    it("cuts a longer text after 8,000 code points and marks it", () => {
        expect(boundedReference("😀".repeat(LIMIT + 1))).toBe("😀".repeat(LIMIT) + CUT_MARK);
        expect(boundedReference("a" + "😀".repeat(LIMIT))).toBe("a" + "😀".repeat(LIMIT - 1) + CUT_MARK);
    });

    it("gives a text of at most 8,000 units what it always gave", () => {
        expect(boundedReference("")).toBe("");
        expect(boundedReference("t".repeat(LIMIT))).toBe("t".repeat(LIMIT));
        expect(boundedReference("t".repeat(LIMIT + 1))).toBe("t".repeat(LIMIT) + CUT_MARK);
    });

    it("a value it shortened comes back unchanged when shortened again, also when the cut fell on a pair", () => {
        const text = "t".repeat(LIMIT - 1) + "😀" + "tail";
        const once = boundedReference(text);
        expect(once).toBe("t".repeat(LIMIT - 1) + "😀" + CUT_MARK);
        expect(boundedReference(once)).toBe(once);
    });

    it("is idempotent, and leaves unchanged what is within the bound, over random values with pairs and lone halves", () => {
        let seed = 20261130;
        const next = (n: number) => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed % n;
        };
        const pieces = ["a", "é", "😀", "\uD83D", "\uDE00", "👨\u200D👩", " […]"];
        for (let round = 0; round < 300; round++) {
            const size = [LIMIT - 3, LIMIT, LIMIT + 3, 2 * LIMIT + 5][next(4)];
            let value = "";
            while (value.length < size) value += pieces[next(pieces.length)];
            const once = boundedReference(value);
            expect(boundedReference(once) === once, `round ${round}`).toBe(true);
            if (points(value) <= LIMIT) expect(once === value, `round ${round}`).toBe(true);
            else expect(points(once)).toBe(LIMIT + points(CUT_MARK));
        }
    });
});
