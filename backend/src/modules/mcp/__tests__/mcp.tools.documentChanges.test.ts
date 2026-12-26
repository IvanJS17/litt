import { beforeEach, describe, expect, it, vi } from "vitest";

// edit_document, list_document_changes and resolve_document_changes, through the
// toolkit's own runner (scope, workspace fence, strict audit row, handler). The
// document services are stubbed: their rules have their own tests; here the
// tool's own promises are checked: what is asked before anything is decided,
// what the confirmation is bound to, who may and what is recorded.
const h = vi.hoisted(() => ({
    inserts: [] as { table: string; row: Record<string, unknown> }[],
    doc: { ok: true as boolean, kind: "not_found" as string, data: { id: "", current_version_id: "v1", org_id: null, project_id: null } as Record<string, unknown> },
    pending: [] as { edit_id: string; change_id: string; deleted_text: string; inserted_text: string; context_before: string; context_after: string }[],
    canEdit: true,
    isDocx: true,
    versionOnList: "v1",
    apply: vi.fn(),
    resolve: vi.fn(),
    plan: vi.fn(),
    withdrawBatch: vi.fn(),
}));
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => ({
        auth: { admin: { getUserById: async () => ({ data: { user: { email: "ana@firm.test", email_confirmed_at: "2026-01-01" } }, error: null }) } },
        from: (table: string) => ({
            insert: async (row: Record<string, unknown>) => {
                h.inserts.push({ table, row });
                return { error: null };
            },
        }),
    }),
}));
vi.mock("../../documents/documents.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../documents/documents.service")>()),
    getDocument: vi.fn(async () => (h.doc.ok ? { ok: true, doc: h.doc.data } : { ok: false, kind: h.doc.kind })),
    applyTrackedEditsToDocument: (...a: unknown[]) => h.apply(...a),
    resolveChanges: (...a: unknown[]) => h.resolve(...a),
    planResolution: (...a: unknown[]) => h.plan(...a),
    readDocumentBatch: vi.fn(async () => [{ documentId: DOC_ID, pendingEditIds: [E1], decidedByPerson: false }]),
    withdrawDocumentBatch: (...a: unknown[]) => h.withdrawBatch(...a),
    listPendingChanges: vi.fn(async (_db: unknown, params: { editIds?: string[] }) => ({
        ok: true,
        data: {
            version_id: h.versionOnList,
            version_number: 4,
            total: h.pending.length,
            filename: "Contrato.docx",
            file_type: "docx",
            can_edit: h.canEdit,
            can_resolve: h.canEdit && h.isDocx,
            changes: params.editIds ? h.pending.filter((c) => params.editIds!.includes(c.edit_id)) : h.pending,
        },
    })),
}));
vi.mock("../../../lib/documentVersions", () => ({
    loadActiveVersion: vi.fn(async (_doc: string, _db: unknown, id?: string) => ({ id: id ?? "v1", training_stage: null, content_sha256: "h" })),
}));
vi.mock("../../../lib/trainingRelease", () => ({
    assertVersionReleasable: vi.fn(async () => ({ ok: true })),
    isVersionHeld: vi.fn(async () => false),
}));

import { MCP_TOOLS } from "../mcp.catalog";
import { fitChange } from "../mcp.tools.documentChanges";
import { registerMcpTools, runMcpTool, type AnyMcpTool } from "../mcp.tools";
import { signTicket } from "../mcp.tickets";
import type { McpPrincipal } from "../mcp.principal";

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_DOC = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const E1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const E2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const E3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const V1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

