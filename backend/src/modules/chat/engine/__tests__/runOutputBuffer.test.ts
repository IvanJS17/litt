import { describe, expect, it, vi } from "vitest";

const { streamChatWithTools } = vi.hoisted(() => ({
  streamChatWithTools: vi.fn(),
}));

vi.mock("../../../../lib/llm", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../../../lib/llm/models")),
  streamChatWithTools: (params: unknown) => streamChatWithTools(params),
}));
vi.mock("../../../../lib/mcpConnectors", () => ({ buildUserMcpTools: vi.fn(async () => []) }));
vi.mock("../tools/toolDispatcher", () => ({ runToolCalls: vi.fn() }));

import { startAssistantTurnRun } from "../../../../lib/assistantTurnRuns";
import { getStreamRun, MAX_RUN_BUFFERED_BYTES, resetStreamRunsForTests } from "../../../../lib/streamRuns";
import { runLLMStream } from "../streaming";
import { runToolCalls } from "../tools/toolDispatcher";
import { emptyToolCallBatchResult } from "../tools/toolBatchResult";
import { MAX_CITATIONS } from "../citeSources";

type Call = { id: string; name: string; input: Record<string, unknown> };
type Params = {
  runTools: (calls: Call[]) => Promise<unknown>;
  callbacks: { onContentDelta?: (text: string) => void };
};

const QUOTE =
  "The tenant shall keep the premises in good repair and condition throughout the term, fair wear and tear excepted, at its own cost";

/** A long answer that cites as many documents as an answer may, one call each. */
async function answerWithCitations(count: number, frames?: Array<{ line: string; slot?: string }>) {
  vi.mocked(runToolCalls).mockResolvedValue(emptyToolCallBatchResult());
  const docStore = new Map<string, unknown>();
  for (let d = 0; d < count; d++) {
    docStore.set(`doc-${d}`, {
      storage_path: "",
      file_type: "txt",
      filename: `Lease agreement number ${d} (signed copy).txt`,
      inline_text: `[Page 4]\n${QUOTE}`,
    });
  }
  streamChatWithTools.mockImplementation(async (params: Params) => {
    let body = "";
    for (let k = 1; k <= count; k++) {
      await params.runTools([
        { id: `c${k}`, name: "cite_sources", input: { citations: [{ ref: k, doc_id: `doc-${k - 1}`, page: "4", quote: QUOTE }] } },
      ]);
      body += `Point ${k} is supported [${k}]. `;
    }
    params.callbacks.onContentDelta?.(body);
    return { fullText: body };
  });
  const run = startAssistantTurnRun({ id: `t-${count}`, chatId: `c-${count}`, userId: "u1", assistantMessageId: "m1" })!;
  await runLLMStream({
    model: "gemini-3.8-flash",
    apiMessages: [{ role: "user", content: "Review the lease." }],
    docStore,
    docIndex: {},
    userId: "u1",
    db: {} as never,
    write: (line: string, opts?: { slot?: string; replay?: () => boolean }) => {
      frames?.push({ line, slot: opts?.slot });
      return run.write(line, opts);
    },
    signal: run.signal,
    nonce: "n",
  } as never);
  let replayed = 0;
  getStreamRun(`t-${count}`)!.subscribe(1, { write: (chunk) => (replayed += Buffer.byteLength(chunk)), end: () => {} });
  return { run, replayed };
}

describe("a long answer with many citations", () => {
  it("is not stopped at the most an answer may cite and leaves one snapshot to replay", async () => {
    resetStreamRunsForTests();
    const { run, replayed } = await answerWithCitations(MAX_CITATIONS);
    expect(run.stopReason).toBeNull();
    // Far below the ceiling: only the newest snapshot is held and replayed.
    expect(replayed).toBeLessThan(MAX_RUN_BUFFERED_BYTES / 20);
    run.finish();
  }, 120_000);

  it("writes the final citations frame in the slot of the partial ones, so it replaces the last partial snapshot", async () => {
    resetStreamRunsForTests();
    const frames: Array<{ line: string; slot?: string }> = [];
    const { run } = await answerWithCitations(5, frames);
    const citationFrames = frames.filter(({ line }) => line.includes('"type":"citations"'));
    const final = citationFrames.filter(({ line }) => line.includes('"status":"final"'));
    const partial = citationFrames.filter(({ line }) => !line.includes('"status":"final"'));
    expect(partial.length).toBeGreaterThan(0);
    expect(final).toHaveLength(1);
    expect(new Set(partial.map((frame) => frame.slot))).toEqual(new Set(["citations"]));
    expect(final[0]!.slot).toBe("citations");
    run.finish();
  });
});
