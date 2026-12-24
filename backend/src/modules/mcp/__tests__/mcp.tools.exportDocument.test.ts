import { beforeEach, describe, expect, it, vi } from "vitest";

// export_document, through the toolkit's own runner (scope, workspace fence,
// strict audit row, handler). The document service is stubbed: the web's
// rules for who may take a file out (access, the pasante's seal) have their
// own test; here the tool's own promises are checked: one document at a time,
// nothing leaves before a person said yes, what the yes is bound to, and what
// is recorded.
const h = vi.hoisted(() => ({
    inserts: [] as { table: string; row: Record<string, unknown> }[],
    auditFails: false,
    doc: { ok: true as boolean, kind: "not_found" as string, data: {} as Record<string, unknown> },
    describe: vi.fn(),
    read: vi.fn(),
}));
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => ({
        auth: { admin: { getUserById: async () => ({ data: { user: { email: "ana@firm.test", email_confirmed_at: "2026-01-01" } }, error: null }) } },
        from: (table: string) => ({
            insert: async (row: Record<string, unknown>) => {
                if (h.auditFails && table === "audit_events" && row.action === "mcp.document_exported") return { error: { message: "down" } };
                h.inserts.push({ table, row });
                return { error: null };
            },
        }),
    }),
}));
vi.mock("../../documents/documents.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../documents/documents.service")>()),
    getDocument: vi.fn(async () => (h.doc.ok ? { ok: true, doc: h.doc.data } : { ok: false, kind: h.doc.kind })),
    describeDocumentExport: (...a: unknown[]) => h.describe(...a),
    readDocumentExport: (...a: unknown[]) => h.read(...a),
}));

import { MCP_TOOLS } from "../mcp.catalog";
import { registerMcpTools, runMcpTool, type AnyMcpTool } from "../mcp.tools";
import { signTicket } from "../mcp.tickets";
import type { McpPrincipal } from "../mcp.principal";

const DOC = "11111111-1111-4111-8111-111111111111";
const OTHER_DOC = "22222222-2222-4222-8222-222222222222";
const V1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

const tool = MCP_TOOLS.find((t) => t.name === "export_document") as AnyMcpTool;
const principal = (over: Partial<McpPrincipal> = {}): McpPrincipal => ({
    userId: "user-ana",
    grantId: "grant-1",
    clientId: "claude",
    scopes: ["litt.read", "litt.write"],
    workspaces: [{ id: "personal", kind: "personal", mode: "B", authorizationEpoch: null }],
    defaultWorkspace: "personal",
    mode: "B",
    personalWorkspaceDisabled: false,
    termsAccepted: true,
    ...over,
});
const run = async (args: object, p: McpPrincipal = principal()) => {
    const out = await runMcpTool(tool, p, args);
    const first = out.content[0] as { text: string };
    return { out, error: !!out.isError, body: JSON.parse(first.text) as Record<string, any>, parts: out.content }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const exportRows = () => h.inserts.filter((i) => i.table === "audit_events" && i.row.action === "mcp.document_exported");
const strictRows = () => h.inserts.filter((i) => i.table === "audit_events" && i.row.action === "mcp.export_document");

const FILE = {
    document_id: DOC,
    version_id: V1,
    version_number: 3,
    filename: "Contrato.docx",
    file_type: "docx",
    size_bytes: 4,
    content_sha256: "abc",
};
const BYTES = Buffer.from([1, 2, 3, 4]);

beforeEach(() => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    h.inserts.length = 0;
    h.auditFails = false;
    h.doc = { ok: true, kind: "not_found", data: { id: DOC, current_version_id: V1, org_id: null, project_id: null } };
    h.describe.mockReset();
    h.read.mockReset();
    h.describe.mockImplementation(async () => ({ ok: true, file: FILE }));
    h.read.mockImplementation(async () => ({ ok: true, file: { ...FILE, sha256: "f".repeat(64) }, bytes: BYTES }));
});

/** Step 1 as the model makes it: returns the token. */
async function firstStep(args: object = { document_id: DOC }, p: McpPrincipal = principal()) {
    const first = await run(args, p);
    expect(first.error).toBe(false);
    return first.body.confirm_token as string;
}

