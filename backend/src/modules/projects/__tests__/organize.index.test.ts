import { describe, expect, it, vi } from "vitest";
import { buildWorld, PEOPLE, PROJECT_PUBLIC } from "../../../__tests__/helpers/mcpToolsWorld";

// The matter's index through the REAL document writers (organize.test.ts stands them in):
// every change of the tree writes one more version of the same document.

vi.mock("../../../lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage")>()),
  storageEnabled: true,
  uploadFile: vi.fn(async () => undefined),
  deleteFile: vi.fn(async () => undefined),
}));

import { refreshMatterIndex } from "../projects.service";

describe("the matter's index, rewritten", () => {
  it("writes a new version at the third refresh too", async () => {
    const world = buildWorld();
    const actor = { projectId: PROJECT_PUBLIC, userId: PEOPLE.owner.id, userEmail: PEOPLE.owner.email };
    const written = [await refreshMatterIndex(world.db, actor)];
    for (const name of ["Pruebas", "Alegatos"]) {
      world.tables.project_subfolders.push({ id: `folder-${name}`, project_id: PROJECT_PUBLIC, parent_folder_id: null, name });
      written.push(await refreshMatterIndex(world.db, actor));
    }

    expect(written).toEqual([true, true, true]);
    const indexId = world.tables.projects.find((p) => p.id === PROJECT_PUBLIC)!.index_document_id;
    const versions = world.tables.document_versions.filter((v) => v.document_id === indexId);
    expect(versions.map((v) => v.version_number)).toEqual([1, 2, 3]);
    expect(world.tables.documents.find((d) => d.id === indexId)!.current_version_id).toBe(versions[2].id);
  });
});
