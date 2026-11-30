import { describe, expect, it } from "vitest";
import {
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
        const title = "t".repeat(LIMIT - 1) + "😀" + "tail";
        for (const nonce of [NONCE, undefined]) {
            const text = userText(extra(title), nonce);
            expect(text).not.toMatch(LONE_SURROGATE);
            expect(text).toContain("t".repeat(LIMIT - 1) + CUT_MARK);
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