describe("export_document: step 1 sends nothing", () => {
    it("returns what would leave and a token, and neither reads the bytes nor records an export", async () => {
        const { body, parts, error } = await run({ document_id: DOC });
        expect(error).toBe(false);
        expect(body).toMatchObject({
            confirmation_required: true,
            nothing_sent: true,
            document_id: DOC,
            version_id: V1,
            filename: "Contrato.docx",
            size_bytes: 4,
        });
        expect(typeof body.confirm_token).toBe("string");
        expect(parts).toHaveLength(1);
        expect(h.read).not.toHaveBeenCalled();
        expect(exportRows()).toHaveLength(0);
        // The call itself is recorded before it runs, like every strict tool.
        expect(strictRows()).toHaveLength(1);
    });

    it("tells the model to show the person the file and ask first", async () => {
        const { body } = await run({ document_id: DOC });
        expect(body.next_step).toMatch(/ask/i);
        expect(body.consequence).toMatch(/one document/i);
    });

    it("refuses a draft a mentor has not approved, with no token", async () => {
        h.describe.mockImplementation(async () => ({ ok: false, kind: "conflict", code: "training_approval_required", detail: "A mentor has not approved this draft." }));
        const { body, error } = await run({ document_id: DOC });
        expect(error).toBe(true);
        expect(body.code).toBe("training_approval_required");
        expect(body.confirm_token).toBeUndefined();
    });

    it("answers not found for a document the person cannot open", async () => {
        h.doc = { ok: false, kind: "not_found", data: {} };
        const { body, error } = await run({ document_id: DOC });
        expect(error).toBe(true);
        expect(body.code).toBe("not_found");
        expect(h.describe).not.toHaveBeenCalled();
    });
});

