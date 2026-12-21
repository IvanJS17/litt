import { expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ content: vi.fn(async () => "Asset text") }));
vi.mock("../../../../lib/skillWorkspace", async (original) => ({
  ...(await original<typeof import("../../../../lib/skillWorkspace")>()),
  skillUseInWorkspace: async () => "creator" as const,
}));
vi.mock("../tools/documentOps", async (original) => ({
  ...(await original<typeof import("../tools/documentOps")>()),
  readDocumentContent: reads.content,
}));
import { runToolCalls } from "../tools/toolDispatcher";
import type { DocStore, SkillStore } from "../types";

// A skill's own file is a stored document filed under that skill. What
// the assistant reads from it is recorded with that document's id, so the
// source of an answer can be checked against the skill's current access.
const ASSET = "00000000-0000-4000-8000-0000000000c1";
const WF = "00000000-0000-4000-8000-0000000000c2";
const call = (id: string, name: string, args: object) => ({ id, function: { name, arguments: JSON.stringify(args) } });

it("records the document id of a skill file the assistant reads", async () => {
  const skills: SkillStore = new Map([
    [WF, { title: "Guide", skill_md: "Steps", assets: [{ asset_id: ASSET, filename: "plantilla.docx", file_type: "docx", storage_path: "p/plantilla.docx" }] }],
  ]);
  const store: DocStore = new Map();
  const db = { from: () => { throw new Error("no query expected"); } } as never;
  await runToolCalls([call("a", "read_skill", { skill_id: WF })], store, "u", db, vi.fn(), skills);
  const handle = `skill-asset-${WF}-1`;
  expect(store.has(handle)).toBe(true);

  const read = await runToolCalls([call("b", "read_document", { doc_id: handle })], store, "u", db, vi.fn(), skills);
  expect(read.docsRead).toEqual([expect.objectContaining({ filename: "plantilla.docx", document_id: ASSET })]);

  const fetched = await runToolCalls([call("c", "fetch_documents", { doc_ids: [handle] })], store, "u", db, vi.fn(), skills);
  expect(fetched.docsRead).toEqual([expect.objectContaining({ filename: "plantilla.docx", document_id: ASSET })]);
});
