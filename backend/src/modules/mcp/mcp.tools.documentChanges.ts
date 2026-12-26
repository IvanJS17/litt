// Edit a document with tracked changes and decide them, from the connected
// application (design: "work from Claude as in LiTT").
//
// - edit_document: the same engine as LiTT's own assistant (`edit_document` in
//   the chat). Substitutions, whole-paragraph inserts and deletes and table-row
//   inserts and deletes become tracked changes in a NEW version; the text is not final until someone
//   accepts. Word comments are added, replied to and resolved in that same
//   version (they are not changes). All or nothing, and `dry_run` writes
//   nothing. A pasante's unapproved version is neither written nor simulated.
// - list_document_changes: the pending changes of the current version, with
//   the full text and reason of each, as marked untrusted data.
// - review_document_changes: the same pending changes, for the person to see
//   in LiTT's panel. Their text travels in the result's `_meta`, never in
//   `content`.
// - resolve_document_changes: accept or reject changes. Two steps inside the
//   chat: the first call (no `confirm`) changes nothing and returns exactly
//   what would happen, the changes shown and a short-lived confirmation token
//   tied to this person, this connection, the document, its current version,
//   the decision, the set of changes and the set of other changes the decision
//   would close too (`also_closed`: what left with a paragraph or a row, or was
//   made on a rejected insertion); the second call brings the token and applies
//   exactly that. A document that moved on in between, or a different set of
//   changes, asked for or closed with them, is refused
//   (`document_version_conflict`, `changes_changed`) and nothing is written.
// - withdraw_document_changes: the connection takes back changes it proposed
//   (with edit_document or apply_document_batch) that nobody has decided. No confirmation: it can only
//   restore the text those proposals would have changed, never touch another's.
//
// Only changes LiTT recorded (document_edits) can be decided here, never the
// revisions another author left in the file. A decision creates a new version
// and leaves the version that carried the changes as it was. Only editors of
// the document; where the person is in any training stage (pasante or junior) these tools are
// refused (`training_stage_refused`). Nothing here deletes anything.

