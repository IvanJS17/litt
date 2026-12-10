/**
 * T17 stage 2: the Word chat and the tabular review record their citations
 * with cite_sources through the same engine as the web chat. There is no
 * <CITATIONS> block any more: one a model writes anyway is ordinary text.
 */
import { describe, expect, it, vi } from "vitest";

const { streamChatWithTools } = vi.hoisted(() => ({
  streamChatWithTools: vi.fn(),
}));

vi.mock("../../../../lib/llm", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../../../lib/llm/models")),
  streamChatWithTools: (params: unknown) => streamChatWithTools(params),
}));
vi.mock("../../../../lib/mcpConnectors", () => ({ buildUserMcpTools: async () => [] }));
vi.mock("../tools/toolDispatcher", () => ({ runToolCalls: vi.fn() }));
vi.mock("../../../../lib/integrations/googleDrive", () => ({ buildGoogleDriveTools: async () => [] }));
vi.mock("../../../../lib/integrations/googleWorkspace", () => ({ buildGoogleWorkspaceTools: async () => [] }));

import type { StreamChatParams } from "../../../../lib/llm/types";
import { AssistantStreamError, runLLMStream } from "../streaming";
import { runToolCalls } from "../tools/toolDispatcher";
import { emptyToolCallBatchResult } from "../tools/toolBatchResult";
import { tabularCitations } from "../citeSources";
import { ACTIVE_WORD_DOCUMENT_ID } from "../wordPrompt";
import type { TabularCellStore } from "../types";

type Call = { id: string; name: string; input: Record<string, unknown> };
type Params = StreamChatParams & {
  runTools: (calls: Call[]) => Promise<{ tool_use_id: string; content: string }[]>;
};

const WORD_TEXT = "The Tenant shall pay rent monthly in advance.\n\nEither party may terminate on 30 days' written notice.";

const base = {
  model: "gemini-3.8-flash",
  apiMessages: [{ role: "user", content: "Question" }],
  userId: "u1",
  db: {} as never,
  nonce: "turnnonce",
};

const wordStore = () =>
  new Map([
    [
      ACTIVE_WORD_DOCUMENT_ID,
      { storage_path: "inline:word-document:d1", file_type: "text/markdown", filename: "Lease.docx", inline_text: WORD_TEXT },
    ],
  ]);

const parsed = (frames: string[], type: string) =>
  frames.filter((f) => f.includes(`"type":"${type}"`)).map((f) => JSON.parse(f.slice(6)));

describe("Word chat citations", () => {
  it("records the active document's citations with cite_sources and verifies them", async () => {
    vi.mocked(runToolCalls).mockResolvedValue(emptyToolCallBatchResult());
    let offered: string[] = [];
    let toolResult = "";
    streamChatWithTools.mockImplementation(async (params: Params) => {
      offered = params.tools!.map((t) => (t as { function: { name: string } }).function.name);
      const [result] = await params.runTools([
        {
          id: "cite",
          name: "cite_sources",
          input: {
            citations: [
              { ref: 1, doc_id: ACTIVE_WORD_DOCUMENT_ID, quote: "Either party may terminate on 30 days' written notice" },
              { ref: 2, doc_id: ACTIVE_WORD_DOCUMENT_ID, quote: "The Tenant pays rent weekly" },
            ],
          },
        },
      ]);
      toolResult = result.content;
      params.callbacks?.onContentDelta?.("Termination needs notice [1].");
      return { fullText: "Termination needs notice [1]." };
    });
    const frames: string[] = [];
    const result = await runLLMStream({
      ...base,
      docStore: wordStore(),
      docIndex: {},
      write: (line: string) => void frames.push(line),
    } as Parameters<typeof runLLMStream>[0]);

    // Offered with no mode to pick: every chat records its citations this way.
    expect(offered[0]).toBe("cite_sources");
    expect(JSON.parse(toolResult).quotes_not_found).toEqual([{ ref: 2, quote: "The Tenant pays rent weekly" }]);
    const final = parsed(frames, "citations").at(-1);
    expect(final.status).toBe("final");
    // Checked when recorded and again at the end of the turn.
    expect(final.citations).toMatchObject([
      { ref: 1, doc_id: ACTIVE_WORD_DOCUMENT_ID, verified: true, quotes: [{ quote: "Either party may terminate on 30 days' written notice" }] },
      { ref: 2, verified: false },
    ]);
    expect(result.citations).toEqual(final.citations);
  });

  it("does not hide or parse a <CITATIONS> block the model writes anyway", async () => {
    streamChatWithTools.mockImplementation(async (params: Params) => {
      const text = `Rent is monthly [1].\n<CITATIONS>\n[{"ref":1,"doc_id":"${ACTIVE_WORD_DOCUMENT_ID}","quotes":[{"quote":"The Tenant shall pay rent monthly in advance"}]}]\n</CITATIONS>`;
      params.callbacks?.onContentDelta?.(text);
      return { fullText: text };
    });
    const frames: string[] = [];
    const result = await runLLMStream({
      ...base,
      docStore: wordStore(),
      docIndex: {},
      write: (line: string) => void frames.push(line),
    } as Parameters<typeof runLLMStream>[0]);

    const shown = parsed(frames, "content_delta").map((f) => f.text).join("");
    expect(shown).toContain("<CITATIONS>");
    expect(result.citations).toEqual([]);
    expect(parsed(frames, "citations").every((f) => f.citations.length === 0)).toBe(true);
  });

  it("keeps the citations a stopped turn had recorded", async () => {
    vi.mocked(runToolCalls).mockResolvedValue(emptyToolCallBatchResult());
    const abort = new AbortController();
    streamChatWithTools.mockImplementation(async (params: Params) => {
      await params.runTools([
        { id: "cite", name: "cite_sources", input: { citations: [{ ref: 1, doc_id: ACTIVE_WORD_DOCUMENT_ID, quote: "Either party may terminate" }] } },
      ]);
      params.callbacks?.onContentDelta?.("Either party may end it [1]");
      abort.abort();
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    });
    const error = await runLLMStream({
      ...base,
      docStore: wordStore(),
      docIndex: {},
      write: () => {},
      signal: abort.signal,
    } as Parameters<typeof runLLMStream>[0]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AssistantStreamError);
    const stopped = error as AssistantStreamError;
    expect(stopped.fullText).toBe("Either party may end it [1]");
    expect(stopped.citations).toMatchObject([{ ref: 1, verified: true, quote: "Either party may terminate" }]);
  });
});

