// Unit tests for `draftColumnPrompt` — the LLM call behind POST
// /tabular-review/prompt. The branching worth pinning is the failure policy:
// a missing default model is the user's to fix (409), while everything the
// provider does wrong is a 502, including a reply that parses but carries no
// prompt.

import { describe, it, expect, vi, beforeEach } from "vitest";

const completeText = vi.hoisted(() => vi.fn());
// Partial: this module reaches the user facade for model settings, and that
// facade's graph (account deletion → memory curator) reads other `lib/llm`
// exports at import time. A total mock would break the import, not the test.
vi.mock("../../../lib/llm", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/llm")>()),
    completeText,
}));

const getUserModelSettings = vi.hoisted(() => vi.fn());
vi.mock("../../user/user.settings", () => ({ getUserModelSettings }));

const resolveWorkspaceFilter = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/workspace", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/workspace")>()),
    resolveWorkspaceFilter,
}));

const reportError = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/observability/report", async (importOriginal) => ({
    ...(await importOriginal<
        typeof import("../../../lib/observability/report")
    >()),
    reportError,
}));

import { AppError } from "../../../lib/appError";
import { PROMPT_LINE_MAX } from "../../../lib/promptLine";
import { draftColumnPrompt } from "../tabular.prompt";

// The service takes the request's Supabase client; these tests stub
// getUserModelSettings, so the handle is only passed through.
const DB = {} as never;

const ARGS = {
    userId: "user-1",
    title: "Governing law",
    format: "text",
    documentName: "",
    tags: [] as string[],
};

beforeEach(() => {
    vi.clearAllMocks();
    resolveWorkspaceFilter.mockImplementation(
        async (_db: unknown, _user: string, raw: unknown) => ({
            ok: true,
            workspace: raw ?? null,
        }),
    );
    getUserModelSettings.mockResolvedValue({
        tabular_model: "claude-sonnet-5",
        api_keys: {},
    });
});

