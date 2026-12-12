import { expect, it, vi } from "vitest";
import type { Db } from "../../../../lib/supabase";

const { runEditDocument } = vi.hoisted(() => ({ runEditDocument: vi.fn() }));
vi.mock("../tools/documentOps", async (original) => ({
  ...(await original<typeof import("../tools/documentOps")>()),
  runEditDocument,
}));

import { createKeyedLock } from "../tools/documentLocks";
import { runToolCalls } from "../tools/toolDispatcher";

// Tracked format changes have no document_edits row (docs/document-editing.md): the person decides them
// in the viewer. The doc_edited event says how many there are, so the chat can say where to decide them.
const run = async (op: Record<string, unknown>, args: Record<string, unknown>) => {
  runEditDocument.mockReset();
  runEditDocument.mockResolvedValue({
    ok: true, version_id: "v2", version_number: 2, storage_path: "edit-1", download_url: "", annotations: [], errors: [],
    format_errors: [], paragraph_errors: [], comments: [], comment_errors: [], previous_version_id: "v1", ...op,
  });
  const written: string[] = [];
  await runToolCalls(
    [{ id: "c", function: { name: "edit_document", arguments: JSON.stringify({ doc_id: "doc-0", ...args }) } }],
    new Map([["doc-0", { filename: "Lease.docx", file_type: "docx" }]]) as never,
    "u1", {} as Db, (chunk: string) => void written.push(chunk), undefined, undefined,
    { "doc-0": { document_id: "d1", version_id: "v1", version_number: 1 } } as never, new Map(),
    undefined, undefined, undefined, { documentLocks: createKeyedLock() },
  );
  return written.map((w) => JSON.parse(w.replace(/^data: /, ""))).filter((e) => e.type === "doc_edited");
};

it("the doc_edited event carries how many tracked format changes the call made", async () => {
  const [event] = await run(
    { formats: [{ index: 0, paragraph: "Vigencia", changes: ["font", "size"] }, { index: 1, paragraph: "Objeto", changes: ["bold"] }] },
    { format_edits: [{ paragraph: "Vigencia", font_family: "Arial" }, { paragraph: "Objeto", bold: true }] },
  );
  expect(event.format_changes).toBe(2);
});

it("a call that made no format change says nothing about them", async () => {
  const [event] = await run({ formats: [] }, { edits: [{ find: "a", replace: "b" }] });
  expect(event).not.toHaveProperty("format_changes");
});
