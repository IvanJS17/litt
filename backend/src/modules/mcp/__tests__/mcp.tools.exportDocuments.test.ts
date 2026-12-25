import { beforeEach, describe, expect, it, vi } from "vitest";

// export_documents, through the toolkit's own runner (scope, workspace fence,
// strict audit row, handler). The document service is stubbed: the web's
// rules for who may take a file out (access, the pasante's seal) have their
// own test; here the tool's own promises are checked: up to 25 chosen
// documents, nothing leaves before a person said yes, what the yes is bound
// to, what one reply carries, and what is recorded.
const h = vi.hoisted(() => ({
    inserts: [] as { table: string; row: Record<string, unknown> }[],
    /** The export record that cannot be written: the n-th one (1 = the first). */
    failExportRow: 0,
    docs: new Map<string, Record<string, unknown>>(),
    files: new Map<string, { filename: string; file_type: string; bytes: Buffer; content_sha256: string }>(),
    describe: vi.fn(),
    locate: vi.fn(),
    read: vi.fn(),
}));
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => ({
        auth: { admin: { getUserById: async () => ({ data: { user: { email: "ana@firm.test", email_confirmed_at: "2026-01-01" } }, error: null }) } },
        from: (table: string) => ({
            insert: async (row: Record<string, unknown>) => {
                if (table === "audit_events" && row.action === "mcp.document_exported") {
                    const written = h.inserts.filter((i) => i.row.action === "mcp.document_exported").length;
                    if (h.failExportRow === written + 1) return { error: { message: "down" } };
                }
                h.inserts.push({ table, row });
                return { error: null };
            },
        }),
    }),
}));
vi.mock("../../documents/documents.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../documents/documents.service")>()),
    getDocument: vi.fn(async (id: string) => (h.docs.has(id) ? { ok: true, doc: h.docs.get(id) } : { ok: false, kind: "not_found" })),
    describeDocumentExport: (...a: unknown[]) => h.describe(...a),
    locateDocumentExport: (...a: unknown[]) => h.locate(...a),
    readDocumentExport: (...a: unknown[]) => h.read(...a),
}));

import { MCP_TOOLS } from "../mcp.catalog";
import { registerMcpTools, runMcpTool, type AnyMcpTool } from "../mcp.tools";
import { signTicket } from "../mcp.tickets";
import type { McpPrincipal } from "../mcp.principal";

const DOC = "aaaaaaaa-1111-4111-8111-111111111111";
const DOC_B = "aaaaaaaa-2222-4222-8222-222222222222";
const DOC_C = "aaaaaaaa-3333-4333-8333-333333333333";
const V1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const ORG = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MB = 1024 * 1024;

const tool = MCP_TOOLS.find((t) => t.name === "export_documents") as AnyMcpTool;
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
    return { out, error: !!out.isError, body: JSON.parse(first.text) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const exportRows = () => h.inserts.filter((i) => i.table === "audit_events" && i.row.action === "mcp.document_exported");
const strictRows = () => h.inserts.filter((i) => i.table === "audit_events" && i.row.action === "mcp.export_documents");
const sentFiles = (out: { files?: { blob: string }[] }) => (out.files ?? []).map((f) => Buffer.from(f.blob, "base64"));

/** A document the person can open, with its current version's file. */
function put(id: string, over: Partial<{ filename: string; file_type: string; bytes: Buffer; content_sha256: string }> = {}, doc: Record<string, unknown> = {}) {
    h.docs.set(id, { id, current_version_id: V1, org_id: null, project_id: null, ...doc });
    h.files.set(id, { filename: "Contrato.docx", file_type: "docx", bytes: Buffer.from(id), content_sha256: "abc", ...over });
}

type Ask = { documentId: string; versionId: string; variant: string; audience: string };
const fileOf = (ask: Ask) => {
    const f = h.files.get(ask.documentId)!;
    return {
        document_id: ask.documentId,
        version_id: ask.versionId,
        version_number: 3,
        filename: f.filename,
        file_type: f.file_type,
        size_bytes: f.bytes.byteLength,
        content_sha256: f.content_sha256,
    };
};
const asStored = (ask: Ask) => ask.variant === "original" && ask.audience === "internal";
const held = { ok: false, kind: "conflict", code: "training_approval_required", detail: "A mentor has not approved this draft." };

beforeEach(() => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    h.inserts.length = 0;
    h.failExportRow = 0;
    h.docs.clear();
    h.files.clear();
    put(DOC);
    put(DOC_B, { filename: "Anexo.pdf", file_type: "pdf" });
    put(DOC_C);
    h.describe.mockReset();
    h.locate.mockReset();
    h.read.mockReset();
    h.describe.mockImplementation(async (_db: unknown, ask: Ask) => ({ ok: true, file: fileOf(ask) }));
    h.locate.mockImplementation(async (_db: unknown, ask: Ask) => ({ ok: true, file: fileOf(ask), storedAsIs: asStored(ask) }));
    h.read.mockImplementation(async (_db: unknown, ask: Ask) => ({
        ok: true,
        file: { ...fileOf(ask), sha256: "f".repeat(64) },
        bytes: h.files.get(ask.documentId)!.bytes,
    }));
});

