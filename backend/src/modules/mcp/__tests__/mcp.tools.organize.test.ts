import { beforeEach, describe, expect, it, vi } from "vitest";

// The organize tools through the toolkit's own runner (scope, workspace fence,
// strict audit row, handler). The organize service has its own tests; here the
// tools' promises: nothing is written by a proposal, a plan is applied only with
// the confirmation it was shown with, who may, and what the answer carries.
const h = vi.hoisted(() => ({
    inserts: [] as { table: string; row: Record<string, unknown> }[],
    access: vi.fn(),
    tree: vi.fn(),
    propose: vi.fn(),
    apply: vi.fn(),
    direct: vi.fn(),
    undo: vi.fn(),
    folder: vi.fn(),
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
vi.mock("../../../lib/access", async (original) => ({
    ...(await original<typeof import("../../../lib/access")>()),
    checkProjectAccess: (...a: unknown[]) => h.access(...a),
}));
vi.mock("../../projects/projects.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../projects/projects.service")>()),
    getMatterTree: (...a: unknown[]) => h.tree(...a),
    proposeOrganization: (...a: unknown[]) => h.propose(...a),
    applyOrganization: (...a: unknown[]) => h.apply(...a),
    organizeDirectly: (...a: unknown[]) => h.direct(...a),
    undoLastOrganization: (...a: unknown[]) => h.undo(...a),
    createOrganizedFolder: (...a: unknown[]) => h.folder(...a),
}));

import { MCP_TOOLS } from "../mcp.catalog";
import { registerMcpTools, runMcpTool, type AnyMcpTool } from "../mcp.tools";
import type { McpPrincipal } from "../mcp.principal";
import { signOrganizeConfirm } from "../../../lib/organizeConfirm";

void registerMcpTools;

const M = "11111111-1111-4111-8111-111111111111";
const OTHER_M = "22222222-2222-4222-8222-222222222222";
const D1 = "33333333-3333-4333-8333-333333333331";
const D2 = "33333333-3333-4333-8333-333333333332";
const F1 = "44444444-4444-4444-8444-444444444441";
const INDEX = "55555555-5555-4555-8555-555555555555";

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

const OPS = [
    { op: "create_folder", ref: "new1", name: "Pruebas", parent: null },
    { op: "move_document", document_id: D1, to: "new1" },
];
const PLAN = { operations: OPS, text: "1. Create folder «Pruebas» at the top level\n2. Move «a.pdf» to «Pruebas»", plan_hash: "p".repeat(64), tree_hash: "t".repeat(64), mode: "rules", count: 2 };
const APPLIED = { ledger_id: "ledger-1", changed: 1, tree_hash: "x".repeat(64), new_folders: [{ ref: "new1", id: F1 }], index_updated: true };

beforeEach(() => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    vi.clearAllMocks();
    h.inserts.length = 0;
    h.access.mockResolvedValue({ ok: true, projectRole: "editor", project: { org_id: null } });
    h.tree.mockResolvedValue({
        ok: true,
        data: {
            canOrganize: true,
            hash: "h",
            indexDocumentId: INDEX,
            matterName: "Caso",
            matterNumber: null,
            folders: [
                { id: F1, name: "Contratos", parent_folder_id: null, system_kind: null },
                { id: "f2", name: "Por clasificar", parent_folder_id: null, system_kind: "unclassified" },
            ],
            documents: [
                { id: D2, filename: "b.pdf", file_type: "pdf", folder_id: F1, created_at: null },
                { id: D1, filename: "a.pdf", file_type: "pdf", folder_id: null, created_at: null },
                { id: INDEX, filename: "00 - Índice del asunto.md", file_type: "md", folder_id: null, created_at: null },
            ],
        },
    });
    h.propose.mockResolvedValue({ ok: true, data: PLAN });
    h.apply.mockResolvedValue({ ok: true, data: APPLIED });
    h.direct.mockResolvedValue({ ok: true, data: APPLIED });
    h.undo.mockResolvedValue({ ok: true, data: { ledger_id: "l2", undone_ledger_id: "l1", reverted: 2, skipped: 1, tree_hash: "y".repeat(64), index_updated: true } });
    h.folder.mockResolvedValue({ ok: true, folder: { id: F1, name: "Pruebas", parent_folder_id: null } });
});

