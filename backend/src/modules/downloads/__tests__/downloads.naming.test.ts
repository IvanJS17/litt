import { expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";
import { signDownload } from "../../../lib/downloadTokens";

vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    headFile: vi.fn(async () => ({ size: 10 })),
}));

import { resolveTokenDownload } from "../downloads.service";

const naming = { elements: ["date", "document", "version"], separator: "_", date: "YYYY-MM-DD" };

it("names the file of an issued link by the convention, and reads nothing to name it for who cannot open the document", async () => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    const { db, calls } = tableDb({
        user_profiles: [{ id: "p", user_id: "user-ana", download_naming: naming }],
        documents: [{ id: "doc", user_id: "user-ana", project_id: null, org_id: null, skill_id: null, trashed_at: null }],
        document_versions: [{
            id: "v3", document_id: "doc", filename: "Contrato de servicios.docx", version_number: 3, storage_path: "doc/v3.docx",
            created_at: "2026-12-26T18:00:00Z", label: null, created_by: "user-ana", content_sha256: "abc", training_stage: null, deleted_at: null,
        }],
    });
    // The name signed into the link is the one the file had when the link was written.
    const token = signDownload("doc/v3.docx", "Borrador viejo.docx");

    const other = await resolveTokenDownload(db, { token, userId: "user-beto", userEmail: "beto@firm.test" });
    expect(other).toEqual({ ok: false, kind: "not_found" });
    expect(calls.filter((call) => ["user_profiles", "organizations", "projects"].includes(call.table))).toEqual([]);

    const own = await resolveTokenDownload(db, { token, userId: "user-ana", userEmail: "ana@firm.test" });
    expect(own).toMatchObject({ ok: true, download: { filename: "2026-12-26_Contrato de servicios_V3.docx" } });
});
