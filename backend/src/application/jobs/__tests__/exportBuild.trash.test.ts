// A matter's Papelera: the "documents-zip" job (the real handler, the real
// access checker) leaves out a document that is in it, even when its id is in
// the request (the id was selected before it was removed, or is known to a
// member). A document that is not in the Papelera is included.

import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setStorageAdapter } from "../../../lib/storage";
import type { DbJob } from "../../../lib/dbq/types";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import { createExportStorageFake } from "../../exports/__tests__/exportStorageFake";

vi.mock("../../../lib/confirmedEmail", () => ({ currentConfirmedEmail: async () => "" }));
vi.mock("../../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/access")>()),
  accountErasureRequested: async () => false,
}));

import { handleExportBuild } from "../exportBuild";

const HASH = "a".repeat(64);
let fake = createExportStorageFake(() => new Uint8Array([1, 2, 3]));
const job: DbJob = {
  id: "export-1", kind: "export.build",
  payload: { userId: "u1", type: "documents-zip", document_ids: ["d1", "d2"] },
  status: "running", attempts: 1, max_attempts: 3, run_at: "", claimed_at: null,
  finished_at: null, last_error: null, dedupe_key: null, result: null, created_at: "",
};
let tables: Record<string, Row[]>;
const version = (id: string, doc: string, filename: string): Row => ({
  id, document_id: doc, storage_path: `${doc}.docx`, filename, version_number: 1,
  source: "upload", content_sha256: HASH, training_stage: null, deleted_at: null,
});

beforeEach(() => {
  tables = {
    documents: [
      { id: "d1", current_version_id: "v1", user_id: "u1", project_id: null, trashed_at: null },
      { id: "d2", current_version_id: "v2", user_id: "u1", project_id: null, trashed_at: "2026-12-01T00:00:00Z" },
    ],
    document_versions: [version("v1", "d1", "Contrato.docx"), version("v2", "d2", "Quitado.docx")],
    training_version_approvals: [],
  };
  fake = createExportStorageFake(() => new Uint8Array([1, 2, 3]));
  setStorageAdapter(fake.adapter());
});

describe("documents-zip and a matter's Papelera", () => {
  it("includes the document that is not in the Papelera and leaves the trashed one out, without opening its bytes", async () => {
    await handleExportBuild(memoryDb(tables).db, job);
    const zip = await JSZip.loadAsync(fake.uploads[0]!.bytes);
    expect(Object.keys(zip.files)).toEqual(["Contrato.docx"]);
    expect(fake.opened).toEqual(["d1.docx"]);
  });

  it("brings it back once it is restored", async () => {
    tables.documents[1]!.trashed_at = null;
    await handleExportBuild(memoryDb(tables).db, job);
    const zip = await JSZip.loadAsync(fake.uploads[0]!.bytes);
    expect(Object.keys(zip.files).sort()).toEqual(["Contrato.docx", "Quitado.docx"]);
  });
});