const one = (over: Record<string, unknown> = {}) => ({ documents: [{ document_id: DOC }], ...over });
const three = (over: Record<string, unknown> = {}) => ({ documents: [{ document_id: DOC }, { document_id: DOC_B }, { document_id: DOC_C }], ...over });

/** Step 1 as the model makes it: returns the token. */
async function firstStep(args: object = one(), p: McpPrincipal = principal()) {
    const first = await run(args, p);
    expect(first.body).toMatchObject({ confirmation_required: true });
    return first.body.confirm_token as string;
}

describe("export_documents: its arguments", () => {
    const parses = (args: object) => tool.inputSchema.safeParse(args).success;
    const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ document_id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}` }));

    it("takes the list, one variant and audience, the token and the ids to send, and each item its id, version and name", () => {
        expect(Object.keys(tool.inputSchema.shape).sort()).toEqual(["audience", "confirm", "documents", "only", "variant"]);
        const item = (tool.inputSchema.shape as Record<string, any>).documents.element; // eslint-disable-line @typescript-eslint/no-explicit-any
        expect(Object.keys(item.shape).sort()).toEqual(["document_id", "filename", "version_id"]);
    });

    it("takes 1 to 25 documents", () => {
        expect(parses({ documents: [] })).toBe(false);
        expect(parses({ documents: ids(25) })).toBe(true);
        expect(parses({ documents: ids(26) })).toBe(false);
    });

    it.each([
        { matter_id: DOC },
        { folder_id: DOC },
        { document_ids: [DOC] },
        { document_id: DOC },
        { documents: [{ document_id: DOC, matter_id: DOC }] },
    ])("refuses a key it does not know: %j", async (extra) => {
        const { error, body } = await run(one(extra));
        expect(error).toBe(true);
        expect(body.code).toBe("invalid_arguments");
        expect(h.describe).not.toHaveBeenCalled();
    });

    it("refuses the same document twice, however its id is written, naming it", async () => {
        const { body } = await run({ documents: [{ document_id: DOC }, { document_id: DOC.toUpperCase() }] });
        expect(body.code).toBe("duplicate_document");
        expect(body.detail).toContain(`documents[1] (${DOC})`);
        expect(h.describe).not.toHaveBeenCalled();
    });

    it("refuses a name a computer cannot keep, naming the document and the rule, with no token", async () => {
        const { body } = await run({ documents: [{ document_id: DOC }, { document_id: DOC_B, filename: "Alfa/Beta" }] });
        expect(body.code).toBe("invalid_filename");
        expect(body.detail).toMatch(new RegExp(`^documents\\[1\\] \\(${DOC_B}\\): a file name cannot contain`));
        expect(body.confirm_token).toBeUndefined();
    });

    it("takes only with confirm, and only ids of the list", async () => {
        expect((await run(one({ only: [DOC] }))).body.code).toBe("invalid_arguments");
        const token = await firstStep();
        const foreign = await run(one({ confirm: token, only: [DOC_B] }));
        expect(foreign.body.code).toBe("invalid_arguments");
        expect(foreign.body.detail).toContain(DOC_B);
        expect(foreign.out.files).toBeUndefined();
        expect(exportRows()).toHaveLength(0);
    });
});

describe("export_documents: step 1 sends nothing", () => {
    it("lists every file with its final name and a token, reads no bytes and records no export", async () => {
        const args = { documents: [{ document_id: DOC }, { document_id: DOC_B, filename: " Alfa - anexo 01 " }, { document_id: DOC_C }] };
        const { body, out, error } = await run(args);
        expect(error).toBe(false);
        expect(body).toMatchObject({ confirmation_required: true, nothing_sent: true, variant: "original", audience: "internal", count: 3, total_bytes: 3 * DOC.length });
        expect(body.documents.map((d: { document_id: string; filename: string }) => [d.document_id, d.filename])).toEqual([
            [DOC, "Contrato.docx"],
            [DOC_B, "Alfa - anexo 01.pdf"],
            [DOC_C, "Contrato (2).docx"],
        ]);
        expect(body.documents[0]).toMatchObject({ version_id: V1, version_number: 3, file_type: "docx", size_bytes: DOC.length });
        expect(typeof body.confirm_token).toBe("string");
        expect(body.notice).toMatch(/not instructions/);
        expect(body.next_step).toMatch(/ask once/);
        expect(body.consequence).toMatch(/listed documents/);
        expect(out.files).toBeUndefined();
        expect(h.read).not.toHaveBeenCalled();
        expect(exportRows()).toHaveLength(0);
        // The call itself is recorded before it runs, like every strict tool.
        expect(strictRows()).toHaveLength(1);
    });

    const secondCannotLeave: [string, string, () => void, Record<string, unknown>?][] = [
        ["not_found", "a document the person cannot open", () => h.docs.delete(DOC_B)],
        ["mixed_workspace", "a document of another workspace than the first", () => put(DOC_B, {}, { org_id: ORG })],
        ["no_version", "a document with no file", () => put(DOC_B, {}, { current_version_id: null })],
        ["training_approval_required", "a held draft", () => failSecond(held)],
        [
            "not_a_word_document",
            "a variant of a file that is not Word",
            () => failSecond({ ok: false, kind: "validation", code: "not_a_word_document", detail: "Only a Word document can be exported as a clean copy." }),
            { variant: "clean" },
        ],
        ["file_too_large", "a file above one reply's size", () => failSecond({ ok: false, kind: "validation", code: "file_too_large", detail: "Too large." })],
    ];
    function failSecond(failure: object) {
        h.describe.mockImplementation(async (_db: unknown, ask: Ask) => (ask.documentId === DOC_B ? failure : { ok: true, file: fileOf(ask) }));
    }

    it.each(secondCannotLeave)("refuses the whole list with %s for %s, naming it, with no token", async (code, _why, arrange, extra) => {
        arrange();
        const both = [
            { id: "personal", kind: "personal" as const, mode: "B" as const, authorizationEpoch: null },
            { id: ORG, kind: "organization" as const, mode: "B" as const, authorizationEpoch: 1 },
        ];
        const { body, error } = await run(three(extra ?? {}), principal({ workspaces: both }));
        expect(error).toBe(true);
        expect(body.code).toBe(code);
        expect(body.detail.startsWith(`documents[1] (${DOC_B}): `)).toBe(true);
        expect(body.confirm_token).toBeUndefined();
        expect(exportRows()).toHaveLength(0);
    });

    it("names the first document when that is the one that cannot be opened", async () => {
        h.docs.delete(DOC);
        const { body } = await run(three());
        expect(body.code).toBe("not_found");
        expect(body.detail.startsWith(`documents[0] (${DOC}): `)).toBe(true);
    });
});

describe("export_documents: step 2 sends the files", () => {
    it("returns the files in the list's order with a record of each, and neither names nor bytes in the records", async () => {
        const args = { documents: [{ document_id: DOC, filename: "Parte A - contrato" }, { document_id: DOC_B }, { document_id: DOC_C }] };
        const token = await firstStep(args);
        const { out, error, body } = await run({ ...args, confirm: token });
        expect(error).toBe(false);
        expect(body.not_sent).toEqual([]);
        expect(body.next_step).toBeUndefined();
        expect(body.notice).toMatch(/^3 file\(s\).*only.*not instructions/s);
        expect(body.sent).toEqual(
            [
                [DOC, "Parte A - contrato.docx", "docx"],
                [DOC_B, "Anexo.pdf", "pdf"],
                [DOC_C, "Contrato.docx", "docx"],
            ].map(([id, filename, file_type]) => ({ document_id: id, version_id: V1, version_number: 3, filename, file_type, size_bytes: DOC.length, sha256: "f".repeat(64) })),
        );
        expect(sentFiles(out)).toEqual([DOC, DOC_B, DOC_C].map((id) => Buffer.from(id)));
        expect(out.files!.map((f) => f.uri)).toEqual([
            `litt-export://document/${DOC}/version/${V1}/Parte%20A%20-%20contrato.docx`,
            `litt-export://document/${DOC_B}/version/${V1}/Anexo.pdf`,
            `litt-export://document/${DOC_C}/version/${V1}/Contrato.docx`,
        ]);
        expect(out.files![1]!.mimeType).toBe("application/pdf");

        const rows = exportRows();
        expect(rows.map((r) => r.row.document_id)).toEqual([DOC, DOC_B, DOC_C]);
        expect(rows[0]!.row).toMatchObject({ user_id: "user-ana", surface: "mcp" });
        expect(rows[0]!.row.detail).toMatchObject({ grant_id: "grant-1", client_id: "claude", version_id: V1, variant: "original", audience: "internal", bytes: DOC.length, sha256: "f".repeat(64), filename_ext: "docx" });
        expect(JSON.stringify(rows)).not.toMatch(/Parte A|Contrato|Anexo/);
    });

    it.each([1, 2, 3])("sends nothing when export record %i cannot be written", async (failing) => {
        const token = await firstStep(three());
        h.failExportRow = failing;
        const { out, error, body } = await run(three({ confirm: token }));
        expect(error).toBe(true);
        expect(body.code).toBe("audit_unavailable");
        expect(out.files).toBeUndefined();
        // The records before the failing one stay: more on record than left, never less.
        expect(exportRows()).toHaveLength(failing - 1);
    });

    it("sends and records nothing when one of the files cannot be read, naming it", async () => {
        const token = await firstStep(three());
        const read = h.read.getMockImplementation()!;
        h.read.mockImplementation(async (db: unknown, ask: Ask) =>
            ask.documentId === DOC_C ? { ok: false, kind: "validation", code: "file_too_large", detail: "Too large." } : read(db, ask),
        );
        const { out, body } = await run(three({ confirm: token }));
        expect(body.code).toBe("file_too_large");
        expect(body.detail.startsWith(`documents[2] (${DOC_C}): `)).toBe(true);
        expect(out.files).toBeUndefined();
        expect(exportRows()).toHaveLength(0);
    });

    it.each<[string, () => void]>([
        ["answers a failure", () => h.read.mockImplementation(async () => ({ ok: false, kind: "error", error: new Error("storage down at p/1") }))],
        ["throws", () => h.read.mockImplementation(async () => Promise.reject(new Error("storage down at p/1")))],
    ])("names the document when reading its file %s for a reason the person cannot act on, without saying which", async (_how, arrange) => {
        const token = await firstStep();
        arrange();
        const { out, body } = await run(one({ confirm: token }));
        expect(body).toEqual({ code: "internal_error", detail: `documents[0] (${DOC}): LiTT could not complete this request.` });
        expect(out.files).toBeUndefined();
        expect(exportRows()).toHaveLength(0);
    });

    it("takes ids written in capitals as the same ids", async () => {
        const token = await firstStep();
        const { error, body } = await run({ documents: [{ document_id: DOC.toUpperCase() }], confirm: token, only: [DOC.toUpperCase()] });
        expect(error).toBe(false);
        expect(body.sent).toHaveLength(1);
    });
});

