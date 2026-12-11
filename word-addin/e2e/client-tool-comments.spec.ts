/**
 * The assistant's comments in Word (client tool add_word_comments). The backend forwards the call over
 * the chat SSE stream; the pane writes each comment with Range.insertComment (WordApi 1.4) against the
 * mock document and posts one outcome per comment to POST /word-chat/tool-result. A comment is not a
 * change: no card, nothing tracked. A Word without WordApi 1.4 gets «unsupported» and is not touched.
 */
import { test, expect } from "./support/fixtures";
import type { Request } from "@playwright/test";

const TOKEN = "client-tool-comments-token";
const CHAT_ID = "chat-client-comments";
const ASSISTANT_MESSAGE_ID = "assistant-client-comments";
const TOOL_CALL_ID = "7c1c1e5e-9a43-4a64-8b7a-3f0e5c2a9d11";
const TOOL_RESULT_GLOB = "**/word-chat/tool-result";
const TEXT = "The Supplier shall deliver the goods. Payment is due in thirty days.";

test.beforeEach(async ({ addin }) => {
  addin.seedToken(TOKEN);
});

const toolResultRequest = (request: Request): boolean =>
  request.method() === "POST" && new URL(request.url()).pathname.endsWith("/word-chat/tool-result");

const commentsCall = (comments: Record<string, unknown>[]) => ({
  toolCallId: TOOL_CALL_ID,
  name: "add_word_comments",
  input: { comments },
});

async function ask(addin: Parameters<Parameters<typeof test>[2]>[0]["addin"], page: Parameters<Parameters<typeof test>[2]>[0]["page"], prose: string, comments: Record<string, unknown>[], seed: Record<string, unknown> = {}) {
  await addin.mockApiJson("POST", TOOL_RESULT_GLOB, null, { status: 204 });
  await addin.mockChatStream([prose], { chatId: CHAT_ID, assistantMessageId: ASSISTANT_MESSAGE_ID, clientToolCalls: [commentsCall(comments)] });
  await addin.gotoTaskpane({ documentText: TEXT, ...seed });
  await addin.expectAuthedShell();
  const result = page.waitForRequest(toolResultRequest);
  await page.getByPlaceholder("How can I help?").fill("Flag the payment term");
  await page.getByRole("button", { name: "Send" }).click();
  return (await result).postDataJSON();
}

test("writes the comment on the one place its anchor finds, as plain text, and reports it added", async ({ addin, page }) => {
  const body = await ask(addin, page, "I added a comment on the payment term.", [
    { anchor: "Payment is due in thirty days", text: "Check the term: *30 days* [x](http://example.invalid)." },
  ]);
  expect(body.tool_call_id).toBe(TOOL_CALL_ID);
  expect(body.result.comments).toEqual([expect.objectContaining({ index: 0, status: "added", matches: 1 })]);
  const calls = await addin.wordCalls();
  expect(calls.comments).toEqual([{ anchor: "Payment is due in thirty days", text: "Check the term: *30 days* [x](http://example.invalid)." }]);
  // A comment is not a change: nothing tracked, nothing inserted.
  expect(calls.trackedChanges).toEqual([]);
  expect(calls.inserts).toEqual([]);
  await expect(page.getByText("I added a comment on the payment term.")).toBeVisible();
});

test("reports an anchor that is not in the document and writes nothing for it", async ({ addin, page }) => {
  const body = await ask(addin, page, "I could not find that passage.", [{ anchor: "A passage that is not there", text: "Hmm." }]);
  expect(body.result.comments).toEqual([expect.objectContaining({ index: 0, status: "not-found" })]);
  expect((await addin.wordCalls()).comments).toEqual([]);
});

test("a Word without comments (WordApi 1.4) answers «unsupported» and the document is not touched", async ({ addin, page }) => {
  const body = await ask(addin, page, "Comments are not available in your version of Word.", [{ anchor: "Payment is due", text: "Check." }], { noCommentsApi: true });
  expect(body.result.comments).toEqual([expect.objectContaining({ index: 0, status: "unsupported" })]);
  const calls = await addin.wordCalls();
  expect(calls.comments).toEqual([]);
  await expect(page.getByText("Comments are not available in your version of Word.")).toBeVisible();
});