describe("list_matter_tree", () => {
    it("lists folders and documents with ids, leaves the generated index out and marks «Por clasificar»", async () => {
        const { error, body } = await call("list_matter_tree", { matter_id: M });
        expect(error).toBe(false);
        expect(body.documents.map((d: { id: string }) => d.id)).toEqual([D1, D2]);
        expect(body.folders).toEqual([
            { id: F1, name: "Contratos", parent_folder_id: null, kind: "folder" },
            { id: "f2", name: "Por clasificar", parent_folder_id: null, kind: "por_clasificar" },
        ]);
        expect(body).toMatchObject({ index_document_id: INDEX, total_documents: 2, next_cursor: null, can_organize: true });
    });

    it("pages the documents and sends the folders once", async () => {
        const many = Array.from({ length: 120 }, (_, i) => ({ id: `d${String(i).padStart(3, "0")}`, filename: `f${String(i).padStart(3, "0")}.pdf`, file_type: "pdf", folder_id: null, created_at: null }));
        h.tree.mockResolvedValue({ ok: true, data: { canOrganize: true, hash: "h", indexDocumentId: null, folders: [{ id: F1, name: "A", parent_folder_id: null, system_kind: null }], documents: many } });
        const first = (await call("list_matter_tree", { matter_id: M })).body;
        expect(first.documents).toHaveLength(100);
        expect(first.folders).toHaveLength(1);
        const second = (await call("list_matter_tree", { matter_id: M, cursor: first.next_cursor })).body;
        expect(second.documents).toHaveLength(20);
        expect(second.folders).toBeUndefined();
        expect(second.next_cursor).toBeNull();
    });

    it("does not exist for a matter the person cannot open", async () => {
        h.access.mockResolvedValue({ ok: false });
        const { error, body } = await call("list_matter_tree", { matter_id: OTHER_M });
        expect(error).toBe(true);
        expect(body.code).toBe("not_found");
        expect(h.tree).not.toHaveBeenCalled();
    });

    it("is open to a person whose training stage refuses writes, since it only reads", async () => {
        expect((await call("list_matter_tree", { matter_id: M }, principal({}, "A"))).error).toBe(false);
    });
});

