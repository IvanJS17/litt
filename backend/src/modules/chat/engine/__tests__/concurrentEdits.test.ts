import { expect, it, vi } from "vitest";
import type { Db } from "../../../../lib/supabase";

const { runEditDocument } = vi.hoisted(() => ({ runEditDocument: vi.fn() }));
vi.mock("../tools/documentOps", async (original) => ({
  ...(await original<typeof import("../tools/documentOps")>()),
  runEditDocument,
}));

import { scriptedDb } from "../../../../__tests__/helpers/scriptedDb";
import { createKeyedLock } from "../tools/documentLocks";
import { getTurnReadIdentity } from "../tools/documentOps";
import { runToolCalls } from "../tools/toolDispatcher";

it("lands two concurrent edits to one document, the second on top of the first", async () => {
  let versions = 1;
  runEditDocument.mockImplementation(async ({ reuseVersion }) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const versionNumber = reuseVersion?.versionNumber ?? ++versions;
    return {
      ok: true,
      version_id: reuseVersion?.versionId ?? `v${versionNumber}`,
      version_number: versionNumber,
      storage_path: `edit-${runEditDocument.mock.calls.length}`,
      download_url: "",
      annotations: [],
      errors: [],
    };
  });
  const docStore = new Map([["doc-0", { filename: "Lease.docx", file_type: "docx" }]]) as never;
  const docIndex = { "doc-0": { document_id: "d1", version_id: "v1", version_number: 1 } } as never;
  const turnEditState = new Map();
  const documentLocks = createKeyedLock();
  const edit = (id: string) =>
    runToolCalls(
      [
        {
          id,
          function: {
            name: "edit_document",
            arguments: JSON.stringify({ doc_id: "doc-0", edits: [{ find: id, replace: "x" }] }),
          },
        },
      ],
      docStore,
      "u1",
      {} as Db,
      vi.fn(),
      undefined,
      undefined,
      docIndex,
      turnEditState,
      undefined,
      undefined,
      undefined,
      { documentLocks },
    );

  await Promise.all([edit("first"), edit("second")]);

  const [first, second] = runEditDocument.mock.calls.map(([args]) => args.reuseVersion);
  expect(first).toBeUndefined();
  expect(second).toEqual({ versionId: "v2", versionNumber: 2, storagePath: "edit-1" });
});

it("reads a document again once another edit moves its reused version to a new file", async () => {
  const activeVersion = (storage_path: string) => [
    { table: "documents", data: { current_version_id: "v2" } },
    { table: "document_versions", data: { id: "v2", document_id: "d1", version_number: 2, storage_path } },
  ];
  const { db } = scriptedDb([...activeVersion("edit-1"), ...activeVersion("edit-2")]);
  const readKey = async () =>
    (await getTurnReadIdentity({
      docLabel: "doc-0",
      docStore: new Map([["doc-0", { filename: "Lease.docx", file_type: "docx", storage_path: "edit-1" }]]),
      docIndex: { "doc-0": { document_id: "d1", version_id: "v2", version_number: 2 } } as never,
      db,
    }))?.key;

  expect(await readKey()).not.toBe(await readKey());
});