describe("tabular review citations", () => {
  const review = (): TabularCellStore => ({
    columns: [{ index: 0, name: "Rent" }],
    documents: [
      { id: "row-a", filename: "Lease A.pdf" },
      { id: "row-b", filename: "Lease B.pdf" },
    ],
    cells: new Map([
      ["0:row-a", { summary: "Rent is $5,000 per month, payable in advance." }],
      ["0:row-b", { summary: "Rent is $7,500 per month." }],
    ]),
  });

  it("records cell citations per cell, checks them, and ends with tabular annotations", async () => {
    vi.mocked(runToolCalls).mockResolvedValue(emptyToolCallBatchResult());
    const store = review();
    let tool: { function: { name: string; parameters: { properties: { citations: { items: { properties: object } } } } } } | undefined;
    let toolResult = "";
    streamChatWithTools.mockImplementation(async (params: Params) => {
      tool = params.tools![0] as unknown as typeof tool;
      const [result] = await params.runTools([
        {
          id: "cite",
          name: "cite_sources",
          input: {
            citations: [
              { ref: 1, col_index: 0, row_index: 0, quote: "Rent is $5,000 per month" },
              { ref: 2, col_index: 0, row_index: 1, quote: "Rent is $9,999 per month" },
            ],
          },
        },
      ]);
      toolResult = result.content;
      params.callbacks?.onContentDelta?.("Lease A rent is $5,000 [1].");
      return { fullText: "Lease A rent is $5,000 [1]." };
    });
    const frames: string[] = [];
    const result = await runLLMStream({
      ...base,
      docStore: new Map(),
      docIndex: {},
      tabularStore: store,
      citationKind: tabularCitations(store, async () => new Set(["row-a", "row-b"])),
      write: (line: string) => void frames.push(line),
    } as Parameters<typeof runLLMStream>[0]);

    // The cell variant of the tool, not the document one.
    expect(tool?.function.name).toBe("cite_sources");
    expect(Object.keys(tool!.function.parameters.properties.citations.items.properties)).toEqual(
      expect.arrayContaining(["col_index", "row_index"]),
    );
    expect(JSON.parse(toolResult).quotes_not_found).toEqual([{ ref: 2, quote: "Rent is $9,999 per month" }]);
    expect(result.citations).toEqual([
      { type: "tabular_citation", ref: 1, col_index: 0, row_index: 0, col_name: "Rent", doc_name: "Lease A.pdf", quote: "Rent is $5,000 per month", verified: true },
      expect.objectContaining({ ref: 2, row_index: 1, verified: false }),
    ]);
    expect(parsed(frames, "citations").at(-1).citations).toEqual(result.citations);
    expect(parsed(frames, "citations_recorded")[0]).toMatchObject({ refs: [1, 2], quotes_not_found: 1 });
  });

  it("does not serve a cell of a row the reader can no longer open at the end of the turn", async () => {
    vi.mocked(runToolCalls).mockResolvedValue(emptyToolCallBatchResult());
    const store = review();
    let open = new Set(["row-a", "row-b"]);
    streamChatWithTools.mockImplementation(async (params: Params) => {
      await params.runTools([
        { id: "cite", name: "cite_sources", input: { citations: [
          { ref: 1, col_index: 0, row_index: 0, quote: "Rent is $5,000 per month" },
          { ref: 2, col_index: 0, row_index: 1, quote: "Rent is $7,500 per month" },
        ] } },
      ]);
      open = new Set(["row-a"]);
      return { fullText: "A [1] B [2]" };
    });
    const result = await runLLMStream({
      ...base,
      docStore: new Map(),
      docIndex: {},
      tabularStore: store,
      citationKind: tabularCitations(store, async () => open),
      write: () => {},
    } as Parameters<typeof runLLMStream>[0]);

    expect(result.citations.map((c) => (c as { ref: number }).ref)).toEqual([1]);
  });

  it("keeps the cell citations a stopped tabular turn had recorded", async () => {
    vi.mocked(runToolCalls).mockResolvedValue(emptyToolCallBatchResult());
    const store = review();
    const abort = new AbortController();
    streamChatWithTools.mockImplementation(async (params: Params) => {
      await params.runTools([
        { id: "cite", name: "cite_sources", input: { citations: [{ ref: 1, col_index: 0, row_index: 0, quote: "Rent is $5,000 per month" }] } },
      ]);
      abort.abort();
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    });
    const error = (await runLLMStream({
      ...base,
      docStore: new Map(),
      docIndex: {},
      tabularStore: store,
      citationKind: tabularCitations(store, async () => new Set(["row-a"])),
      write: () => {},
      signal: abort.signal,
    } as Parameters<typeof runLLMStream>[0]).catch((e: unknown) => e)) as AssistantStreamError;

    expect(error.citations).toMatchObject([{ type: "tabular_citation", ref: 1, verified: true }]);
  });
});
