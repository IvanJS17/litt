// add_word_comments: the assistant's comments in the user's open Word document. A client tool
// like apply_word_edits: the backend validates the request here (the same plain-text rules as
// the web path, docxEditInput.validateCommentEdit), the pane writes the comment with Office.js
// (`Range.insertComment`, WordApi 1.4) and reports one outcome per comment, and this module turns
// the outcomes into the result the model reads. A comment is not a change: no card, no
// accept/reject, no transcript event.

import type { OpenAIToolSchema } from "../../../../lib/llm";
import { MAX_COMMENT_CHARS, validateCommentEdit, type CommentEditInput } from "../../../../lib/docxEditInput";

export const ADD_WORD_COMMENTS_TOOL_NAME = "add_word_comments";
export const MAX_WORD_COMMENTS_PER_CALL = 20;
/** Word's search ceiling is 255; the anchor is kept as short as an edit's original. */
const MAX_COMMENT_ANCHOR_CHARS = 200;
const MAX_CLIENT_ERROR_CHARS = 500;

export interface WordClientCommentOutcome {
  index: number;
  status: "added" | "not-found" | "ambiguous" | "unsupported" | "error";
  matches?: number;
  error?: string;
}

export const ADD_WORD_COMMENTS_TOOL: OpenAIToolSchema = {
  type: "function",
  function: {
    name: ADD_WORD_COMMENTS_TOOL_NAME,
    description:
      "Add Word comments (margin notes) to passages of the active Word document, " +
      "without changing its text: to flag a risk, ask a question or explain why " +
      "you proposed a change. A comment is not a tracked change: there is nothing " +
      "to accept or reject, the user replies to it or deletes it in Word. It is " +
      "plain text: no markdown, links or formatting. Send at most " +
      `${MAX_WORD_COMMENTS_PER_CALL} comments per call. The add-in returns counts ` +
      "plus a row for each comment that was not added: not-found means the anchor " +
      "does not appear verbatim, ambiguous that it appears more than once, " +
      "unsupported that this version of Word cannot add comments from LiTT.",
    parameters: {
      type: "object",
      properties: {
        comments: {
          type: "array",
          minItems: 1,
          maxItems: MAX_WORD_COMMENTS_PER_CALL,
          items: {
            type: "object",
            properties: {
              anchor: {
                type: "string",
                maxLength: MAX_COMMENT_ANCHOR_CHARS,
                description:
                  "Exact text copied character-for-character from one contiguous " +
                  "passage in a single paragraph of the active document; the comment " +
                  "is attached to it. At most 200 characters and unique in the document.",
              },
              text: {
                type: "string",
                maxLength: MAX_COMMENT_CHARS,
                description: `The comment, plain text, at most ${MAX_COMMENT_CHARS} characters.`,
              },
            },
            required: ["anchor", "text"],
          },
        },
      },
      required: ["comments"],
    },
  },
};

/** Validate one add_word_comments input; bad input fails here, with the reason, before any round trip. */
export function parseWordCommentsInput(
  input: Record<string, unknown>,
): { ok: true; comments: CommentEditInput[] } | { ok: false; error: string } {
  const raw = input.comments;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "comments must be a non-empty array" };
  if (raw.length > MAX_WORD_COMMENTS_PER_CALL)
    return { ok: false, error: `Too many comments in one call (max ${MAX_WORD_COMMENTS_PER_CALL}). Split the work across calls.` };
  const comments: CommentEditInput[] = [];
  for (const [index, row] of raw.entries()) {
    const checked = validateCommentEdit(row);
    if (!checked.ok) return { ok: false, error: `comments[${index}]: ${checked.reason}` };
    const { anchor } = checked.edit;
    // Word's search cannot match across paragraph breaks and treats ^ as a wildcard escape.
    if (/[\n\r]/.test(anchor))
      return { ok: false, error: `comments[${index}].anchor contains a line break. It must be one contiguous passage within a single paragraph.` };
    if (anchor.includes("^")) return { ok: false, error: `comments[${index}].anchor contains "^", which Word's search cannot match literally. Choose a nearby passage without it.` };
    if (anchor.length > MAX_COMMENT_ANCHOR_CHARS)
      return { ok: false, error: `comments[${index}].anchor is ${anchor.length} characters; keep it at most ${MAX_COMMENT_ANCHOR_CHARS}.` };
    comments.push(checked.edit);
  }
  return { ok: true, comments };
}

const STATUSES = new Set<WordClientCommentOutcome["status"]>(["added", "not-found", "ambiguous", "unsupported", "error"]);

/** One outcome per requested comment. A row the pane did not report is an error, never «added». */
export function normalizeCommentOutcomes(requested: CommentEditInput[], clientResult: unknown): WordClientCommentOutcome[] {
  const record = clientResult && typeof clientResult === "object" && !Array.isArray(clientResult) ? (clientResult as Record<string, unknown>) : {};
  if (typeof record.error === "string" && record.error) {
    const error = record.error.slice(0, MAX_CLIENT_ERROR_CHARS);
    return requested.map((_, index) => ({ index, status: "error" as const, error }));
  }
  const byIndex = new Map<number, Record<string, unknown>>();
  for (const row of (Array.isArray(record.comments) ? record.comments : []).slice(0, MAX_WORD_COMMENTS_PER_CALL)) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.index === "number" && Number.isInteger(r.index) && r.index >= 0 && r.index < requested.length) byIndex.set(r.index, r);
  }
  return requested.map((_, index) => {
    const row = byIndex.get(index);
    const status = row?.status;
    if (typeof status === "string" && STATUSES.has(status as WordClientCommentOutcome["status"]))
      return {
        index,
        status: status as WordClientCommentOutcome["status"],
        ...(typeof row?.matches === "number" ? { matches: row.matches } : {}),
        ...(typeof row?.error === "string" && row.error ? { error: row.error.slice(0, MAX_CLIENT_ERROR_CHARS) } : {}),
      };
    return { index, status: "error" as const, error: "The Word add-in did not report a result for this comment. Check the document (read_active_document) before adding it again: it may already be there." };
  });
}

const HINTS: Record<string, string> = {
  "not-found": "The anchor was not found verbatim. Re-read the document and copy the passage exactly.",
  ambiguous: "The anchor matches more than one place. Extend it with surrounding words until it is unique.",
  unsupported:
    "This version of Word does not support comments from LiTT (it needs a newer Word). Do not retry. Tell the user in one plain sentence that comments are not available in their Word, and offer to say it in the chat or to propose it as a tracked change instead.",
};

/** Counts first, then one row per comment that was not added, then one hint per kind. */
export function buildCommentResultPayload(outcomes: WordClientCommentOutcome[]): Record<string, unknown> {
  const added = outcomes.filter((o) => o.status === "added").length;
  const unsupported = outcomes.filter((o) => o.status === "unsupported").length;
  const rows = outcomes.filter((o) => o.status !== "added");
  const hints: Record<string, string> = {};
  for (const outcome of rows) if (HINTS[outcome.status]) hints[outcome.status] = HINTS[outcome.status];
  return {
    added,
    ...(unsupported ? { unsupported } : {}),
    failed: outcomes.length - added - unsupported,
    ...(rows.length
      ? {
          comments: rows.map((o) => ({
            index: o.index,
            status: o.status,
            ...(o.matches !== undefined ? { matches: o.matches } : {}),
            ...(o.error ? { error: o.error } : {}),
          })),
        }
      : {}),
    ...(Object.keys(hints).length ? { hints } : {}),
  };
}