import { createHash } from "node:crypto";
import { z } from "zod";
import { loadActiveVersion } from "../../lib/documentVersions";
import { COMMENT_AUDIENCES } from "../../lib/docxAudience";
import {
    MAX_COMMENT_CHARS,
    MAX_COMMENT_EDITS,
    MAX_PARAGRAPH_CHARS,
    MAX_PARAGRAPH_EDITS,
    MAX_ROW_CELLS,
    MAX_ROW_EDITS,
    validateCommentOperation,
    validateParagraphEdit,
    validateRowEdit,
    type CommentEditInput,
    type ParagraphEditInput,
    type RowEditInput,
} from "../../lib/docxEditInput";
import { DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { reportError } from "../../lib/observability/report";
import { isUuid } from "../../lib/uuid";
import type { ServiceFailure } from "../../lib/serviceResult";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { readAnnexLocale } from "../../lib/methodology/locale";
import { TRAINING_APPROVAL_REQUIRED_CODE } from "../../lib/httpError";
import {
    applyTrackedEditsToDocument,
    isChangeInstant,
    listPendingChanges,
    planResolution,
    resolveChanges,
    DECIDE_FIRST_CODE,
    MAX_CHANGES_PER_DECISION,
    VERSION_CHANGED_CODE,
    CHANGES_CHANGED_CODE,
    NOT_YOUR_CHANGE_CODE,
    WOULD_CLOSE_OTHER_CHANGES_CODE,
    WITHDRAW_TOGETHER_CODE,
} from "../documents/documents.service";
import { recordMcpResolution } from "./mcp.calls";
import { CHANGES_PANEL_URI } from "./mcp.panel";
import { modeOf } from "./mcp.principal";
import { signTicket, verifyTicket } from "./mcp.tickets";
import { defineMcpTool, MCP_MAX_RESULT_CHARS, mcpText, McpToolError, resultChars, type McpCall } from "./mcp.tools";
import { documentUrl, emailOf } from "./mcp.tools.documentOps";
import { recordEgressOrFail } from "./mcp.tools.documents";
import {
    cursorSchema,
    documentWorkspace,
    idSchema,
    invalidCursor,
    loadDocument,
    notFound,
    serviceFailure,
    untrusted,
    UNTRUSTED_NOTICE,
} from "./mcp.toolkit";

/** How many changes one confirmation covers: the person is shown every one of them. */
export const MAX_CHANGES_TO_CONFIRM = 20;
/** Each text of a confirmation is clipped to this many characters. */
const SHOWN_TEXT_CHARS = 200;
/** The most text of changes (deleted, inserted and reason) one reply carries. */
export const MAX_SHOWN_CHANGE_CHARS = 40_000;
/** How many edits one call brings. */
export const MAX_EDITS_PER_CALL = 50;
/** A refused edit's reason in an error. Every refused edit is named: at most one per edit of the call. */
export const MAX_REFUSAL_REASON_CHARS = 300;
/** A confirmation token lives this long. */
const CONFIRM_TTL_SECONDS = 10 * 60;
const LIST_MAX = 50;
/** The most of the text on each side of a change the panel is given. */
export const PANEL_CONTEXT_CHARS = 160;

const NEXT_LIST = "Call list_document_changes again to see what is pending now.";

/** The workspace of a document, refused where the person is an apprentice. */
export async function editorWorkspace(call: McpCall, documentId: string): Promise<string> {
    const workspace = await documentWorkspace(call, documentId);
    if (modeOf(call.principal, workspace) === "A")
        throw new McpToolError(
            "training_stage_refused",
            "In this workspace your training stage does not allow changing documents from a connected application.",
            "Make the change in LiTT, where a mentor reviews it.",
        );
    return workspace;
}

export const clip = (text: string): string => {
    const points = Array.from(text.replace(/\s+/g, " ").trim());
    return points.length > SHOWN_TEXT_CHARS ? `${points.slice(0, SHOWN_TEXT_CHARS - 1).join("")}…` : points.join("");
};

type Shown = { edit_id: string; deleted_text: string; inserted_text: string };

/** One numbered line per change, to read as data inside a single untrusted block; numbered on from `before`. */
function renderChanges(changes: readonly Shown[], before = 0): string {
    return changes
        .map((c, i) => {
            const parts = [];
            if (c.deleted_text) parts.push(`delete «${clip(c.deleted_text)}»`);
            if (c.inserted_text) parts.push(`insert «${clip(c.inserted_text)}»`);
            return `${before + i + 1}. [${c.edit_id}] ${parts.join(", ") || "(no text)"}`;
        })
        .join("\n");
}

type Listed = Shown & { reason: string; own?: boolean; batch_id?: string; around?: { before: string; after: string } | null };

/**
 * A change as it is listed: cut to `max` characters only when it is larger than all of them.
 * The reason always goes whole, so `chars`, what travels, can be more than a `max` smaller than it.
 */
export function fitChange(change: Listed, max: number): { shown: Listed; chars: number; total: number } {
    const deleted = Array.from(change.deleted_text);
    const inserted = Array.from(change.inserted_text);
    const reason = Array.from(change.reason);
    const total = deleted.length + inserted.length + reason.length;
    if (total <= max) return { shown: change, chars: total, total };
    // The reason whole, then the two texts share what is left.
    const room = Math.max(0, max - reason.length);
    const keptDeleted = Math.min(deleted.length, Math.max(Math.floor(room / 2), room - inserted.length));
    const keptInserted = Math.min(inserted.length, room - keptDeleted);
    return {
        shown: { ...change, deleted_text: deleted.slice(0, keptDeleted).join(""), inserted_text: inserted.slice(0, keptInserted).join("") },
        chars: reason.length + keptDeleted + keptInserted,
        total,
    };
}

/** One numbered line per change, its texts and reason whole. */
function listedLine(number: number, change: Listed): string {
    const parts = [];
    if (change.deleted_text) parts.push(`delete «${change.deleted_text}»`);
    if (change.inserted_text) parts.push(`insert «${change.inserted_text}»`);
    if (change.reason) parts.push(`reason «${change.reason}»`);
    return `${number}. [${change.edit_id}] ${parts.join(", ") || "(no text)"}`;
}

export type Refused = { list: string; index: number; reason: string };

/** Every item that could not be applied, once each, with its list, its position and its reason in bounded words. */
function refusedEdits(failed: readonly Refused[], asked: number): string {
    const reasons = new Map<string, string>();
    for (const f of failed) {
        const name = `${f.list}[${f.index}]`;
        if (!reasons.has(name)) reasons.set(name, f.reason.slice(0, MAX_REFUSAL_REASON_CHARS));
    }
    const list = [...reasons].map(([name, reason]) => ` ${name}: ${reason}`).join("");
    return `${reasons.size} of ${asked} edit(s) could not be applied, so nothing was written.${list}`;
}

/** A refusal of the edit writer, as this connection says it. */
export function refuseEdit(result: { error: string; code?: string; failed?: Refused[] }, asked: number): never {
    switch (result.code) {
        case "not_found":
            throw notFound("The document");
        case "forbidden":
            throw new McpToolError("forbidden", DOCUMENT_EDIT_FORBIDDEN);
        case VERSION_CHANGED_CODE:
            throw new McpToolError(
                VERSION_CHANGED_CODE,
                result.error,
                "Read the document again with read_document and call edit_document with the new version_id.",
            );
        default:
            // A refusal the engine names (the storage limit, for one) keeps its own code and wording.
            if (result.code && result.code !== "edit_not_applied") throw new McpToolError(result.code, result.error);
            throw new McpToolError(
                "edit_not_applied",
                result.failed?.length ? refusedEdits(result.failed, asked) : result.error,
                "Check that the document is a Word file and that each find, anchor or paragraph text appears exactly once (or set occurrence, or name the paragraph by its number). dry_run: true checks every item without writing.",
            );
    }
}

const idsHash = (ids: readonly string[]): string => createHash("sha256").update([...ids].sort().join(",")).digest("hex");

/** A refusal of a document service, in the words the module authored. */
export function refuseChanges(failure: ServiceFailure, operation: string): never {
    switch (failure.kind) {
        case "error":
            throw serviceFailure(operation, failure.error);
        case "not_found":
            throw notFound("The document");
        case "forbidden":
            throw new McpToolError("forbidden", failure.detail || DOCUMENT_EDIT_FORBIDDEN);
        case "conflict":
            throw new McpToolError(failure.code ?? "conflict", failure.detail, NEXT_LIST);
        case "unavailable":
            throw new McpToolError(failure.code ?? "unavailable", failure.detail, "Try again in a moment.");
        default:
            throw new McpToolError(failure.code ?? "request_refused", failure.detail);
    }
}

/** An accept that waits for another change: listing again does not help, deciding those does. */
function refuseDecision(failure: ServiceFailure & { edit_ids?: string[] }): never {
    if (failure.kind === "conflict" && failure.code === DECIDE_FIRST_CODE)
        throw new McpToolError(
            failure.code,
            failure.detail,
            "Show the person those changes too, then call again with their edit_ids added to accept them together, or decide them first.",
            undefined,
            { edit_ids: failure.edit_ids },
        );
    refuseChanges(failure, "resolve document changes");
}

/** A version of the document a pasante's draft is not yet released from: its text stays in LiTT. */
export async function requireReleasable(call: McpCall, documentId: string, versionId: string): Promise<void> {
    const version = await loadActiveVersion(documentId, call.db, versionId);
    if (!version) throw notFound("The document");
    const releasable = await assertVersionReleasable(call.db, {
        id: version.id,
        training_stage: version.training_stage,
        content_sha256: version.content_sha256,
    });
    if (releasable.ok) return;
    if (releasable.kind === "conflict")
        throw new McpToolError(releasable.code ?? TRAINING_APPROVAL_REQUIRED_CODE, releasable.detail);
    throw serviceFailure("check training release", releasable.kind === "error" ? releasable.error : releasable.detail);
}

// ---------------------------------------------------------------------------
// edit_document
// ---------------------------------------------------------------------------

const REASON_DESCRIPTION =
    "A short reason, shown on the change in LiTT. An export with reasons (export_documents) writes it in the margin of the Word file: start it with [Interno] to keep it inside the firm, or [Cliente] for the firm and the client.";

export const editSchema = z.object({
    find: z.string().min(1).max(2000).describe("Exact text to replace. As short as possible: just the words or characters that change."),
    replace: z.string().max(5000).describe("The new text. Empty means delete."),
    context_before: z.string().max(500).describe("About 40 characters right before `find`, to locate it without doubt."),
    context_after: z.string().max(500).describe("About 40 characters right after `find`."),
    reason: z.string().max(300).optional().describe(REASON_DESCRIPTION),
    occurrence: z
        .union([z.number().int().min(1), z.literal("all")])
        .optional()
        .describe(
            'When `find` appears more than once: which appearance to change, counted in document order with the context as given (1 is the first), or "all" to change each one as its own tracked change. Leave it out when the appearance is unique.',
        ),
    paragraph: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Look for `find` only in this paragraph (its number in base_version_id); occurrence then counts inside it."),
});

/** A paragraph of the body: text that finds it, or its number in base_version_id. */
const locatorSchema = z.union([z.string().max(400), z.number().int()]);

export const paragraphEditSchema = z.strictObject({
    op: z.enum(["insert_after", "insert_before", "delete"]),
    anchor: locatorSchema.optional().describe("Inserts: the number of a paragraph of the body, or text that finds ONE; the new paragraph goes next to it."),
    text: z.string().max(MAX_PARAGRAPH_CHARS).optional().describe("Inserts: the words of the new paragraph. One paragraph, no line breaks, no typed number."),
    like: locatorSchema.optional().describe("Inserts: the number of a paragraph, or text that finds ONE, whose style, numbering and format the new one takes (default: the anchor's)."),
    paragraph: locatorSchema.optional().describe("delete: the number of the paragraph to delete, or text that finds the ONE."),
    reason: z.string().max(300).optional().describe(REASON_DESCRIPTION),
});

export const rowEditSchema = z.strictObject({
    op: z.enum(["insert_after", "insert_before", "delete"]),
    paragraph: z.number().int().min(1).describe("The number (in base_version_id) of a paragraph that is in the row: the row to delete, or the one the new row goes next to. In a table inside a cell, the inner table's row."),
    cells: z.array(z.string().max(MAX_PARAGRAPH_CHARS)).max(MAX_ROW_CELLS).optional().describe("Inserts: the texts of the new row's cells, left to right, one line each. Missing ones stay empty; at least one has text; not more texts than the row has cells; \"\" in a column merged downwards."),
    reason: z.string().max(300).optional().describe(REASON_DESCRIPTION),
});

const audienceSchema = z
    .enum(COMMENT_AUDIENCES)
    .describe("Who the comment is for: internal (the firm only), client (firm and client) or counterparty (anyone who receives the file). internal and client write a visible mark at the start of the comment.");
const commentTextSchema = z.string().min(1).max(MAX_COMMENT_CHARS).describe("Plain text of the comment. Do not type the mark: audience writes it.");
const commentIdSchema = z.string().max(12).describe("The id of the comment, as list_document_comments gives it for base_version_id.");

const commentEditSchema = z.discriminatedUnion("op", [
    z.strictObject({
        op: z.literal("add"),
        anchor: z.string().min(1).max(400).describe("Text that occurs once, in ONE paragraph: the comment is attached to it."),
        paragraph: z.number().int().min(1).optional().describe("Look for anchor only in this paragraph (its number in base_version_id): it then has to occur once there."),
        text: commentTextSchema,
        audience: audienceSchema,
    }),
    z.strictObject({ op: z.literal("reply"), comment_id: commentIdSchema, text: commentTextSchema, audience: audienceSchema }),
    z.strictObject({ op: z.literal("resolve"), comment_id: commentIdSchema }),
]);

/** The items of one list the validator accepts, with their positions in the call, and the refused ones. */
export function validated<T>(
    list: string,
    items: readonly unknown[],
    check: (raw: unknown) => { ok: true; edit: T } | { ok: false; reason: string },
): { edits: T[]; positions: number[]; refused: Refused[] } {
    const out = { edits: [] as T[], positions: [] as number[], refused: [] as Refused[] };
    items.forEach((raw, index) => {
        const checked = check(raw);
        if (checked.ok) {
            out.edits.push(checked.edit);
            out.positions.push(index);
        } else out.refused.push({ list, index, reason: checked.reason });
    });
    return out;
}

export const editDocumentTool = defineMcpTool({
    name: "edit_document",
    title: "Edit a Word document with tracked changes",
    description:
        "Proposes edits to a Word (.docx) document as TRACKED CHANGES, the same way LiTT's own assistant does, and writes its Word comments. edits: each one a minimal substitution of the exact words that change (never a whole paragraph), anchored with the text before and after it; the marks cover whole words and figures. Text inside a link, a content control, a field or moved text can be read but not changed: a substitution that points to it is refused, also with occurrence \"all\", and nothing is written. paragraph_edits: insert or delete a whole paragraph, keeping the numbering. row_edits: delete a table row, or insert one next to it, naming the row by the number of a paragraph in it; the new row has the cells and the format of that one. A row that is already a pending inserted or deleted row is decided first, and a table is never left without rows. comment_edits: add a comment, reply to one or resolve its thread, saying who each new text is for. A call brings at least one item of the four lists. All or nothing: if any item cannot be applied, nothing is written and every one that failed is named with its list and position. occurrence picks one of several appearances of a find, or all of them. Where a text repeats, name the paragraph by the number read_document (by paragraph) or get_document_outline gave for base_version_id: edits[].paragraph, anchor, like or paragraph in paragraph_edits, row_edits[].paragraph, comment_edits[].paragraph. Every number of a call is one of base_version_id, whatever the call inserts or deletes. dry_run: true writes nothing and says what would happen. The result is a NEW version of the document; the previous version stays. Changes are not final until they are accepted: use list_document_changes and resolve_document_changes. While nobody has decided them, withdraw_document_changes takes back the changes this connection proposed. Comments are not changes: nothing to accept or reject. Read the document first with read_document and pass its version_id as base_version_id: if the document changed since, nothing is written. Needs the permission to edit the document in LiTT.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        base_version_id: idSchema("base_version_id").describe("The version_id you read; the edits are made on that version and refused if the document has moved on."),
        edits: z.array(editSchema).max(MAX_EDITS_PER_CALL).optional().describe("The substitutions, in document order."),
        paragraph_edits: z.array(paragraphEditSchema).max(MAX_PARAGRAPH_EDITS).optional().describe("Whole paragraphs inserted or deleted, each a tracked change."),
        row_edits: z.array(rowEditSchema).max(MAX_ROW_EDITS).optional().describe("Table rows inserted or deleted, each a tracked change."),
        comment_edits: z.array(commentEditSchema).max(MAX_COMMENT_EDITS).optional().describe("Word comments to add, replies and threads to resolve."),
        dry_run: z.boolean().optional().describe("true: write nothing; answer for each item whether it can be applied and the text that substitutions, paragraphs and rows would strike and insert."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It adds a version and tracked changes; nothing is overwritten or deleted.
    destructive: false,
    idempotent: false,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.base_version_id }),
    resolveWorkspace: (args, call) => editorWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const { doc } = await loadDocument(call, args.document_id);
        if (doc.current_version_id !== args.base_version_id)
            throw new McpToolError(
                VERSION_CHANGED_CODE,
                "This document changed after you read it. Nothing was written.",
                "Read the document again with read_document and call edit_document with the new version_id.",
            );
        // Before anything else, a write included: even how many places match says something about the text.
        await requireReleasable(call, args.document_id, args.base_version_id);
        const substitutions = args.edits ?? [];
        const asked = substitutions.length + (args.paragraph_edits?.length ?? 0) + (args.row_edits?.length ?? 0) + (args.comment_edits?.length ?? 0);
        if (asked === 0)
            throw new McpToolError("invalid_arguments", "Give at least one item in edits, paragraph_edits, row_edits or comment_edits.");
        const paragraphs = validated<ParagraphEditInput>("paragraph_edits", args.paragraph_edits ?? [], (raw) => validateParagraphEdit(raw, { byNumber: true }));
        const rows = validated<RowEditInput>("row_edits", args.row_edits ?? [], validateRowEdit);
        const comments = validated<CommentEditInput>("comment_edits", args.comment_edits ?? [], validateCommentOperation);
        const invalid = [...paragraphs.refused, ...rows.refused, ...comments.refused];
        const params = {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            edits: substitutions,
            paragraphs: paragraphs.edits,
            rows: rows.edits,
            comments: comments.edits,
            db: call.db,
            expectedVersionId: args.base_version_id,
        };
        // A position among the items that passed the validator, back to the position in the call.
        const inCall = (list: { positions: number[] }, errors: { index: number; reason: string }[]) =>
            errors.map((e) => ({ index: list.positions[e.index], reason: e.reason }));
        // With an item already refused nothing can be written: the rest is only tried, to name every one that fails.
        if (args.dry_run || invalid.length) {
            const tried = await applyTrackedEditsToDocument({ ...params, simulate: true });
            if (!tried.ok) refuseEdit(tried, asked);
            const failed: Refused[] = [
                ...invalid,
                ...inCall(paragraphs, tried.paragraph_errors).map((e) => ({ list: "paragraph_edits", ...e })),
                ...inCall(rows, tried.row_errors).map((e) => ({ list: "row_edits", ...e })),
                ...inCall(comments, tried.comment_errors).map((e) => ({ list: "comment_edits", ...e })),
            ];
            if (!args.dry_run)
                refuseEdit(
                    {
                        error: "",
                        code: "edit_not_applied",
                        failed: [...tried.simulated.filter((e) => !e.located).map((e) => ({ list: "edits", index: e.index, reason: e.reasons[0] })), ...failed],
                    },
                    asked,
                );
            const lines: string[] = [];
            let characters = 0;
            let notShown = 0;
            const show = (name: string, change: { deleted_text: string; inserted_text: string }) => {
                const size = Array.from(change.deleted_text).length + Array.from(change.inserted_text).length;
                if (characters + size > MAX_SHOWN_CHANGE_CHARS) {
                    notShown++;
                    return;
                }
                characters += size;
                lines.push(`${name}: ${change.deleted_text ? `delete «${change.deleted_text}» ` : ""}${change.inserted_text ? `insert «${change.inserted_text}»` : ""}`);
            };
            for (const edit of tried.simulated) for (const change of edit.changes) show(`edits[${edit.index}]`, change);
            // The paragraphs and rows that would go or be added, named by their position in the call.
            for (const change of tried.paragraph_changes ?? []) show(`paragraph_edits[${paragraphs.positions[change.index]}]`, change);
            for (const change of tried.row_changes ?? []) show(`row_edits[${rows.positions[change.index]}]`, change);
            // Record what leaves before it leaves.
            if (lines.length) await recordEgressOrFail(call, args.document_id, args.base_version_id, characters);
            // Each item answers only that it can be applied, or why not; the text of its change is in `content`.
            const answers = (list: string, count: number) =>
                Array.from({ length: count }, (_, index) => {
                    const refusal = failed.find((f) => f.list === list && f.index === index);
                    return { index, applicable: !refusal, ...(refusal ? { reason: refusal.reason.slice(0, MAX_REFUSAL_REASON_CHARS) } : {}) };
                });
            return mcpText({
                dry_run: true,
                nothing_written: true,
                document_id: args.document_id,
                version_id: args.base_version_id,
                edits: tried.simulated.map((edit) => ({
                    index: edit.index,
                    located: edit.located,
                    matches: edit.matches,
                    changes: edit.changes.length,
                    ...(edit.located ? {} : { reason: edit.reasons[0].slice(0, MAX_REFUSAL_REASON_CHARS) }),
                })),
                ...(args.paragraph_edits ? { paragraph_edits: answers("paragraph_edits", args.paragraph_edits.length) } : {}),
                ...(args.row_edits ? { row_edits: answers("row_edits", args.row_edits.length) } : {}),
                ...(args.comment_edits ? { comment_edits: answers("comment_edits", args.comment_edits.length) } : {}),
                content: lines.length ? untrusted(lines.join("\n")) : null,
                ...(notShown ? { changes_not_shown: notShown } : {}),
                notice: UNTRUSTED_NOTICE,
                next_step: tried.simulated.every((edit) => edit.located) && failed.length === 0
                    ? "Call edit_document again without dry_run to propose these changes."
                    : "Fix the items that cannot be applied: without dry_run, one of them stops the whole call.",
            });
        }
        const result = await applyTrackedEditsToDocument({ ...params, allOrNothing: true, originGrantId: call.principal.grantId });
        const listed: Record<string, { positions: number[] }> = { paragraph_edits: paragraphs, row_edits: rows, comment_edits: comments };
        if (!result.ok)
            refuseEdit(
                {
                    ...result,
                    failed: result.failed?.map((f) => ({
                        ...f,
                        index: listed[f.list]?.positions[f.index] ?? f.index,
                    })),
                },
                asked,
            );
        const changes = result.annotations.length;
        const written = result.comments.length;
        return mcpText({
            document_id: args.document_id,
            previous_version_id: args.base_version_id,
            version_id: result.version_id,
            version_number: result.version_number,
            applied: changes,
            changes: result.annotations.map((a, i) => ({ number: i + 1, edit_id: a.edit_id, reason: a.reason ?? null })),
            ...(written ? { comment_edits_applied: written } : {}),
            training_held: result.training_held,
            summary: [
                changes ? `${changes} tracked change(s) proposed in version ${result.version_number}. The text is not final until they are accepted.` : "",
                written ? `${written} comment operation(s) written in version ${result.version_number}. Comments are not changes: there is nothing to accept or reject.` : "",
            ].filter(Boolean).join(" "),
            next_step: changes
                ? "Show the person what changed. To accept or reject, call list_document_changes and then resolve_document_changes."
                : "Show the person what was written; list_document_comments reads the comments of the new version.",
            url: documentUrl(typeof doc.project_id === "string" ? doc.project_id : null),
        });
    },
});