it("keeps ONE version for all the edits of a turn and tells every card which version to go back to", async () => {
  runEditDocument.mockReset();
  let versions = 1;
  runEditDocument.mockImplementation(async ({ reuseVersion }) => {
    const versionNumber = reuseVersion?.versionNumber ?? ++versions;
    return {
      ok: true,
      version_id: reuseVersion?.versionId ?? `v${versionNumber}`,
      version_number: versionNumber,
      storage_path: `edit-${runEditDocument.mock.calls.length}`,
      download_url: "",
      annotations: [],
      errors: [],
      formats: [],
      format_errors: [],
      paragraph_errors: [],
      // what applyTrackedEditsToDocument returns: the version current before the turn's first edit
      previous_version_id: reuseVersion?.previousVersionId ?? "v1",
    };
  });
  const docStore = new Map([["doc-0", { filename: "Lease.docx", file_type: "docx" }]]) as never;
  const docIndex = { "doc-0": { document_id: "d1", version_id: "v1", version_number: 1 } } as never;
  const turnEditState = new Map();
  const written: string[] = [];
  const batch = (args: Record<string, unknown>) =>
    runToolCalls(
      [{ id: `c${runEditDocument.mock.calls.length}`, function: { name: "edit_document", arguments: JSON.stringify({ doc_id: "doc-0", ...args }) } }],
      docStore, "u1", {} as Db, (chunk: string) => void written.push(chunk), undefined, undefined, docIndex, turnEditState,
      undefined, undefined, undefined, { documentLocks: createKeyedLock() },
    );
  await batch({ edits: [{ find: "a", replace: "b" }] });
  await batch({ paragraph_edits: [{ op: "insert_after", anchor: "Dos", text: "Nueva." }, { op: "delete", paragraph: "Tres", extra: 1 }] });
  await batch({ paragraph_edits: [{ op: "delete", paragraph: "Cuatro" }] });

  const calls = runEditDocument.mock.calls.map(([args]) => args);
  expect(calls[0].reuseVersion).toBeUndefined();
  expect(calls[1].reuseVersion).toMatchObject({ versionId: "v2", previousVersionId: "v1" });
  expect(calls[2].reuseVersion).toMatchObject({ versionId: "v2", previousVersionId: "v1" });
  expect(versions).toBe(2); // one new version for the whole turn
  // the unknown field is refused here, with its reason; the valid paragraph edit reaches the op
  expect(calls[1].paragraphs).toEqual([{ op: "insert_after", anchor: "Dos", text: "Nueva." }]);
  const events = written.map((w) => JSON.parse(w.replace(/^data: /, ""))).filter((e) => e.type === "doc_edited");
  expect(events.map((e) => [e.version_id, e.previous_version_id])).toEqual([["v2", "v1"], ["v2", "v1"], ["v2", "v1"]]);
});

it("sends comment_edits to the op after refusing the ones with unknown fields, and says which; the cap is refused whole", async () => {
  runEditDocument.mockReset();
  runEditDocument.mockResolvedValue({
    ok: true, version_id: "v2", version_number: 2, storage_path: "edit-1", download_url: "", annotations: [], errors: [],
    formats: [], format_errors: [], paragraph_errors: [],
    comments: [{ index: 0, anchor: "Dos", text: "Ojo.", author: "Ana (LiTT)" }], comment_errors: [{ index: 0, reason: "anchor not found" }],
    previous_version_id: "v1",
  });
  const docStore = new Map([["doc-0", { filename: "Lease.docx", file_type: "docx" }]]) as never;
  const docIndex = { "doc-0": { document_id: "d1", version_id: "v1", version_number: 1 } } as never;
  const written: string[] = [];
  const call = (args: Record<string, unknown>) =>
    runToolCalls(
      [{ id: "c", function: { name: "edit_document", arguments: JSON.stringify({ doc_id: "doc-0", ...args }) } }],
      docStore, "u1", {} as Db, (chunk: string) => void written.push(chunk), undefined, undefined, docIndex, new Map(),
      undefined, undefined, undefined, { documentLocks: createKeyedLock() },
    );
  const results = await call({ comment_edits: [{ anchor: "Dos", text: "Ojo." }, { anchor: "Tres", text: "x", author: "Otra persona" }, { anchor: "Cuatro" }] });
  const sent = runEditDocument.mock.calls[0][0];
  expect(sent.comments).toEqual([{ anchor: "Dos", text: "Ojo." }]);
  expect(sent.edits).toEqual([]);
  const tool = JSON.parse((results as { toolResults: { content: string }[] }).toolResults?.[0]?.content ?? "{}");
  expect(tool.comments_added).toBe(1);
  // refused here (index 1, 2 of the model's list) and refused by the op (its index 0 is the model's 0)
  expect(tool.comment_errors.map((e: { index: number }) => e.index).sort()).toEqual([0, 1, 2]);
  expect(tool.comment_errors.find((e: { index: number; reason: string }) => e.index === 1).reason).toMatch(/Unsupported field.*author/);

  runEditDocument.mockClear();
  const tooMany = await call({ comment_edits: Array.from({ length: 31 }, () => ({ anchor: "a", text: "b" })) });
  expect(runEditDocument).not.toHaveBeenCalled();
  expect(JSON.stringify(tooMany)).toMatch(/30 comment edits/);
});