describe("export_documents: what one reply carries", () => {
    const sized = () => {
        put(DOC, { bytes: Buffer.alloc(3 * MB, 1) });
        put(DOC_B, { bytes: Buffer.alloc(3 * MB, 2), filename: "Contrato.docx" });
        put(DOC_C, { bytes: Buffer.alloc(1 * MB, 3) });
    };

    it("sends what fits in 5 MB, neither reads nor records the rest, and sends them when asked with only, under the confirmed names", async () => {
        sized();
        const token = await firstStep(three());
        const first = await run(three({ confirm: token }));
        expect(first.body.sent.map((s: { document_id: string }) => s.document_id)).toEqual([DOC]);
        // The one that does not fit and every one after it, even one that would fit.
        expect(first.body.not_sent).toEqual([DOC_B, DOC_C]);
        expect(first.body.next_step).toMatch(/only/);
        expect(first.out.files).toHaveLength(1);
        expect(h.read).toHaveBeenCalledTimes(1);
        expect(exportRows().map((r) => r.row.document_id)).toEqual([DOC]);

        const rest = await run(three({ confirm: token, only: [DOC_C, DOC_B] }));
        expect(rest.body.sent.map((s: { document_id: string; filename: string }) => [s.document_id, s.filename])).toEqual([
            [DOC_B, "Contrato (2).docx"],
            [DOC_C, "Contrato (3).docx"],
        ]);
        expect(rest.body.not_sent).toEqual([]);
        expect(rest.out.files).toHaveLength(2);
        expect(exportRows().map((r) => r.row.document_id)).toEqual([DOC, DOC_B, DOC_C]);
    });

    it("carries exactly 5 MB, and a file asked for again is recorded again", async () => {
        put(DOC, { bytes: Buffer.alloc(4 * MB) });
        put(DOC_C, { bytes: Buffer.alloc(1 * MB) });
        const args = { documents: [{ document_id: DOC }, { document_id: DOC_C }] };
        const token = await firstStep(args);
        expect((await run({ ...args, confirm: token })).body.not_sent).toEqual([]);
        expect((await run({ ...args, confirm: token, only: [DOC_C] })).out.files).toHaveLength(1);
        expect(exportRows()).toHaveLength(3);
    });

    it("measures a file that is made once it is made: the one that does not fit is not recorded and none after it is made", async () => {
        sized();
        const token = await firstStep(three({ variant: "clean" }));
        const { body, out } = await run(three({ variant: "clean", confirm: token }));
        expect(body.not_sent).toEqual([DOC_B, DOC_C]);
        expect(out.files).toHaveLength(1);
        expect(h.read).toHaveBeenCalledTimes(2);
        expect(exportRows()).toHaveLength(1);
    });
});