// ---------------------------------------------------------------------------
// list_document_changes
// ---------------------------------------------------------------------------

// The cursor names the last change shown, not a position: changes decided between two pages move positions.
type ChangesCursor = { after: { createdAt: string; id: string }; shown: number };

const encodeChangesCursor = (createdAt: string, id: string, shown: number): string =>
    Buffer.from(JSON.stringify({ c: createdAt, i: id, n: shown }), "utf8").toString("base64url");

/** The cursor is the client's and goes into a filter: only this exact shape is accepted. */
function decodeChangesCursor(cursor: string | undefined): ChangesCursor | null {
    if (!cursor) return null;
    try {
        const { c, i, n } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { c?: unknown; i?: unknown; n?: unknown };
        if (
            typeof c === "string" && isChangeInstant(c) &&
            typeof i === "string" && isUuid(i) &&
            typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100_000
        )
            return { after: { createdAt: c, id: i }, shown: n };
    } catch {
        // falls through to the refusal below
    }
    throw invalidCursor();
}

/**
 * The pending changes that follow the cursor, as this person and connection may
 * see them; with `around`, each with that much of its paragraph on each side.
 */
async function readPendingChanges(args: { document_id: string; cursor?: string }, call: McpCall, around?: number) {
    const cursor = decodeChangesCursor(args.cursor);
    const listed = await listPendingChanges(call.db, {
        documentId: args.document_id,
        userId: call.principal.userId,
        userEmail: await emailOf(call),
        after: cursor?.after,
        grantId: call.principal.grantId,
        around,
    });
    if (!listed.ok) refuseChanges(listed, "list document changes");
    const data = listed.data;
    // What withdraw_document_changes would take: this connection's own, where the person may still write.
    const mayWithdraw = data.can_resolve && modeOf(call.principal, call.workspace ?? "") !== "A";
    // Numbered on from what the earlier pages showed.
    return { data, mayWithdraw, before: cursor?.shown ?? 0 };
}