const tool = (name: string) => MCP_TOOLS.find((t) => t.name === name) as AnyMcpTool;
const principal = (over: Partial<McpPrincipal> = {}, mode: "A" | "B" = "B"): McpPrincipal => ({
    userId: "user-ana",
    grantId: "grant-1",
    clientId: "claude",
    scopes: ["litt.read", "litt.write"],
    workspaces: [{ id: "personal", kind: "personal", mode, authorizationEpoch: null }],
    defaultWorkspace: "personal",
    mode,
    personalWorkspaceDisabled: false,
    termsAccepted: true,
    ...over,
});
const call = async (name: string, args: object, p: McpPrincipal = principal()) => {
    const out = await runMcpTool(tool(name), p, args);
    const text = out.content[0].text;
    return { error: !!out.isError, body: JSON.parse(text) as Record<string, any>, text }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const strictRows = () => h.inserts.filter((i) => i.table === "audit_events" && String(i.row.action).startsWith("mcp.") && i.row.action !== "mcp.client_ai_egress");

const change = (id: string, del: string, ins: string) => ({
    edit_id: id,
    change_id: `c-${id.slice(-1)}`,
    deleted_text: del,
    inserted_text: ins,
    context_before: "",
    context_after: "",
    reason: "",
});
const RESOLVED = { from_version_id: V1, version_id: V2, version_number: 5, resolved_edit_ids: [E1, E2], closed_edit_ids: [], remaining_pending: 1, training_held: false };

beforeEach(() => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    h.inserts.length = 0;
    h.doc = { ok: true, kind: "not_found", data: { id: DOC_ID, current_version_id: V1, org_id: null, project_id: null } };
    h.pending = [change(E1, "treinta días", "sesenta días"), change(E2, "", "Nueva cláusula."), change(E3, "borrar esto", "")];
    h.canEdit = true;
    h.isDocx = true;
    h.versionOnList = V1;
    h.apply.mockReset();
    h.resolve.mockReset();
    h.plan.mockReset();
    h.plan.mockResolvedValue({ ok: true, data: { closedEditIds: [] } });
    h.withdrawBatch.mockReset();
});

describe("edit_document", () => {
    const edits = [{ find: "treinta", replace: "sesenta", context_before: "en ", context_after: " días" }];
    const applied = {
        ok: true,
        version_id: V2,
        version_number: 5,
        storage_path: "p",
        download_url: "u",
        training_held: false,
        annotations: [{ edit_id: E1, reason: "plazo" }, { edit_id: E2 }],
        errors: [],
        comments: [],
    };

    it("proposes tracked changes in a new version, naming the version it was made on, and answers with ids and a summary but no document text", async () => {
        h.apply.mockResolvedValue(applied);
        const { error, body, text } = await call("edit_document", { document_id: DOC_ID, base_version_id: V1, edits });
        expect(error).toBe(false);
        expect(h.apply).toHaveBeenCalledOnce();
        expect(h.apply.mock.calls[0][0]).toMatchObject({ documentId: DOC_ID, userId: "user-ana", userEmail: "ana@firm.test", expectedVersionId: V1, edits, allOrNothing: true, originGrantId: "grant-1" });
        expect(body).toMatchObject({
            previous_version_id: V1,
            version_id: V2,
            version_number: 5,
            applied: 2,
            changes: [{ number: 1, edit_id: E1, reason: "plazo" }, { number: 2, edit_id: E2, reason: null }],
        });
        expect(body.summary).toMatch(/not final until/);
        expect(text).not.toContain("treinta");
        // A write is recorded before it runs.
        expect(strictRows()).toMatchObject([{ row: { action: "mcp.edit_document", document_id: DOC_ID, surface: "mcp" } }]);
    });

    it("refuses, writing nothing, when the document moved on after it was read", async () => {
        h.doc.data.current_version_id = V2;
        const { error, body } = await call("edit_document", { document_id: DOC_ID, base_version_id: V1, edits });
        expect(error).toBe(true);
        expect(body.code).toBe("document_version_conflict");
        expect(h.apply).not.toHaveBeenCalled();
    });

    it("passes the service's own refusals on as authored codes: a viewer is forbidden, a lost race is a conflict", async () => {
        h.apply.mockResolvedValueOnce({ ok: false, code: "forbidden", error: "internal wording" });
        expect((await call("edit_document", { document_id: DOC_ID, base_version_id: V1, edits })).body.code).toBe("forbidden");
        h.apply.mockResolvedValueOnce({ ok: false, code: "document_version_conflict", error: "The document changed while it was being edited." });
        expect((await call("edit_document", { document_id: DOC_ID, base_version_id: V1, edits })).body.code).toBe("document_version_conflict");
        h.apply.mockResolvedValueOnce({ ok: false, error: "No edits could be applied." });
        expect((await call("edit_document", { document_id: DOC_ID, base_version_id: V1, edits })).body.code).toBe("edit_not_applied");
    });

    it("does not exist for a document the person cannot open (another firm, a private matter they are not in)", async () => {
        h.doc = { ok: false, kind: "not_found", data: {} };
        const { error, body } = await call("edit_document", { document_id: DOC_ID, base_version_id: V1, edits });
        expect(error).toBe(true);
        expect(body.code).toBe("not_found");
        expect(h.apply).not.toHaveBeenCalled();
    });
});