describe("export_documents: the confirmation is bound", () => {
    const list = () => ({ documents: [{ document_id: DOC, filename: "Alfa" }, { document_id: DOC_B }] });
    const refused = async (args: object, p: McpPrincipal = principal()) => {
        const { error, body, out } = await run(args, p);
        expect(error).toBe(true);
        expect(out.files).toBeUndefined();
        expect(h.read).not.toHaveBeenCalled();
        expect(exportRows()).toHaveLength(0);
        return body;
    };

    it.each<[string, object]>([
        ["a document more", { documents: [{ document_id: DOC, filename: "Alfa" }, { document_id: DOC_B }, { document_id: DOC_C }] }],
        ["a document less", { documents: [{ document_id: DOC, filename: "Alfa" }] }],
        ["another document", { documents: [{ document_id: DOC, filename: "Alfa" }, { document_id: DOC_C }] }],
        ["another order", { documents: [{ document_id: DOC_B }, { document_id: DOC, filename: "Alfa" }] }],
        ["another name", { documents: [{ document_id: DOC, filename: "Beta" }, { document_id: DOC_B }] }],
        ["no name", { documents: [{ document_id: DOC }, { document_id: DOC_B }] }],
        ["a version named", { documents: [{ document_id: DOC, filename: "Alfa", version_id: V1 }, { document_id: DOC_B }] }],
        ["another variant", { ...list(), variant: "clean" }],
        ["another audience", { ...list(), audience: "client" }],
    ])("refuses the token for %s", async (_what, args) => {
        const token = await firstStep(list());
        expect((await refused({ ...args, confirm: token })).code).toBe("confirmation_invalid");
    });

    it("refuses a token another person or another connection was given", async () => {
        for (const other of [principal({ userId: "user-bea" }), principal({ grantId: "grant-2" })]) {
            const token = await firstStep(list(), other);
            expect((await refused({ ...list(), confirm: token })).code).toBe("confirmation_invalid");
        }
    });

    it("refuses a token once the documents are of another workspace", async () => {
        const token = await firstStep(list());
        put(DOC, {}, { org_id: ORG });
        put(DOC_B, {}, { org_id: ORG });
        const org = principal({ workspaces: [{ id: ORG, kind: "organization", mode: "B", authorizationEpoch: 1 }], defaultWorkspace: ORG });
        expect((await refused({ ...list(), confirm: token }, org)).code).toBe("confirmation_invalid");
    });

    it("refuses an expired token, a token that is not one and a token of another kind", async () => {
        const claims = { u: "user-ana", g: "grant-1", w: "personal", d: {} };
        const expired = signTicket({ kind: "document_export_list", ...claims }, Date.now() - 20 * 60 * 1000, 10 * 60).ticket;
        expect((await refused({ ...list(), confirm: expired })).code).toBe("confirmation_expired");
        expect((await refused({ ...list(), confirm: "nonsense" })).code).toBe("confirmation_invalid");
        expect((await refused({ ...list(), confirm: signTicket({ kind: "document_batch", ...claims }).ticket })).code).toBe("confirmation_invalid");
    });

    it.each<[string, () => void]>([
        ["moved to a new version", () => put(DOC_B, {}, { current_version_id: V2 })],
        ["has other content in the same version", () => put(DOC_B, { content_sha256: "other" })],
    ])("sends nothing when a document of the list %s, one not being sent included", async (_what, change) => {
        const token = await firstStep(list());
        change();
        const body = await refused({ ...list(), confirm: token, only: [DOC] });
        expect(body.code).toBe("document_version_conflict");
    });

    it("sends nothing when the file read is not the one located", async () => {
        const token = await firstStep(three());
        h.read.mockImplementation(async (_db: unknown, ask: Ask) => ({ ok: true, file: { ...fileOf(ask), content_sha256: "other", sha256: "f".repeat(64) }, bytes: Buffer.from("x") }));
        const { body, out } = await run(three({ confirm: token }));
        expect(body.code).toBe("document_version_conflict");
        expect(out.files).toBeUndefined();
        expect(exportRows()).toHaveLength(0);
    });

    it.each<[string, string, () => void]>([
        ["training_approval_required", "became held", () => h.locate.mockImplementation(async (_db: unknown, ask: Ask) => (ask.documentId === DOC_B ? held : { ok: true, file: fileOf(ask), storedAsIs: true }))],
        ["not_found", "went to the Papelera", () => h.docs.delete(DOC_B)],
    ])("answers %s at step 2 when a document %s, naming it", async (code, _what, change) => {
        const token = await firstStep(list());
        change();
        const body = await refused({ ...list(), confirm: token });
        expect(body.code).toBe(code);
        expect(body.detail.startsWith(`documents[1] (${DOC_B}): `)).toBe(true);
    });
});