/**
 * One page of them, the same for the list and the panel: which changes go, in
 * what order, within how many characters of change text, and the cursor that
 * follows. The text around a change, when it was read, goes too and counts.
 */
function changesPage(pending: Awaited<ReturnType<typeof readPendingChanges>>, budget: number) {
    const { data, mayWithdraw, before } = pending;
    const changes: {
        marks: { number: number; edit_id: string; withdrawable: boolean; batch_id?: string; clipped?: true; total_chars?: number };
        text: Listed;
        context: { context_before: string; context_after: string } | null;
    }[] = [];
    let characters = 0;
    for (const change of data.changes.slice(0, LIST_MAX)) {
        // Only what was read from the file: never the words recorded with the proposal.
        const context = change.around ? { context_before: change.around.before, context_after: change.around.after } : null;
        const beside = context ? Array.from(context.context_before).length + Array.from(context.context_after).length : 0;
        const fitted = fitChange(change, budget - beside);
        if (changes.length && characters + fitted.chars + beside > budget) break;
        characters += fitted.chars + beside;
        changes.push({
            marks: {
                number: before + changes.length + 1,
                edit_id: fitted.shown.edit_id,
                withdrawable: mayWithdraw && fitted.shown.own === true,
                ...(fitted.shown.batch_id ? { batch_id: fitted.shown.batch_id } : {}),
                ...(fitted.total > budget - beside ? { clipped: true as const, total_chars: fitted.total } : {}),
            },
            text: fitted.shown,
            context,
        });
    }
    const last = changes.length < data.changes.length ? data.changes[changes.length - 1] : undefined;
    return {
        changes,
        characters,
        next_cursor: last ? encodeChangesCursor(last.created_at, last.edit_id, before + changes.length) : null,
    };
}

