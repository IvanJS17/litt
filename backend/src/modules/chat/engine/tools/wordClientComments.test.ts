// The assistant's Word comments in the add-in: the client tool `add_word_comments`. The backend
// validates the request (same plain-text rules as the web path), forwards it to the pane, and turns
// what the pane reports into a result the model can act on, with a neutral hint when this Word has
// no comments API (WordApi 1.4). The pane's side is in frontend/src/wordAddin/wordComments.test.ts.

import { describe, expect, it } from "vitest";
import { isDocumentMutatingTool } from "./toolSchemas";
import {
  ADD_WORD_COMMENTS_TOOL_NAME,
  MAX_WORD_COMMENTS_PER_CALL,
  WORD_CLIENT_TOOLS,
  createWordClientToolsAdapter,
  isWordClientToolName,
  submitClientToolResult,
} from "./wordClientTools";
import { buildCommentResultPayload, normalizeCommentOutcomes, parseWordCommentsInput } from "./wordClientComments";
import { requiredCapabilities } from "./toolCapabilities";

const collect = () => {
  const frames: string[] = [];
  return { frames, write: (s: string) => void frames.push(s) };
};
const lastFrame = (frames: string[]) =>
  JSON.parse(frames.filter((f) => f.startsWith("data: ")).pop()!.slice(6)) as { tool_call_id: string; name: string; input: Record<string, unknown> };

describe("add_word_comments: the tool", () => {
  it("is a client tool, a document writer (the read-only gate drops it) needing the write capability", () => {
    expect(isWordClientToolName(ADD_WORD_COMMENTS_TOOL_NAME)).toBe(true);
    expect(WORD_CLIENT_TOOLS.map((t) => t.function.name)).toContain(ADD_WORD_COMMENTS_TOOL_NAME);
    expect(isDocumentMutatingTool(ADD_WORD_COMMENTS_TOOL_NAME)).toBe(true);
    expect(requiredCapabilities(ADD_WORD_COMMENTS_TOOL_NAME)).toEqual(["write"]);
  });
  it("says in its description that a comment is not a change and is plain text", () => {
    const tool = WORD_CLIENT_TOOLS.find((t) => t.function.name === ADD_WORD_COMMENTS_TOOL_NAME)!;
    expect(tool.function.description).toMatch(/plain text/i);
    expect(tool.function.description).toMatch(/not a (tracked )?change/i);
  });
});

describe("parseWordCommentsInput", () => {
  it("accepts anchor + text rows", () => {
    expect(parseWordCommentsInput({ comments: [{ anchor: "Dos beta", text: "Ver." }] })).toEqual({ ok: true, comments: [{ anchor: "Dos beta", text: "Ver." }] });
  });
  it("refuses an empty list, too many, unknown fields, bad rows, with the reason", () => {
    const err = (input: Record<string, unknown>) => { const r = parseWordCommentsInput(input); return r.ok ? null : r.error; };
    expect(err({ comments: [] })).toMatch(/non-empty array/);
    expect(err({ comments: Array.from({ length: MAX_WORD_COMMENTS_PER_CALL + 1 }, () => ({ anchor: "a", text: "b" })) })).toMatch(/Too many/);
    expect(err({ comments: [{ anchor: "a", text: "b", author: "x" }] })).toMatch(/comments\[0\].*Unsupported field.*author/);
    expect(err({ comments: [{ anchor: "a" }] })).toMatch(/comments\[0\].*text must be/);
    expect(err({ comments: [{ anchor: "uno\ndos", text: "b" }] })).toMatch(/line break/);
    expect(err({ comments: [{ anchor: "a^b", text: "b" }] })).toMatch(/\^/);
    expect(err({ comments: [{ anchor: "x".repeat(201), text: "b" }] })).toMatch(/at most 200/);
    expect(err({ comments: [{ anchor: "a", text: "x".repeat(2001) }] })).toMatch(/too long/);
  });
});

