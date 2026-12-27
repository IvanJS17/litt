import { beforeEach, describe, expect, it, vi } from "vitest";

// The two web doors that make another file current without an upload, over
// changes LiTT proposed that are still to decide. The search has its own tests
// (lib/__tests__/docxRefind.test.ts); here, what each door gives it and writes.
const h = vi.hoisted(() => ({
    order: [] as string[],
    search: vi.fn(),
}));
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    downloadFile: vi.fn(async (path: string) => {
        h.order.push(`read ${path}`);
        return new TextEncoder().encode(path).buffer;
    }),
}));
vi.mock("../../../lib/docxEditClient", async (original) => ({
    ...(await original<typeof import("../../../lib/docxEditClient")>()),
    refindChangesBytes: h.search,
}));
vi.mock("../documents.copyFiles", () => ({
    sourceStoredBytes: async () => 10,
    sourceContentSha256: async () => "hash",
    copyDocumentVersionFiles: async () => ({ pdfStoragePath: null }),
}));
vi.mock("../documents.indexing", () => ({ processDocumentTextInline: vi.fn(async () => undefined) }));
vi.mock("../documents.cleanupJobs", () => ({
    captureInlineDocumentCleanup: async () => [],
    completeInlineDocumentCleanup: async () => undefined,
}));
vi.mock("../documents.access", () => ({
    ensureDocumentAccess: async (documentId: string) => ({
        ok: true,
        isCreator: true,
        projectRole: "owner",
        doc: { id: documentId, user_id: "persona", project_id: null, org_id: null },
    }),
    canManageDocument: () => true,
}));

import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import { createVersionFromDocument, deleteVersion } from "../documents.versions";

const version = (id: string, documentId: string, number: number, path: string): Row => ({
    id, document_id: documentId, version_number: number, storage_path: path, file_type: "docx", size_bytes: 10,
    filename: "Contrato.docx", deleted_at: null, created_at: `2026-12-0${number}T00:00:00Z`,
});

function world() {
    const writes: { name: string; args: Record<string, any> }[] = [];
    const answer = (name: string, extra: (args: Record<string, any>) => object) =>
        (args: Record<string, any>, tables: Record<string, Row[]>) => {
            h.order.push(name);
            writes.push({ name, args });
            // As the delete does: the deleted version loses its file.
            if (name.startsWith("delete_"))
                Object.assign(tables.document_versions.find((v) => v.id === args.p_version_id)!, { storage_path: null, deleted_at: "now" });
            const changes = args.p_changes as { found: unknown[]; gone: unknown[] };
            return { ...extra(args), changes_found: changes.found.length, changes_gone: changes.gone.length };
        };
    const built = memoryDb(
        {
            documents: [{ id: "doc", current_version_id: "v2" }, { id: "otro", current_version_id: "o1" }],
            document_versions: [version("v1", "doc", 1, "p/v1"), version("v2", "doc", 2, "p/v2"), version("o1", "otro", 1, "p/o1")],
            document_edits: [{ id: "uno", document_id: "doc", version_id: "v2", status: "pending", del_w_id: "1", ins_w_id: "2" }],
        },
        {
            create_document_version_over_pending_changes: answer("create_document_version_over_pending_changes", (args) => ({
                version: { id: "v3", version_number: 3, ...args.p_version },
            })),
            delete_document_version_over_pending_changes: answer("delete_document_version_over_pending_changes", (args) => ({
                deleted_version_id: args.p_version_id,
                current_version_id: "v1",
            })),
        },
    );
    return { ...built, writes };
}

beforeEach(() => {
    h.order = [];
    h.search.mockReset().mockResolvedValue({ changes: [{ found: true, del: "41", ins: "42" }] });
});

describe("another file made current from the web", () => {
    it("looks for the changes in the copy when a document is saved as a new version of another", async () => {
        const w = world();

        const result = await createVersionFromDocument({ documentId: "doc", sourceDocumentId: "otro", userId: "persona", userEmail: undefined }, w.db);

        expect(w.writes.map((write) => write.name)).toEqual(["create_document_version_over_pending_changes"]);
        const [previous, next, asked] = h.search.mock.calls[0] as [Buffer, Buffer, unknown];
        expect([previous.toString(), asked]).toEqual(["p/v2", [{ del: "1", ins: "2" }]]);
        expect(next.toString()).toBe(w.writes[0].args.p_version.storage_path);
        expect(w.writes[0].args.p_changes).toMatchObject({ current_version_id: "v2", found: [{ id: "uno", del_w_id: "41", ins_w_id: "42" }], gone: [] });
        expect(result).toMatchObject({ ok: true, version: { changes_found: 1, changes_gone: 0 } });
    });

    it("reads the current version's file before deleting it, and writes with the delete what is in the one that comes back", async () => {
        const w = world();

        const result = await deleteVersion("doc", "v2", "persona", undefined, w.db);

        expect(h.order).toEqual(["read p/v2", "read p/v1", "delete_document_version_over_pending_changes"]);
        expect(w.writes[0].args.p_changes).toMatchObject({
            current_version_id: "v2", current_storage_path: "p/v2", next_version_id: "v1", next_storage_path: "p/v1",
        });
        expect(result).toMatchObject({ ok: true, payload: { current_version_id: "v1", changes_found: 1, changes_gone: 0 } });
    });
});