describe("export_document: step 2 sends the file", () => {
    it("with the token, returns the file in the conversation and records who exported what", async () => {
        const token = await firstStep();
        const { out, error, body } = await run({ document_id: DOC, confirm: token });
        expect(error).toBe(false);
        expect(body).toMatchObject({ document_id: DOC, version_id: V1, filename: "Contrato.docx", size_bytes: 4, sent: true });
        expect(out.file).toBeDefined();
        expect(Buffer.from(out.file!.blob, "base64")).toEqual(BYTES);
        expect(out.file!.mimeType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        expect(out.file!.uri).toContain("Contrato.docx");

        const rows = exportRows();
        expect(rows).toHaveLength(1);
        expect(rows[0].row).toMatchObject({ user_id: "user-ana", surface: "mcp", document_id: DOC });
        expect(rows[0].row.detail).toMatchObject({ grant_id: "grant-1", client_id: "claude", version_id: V1, bytes: 4, sha256: "f".repeat(64), filename_ext: "docx" });
        // Neither the bytes nor the name are in the record.
        expect(JSON.stringify(rows[0].row)).not.toContain("Contrato");
    });

    it("writes the export record before the file is returned: if it cannot be recorded, nothing leaves", async () => {
        const token = await firstStep();
        h.auditFails = true;
        const { out, error, body } = await run({ document_id: DOC, confirm: token });
        expect(error).toBe(true);
        expect(body.code).toBe("audit_unavailable");
        expect(out.file !== undefined).toBe(false);
    });

    it("refuses a file above the size one reply can carry", async () => {
        const token = await firstStep();
        h.read.mockImplementation(async () => ({ ok: false, kind: "validation", code: "file_too_large", detail: "This file is larger than a conversation can carry." }));
        const { body, error, out } = await run({ document_id: DOC, confirm: token });
        expect(error).toBe(true);
        expect(body.code).toBe("file_too_large");
        expect(out.file !== undefined).toBe(false);
    });
});

describe("export_document: the confirmation is bound", () => {
    const refused = async (args: object, p: McpPrincipal = principal()) => {
        const { error, body, out } = await run(args, p);
        expect(error).toBe(true);
        expect(out.file !== undefined).toBe(false);
        expect(h.read).not.toHaveBeenCalled();
        expect(exportRows()).toHaveLength(0);
        return body;
    };

    it("refuses an expired token", async () => {
        const { ticket } = signTicket(
            { kind: "document_export", u: "user-ana", g: "grant-1", w: "personal", d: { doc: DOC, ver: V1 } },
            Date.now() - 20 * 60 * 1000,
            10 * 60,
        );
        expect((await refused({ document_id: DOC, confirm: ticket })).code).toBe("confirmation_expired");
    });

    it("refuses a token another person was given", async () => {
        const token = await firstStep({ document_id: DOC }, principal({ userId: "user-bea" }));
        expect((await refused({ document_id: DOC, confirm: token })).code).toBe("confirmation_invalid");
    });

    it("refuses a token of another connection of the same person", async () => {
        const token = await firstStep({ document_id: DOC }, principal({ grantId: "grant-2" }));
        expect((await refused({ document_id: DOC, confirm: token })).code).toBe("confirmation_invalid");
    });

    it("refuses a token given for another document", async () => {
        const token = await firstStep();
        h.doc.data = { id: OTHER_DOC, current_version_id: V1, org_id: null, project_id: null };
        expect((await refused({ document_id: OTHER_DOC, confirm: token })).code).toBe("confirmation_invalid");
    });

    it("refuses a token given for another version", async () => {
        const token = await firstStep();
        expect((await refused({ document_id: DOC, version_id: V2, confirm: token })).code).toBe("confirmation_invalid");
    });

    it("refuses when the document moved on after the person saw the file", async () => {
        const token = await firstStep();
        h.doc.data = { id: DOC, current_version_id: V2, org_id: null, project_id: null };
        expect((await refused({ document_id: DOC, confirm: token })).code).toBe("document_version_conflict");
    });

    it("refuses when the content of the version changed after the person saw it", async () => {
        const token = await firstStep();
        h.read.mockImplementation(async () => ({ ok: true, file: { ...FILE, content_sha256: "other", sha256: "f".repeat(64) }, bytes: BYTES }));
        const { body, error, out } = await run({ document_id: DOC, confirm: token });
        expect(error).toBe(true);
        expect(body.code).toBe("document_version_conflict");
        expect(out.file !== undefined).toBe(false);
        expect(exportRows()).toHaveLength(0);
    });

    it("refuses a token that is not a token, and a token of another kind", async () => {
        expect((await refused({ document_id: DOC, confirm: "nonsense" })).code).toBe("confirmation_invalid");
        const { ticket } = signTicket({ kind: "edit_resolution", u: "user-ana", g: "grant-1", w: "personal", d: { doc: DOC, ver: V1 } });
        expect((await refused({ document_id: DOC, confirm: ticket })).code).toBe("confirmation_invalid");
    });

    it("refuses at step 2 a draft that became held, even with a valid token", async () => {
        const token = await firstStep();
        h.read.mockImplementation(async () => ({ ok: false, kind: "conflict", code: "training_approval_required", detail: "A mentor has not approved this draft." }));
        const { body, error, out } = await run({ document_id: DOC, confirm: token });
        expect(error).toBe(true);
        expect(body.code).toBe("training_approval_required");
        expect(out.file !== undefined).toBe(false);
    });
});

describe("export_document: a person in training", () => {
    const pasante = () =>
        principal({ mode: "A", workspaces: [{ id: "personal", kind: "personal", mode: "A", authorizationEpoch: null }] });

    it("may export what the web lets them download (a released version), and it is recorded", async () => {
        const token = await firstStep({ document_id: DOC }, pasante());
        const { error, out } = await run({ document_id: DOC, confirm: token }, pasante());
        expect(error).toBe(false);
        expect(out.file).toBeDefined();
        expect(exportRows()).toHaveLength(1);
    });

    it("cannot take out their own sealed draft: the service answers as it does for the web's download", async () => {
        h.describe.mockImplementation(async () => ({ ok: false, kind: "conflict", code: "training_approval_required", detail: "A mentor has not approved this draft." }));
        const { error, body } = await run({ document_id: DOC }, pasante());
        expect(error).toBe(true);
        expect(body.code).toBe("training_approval_required");
        expect(exportRows()).toHaveLength(0);
    });
});

describe("export_document: one document, never the matter", () => {
    it("takes one document id, an optional version, variant and audience and the token, and nothing that names a matter, a folder or a list", () => {
        expect(Object.keys(tool.inputSchema.shape).sort()).toEqual(["audience", "confirm", "document_id", "variant", "version_id"]);
        for (const [key, schema] of Object.entries(tool.inputSchema.shape as Record<string, { def?: { type?: string } }>))
            expect(["string", "optional"], key).toContain(schema.def?.type ?? "string");
    });

    it("refuses a list of documents or a matter in place of one document", async () => {
        const list = await run({ document_ids: [DOC, OTHER_DOC] });
        expect(list.error).toBe(true);
        expect(list.body.code).toBe("invalid_arguments");
        const matter = await run({ matter_id: DOC });
        expect(matter.error).toBe(true);
        expect(matter.body.code).toBe("invalid_arguments");
        expect(h.describe).not.toHaveBeenCalled();
    });

    it("is not a read-only tool: it leaves the system, so it is on the write lane with a strict audit and no model key", () => {
        expect(tool).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, audit: "strict" });
        expect(tool.mode ?? "A").toBe("A");
    });

    it("refuses a connection that holds only the permission to read", async () => {
        const { error, body } = await run({ document_id: DOC }, principal({ scopes: ["litt.read"] }));
        expect(error).toBe(true);
        expect(body.code).toBe("insufficient_scope");
    });
});

describe("export_document: what the client receives", () => {
    it("puts the file in the reply as an embedded resource after the text, and tells Claude it is neither read-only nor destructive", async () => {
        const handlers: Record<string, (args: unknown) => Promise<{ content: Record<string, any>[] }>> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
        const annotations: Record<string, Record<string, boolean>> = {};
        registerMcpTools(
            {
                registerTool: (name: string, config: { annotations: Record<string, boolean> }, handler: (args: unknown) => Promise<{ content: Record<string, any>[] }>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
                    handlers[name] = handler;
                    annotations[name] = config.annotations;
                },
            } as never,
            MCP_TOOLS,
            principal(),
        );
        expect(annotations.export_document).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
        const token = await firstStep();
        const reply = await handlers.export_document({ document_id: DOC, confirm: token });
        expect(reply.content.map((p) => p.type)).toEqual(["text", "resource"]);
        expect(Buffer.from(reply.content[1].resource.blob, "base64")).toEqual(BYTES);
        // Step 1 carries no file.
        const first = await handlers.export_document({ document_id: DOC });
        expect(first.content.map((p) => p.type)).toEqual(["text"]);
    });
});
