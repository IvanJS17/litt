import { expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";

vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    headFile: vi.fn(async () => ({ size: 10 })),
}));

import { getFileStreamSource } from "../documents.service";

// The convention names what leaves; a reader inside LiTT (a playbook source or
// import) keeps the name the version is stored with. The `/file` route names
// what it sends (documentsFile.routes.test.ts).
it("gives an internal reader the stored name", async () => {
    const { db } = tableDb({
        documents: [{ id: "doc", user_id: "u", project_id: null, org_id: null, skill_id: null, current_version_id: "v3", trashed_at: null }],
        document_versions: [{
            id: "v3", document_id: "doc", filename: "Contrato de servicios.docx", version_number: 3, storage_path: "doc/v3.docx",
            file_type: "docx", content_sha256: "abc", training_stage: null, deleted_at: null,
        }],
    });

    expect(await getFileStreamSource("doc", "u", "ana@firm.test", null, db)).toMatchObject({
        ok: true,
        filename: "Contrato de servicios.docx",
    });
});