describe("list_document_changes", () => {
    it("lists the pending changes with their ids, as numbered lines inside one untrusted block", async () => {
        const { error, body } = await call("list_document_changes", { document_id: DOC_ID });
        expect(error).toBe(false);
        expect(body).toMatchObject({ version_id: V1, pending_count: 3, shown: 3, can_resolve: true, proposed_by: "LiTT" });
        expect(body.changes.map((c: { edit_id: string }) => c.edit_id)).toEqual([E1, E2, E3]);
        expect(body.content).toContain("<<<LITT_UNTRUSTED_DOCUMENT_TEXT");
        expect(body.content).toContain(`1. [${E1}] delete «treinta días», insert «sesenta días»`);
        // The text that left is recorded before it leaves.
        expect(h.inserts.some((i) => i.row.action === "mcp.client_ai_egress")).toBe(true);
    });

    it("says so when the person cannot decide them, and when there is nothing pending", async () => {
        h.canEdit = false;
        expect((await call("list_document_changes", { document_id: DOC_ID })).body).toMatchObject({ can_resolve: false });
        h.pending = [];
        expect((await call("list_document_changes", { document_id: DOC_ID })).body).toMatchObject({ pending_count: 0, content: null });
    });

    it("shows in the panel no decision to a person whose training stage refuses edits", async () => {
        const out = await runMcpTool(tool("review_document_changes"), principal({}, "A"), { document_id: DOC_ID });
        expect(out._meta).toMatchObject({ "litt/changes": { can_resolve: false } });
        expect(JSON.parse(out.content[0].text)).toMatchObject({ can_resolve: false, shown: 3 });
    });

    it("is open to a person whose training stage refuses edits, since it only reads", async () => {
        const { error } = await call("list_document_changes", { document_id: DOC_ID }, principal({}, "A"));
        expect(error).toBe(false);
    });
});