export const listDocumentChangesTool = defineMcpTool({
    name: "list_document_changes",
    title: "List a document's pending tracked changes",
    description:
        "Lists the tracked changes LiTT proposed in a document that nobody has accepted or rejected yet: an id for each, who proposed them, whether this connection can withdraw it (withdrawable), and the whole text deleted and inserted with the reason of each (as untrusted data), up to 40 000 characters of change text per reply; continue with cursor. Only the changes recorded in LiTT; revisions another author left inside the Word file are not listed and cannot be decided here. Also says whether the person may decide them. When the person wants to see the changes, use review_document_changes, which shows them in a panel. Same access as reading the document.",
    inputSchema: z.object({ document_id: idSchema("document_id"), cursor: cursorSchema }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Text of the document leaves LiTT for the client's AI.
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const pending = await readPendingChanges(args, call);
        const { data, mayWithdraw } = pending;
        const page = changesPage(pending, MAX_SHOWN_CHANGE_CHARS);
        const shown = page.changes;
        if (shown.length > 0) {
            await requireReleasable(call, args.document_id, data.version_id);
            await recordEgressOrFail(call, args.document_id, data.version_id, page.characters);
        }
        return mcpText({
            document_id: args.document_id,
            version_id: data.version_id,
            version_number: data.version_number,
            filename: data.filename,
            can_resolve: data.can_resolve,
            pending_count: data.total,
            shown: shown.length,
            proposed_by: "LiTT",
            changes: shown.map((c) => c.marks),
            content: shown.length ? untrusted(shown.map((c) => listedLine(c.marks.number, c.text)).join("\n")) : null,
            next_cursor: page.next_cursor,
            notice: UNTRUSTED_NOTICE,
            next_step: !data.total
                ? "There are no pending changes."
                : !shown.length
                  ? `No pending change is left after this cursor. ${data.total} are pending: call list_document_changes again without cursor to list them from the first.`
                  : data.can_resolve
                    ? `To accept or reject, call resolve_document_changes with the edit_ids (or all: true).${
                          mayWithdraw && shown.some((c) => c.text.own)
                              ? " The ones marked withdrawable were proposed by this connection: withdraw_document_changes takes them back without asking."
                              : ""
                      }`
                    : "The person cannot decide these changes here (they need permission to edit the document, and a Word file).",
        });
    },
});

// ---------------------------------------------------------------------------
// review_document_changes
// ---------------------------------------------------------------------------