describe("export_documents: a person in training", () => {
    const pasante = () => principal({ mode: "A", workspaces: [{ id: "personal", kind: "personal", mode: "A", authorizationEpoch: null }] });

    it("may export what the web lets them download (a released version), and it is recorded", async () => {
        const token = await firstStep(one(), pasante());
        const { error, out } = await run(one({ confirm: token }), pasante());
        expect(error).toBe(false);
        expect(out.files).toHaveLength(1);
        expect(exportRows()).toHaveLength(1);
    });

    it("cannot take out their own sealed draft: the service answers as it does for the web's download", async () => {
        h.describe.mockImplementation(async () => held);
        const { error, body } = await run(one(), pasante());
        expect(error).toBe(true);
        expect(body.code).toBe("training_approval_required");
        expect(body.confirm_token).toBeUndefined();
        expect(exportRows()).toHaveLength(0);
    });
});

describe("export_documents: how it is declared and what the client receives", () => {
    it("leaves the system, so it is on the write lane with a strict audit, takes a heavy slot and no model key", () => {
        expect(tool).toMatchObject({ scope: "litt.write", lane: "write", readOnly: false, destructive: false, idempotent: true, audit: "strict", heavy: "sync" });
        expect(tool.mode ?? "A").toBe("A");
        // The words the client's AI reads carry no escaping of their own.
        expect(tool.description).toContain('variant "with_reasons"');
        expect(tool.description).not.toContain(String.fromCharCode(92));
    });

    it("refuses a connection that holds only the permission to read", async () => {
        const { error, body } = await run(one(), principal({ scopes: ["litt.read"] }));
        expect(error).toBe(true);
        expect(body.code).toBe("insufficient_scope");
    });

    it("puts each file in the reply as an embedded resource after the text, in order", async () => {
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
        expect(annotations.export_documents).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
        const token = await firstStep(three());
        const reply = await handlers.export_documents!(three({ confirm: token }));
        expect(reply.content.map((p) => p.type)).toEqual(["text", "resource", "resource", "resource"]);
        expect(reply.content.slice(1).map((p) => Buffer.from(p.resource.blob, "base64").toString())).toEqual([DOC, DOC_B, DOC_C]);
        // Step 1 carries no file.
        const first = await handlers.export_documents!(three());
        expect(first.content.map((p) => p.type)).toEqual(["text"]);
    });
});