describe("propose_organization", () => {
    it("writes nothing: it hands back the plan, the operations to confirm and a token valid for 10 minutes", async () => {
        const { error, body } = await call("propose_organization", { matter_id: M });
        expect(error).toBe(false);
        expect(h.apply).not.toHaveBeenCalled();
        expect(h.direct).not.toHaveBeenCalled();
        expect(h.propose.mock.calls[0][1]).toMatchObject({ projectId: M, userId: "user-ana", operations: undefined });
        expect(body).toMatchObject({ confirmation_required: true, nothing_changed: true, count: 2, operations: OPS });
        expect(body.plan).toContain("<<<LITT_UNTRUSTED_DOCUMENT_TEXT");
        expect(body.plan).toContain("Create folder «Pruebas»");
        expect(new Date(body.confirm_token_expires_at).getTime() - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
        expect(strictRows()).toEqual([]);
    });

    it("judges a plan the client wrote, and passes its refusals on with their code", async () => {
        await call("propose_organization", { matter_id: M, operations: OPS });
        expect(h.propose.mock.calls[0][1].operations).toEqual(OPS);
        h.propose.mockResolvedValueOnce({ ok: false, kind: "validation", detail: "A folder cannot be moved into itself.", code: "folder_cycle" });
        expect((await call("propose_organization", { matter_id: M, operations: [{ op: "move_folder", folder_id: F1, to: F1 }] })).body.code).toBe("folder_cycle");
        h.propose.mockResolvedValueOnce({ ok: false, kind: "unprocessable", detail: "Nothing to organize.", code: "nothing_to_organize" });
        expect((await call("propose_organization", { matter_id: M })).body.code).toBe("nothing_to_organize");
    });

    it("has no operation that deletes, and refuses one", async () => {
        const { error } = await call("propose_organization", { matter_id: M, operations: [{ op: "delete_folder", folder_id: F1 }] });
        expect(error).toBe(true);
        expect(h.propose).not.toHaveBeenCalled();
    });

    it("refuses a person in training before reading anything, and a viewer through the service", async () => {
        const pupil = await call("propose_organization", { matter_id: M }, principal({}, "A"));
        expect(pupil.body.code).toBe("training_stage_refused");
        expect(h.propose).not.toHaveBeenCalled();
        h.propose.mockResolvedValueOnce({ ok: false, kind: "forbidden", detail: "You do not have permission to organize documents in this project." });
        expect((await call("propose_organization", { matter_id: M })).body.code).toBe("forbidden");
    });
});

describe("apply_organization: nothing is applied without the confirmation it was shown with", () => {
    const token = async () => (await call("propose_organization", { matter_id: M })).body.confirm_token as string;
    const apply = (confirm: string, over: object = {}, p?: McpPrincipal) => call("apply_organization", { matter_id: M, operations: OPS, confirm, ...over }, p);

    it("applies the operations shown, with the hashes of the plan and of the tree, as a connected application, and records it", async () => {
        const { error, body } = await apply(await token());
        expect(error).toBe(false);
        expect(h.apply).toHaveBeenCalledOnce();
        expect(h.apply.mock.calls[0][1]).toMatchObject({
            projectId: M,
            userId: "user-ana",
            source: "mcp",
            operations: OPS,
            expect: { planHash: PLAN.plan_hash, treeHash: PLAN.tree_hash },
        });
        expect(body).toMatchObject({ changed: 1, ledger_id: "ledger-1", index_updated: true, new_folders: [{ ref: "new1", id: F1 }] });
        expect(strictRows()).toMatchObject([{ row: { action: "mcp.apply_organization", surface: "mcp" } }]);
    });

    it("refuses a call without a valid token, an expired one, and one made for another matter, person or connection; writes nothing", async () => {
        expect((await apply("not-a-token")).body.code).toBe("confirmation_invalid");
        const t = await token();
        expect((await apply(t, {}, principal({ userId: "user-bea" }))).body.code).toBe("confirmation_invalid");
        expect((await apply(t, {}, principal({ grantId: "grant-2" }))).body.code).toBe("confirmation_invalid");
        h.access.mockResolvedValue({ ok: true, projectRole: "editor", project: { org_id: null } });
        expect((await call("apply_organization", { matter_id: OTHER_M, operations: OPS, confirm: t })).body.code).toBe("confirmation_invalid");
        const old = signOrganizeConfirm({ userId: "user-ana", connection: "grant-1", workspace: "personal", matterId: M }, { planHash: "p", treeHash: "t" }, Date.now() - 11 * 60 * 1000);
        expect((await apply(old.ticket)).body.code).toBe("confirmation_expired");
        expect(h.apply).not.toHaveBeenCalled();
    });

    it("answers plan_stale and plan_changed as the service says, telling the client to propose again", async () => {
        h.apply.mockResolvedValueOnce({ ok: false, kind: "conflict", detail: "The matter changed. Nothing was changed.", code: "plan_stale" });
        const stale = await apply(await token());
        expect(stale.error).toBe(true);
        expect(stale.body.code).toBe("plan_stale");
        expect(stale.text).toMatch(/propose_organization again/);
        h.apply.mockResolvedValueOnce({ ok: false, kind: "conflict", detail: "Not the same plan.", code: "plan_changed" });
        expect((await apply(await token())).body.code).toBe("plan_changed");
    });

    it("refuses a person in training with nothing written, and passes a viewer's refusal on", async () => {
        const t = await token();
        expect((await apply(t, {}, principal({}, "A"))).body.code).toBe("training_stage_refused");
        h.apply.mockResolvedValueOnce({ ok: false, kind: "forbidden", detail: "You do not have permission to organize documents in this project." });
        expect((await apply(t)).body.code).toBe("forbidden");
    });
});

describe("move_documents, rename_document, create_folder", () => {
    it("moves up to 20 documents through the recorded path, once each, as a connected application", async () => {
        const { error, body } = await call("move_documents", { matter_id: M, document_ids: [D1, D2, D1], folder_id: F1 });
        expect(error).toBe(false);
        expect(h.direct.mock.calls[0][1]).toMatchObject({ projectId: M, source: "mcp", operations: [{ op: "move_document", document_id: D1, to: F1 }, { op: "move_document", document_id: D2, to: F1 }] });
        expect(body).toMatchObject({ changed: 1, folder_id: F1 });
        expect(strictRows()).toMatchObject([{ row: { action: "mcp.move_documents" } }]);
        const tooMany = Array.from({ length: 21 }, (_, i) => `33333333-3333-4333-8333-${String(i).padStart(12, "0")}`);
        expect((await call("move_documents", { matter_id: M, document_ids: tooMany, folder_id: null })).error).toBe(true);
    });

    it("renames one document", async () => {
        await call("rename_document", { matter_id: M, document_id: D1, filename: "Demanda.pdf" });
        expect(h.direct.mock.calls[0][1].operations).toEqual([{ op: "rename_document", document_id: D1, filename: "Demanda.pdf" }]);
    });

    it("creates a folder with the web's rules and says where it is", async () => {
        const { body } = await call("create_folder", { matter_id: M, name: "Pruebas", parent_folder_id: F1 });
        expect(h.folder.mock.calls[0][1]).toMatchObject({ projectId: M, name: "Pruebas", parent_folder_id: F1 });
        expect(body).toMatchObject({ folder_id: F1, name: "Pruebas" });
        h.folder.mockResolvedValueOnce({ ok: false, kind: "parent_not_found" });
        expect((await call("create_folder", { matter_id: M, name: "X", parent_folder_id: F1 })).body.code).toBe("folder_not_found");
        h.folder.mockResolvedValueOnce({ ok: false, kind: "role_forbidden", detail: "You do not have permission to organize documents in this project." });
        expect((await call("create_folder", { matter_id: M, name: "X" })).body.code).toBe("forbidden");
    });

    it("refuses a person in training, for all three, and writes nothing", async () => {
        const pupil = principal({}, "A");
        expect((await call("move_documents", { matter_id: M, document_ids: [D1], folder_id: null }, pupil)).body.code).toBe("training_stage_refused");
        expect((await call("rename_document", { matter_id: M, document_id: D1, filename: "x.pdf" }, pupil)).body.code).toBe("training_stage_refused");
        expect((await call("create_folder", { matter_id: M, name: "x" }, pupil)).body.code).toBe("training_stage_refused");
        expect(h.direct).not.toHaveBeenCalled();
        expect(h.folder).not.toHaveBeenCalled();
    });
});

describe("undo_last_organization", () => {
    it("reverts the last applied change and says how many items it left alone", async () => {
        const { error, body } = await call("undo_last_organization", { matter_id: M });
        expect(error).toBe(false);
        expect(h.undo.mock.calls[0][1]).toMatchObject({ projectId: M, source: "mcp", userId: "user-ana" });
        expect(body).toMatchObject({ reverted: 2, left_as_they_are: 1 });
        expect(strictRows()).toMatchObject([{ row: { action: "mcp.undo_last_organization" } }]);
    });

    it("refuses a person in training, and says when there is nothing to undo", async () => {
        expect((await call("undo_last_organization", { matter_id: M }, principal({}, "A"))).body.code).toBe("training_stage_refused");
        h.undo.mockResolvedValueOnce({ ok: false, kind: "unprocessable", detail: "There is no applied change to undo.", code: "nothing_to_undo" });
        expect((await call("undo_last_organization", { matter_id: M })).body.code).toBe("nothing_to_undo");
    });
});
