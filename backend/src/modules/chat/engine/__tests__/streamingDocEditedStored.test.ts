import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamCallbacks } from "../../../../lib/llm/types";

const { streamChatWithTools } = vi.hoisted(() => ({
  streamChatWithTools: vi.fn(async (_params: StreamChatCall) => ({ fullText: "" })),
}));

vi.mock("../../../../lib/llm", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../../../lib/llm/models")),
  streamChatWithTools: (params: StreamChatCall) => streamChatWithTools(params),
}));
vi.mock("../../../../lib/mcpConnectors", () => ({
  buildUserMcpTools: vi.fn(async () => []),
}));
vi.mock("../tools/toolDispatcher", () => ({ runToolCalls: vi.fn() }));
vi.mock("../../../../lib/integrations/googleDrive", () => ({ buildGoogleDriveTools: async () => [] }));
vi.mock("../../../../lib/integrations/googleWorkspace", () => ({ buildGoogleWorkspaceTools: async () => [] }));
vi.mock("../../../../lib/documentVersions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/documentVersions")>()),
  loadActiveVersion: async () => ({
    id: "version-1", version_number: 1, storage_path: "synthetic/agreement.txt",
  }),
}));

import { runLLMStream } from "../streaming";
import { runToolCalls } from "../tools/toolDispatcher";
import { docEditedEvent, emptyToolCallBatchResult } from "../tools/toolBatchResult";
import type { DocEditedResult } from "../tools/documentOps";

type StreamChatCall = {
  callbacks?: StreamCallbacks & { onStopNotice?: (notice: string) => void };
  runTools?: (calls: unknown[]) => Promise<unknown>;
};

const SOURCE = "Written acceptance is required.";

function baseParams() {
  return {
    model: "gemini-3.8-flash",
    apiMessages: [{ role: "user" as const, content: "Review this document." }],
    docStore: new Map([["doc-0", {
      filename: "Agreement.txt", file_type: "txt", storage_path: "synthetic/agreement.txt",
      inline_text: SOURCE,
    }]]),
    docIndex: { "doc-0": {
      filename: "Agreement.txt", document_id: "document-1", version_id: "version-1", version_number: 1,
    } },
    userId: "u1",
    db: {} as never,
    write: vi.fn(),
    nonce: "turnnonce",
  };
}


// The stored message is what the chat shows after a reload: the `doc_edited` event in it must be
// the one the client got live. A second hand-written field list dropped `format_changes` once, so
// the «N cambios de formato» card never came back (2026-12-12). Every field of the payload is set here.
const PAYLOAD: Required<DocEditedResult> = {
  filename: "Lease.docx",
  document_id: "document-1",
  version_id: "version-2",
  version_number: 2,
  download_url: "https://files.example/lease.docx",
  training_held: false,
  annotations: [],
  previous_version_id: "version-1",
  format_changes: 2,
};

it("stores the doc_edited event exactly as the client got it live, format_changes included", async () => {
  streamChatWithTools.mockImplementationOnce(async ({ callbacks, runTools }: StreamChatCall) => {
    await runTools!([{ id: "e1", name: "edit_document", input: {} }]);
    callbacks?.onContentDelta?.("Done.");
    return { fullText: "Done." };
  });
  vi.mocked(runToolCalls).mockResolvedValue({ ...emptyToolCallBatchResult(), docsEdited: [PAYLOAD] });

  const result = await runLLMStream(baseParams());

  const stored = result.events.filter((event) => event.type === "doc_edited");
  expect(stored).toEqual([docEditedEvent(PAYLOAD)]);
  expect(stored[0]).toMatchObject({ format_changes: 2, previous_version_id: "version-1" });
  // And it survives the JSON column the message is saved in.
  expect(JSON.parse(JSON.stringify(stored))).toEqual([docEditedEvent(PAYLOAD)]);
});
