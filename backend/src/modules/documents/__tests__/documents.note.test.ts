import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, ORG, PEOPLE, PROJECT_PUBLIC } from "../../../__tests__/helpers/mcpToolsWorld";

// Which document `updateNoteDocument` may rewrite: its FIRST version decides.

vi.mock("../../../lib/storage", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/storage")>()),
    storageEnabled: true,
    uploadFile: vi.fn(async () => undefined),
    deleteFile: vi.fn(async () => undefined),
}));

import { updateNoteDocument } from "../documents.note";

const NOTE = "bbbbbbbb-0000-4000-8000-00000000000b";
const id = (n: number) => `cccccccc-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const DELETED = "2026-11-20T10:00:00Z";
const APP = "app-1";

let world: ReturnType<typeof buildWorld>;
beforeEach(() => {
    world = buildWorld();
});

/** A document of the matter with these versions (1, 2...), and an update of its last one. */
function update(...versions: Record<string, unknown>[]) {
    const current = id(versions.length);
    world.tables.documents.push({ id: NOTE, project_id: PROJECT_PUBLIC, org_id: ORG, user_id: PEOPLE.owner.id, status: "ready", folder_id: null, archived_at: null, current_version_id: current });
    versions.forEach((version, index) =>
        world.tables.document_versions.push({ id: id(index + 1), document_id: NOTE, version_number: index + 1, filename: "Estado del asunto.md", file_type: "md", deleted_at: null, ...version }),
    );
    return updateNoteDocument(world.db, { documentId: NOTE, userId: PEOPLE.owner.id, userEmail: PEOPLE.owner.email, markdown: "Texto nuevo.", baseVersionId: current, viaClientId: APP });
}

const refused = { ok: false, code: "not_a_connected_app_note" };

describe("updateNoteDocument", () => {
    it("still counts a first version that was deleted: a note stays a note", async () => {
        const result = await update({ source: "mcp_client", via_client_id: APP, deleted_at: DELETED }, { source: "user_edit" });
        expect(result).toMatchObject({ ok: true, data: { version_number: 3, project_id: PROJECT_PUBLIC } });
    });

    it("refuses a document that began as something else, its first version deleted or not", async () => {
        expect(await update({ source: "upload", deleted_at: DELETED }, { source: "mcp_client", via_client_id: APP })).toMatchObject(refused);
    });

    it("refuses a later 'mcp_client' version over a first one that is not", async () => {
        expect(await update({ source: "upload" }, { source: "mcp_client", via_client_id: APP })).toMatchObject(refused);
    });

    it("refuses a first 'mcp_client' version with no application on it", async () => {
        expect(await update({ source: "mcp_client" })).toMatchObject(refused);
    });
});