export const reviewDocumentChangesTool = defineMcpTool({
    name: "review_document_changes",
    title: "Show a document's pending changes to the person",
    description:
        "Shows the person the pending tracked changes of a document in a LiTT panel inside this application: each change in its line, with what is struck, what is inserted, the text around it and its reason. Where the person may decide them, they can also accept and reject them there. Call it when the person wants to see, review or decide the changes. The reply to you carries no document text: the document, its version, counts, a cursor and what to do next. To read the changes yourself, use list_document_changes. Where the application shows no panel, list them with list_document_changes and decide them with resolve_document_changes. What is pending may have changed since it was shown, so list the changes again before working on them. Same access as reading the document.",
    inputSchema: z.object({ document_id: idSchema("document_id"), cursor: cursorSchema }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Text of the document leaves LiTT for the person's application.
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    ui: { resourceUri: CHANGES_PANEL_URI },
    handler: async (args, call) => {
        const pending = await readPendingChanges(args, call, PANEL_CONTEXT_CHARS);
        const { data, mayWithdraw } = pending;
        // Deciding takes what withdrawing takes: the right to edit, and no training stage.
        const canResolve = mayWithdraw;
        const locale = await readAnnexLocale(call.db, call.principal.userId);
        const reply = (budget: number) => {
            const page = changesPage(pending, budget);
            const output = {
                ...mcpText({
                    document_id: args.document_id,
                    version_id: data.version_id,
                    version_number: data.version_number,
                    filename: data.filename,
                    can_resolve: canResolve,
                    pending_count: data.total,
                    shown: page.changes.length,
                    next_cursor: page.next_cursor,
                    next_step: !data.total
                        ? "There are no pending changes."
                        : !page.changes.length
                          ? `No pending change is left after this cursor. ${data.total} are pending: call review_document_changes again without cursor to show them from the first.`
                          : `The person sees the changes in LiTT's panel${canResolve ? " and can accept or reject them there" : ""}. If this application shows no panel, read them with list_document_changes${
                                canResolve ? " and decide them with resolve_document_changes" : ""
                            }. What is pending may have changed since it was shown: list the changes again before working on them.`,
                }),
                // For the panel only: the model is given `content`.
                _meta: {
                    "litt/changes": {
                        notice: UNTRUSTED_NOTICE,
                        locale,
                        document: { id: args.document_id, filename: data.filename, version_id: data.version_id, version_number: data.version_number },
                        can_resolve: canResolve,
                        pending_count: data.total,
                        first_number: pending.before + 1,
                        changes: page.changes.map(({ marks, text, context }) => ({
                            ...marks,
                            deleted_text: text.deleted_text,
                            inserted_text: text.inserted_text,
                            reason: text.reason,
                            ...context,
                        })),
                        next_cursor: page.next_cursor,
                    },
                },
            };
            return { page, output };
        };
        let budget = MAX_SHOWN_CHANGE_CHARS;
        let built = reply(budget);
        // Escaped as JSON, a page can outgrow one reply: it is made smaller before anything is recorded as sent.
        while (budget > 1_000 && resultChars(built.output) > MCP_MAX_RESULT_CHARS) built = reply((budget = Math.floor(budget / 2)));
        if (built.page.changes.length > 0) {
            await requireReleasable(call, args.document_id, data.version_id);
            await recordEgressOrFail(call, args.document_id, data.version_id, built.page.characters);
        }
        return built.output;
    },
});

// ---------------------------------------------------------------------------
// resolve_document_changes
// ---------------------------------------------------------------------------

export const resolveDocumentChangesTool = defineMcpTool({
    name: "resolve_document_changes",
    title: "Accept or reject tracked changes",
    description:
        `Accepts or rejects tracked changes LiTT proposed in a document, in TWO STEPS. Step 1: call it with action and either edit_ids (up to ${MAX_CHANGES_TO_CONFIRM}) or all: true, WITHOUT confirm. Nothing changes: it returns the changes that would be decided, with their text, and a confirm token valid for 10 minutes. A decision can close other changes too, as rejected: those inside a paragraph or a table row it removes and, when rejecting an insertion, those made on its words; step 1 names them in also_closed, with their text. A change made on the text of another change still pending cannot be accepted before it: step 1 answers decide_first naming those changes, with no confirm token; accept them together or decide them first (rejecting is always possible). SHOW all of those changes to the person, also_closed included, ask whether to accept or reject, and only if they say yes, Step 2: call it again with the same arguments plus that confirm token. Never pass confirm without showing the changes and getting a yes. The result is a NEW version of the document; the version that carried the changes stays as it was. If the document changed in between, nothing is written and you must start again. Only editors of the document; only the changes listed by list_document_changes. Nothing is ever deleted.`,
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        action: z.enum(["accept", "reject"]).describe("accept keeps the proposed text; reject restores the original text."),
        edit_ids: z
            .array(idSchema("edit_id"))
            .min(1)
            .max(MAX_CHANGES_TO_CONFIRM)
            .optional()
            .describe("The changes to decide, as listed by list_document_changes. Give this or all."),
        all: z.boolean().optional().describe(`true: every pending change (at most ${MAX_CHANGES_TO_CONFIRM}). Give this or edit_ids.`),
        confirm: z
            .string()
            // The token carries the id of every change the decision would close besides those asked.
            .max(8000)
            .optional()
            .describe("The confirm token of step 1. Pass it only after the person has seen the changes and said yes."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // Accepting or rejecting changes the document's content: the client asks for its own confirmation too.
    destructive: true,
    // The same call a second time cannot decide anything again: the document has moved on.
    idempotent: true,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => editorWorkspace(call, args.document_id),
    handler: async (args, call) => {
        if ((args.edit_ids === undefined) === (args.all !== true))
            throw new McpToolError(
                "invalid_arguments",
                "Give either edit_ids or all: true, not both and not neither.",
                "Use the ids from list_document_changes.",
            );
        const { doc } = await loadDocument(call, args.document_id);
        const versionId = doc.current_version_id;
        if (!versionId) throw new McpToolError("no_version", "This document has no version yet.");

        const wanted = args.edit_ids;
        const listed = await listPendingChanges(call.db, {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            // The ones asked for, wherever they fall in the list: the list is read in pages.
            editIds: wanted,
        });
        if (!listed.ok) refuseChanges(listed, "list document changes");
        if (!listed.data.can_edit) throw new McpToolError("forbidden", DOCUMENT_EDIT_FORBIDDEN);
        if (!listed.data.can_resolve)
            throw new McpToolError("not_a_word_document", "Only the changes of a Word document can be decided here.");
        // The changes are the ones of the version the person is looking at.
        if (listed.data.version_id !== versionId)
            throw new McpToolError(VERSION_CHANGED_CODE, "This document changed. Nothing was written.", NEXT_LIST);

        const pending = listed.data.changes;
        const selected = wanted ? pending.filter((c) => wanted.includes(c.edit_id)) : pending;
        if (wanted && selected.length !== new Set(wanted).size)
            throw new McpToolError(
                CHANGES_CHANGED_CODE,
                "Some of those changes were already decided or do not exist.",
                NEXT_LIST,
            );
        if (selected.length === 0) throw new McpToolError("no_pending_changes", "There are no pending changes to decide.");
        // `all` is every pending change of the document, not only the ones this reading of the list brought.
        const count = wanted ? selected.length : listed.data.total;
        if (count > MAX_CHANGES_TO_CONFIRM)
            throw new McpToolError(
                "too_many_changes",
                `There are ${count} changes; ${MAX_CHANGES_TO_CONFIRM} at most can be confirmed at once so that the person sees each of them.`,
                "Pass edit_ids with up to 20 of them, and repeat for the rest.",
            );
        const ids = selected.map((c) => c.edit_id);
        const hash = idsHash(ids);
        const userId = call.principal.userId;

        if (args.confirm === undefined) {
            await requireReleasable(call, args.document_id, versionId);
            // What the decision would close besides what was asked, worked out without writing anything.
            const planned = await planResolution(call.db, {
                mode: args.action,
                documentId: args.document_id,
                editIds: ids,
                expectedVersionId: versionId,
                userId,
                userEmail: await emailOf(call),
                nameDecideFirst: true,
            });
            if (!planned.ok) refuseDecision(planned);
            const { closedEditIds } = planned.data;
            let also: typeof selected = [];
            if (closedEditIds.length) {
                const closing = await listPendingChanges(call.db, {
                    documentId: args.document_id,
                    userId,
                    userEmail: await emailOf(call),
                    editIds: closedEditIds,
                });
                if (!closing.ok) refuseChanges(closing, "list document changes");
                also = closing.data.changes;
                // Every one of them is shown, or no confirmation is given.
                if (also.length !== closedEditIds.length)
                    throw new McpToolError(CHANGES_CHANGED_CODE, "What this decision would also close could not be listed. Nothing was written.", NEXT_LIST);
            }
            await recordEgressOrFail(
                call,
                args.document_id,
                versionId,
                [...selected, ...also].reduce((sum, c) => sum + c.deleted_text.length + c.inserted_text.length, 0),
            );
            const { ticket, expiresAt } = signTicket(
                {
                    kind: "edit_resolution",
                    u: userId,
                    g: call.principal.grantId,
                    w: call.workspace ?? "",
                    d: { doc: args.document_id, ver: versionId, act: args.action, ids: hash, also: closedEditIds.join(",") },
                },
                Date.now(),
                CONFIRM_TTL_SECONDS,
            );
            return mcpText({
                confirmation_required: true,
                nothing_changed: true,
                document_id: args.document_id,
                version_id: versionId,
                action: args.action,
                count: selected.length,
                changes: selected.map((c, i) => ({ number: i + 1, edit_id: c.edit_id })),
                ...(also.length ? { also_closed: also.map((c, i) => ({ number: selected.length + i + 1, edit_id: c.edit_id })) } : {}),
                content: untrusted(
                    also.length
                        ? `${renderChanges(selected)}\nAlso closed as rejected by this decision (not asked for):\n${renderChanges(also, selected.length)}`
                        : renderChanges(selected),
                ),
                notice: UNTRUSTED_NOTICE,
                confirm_token: ticket,
                confirm_token_expires_at: expiresAt,
                consequence: [
                    args.action === "accept"
                        ? "Accepting makes the proposed text part of the document in a NEW version; the version with the tracked changes stays."
                        : "Rejecting restores the original text in a NEW version; the version with the tracked changes stays.",
                    also.length
                        ? `It also closes as rejected ${also.length} other change(s), listed in also_closed: the text they were made on leaves with this decision.`
                        : "",
                ].filter(Boolean).join(" "),
                next_step: `Show the person these ${selected.length} change(s)${also.length ? `, and also the ${also.length} in also_closed that would be closed with them,` : ""} and ask whether to ${args.action} them. If they agree, call resolve_document_changes again with the same arguments and confirm set to confirm_token.`,
            });
        }

        const checked = verifyTicket(args.confirm, "edit_resolution");
        if (!checked.ok)
            throw new McpToolError(
                checked.reason === "expired" ? "confirmation_expired" : "confirmation_invalid",
                checked.reason === "expired" ? "The confirmation expired. Nothing was written." : "That confirmation is not valid. Nothing was written.",
                "Call resolve_document_changes again without confirm, show the person the changes and ask again.",
            );
        const claims = checked.claims;
        const bound =
            claims.u === userId &&
            claims.g === call.principal.grantId &&
            claims.w === (call.workspace ?? "") &&
            claims.d.doc === args.document_id &&
            claims.d.act === args.action;
        if (!bound)
            throw new McpToolError(
                "confirmation_invalid",
                "That confirmation was not given for this decision. Nothing was written.",
                "Call resolve_document_changes again without confirm.",
            );
        if (claims.d.ver !== versionId)
            throw new McpToolError(VERSION_CHANGED_CODE, "This document changed after the person saw the changes. Nothing was written.", NEXT_LIST);
        if (claims.d.ids !== hash)
            throw new McpToolError(CHANGES_CHANGED_CODE, "The changes are not the ones the person saw. Nothing was written.", NEXT_LIST);

        const resolved = await resolveChanges(call.db, {
            mode: args.action,
            documentId: args.document_id,
            editIds: ids,
            expectedVersionId: claims.d.ver,
            userId,
            userEmail: await emailOf(call),
            via: "mcp",
            expectedClosedEditIds: claims.d.also ? claims.d.also.split(",") : [],
            nameDecideFirst: true,
        });
        if (!resolved.ok) refuseDecision(resolved);
        const done = resolved.data;
        try {
            await recordMcpResolution(call.db, {
                principal: call.principal,
                workspace: call.workspace,
                documentId: args.document_id,
                action: args.action,
                fromVersionId: done.from_version_id,
                versionId: done.version_id,
                editIds: done.resolved_edit_ids,
                closedEditIds: done.closed_edit_ids,
            });
        } catch (error) {
            // The decision is made and recorded on its rows; the strict row of this call already names it.
            reportError(error, { tags: { component: "mcp", operation: "mcp.resolution_event" } });
        }
        return mcpText({
            document_id: args.document_id,
            action: args.action,
            decided: done.resolved_edit_ids.length,
            ...(done.closed_edit_ids.length ? { closed_edit_ids: done.closed_edit_ids } : {}),
            previous_version_id: done.from_version_id,
            version_id: done.version_id,
            version_number: done.version_number,
            remaining_pending: done.remaining_pending,
            training_held: done.training_held,
            summary: [
                `${done.resolved_edit_ids.length} change(s) ${args.action === "accept" ? "accepted" : "rejected"} in version ${done.version_number}. The version with the tracked changes was kept.`,
                done.closed_edit_ids.length
                    ? `${done.closed_edit_ids.length} other change(s) were closed as rejected: they were inside a paragraph or a table row this removed, or made on an insertion this rejected.`
                    : "",
            ].filter(Boolean).join(" "),
        });
    },
});


// ---------------------------------------------------------------------------
// withdraw_document_changes
// ---------------------------------------------------------------------------

export const withdrawDocumentChangesTool = defineMcpTool({
    name: "withdraw_document_changes",
    title: "Withdraw your own proposed changes",
    description:
        `Takes back tracked changes that THIS connection proposed with edit_document or apply_document_batch and that nobody has accepted or rejected. No confirmation is needed. It makes a NEW version of the document with the original text in their place; the version with the tracked changes stays. Give either edit_ids (up to ${MAX_CHANGES_PER_DECISION}, those list_document_changes marks withdrawable) or all: true (this connection's pending changes, oldest first, at most ${MAX_CHANGES_PER_DECISION} per call). All or nothing. A later change of this connection made on the text of one being withdrawn goes in the same call (withdraw_together names it). It cannot withdraw what another connection or LiTT's assistant proposed, or a change proposed before LiTT recorded the connection, nor one whose removal would also remove or reject such a change (one inside it, or made on its words): for those use resolve_document_changes, which the person confirms. Format changes and Word comments are not changes with an id and are not withdrawn here. Pass the version_id you read as base_version_id: if the document changed since, nothing is written. Only editors of the document.`,
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        base_version_id: idSchema("base_version_id").describe("The current version_id you read; refused if the document has moved on."),
        edit_ids: z
            .array(idSchema("edit_id"))
            .min(1)
            .max(MAX_CHANGES_PER_DECISION)
            .optional()
            .describe("The changes to withdraw, as listed by list_document_changes. Give this or all."),
        all: z.boolean().optional().describe("true: every pending change this connection proposed. Give this or edit_ids."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // The owner's decision: no confirmation, of the server or of the client. It only undoes this connection's own proposals.
    destructive: false,
    // The same call a second time decides nothing: the document has moved on.
    idempotent: true,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.base_version_id }),
    resolveWorkspace: (args, call) => editorWorkspace(call, args.document_id),
    handler: async (args, call) => {
        if ((args.edit_ids === undefined) === (args.all !== true))
            throw new McpToolError(
                "invalid_arguments",
                "Give either edit_ids or all: true, not both and not neither.",
                "Use the ids list_document_changes marks withdrawable.",
            );
        const moved = () =>
            new McpToolError(
                VERSION_CHANGED_CODE,
                "This document changed after you read it. Nothing was written.",
                "Read the document again with read_document and call withdraw_document_changes with the new version_id.",
            );
        const { doc } = await loadDocument(call, args.document_id);
        if (doc.current_version_id !== args.base_version_id) throw moved();
        // As its sibling tools: nothing is done on a version held for a mentor's approval.
        await requireReleasable(call, args.document_id, args.base_version_id);

        const grantId = call.principal.grantId;
        const reader = { documentId: args.document_id, userId: call.principal.userId, userEmail: await emailOf(call) };
        const own = await listPendingChanges(call.db, { ...reader, grantId, onlyOfGrant: true });
        if (!own.ok) refuseChanges(own, "list own document changes");
        if (!own.data.can_edit) throw new McpToolError("forbidden", DOCUMENT_EDIT_FORBIDDEN);
        if (own.data.version_id !== args.base_version_id) throw moved();

        const ids = args.edit_ids ?? own.data.changes.slice(0, MAX_CHANGES_PER_DECISION).map((c) => c.edit_id);
        if (ids.length === 0) {
            const pending = await listPendingChanges(call.db, reader);
            if (!pending.ok) refuseChanges(pending, "list document changes");
            return mcpText({
                document_id: args.document_id,
                withdrawn: 0,
                withdrawn_edit_ids: [],
                version_id: args.base_version_id,
                version_number: own.data.version_number,
                remaining_pending: pending.data.total,
                remaining_own_pending: 0,
                summary: "This connection has no pending change of its own in this document. Nothing was written.",
            });
        }
        if (!own.data.can_resolve)
            throw new McpToolError("not_a_word_document", "Only the changes of a Word document can be withdrawn here.");

        const resolved = await resolveChanges(call.db, {
            mode: "reject",
            documentId: args.document_id,
            editIds: ids,
            expectedVersionId: args.base_version_id,
            userId: call.principal.userId,
            userEmail: reader.userEmail,
            via: "mcp_withdrawal",
            withdrawingGrantId: grantId,
        });
        if (!resolved.ok) {
            if (resolved.kind === "conflict") {
                if (resolved.code === VERSION_CHANGED_CODE) throw moved();
                if (resolved.code === NOT_YOUR_CHANGE_CODE || resolved.code === WOULD_CLOSE_OTHER_CHANGES_CODE)
                    throw new McpToolError(
                        resolved.code,
                        `${resolved.detail} Nothing was written.`,
                        "To reject them, call resolve_document_changes, which the person confirms.",
                    );
                if (resolved.code === WITHDRAW_TOGETHER_CODE)
                    throw new McpToolError(
                        resolved.code,
                        `${resolved.detail} Nothing was written.`,
                        "Call withdraw_document_changes again with those edit_ids added, or with all: true.",
                    );
            }
            refuseChanges(resolved, "withdraw document changes");
        }
        const done = resolved.data;
        try {
            await recordMcpResolution(call.db, {
                principal: call.principal,
                workspace: call.workspace,
                documentId: args.document_id,
                action: "withdraw",
                fromVersionId: done.from_version_id,
                versionId: done.version_id,
                editIds: done.resolved_edit_ids,
                closedEditIds: done.closed_edit_ids,
            });
        } catch (error) {
            // The withdrawal is made and recorded on its rows; the strict row of this call already names it.
            reportError(error, { tags: { component: "mcp", operation: "mcp.resolution_event" } });
        }
        const left = done.remaining_own_pending ?? 0;
        return mcpText({
            document_id: args.document_id,
            withdrawn: done.resolved_edit_ids.length,
            withdrawn_edit_ids: done.resolved_edit_ids,
            ...(done.closed_edit_ids.length ? { closed_edit_ids: done.closed_edit_ids } : {}),
            previous_version_id: done.from_version_id,
            version_id: done.version_id,
            version_number: done.version_number,
            remaining_pending: done.remaining_pending,
            remaining_own_pending: left,
            training_held: done.training_held,
            summary: [
                `${done.resolved_edit_ids.length} change(s) withdrawn in version ${done.version_number}. The version with the tracked changes was kept.`,
                done.closed_edit_ids.length
                    ? `${done.closed_edit_ids.length} other change(s) of this connection were inside what was taken back, so they were closed as rejected.`
                    : "",
                left ? `${left} change(s) of this connection are still pending: call again with the new version_id to withdraw more.` : "",
            ].filter(Boolean).join(" "),
        });
    },
});