describe("resolve_document_changes: nothing is decided without the confirmation", () => {
    const prepare = (args: object = {}, p?: McpPrincipal) => call("resolve_document_changes", { document_id: DOC_ID, action: "accept", edit_ids: [E1, E2], ...args }, p);

    it("the first call changes nothing: it shows the changes and hands back a token", async () => {
        const { error, body } = await prepare();
        expect(error).toBe(false);
        expect(h.resolve).not.toHaveBeenCalled();
        expect(body).toMatchObject({ confirmation_required: true, nothing_changed: true, count: 2, action: "accept", version_id: V1 });
        expect(typeof body.confirm_token).toBe("string");
        expect(body.content).toContain("treinta días");
        expect(body.content).toContain("Nueva cláusula.");
        expect(body.content).not.toContain("borrar esto"); // E3 was not asked for
        expect(new Date(body.confirm_token_expires_at).getTime() - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
        expect(h.inserts.some((i) => i.row.action === "mcp.document_changes_resolved")).toBe(false);
    });

    it("shows each change clipped to 200 characters", async () => {
        h.pending = [change(E1, "x".repeat(500), "y")];
        const { body } = await prepare({ edit_ids: [E1] });
        expect(body.content).toContain(`${"x".repeat(199)}…`);
        expect(body.content).not.toContain("x".repeat(201));
    });

    it("the second call with the token applies exactly the changes that were shown, as a connected application, once, and records it", async () => {
        h.resolve.mockResolvedValue({ ok: true, data: RESOLVED });
        const { body: first } = await prepare();
        const { error, body } = await prepare({ confirm: first.confirm_token });
        expect(error).toBe(false);
        expect(h.resolve).toHaveBeenCalledOnce();
        expect(h.resolve.mock.calls[0][1]).toMatchObject({ mode: "accept", documentId: DOC_ID, editIds: [E1, E2], expectedVersionId: V1, userId: "user-ana", via: "mcp" });
        expect(body).toMatchObject({ decided: 2, previous_version_id: V1, version_id: V2, version_number: 5, remaining_pending: 1 });
        // The insert-only record names who, how, from which version to which, and the ids (no text).
        const row = h.inserts.find((i) => i.row.action === "mcp.document_changes_resolved")!.row;
        expect(row).toMatchObject({ user_id: "user-ana", document_id: DOC_ID, surface: "mcp" });
        expect(row.detail).toMatchObject({ resolved_via: "mcp", decision: "accept", from_version_id: V1, version_id: V2, edit_ids: [E1, E2], count: 2, grant_id: "grant-1" });
        expect(JSON.stringify(row)).not.toContain("treinta");
    });

    it("'all' covers every pending change, and the token binds that same set", async () => {
        h.resolve.mockResolvedValue({ ok: true, data: { ...RESOLVED, resolved_edit_ids: [E1, E2, E3] } });
        const { body: first } = await call("resolve_document_changes", { document_id: DOC_ID, action: "reject", all: true });
        expect(first.count).toBe(3);
        await call("resolve_document_changes", { document_id: DOC_ID, action: "reject", all: true, confirm: first.confirm_token });
        expect(h.resolve.mock.calls[0][1]).toMatchObject({ mode: "reject", editIds: [E1, E2, E3] });
    });

    it("a token is refused when the set of changes is not the one shown (a change was added, or 'all' now means more)", async () => {
        const { body: first } = await call("resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true });
        h.pending = [...h.pending, change("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4", "", "otro")];
        const { error, body } = await call("resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true, confirm: first.confirm_token });
        expect(error).toBe(true);
        expect(body.code).toBe("changes_changed");
        expect(h.resolve).not.toHaveBeenCalled();
    });

    it("a token is refused, writing nothing, when the document moved on after the person saw the changes (409)", async () => {
        const { body: first } = await prepare();
        h.doc.data.current_version_id = V2;
        h.versionOnList = V2;
        const { error, body } = await prepare({ confirm: first.confirm_token });
        expect(error).toBe(true);
        expect(body.code).toBe("document_version_conflict");
        expect(h.resolve).not.toHaveBeenCalled();
    });

    it("a token cannot be used for another document, another decision, another person or another connection", async () => {
        const { body: first } = await prepare();
        const other = await call("resolve_document_changes", { document_id: OTHER_DOC, action: "accept", edit_ids: [E1, E2], confirm: first.confirm_token });
        expect(other.body.code).toBe("confirmation_invalid");
        const flipped = await prepare({ action: "reject", confirm: first.confirm_token });
        expect(flipped.body.code).toBe("confirmation_invalid");
        const person = await prepare({ confirm: first.confirm_token }, principal({ userId: "user-beto" }));
        expect(person.body.code).toBe("confirmation_invalid");
        const connection = await prepare({ confirm: first.confirm_token }, principal({ grantId: "grant-2" }));
        expect(connection.body.code).toBe("confirmation_invalid");
        expect(h.resolve).not.toHaveBeenCalled();
    });

    it("a token given in one workspace is refused in another, though everything else is the same", async () => {
        const both = principal({ workspaces: [...principal().workspaces, { id: OTHER_ORG, kind: "organization", mode: "B", authorizationEpoch: null }] });
        const { body: first } = await prepare({}, both);
        // The document now belongs to the other workspace of the same connection.
        h.doc.data.org_id = OTHER_ORG;
        const { error, body } = await prepare({ confirm: first.confirm_token }, both);
        expect(error).toBe(true);
        expect(body.code).toBe("confirmation_invalid");
        expect(h.resolve).not.toHaveBeenCalled();
    });

    it("a token expires after a short time, and an invented one is not valid", async () => {
        const claims = { kind: "edit_resolution" as const, u: "user-ana", g: "grant-1", w: "personal", d: { doc: DOC_ID, ver: V1, act: "accept", ids: "x" } };
        const { ticket } = signTicket(claims, Date.now() - 11 * 60 * 1000, 10 * 60);
        expect((await prepare({ confirm: ticket })).body.code).toBe("confirmation_expired");
        expect((await prepare({ confirm: "not-a-token" })).body.code).toBe("confirmation_invalid");
        // A ticket of another kind (the playbook review's) is not a confirmation.
        const { ticket: other } = signTicket({ ...claims, kind: "playbook_review" });
        expect((await prepare({ confirm: other })).body.code).toBe("confirmation_invalid");
        expect(h.resolve).not.toHaveBeenCalled();
    });

    it("asks for edit_ids or all, not both and not neither", async () => {
        expect((await call("resolve_document_changes", { document_id: DOC_ID, action: "accept" })).body.code).toBe("invalid_arguments");
        expect((await call("resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true, edit_ids: [E1] })).body.code).toBe("invalid_arguments");
    });

    it("refuses a change that is not pending, and more changes than a person can be shown", async () => {
        expect((await prepare({ edit_ids: [OTHER_DOC] })).body.code).toBe("changes_changed");
        h.pending = Array.from({ length: 21 }, (_, i) => change(`aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`, "a", "b"));
        expect((await call("resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true })).body.code).toBe("too_many_changes");
        h.pending = [];
        expect((await call("resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true })).body.code).toBe("no_pending_changes");
    });

    it("hands the service's refusals on: a viewer is forbidden before any token, a Word-less file is refused", async () => {
        h.canEdit = false;
        const viewer = await prepare();
        expect(viewer.body.code).toBe("forbidden");
        expect(viewer.text).not.toContain("confirm_token");
        h.canEdit = true;
        h.isDocx = false;
        expect((await prepare()).body.code).toBe("not_a_word_document");
    });

    it("hands a lost race at the last moment on as a conflict", async () => {
        h.resolve.mockResolvedValue({ ok: false, kind: "conflict", detail: "This document changed.", code: "document_version_conflict" });
        const { body: first } = await prepare();
        const { error, body } = await prepare({ confirm: first.confirm_token });
        expect(error).toBe(true);
        expect(body.code).toBe("document_version_conflict");
        expect(h.inserts.some((i) => i.row.action === "mcp.document_changes_resolved")).toBe(false);
    });

    it("does not exist for a document the person cannot open", async () => {
        h.doc = { ok: false, kind: "not_found", data: {} };
        expect((await prepare()).body.code).toBe("not_found");
    });
});

describe("resolve_document_changes: what the decision would close too", () => {
    const reject = (args: object = {}) => call("resolve_document_changes", { document_id: DOC_ID, action: "reject", edit_ids: [E1], ...args });
    const waiting = {
        ok: false,
        kind: "conflict",
        code: "decide_first",
        detail: `These changes were made on the text of 1 change(s) still pending: ${E3}. Nothing was written.`,
    };

    const accepting = (args: object = {}) => call("resolve_document_changes", { document_id: DOC_ID, action: "accept", edit_ids: [E1], ...args });

    it("gives no confirmation for a change that waits for another, and says which and what to do", async () => {
        h.plan.mockResolvedValue(waiting);

        const { error, body } = await accepting();

        expect(error).toBe(true);
        expect(body).toMatchObject({ code: "decide_first", detail: waiting.detail });
        expect(body.suggested_action).toContain("call again with their edit_ids added to accept them together, or decide them first");
        expect(body).not.toHaveProperty("confirm_token");
        expect(h.resolve).not.toHaveBeenCalled();
        expect(h.inserts.some((i) => i.row.action === "mcp.client_ai_egress")).toBe(false);
    });

    it("says the same when the second step is the one refused", async () => {
        const { body: first } = await accepting();
        h.resolve.mockResolvedValue(waiting);

        const { error, body } = await accepting({ confirm: first.confirm_token });

        expect(error).toBe(true);
        expect(body.code).toBe("decide_first");
        expect(body.suggested_action).toContain("decide them first");
    });

    const closing = (...ids: string[]) => h.plan.mockResolvedValue({ ok: true, data: { closedEditIds: ids } });
    const egressed = () => h.inserts.filter((i) => i.row.action === "mcp.client_ai_egress").map((i) => (i.row.detail as { characters: number }).characters);

    it("is named with its text in the first step, apart from what was asked, and recorded as text that left", async () => {
        closing(E3);

        const { error, body } = await reject();

        expect(error).toBe(false);
        expect(h.resolve).not.toHaveBeenCalled();
        expect(h.plan.mock.calls[0][1]).toMatchObject({ mode: "reject", documentId: DOC_ID, editIds: [E1], expectedVersionId: V1, userId: "user-ana" });
        expect(body).toMatchObject({ count: 1, changes: [{ number: 1, edit_id: E1 }], also_closed: [{ number: 2, edit_id: E3 }] });
        expect(body.content).toMatch(/^<<<LITT_UNTRUSTED_DOCUMENT_TEXT/);
        expect(body.content).toContain(`Also closed as rejected by this decision (not asked for):\n2. [${E3}] delete «borrar esto»`);
        expect(body.consequence).toContain("1 other change(s), listed in also_closed");
        expect(body.next_step).toContain("also the 1 in also_closed");
        expect(egressed()).toEqual(["treinta días".length + "sesenta días".length + "borrar esto".length]);
    });

    it("the second step holds the decision to the set that was shown", async () => {
        closing(E3);
        h.resolve.mockResolvedValue({ ok: true, data: { ...RESOLVED, resolved_edit_ids: [E1], closed_edit_ids: [E3] } });
        const { body: first } = await reject();
        // What it would close by now is for the service to compare with what was shown.
        closing(E2, E3);

        const { body } = await reject({ confirm: first.confirm_token });

        expect(h.resolve.mock.calls[0][1]).toMatchObject({ editIds: [E1], expectedClosedEditIds: [E3] });
        expect(body).toMatchObject({ decided: 1, closed_edit_ids: [E3] });
        expect(body.summary).toContain("made on an insertion this rejected");
    });

    it("a confirmation given when nothing else closed holds the decision to nothing else", async () => {
        h.resolve.mockResolvedValue({ ok: true, data: RESOLVED });
        const { body: first } = await reject();
        expect(first).not.toHaveProperty("also_closed");

        await reject({ confirm: first.confirm_token });

        expect(h.resolve.mock.calls[0][1]).toMatchObject({ expectedClosedEditIds: [] });
    });

    it.each([
        ["the document is busy", { ok: false, kind: "unavailable", detail: "Editing is busy." }, "unavailable"],
        ["it is too large", { ok: false, kind: "unprocessable", detail: "Too large.", code: "document_too_large" }, "document_too_large"],
        ["the changes are gone", { ok: false, kind: "conflict", detail: "Gone.", code: "changes_changed" }, "changes_changed"],
    ])("gives no confirmation when it cannot be worked out: %s", async (_why, failure, code) => {
        h.plan.mockResolvedValue(failure);

        const { error, body, text } = await reject();

        expect(error).toBe(true);
        expect(body.code).toBe(code);
        expect(text).not.toContain("confirm_token");
        expect(egressed()).toEqual([]);
    });

    it("gives no confirmation when one of those it would close can no longer be listed", async () => {
        closing(E3, OTHER_DOC);

        const { body, text } = await reject();

        expect(body.code).toBe("changes_changed");
        expect(text).not.toContain("confirm_token");
    });
});

describe("who may", () => {
    it.each([
        ["edit_document", { document_id: DOC_ID, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }],
        ["resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true }],
        ["withdraw_document_changes", { document_id: DOC_ID, base_version_id: V1, all: true }],
        ["prepare_document_batch", { documents: [{ document_id: DOC_ID, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }] }],
        ["apply_document_batch", { documents: [{ document_id: DOC_ID, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }], confirm: "x" }],
        ["withdraw_document_batch", { batch_id: DOC_ID }],
    ])("%s is refused to a person in training (pasante), before anything is recorded or read", async (name, args) => {
        const { error, body } = await call(name, args, principal({}, "A"));
        expect(error).toBe(true);
        expect(body.code).toBe("training_stage_refused");
        expect(h.apply).not.toHaveBeenCalled();
        expect(h.resolve).not.toHaveBeenCalled();
        expect(h.withdrawBatch).not.toHaveBeenCalled();
        expect(strictRows()).toEqual([]);
    });

    it.each([
        ["edit_document", { document_id: DOC_ID, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }],
        ["resolve_document_changes", { document_id: DOC_ID, action: "accept", all: true }],
        ["withdraw_document_changes", { document_id: DOC_ID, base_version_id: V1, all: true }],
        ["prepare_document_batch", { documents: [{ document_id: DOC_ID, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }] }],
        ["apply_document_batch", { documents: [{ document_id: DOC_ID, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }], confirm: "x" }],
        ["withdraw_document_batch", { batch_id: DOC_ID }],
    ])("%s is refused to a person in the junior stage too (any training stage is mode A)", async (name, args) => {
        // A junior's workspace is mode A exactly like a pasante's (see mcp.principal.trainingStage.test.ts).
        const junior = principal({ workspaces: [{ id: "org-1", kind: "organization", mode: "A", authorizationEpoch: 1 }], defaultWorkspace: "org-1" }, "A");
        h.doc = { ok: true, kind: "not_found", data: { ...h.doc.data, org_id: "org-1" } };
        const { error, body } = await call(name, args, junior);
        expect(error).toBe(true);
        expect(body.code).toBe("training_stage_refused");
        expect(h.apply).not.toHaveBeenCalled();
        expect(h.resolve).not.toHaveBeenCalled();
        expect(h.withdrawBatch).not.toHaveBeenCalled();
        expect(strictRows()).toEqual([]);
    });

    it("a connection without the write permission cannot edit or decide, and sees neither tool", async () => {
        const readOnly = principal({ scopes: ["litt.read"] });
        for (const name of ["edit_document", "resolve_document_changes"]) {
            const { error, body } = await call(name, { document_id: DOC_ID, action: "accept", all: true, base_version_id: V1, edits: [{ find: "a", replace: "b", context_before: "", context_after: "" }] }, readOnly);
            expect(error).toBe(true);
            expect(body.code).toBe("insufficient_scope");
        }
        const registered: string[] = [];
        registerMcpTools({ registerTool: (name: string) => void registered.push(name) } as never, MCP_TOOLS, readOnly);
        expect(registered).toContain("list_document_changes");
        expect(registered).toContain("review_document_changes");
        expect(registered).not.toContain("edit_document");
        expect(registered).not.toContain("resolve_document_changes");
    });
});

describe("a change cut to a budget", () => {
    it("never cuts by a negative remainder, and never counts less than what travels, when the budget is under the reason", () => {
        const change = { edit_id: E1, deleted_text: "trescientos", inserted_text: "quinientos", reason: "Importe acordado" };

        const fitted = fitChange(change, change.reason.length - 6);

        expect(fitted.shown).toEqual({ ...change, deleted_text: "", inserted_text: "" });
        expect(fitted.chars).toBe(change.reason.length);
        expect(fitted.total).toBe("trescientos".length + "quinientos".length + change.reason.length);
    });
});

describe("what Claude is told about each tool", () => {
    it("the edit adds a version (not destructive); deciding changes content (destructive) and can be repeated safely; listing only reads", () => {
        const annotations: Record<string, Record<string, boolean>> = {};
        registerMcpTools(
            { registerTool: (name: string, config: { annotations: Record<string, boolean> }) => void (annotations[name] = config.annotations) } as never,
            MCP_TOOLS,
            principal(),
        );
        expect(annotations.edit_document).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
        expect(annotations.resolve_document_changes).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
        expect(annotations.list_document_changes).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
        expect(annotations.review_document_changes).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    });
});