describe("the result the model reads", () => {
  it("counts added and lists each one that was not, with a hint per kind", () => {
    const outcomes = normalizeCommentOutcomes(
      [{ anchor: "a", text: "1" }, { anchor: "b", text: "2" }, { anchor: "c", text: "3" }],
      { comments: [{ index: 0, status: "added" }, { index: 1, status: "not-found" }, { index: 2, status: "ambiguous", matches: 2 }] },
    );
    const payload = buildCommentResultPayload(outcomes) as { added: number; failed: number; comments: { index: number; status: string }[]; hints: Record<string, string> };
    expect(payload).toMatchObject({ added: 1, failed: 2 });
    expect(payload.comments.map((c) => [c.index, c.status])).toEqual([[1, "not-found"], [2, "ambiguous"]]);
    expect(payload.hints["not-found"]).toMatch(/Re-read/);
    expect(payload.hints.ambiguous).toMatch(/more than one place/);
  });
  it("a Word without the comments API is said neutrally and is never retried", () => {
    const outcomes = normalizeCommentOutcomes([{ anchor: "a", text: "1" }], { comments: [{ index: 0, status: "unsupported" }] });
    const payload = buildCommentResultPayload(outcomes) as { added: number; unsupported?: number; hints: Record<string, string> };
    expect(payload.added).toBe(0);
    expect(payload.unsupported).toBe(1);
    expect(payload.hints.unsupported).toMatch(/does not support comments/i);
    expect(payload.hints.unsupported).toMatch(/do not retry/i);
    expect(payload.hints.unsupported).toMatch(/offer|in the chat|tracked/i);
  });
  it("what the pane did not confirm is unknown (check before retrying), never silently added", () => {
    const outcomes = normalizeCommentOutcomes([{ anchor: "a", text: "1" }, { anchor: "b", text: "2" }], { comments: [{ index: 0, status: "added" }] });
    expect(outcomes[1].status).toBe("error");
    const lost = normalizeCommentOutcomes([{ anchor: "a", text: "1" }], { error: "timeout", unconfirmed: true });
    expect(lost[0].status).toBeDefined();
  });
});

describe("the adapter", () => {
  it("refuses bad input without a round trip", async () => {
    const { frames, write } = collect();
    const adapter = createWordClientToolsAdapter({ userId: "u1", write });
    const { content } = await adapter.execute({ id: "t", name: ADD_WORD_COMMENTS_TOOL_NAME, input: { comments: [{ anchor: "a", text: "b", extra: 1 }] } });
    expect(JSON.parse(content).error).toMatch(/Unsupported field/);
    expect(frames).toEqual([]);
  });
  it("forwards the comments to the pane and reports what it did, with no transcript events (a comment is not a change card)", async () => {
    const { frames, write } = collect();
    const adapter = createWordClientToolsAdapter({ userId: "u1", write });
    const run = adapter.execute({ id: "t", name: ADD_WORD_COMMENTS_TOOL_NAME, input: { comments: [{ anchor: "Dos beta", text: "Ver." }, { anchor: "nada", text: "x" }] } });
    const frame = lastFrame(frames);
    expect(frame.name).toBe(ADD_WORD_COMMENTS_TOOL_NAME);
    expect(frame.input).toEqual({ comments: [{ anchor: "Dos beta", text: "Ver." }, { anchor: "nada", text: "x" }] });
    submitClientToolResult(frame.tool_call_id, "u1", { comments: [{ index: 0, status: "added" }, { index: 1, status: "not-found" }] });
    const { content, events } = await run;
    expect(JSON.parse(content)).toMatchObject({ added: 1, failed: 1 });
    expect(events).toEqual([]);
  });
  it("tells the model plainly when this Word has no comments API", async () => {
    const { frames, write } = collect();
    const adapter = createWordClientToolsAdapter({ userId: "u1", write });
    const run = adapter.execute({ id: "t", name: ADD_WORD_COMMENTS_TOOL_NAME, input: { comments: [{ anchor: "a", text: "b" }] } });
    submitClientToolResult(lastFrame(frames).tool_call_id, "u1", { comments: [{ index: 0, status: "unsupported" }] });
    expect(JSON.parse((await run).content).hints.unsupported).toMatch(/does not support comments/i);
  });
});