describe("draftColumnPrompt", () => {
    it("requires a title before calling the model", async () => {
        const result = await draftColumnPrompt(DB, { ...ARGS, title: "" });
        expect(result).toMatchObject({
            ok: false,
            kind: "validation",
            detail: "title is required",
        });
        expect(completeText).not.toHaveBeenCalled();
    });

    it("409s when the user has no default tabular model", async () => {
        getUserModelSettings.mockResolvedValue({
            tabular_model: null,
            api_keys: {},
        });
        const result = await draftColumnPrompt(DB, ARGS);
        expect(result).toMatchObject({ ok: false, kind: "status", status: 409 });
        expect(
            result.ok === false && result.kind === "status" && result.body.code,
        ).toBe("model_required");
    });

    it("drafts with the organization's tabular model in its workspace", async () => {
        completeText.mockResolvedValue('{"prompt":"Extract it."}');
        await draftColumnPrompt(DB, { ...ARGS, workspace: "org-1" });
        expect(getUserModelSettings).toHaveBeenCalledWith("user-1", DB, {
            orgId: "org-1",
        });

        await draftColumnPrompt(DB, { ...ARGS, workspace: "personal" });
        expect(getUserModelSettings).toHaveBeenLastCalledWith("user-1", DB, {
            orgId: null,
        });
    });

    it("tells an organization's member who can choose the missing model", async () => {
        getUserModelSettings.mockResolvedValue({ tabular_model: null, api_keys: {} });
        const result = await draftColumnPrompt(DB, { ...ARGS, workspace: "org-1" });
        expect(
            result.ok === false && result.kind === "status" && result.body.detail,
        ).toMatch(/owner or admin/);
    });

    it("refuses a workspace the caller cannot use", async () => {
        resolveWorkspaceFilter.mockResolvedValueOnce({ ok: false, kind: "not_found" });
        await expect(
            draftColumnPrompt(DB, { ...ARGS, workspace: "org-9" }),
        ).resolves.toMatchObject({ ok: false, kind: "not_found" });
        resolveWorkspaceFilter.mockResolvedValueOnce({ ok: false, kind: "validation" });
        await expect(
            draftColumnPrompt(DB, { ...ARGS, workspace: 7 }),
        ).resolves.toMatchObject({ ok: false, kind: "validation" });
        expect(getUserModelSettings).not.toHaveBeenCalled();
    });

    it("unwraps a fenced JSON reply", async () => {
        completeText.mockResolvedValue(
            '```json\n{"prompt":"  Extract the governing law clause.  "}\n```',
        );
        const result = await draftColumnPrompt(DB, ARGS);
        expect(result).toEqual({
            ok: true,
            data: {
                prompt: "Extract the governing law clause.",
                source: "llm",
            },
        });
    });

    it("describes the tag vocabulary to the model", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        await draftColumnPrompt(DB, {
            ...ARGS,
            format: "tag",
            tags: ["Yes", "No"],
            documentName: "NDA",
        });
        const sent = completeText.mock.calls[0][0].user as string;
        expect(sent).toContain("one of these tags: Yes, No");
        expect(sent).toContain("Available tags: Yes, No");
        expect(sent).toContain("Document type/name: NDA");
    });

    it.each(["\n", "\r", "\r\n", "\u0085", "\u2028", "\u2029", "\v", "\f"])(
        "keeps the column title, the document name and each tag on their own line (%j)",
        async (br) => {
            completeText.mockResolvedValue('{"prompt":"p"}');
            const ask = async (args: typeof ARGS) => {
                await draftColumnPrompt(DB, args);
                return completeText.mock.calls.at(-1)![0].user as string;
            };
            const tagArgs = { ...ARGS, format: "tag", documentName: "NDA", tags: ["Yes", "No"] };
            const ordinary = await ask(tagArgs);
            const broken = await ask({ ...tagArgs, title: `Law${br}Second line`, documentName: `NDA${br}Other label: x`, tags: ["Yes", `No${br}Second line`] });
            expect(broken.split("\n")).toHaveLength(ordinary.split("\n").length);
            expect(broken).not.toMatch(/[\r\u0085\u2028\u2029\v\f]/);
            expect(broken.split("\n").filter((l) => l.startsWith("Column title: Law"))).toHaveLength(1);
            expect(broken.split("\n").filter((l) => l.startsWith("Document type/name: NDA"))).toHaveLength(1);
            expect(broken.split("\n").filter((l) => l.startsWith("Available tags: "))).toHaveLength(1);
            expect(broken.split("\n").filter((l) => l.startsWith("Second line") || l.startsWith("Other label"))).toHaveLength(0);
        },
    );

    it("sends the same message as before for ordinary values", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        await draftColumnPrompt(DB, { ...ARGS, title: "Governing law – Ñ 😀", format: "tag", tags: ["Yes", "No"], documentName: "NDA" });
        expect(completeText.mock.calls[0][0].user).toBe(
            "Column title: Governing law – Ñ 😀\nDocument type/name: NDA\nExpected response format: one of these tags: Yes, No\nAvailable tags: Yes, No\n\n" +
                "Write the best extraction prompt for a legal tabular review column with this title. " +
                "Do NOT include any instruction about the response format in the prompt — " +
                "format handling is applied separately and must not be duplicated inside the prompt text.",
        );
    });

    it("cuts a document name at 255 code points and keeps a title of PROMPT_LINE_MAX whole", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        await draftColumnPrompt(DB, { ...ARGS, title: "t".repeat(PROMPT_LINE_MAX), documentName: "😀".repeat(255) });
        let sent = completeText.mock.calls.at(-1)![0].user as string;
        expect(sent).toContain(`Column title: ${"t".repeat(PROMPT_LINE_MAX)}\n`);
        expect(sent).toContain(`Document type/name: ${"😀".repeat(255)}\n`);
        await draftColumnPrompt(DB, { ...ARGS, title: "t".repeat(PROMPT_LINE_MAX + 1), documentName: "😀".repeat(256) });
        sent = completeText.mock.calls.at(-1)![0].user as string;
        expect(sent).toContain(`Column title: ${"t".repeat(PROMPT_LINE_MAX)}\n`);
        expect(sent).toContain(`Document type/name: ${"😀".repeat(255)}\n`);
    });

    it("keeps each tag to PROMPT_LINE_MAX code points", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        await draftColumnPrompt(DB, { ...ARGS, format: "tag", tags: ["Yes", "x".repeat(PROMPT_LINE_MAX + 1)] });
        const sent = completeText.mock.calls.at(-1)![0].user as string;
        expect(sent).toContain(`Available tags: Yes, ${"x".repeat(PROMPT_LINE_MAX)}\n`);
        expect(sent).not.toContain("x".repeat(PROMPT_LINE_MAX + 1));
    });

    it("reads the first 200 tags only", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        const tags = Array.from({ length: 201 }, (_, i) => `tag${i + 1}`);
        await draftColumnPrompt(DB, { ...ARGS, format: "tag", tags });
        const sent = completeText.mock.calls[0][0].user as string;
        expect(sent).toContain("tag200");
        expect(sent).not.toContain("tag201");
    });

    it("handles a huge title and a huge list of tags without holding the process", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        const title = "a\n".repeat(25_000_000);
        const tags = Array.from({ length: 1_000_000 }, () => "x");
        const started = performance.now();
        await draftColumnPrompt(DB, { ...ARGS, title, format: "tag", tags });
        // A ceiling for a busy machine, not the proof: without the bounds this took many seconds.
        expect(performance.now() - started).toBeLessThan(2_000);
    });

    it("502s an empty prompt in an otherwise valid reply", async () => {
        completeText.mockResolvedValue('{"prompt":"   "}');
        const result = await draftColumnPrompt(DB, ARGS);
        expect(result).toMatchObject({
            ok: false,
            kind: "status",
            status: 502,
            body: { detail: "LLM returned an empty prompt" },
        });
    });

    it("502s an unparseable reply, reporting the parse failure as a warning", async () => {
        completeText.mockResolvedValue("not json at all");
        const result = await draftColumnPrompt(DB, ARGS);
        expect(result).toMatchObject({
            ok: false,
            kind: "status",
            status: 502,
            body: { detail: "Failed to generate prompt from LLM" },
        });
        const [reported, context] = reportError.mock.calls[0];
        expect(reported).toBeInstanceOf(AppError);
        expect(reported.kind).toBe("tabular.prompt_failed");
        expect(reported.cause).toBeInstanceOf(SyntaxError);
        expect(context).toEqual({ level: "warning" });
    });

    it("502s a provider failure without leaking its message, reporting it with the cause", async () => {
        const cause = new Error("upstream 401 sk-abc");
        completeText.mockRejectedValue(cause);
        const result = await draftColumnPrompt(DB, ARGS);
        expect(result).toMatchObject({
            ok: false,
            kind: "status",
            status: 502,
            body: { detail: "Failed to generate prompt from LLM" },
        });
        // The provider's error is the cause (its class and status become
        // tags); the fixed message is the only text of ours on the event.
        expect(reportError).toHaveBeenCalledTimes(1);
        const [reported, context] = reportError.mock.calls[0];
        expect(reported).toBeInstanceOf(AppError);
        expect(reported.kind).toBe("tabular.prompt_failed");
        expect(reported.message).toBe("Column prompt could not be generated");
        expect(reported.cause).toBe(cause);
        expect(context).toEqual({ level: "warning" });
    });

    it("reports nothing for a usable reply or a missing model", async () => {
        completeText.mockResolvedValue('{"prompt":"p"}');
        await draftColumnPrompt(DB, ARGS);
        getUserModelSettings.mockResolvedValue({ tabular_model: null, api_keys: {} });
        await draftColumnPrompt(DB, ARGS);
        expect(reportError).not.toHaveBeenCalled();
    });
});
