import { expect, it } from "vitest";
import { tableDb } from "../__tests__/helpers/tableDb";
import { currentDocumentName } from "./documentVersions";

it("takes the current version's name, not that of a row written later", async () => {
    const { db } = tableDb({
        documents: [{ id: "doc", current_version_id: "v2" }],
        document_versions: [
            { id: "v2", document_id: "doc", filename: "Contrato.docx", created_at: "2026-12-01T00:00:00Z", deleted_at: null },
            // Deleted since: it was the current one for a while.
            { id: "v3", document_id: "doc", filename: "Borrador.docx", created_at: "2026-12-02T00:00:00Z", deleted_at: "2026-12-03T00:00:00Z" },
            // An old version whose file was replaced, which rewrites its date.
            { id: "v1", document_id: "doc", filename: "Anexo.docx", created_at: "2026-12-04T00:00:00Z", deleted_at: null },
        ],
    });

    expect(await currentDocumentName(db, "doc")).toBe("Contrato.docx");
});
