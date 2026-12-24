// Edit a document with tracked changes and decide them, from the connected
// application (design: "work from Claude as in LiTT").
//
// - edit_document: the same engine as LiTT's own assistant (`edit_document` in
//   the chat). Substitutions become tracked changes in a NEW version; the text
//   is not final until someone accepts. All or nothing, and `dry_run` writes
//   nothing.
// - list_document_changes: the pending changes of the current version, with
//   the full text and reason of each, as marked untrusted data.
// - resolve_document_changes: accept or reject changes. Two steps inside the
//   chat: the first call (no `confirm`) changes nothing and returns exactly
//   what would happen, the changes shown and a short-lived confirmation token
//   tied to this person, this connection, the document, its current version,
//   the decision and the set of changes; the second call brings the token and
//   applies exactly that. A document that moved on in between, or a different
//   set of changes, is refused (`document_version_conflict`,
//   `changes_changed`) and nothing is written.
//
// Only changes LiTT recorded (document_edits) can be decided here, never the
// revisions another author left in the file. A decision creates a new version
// and leaves the version that carried the changes as it was. Only editors of
// the document; where the person is in any training stage (pasante or junior) these tools are
// refused (`training_stage_refused`). Nothing here deletes anything.

import { createHash } from "node:crypto";
import { z } from "zod";
import { loadActiveVersion } from "../../lib/documentVersions";
import { DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { reportError } from "../../lib/observability/report";
import { isUuid } from "../../lib/uuid";
import type { ServiceFailure } from "../../lib/serviceResult";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { TRAINING_APPROVAL_REQUIRED_CODE } from "../../lib/httpError";
import {
    applyTrackedEditsToDocument,
    listPendingChanges,
    resolveChanges,
    VERSION_CHANGED_CODE,
    CHANGES_CHANGED_CODE,
} from "../documents/documents.service";
import { recordMcpResolution } from "./mcp.calls";
import { modeOf } from "./mcp.principal";
import { signTicket, verifyTicket } from "./mcp.tickets";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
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
const MAX_EDITS_PER_CALL = 50;
/** A refused edit's reason in an error. Every refused edit is named: at most one per edit of the call. */
const MAX_REFUSAL_REASON_CHARS = 300;
/** A confirmation token lives this long. */
const CONFIRM_TTL_SECONDS = 10 * 60;
const LIST_MAX = 50;

const NEXT_LIST = "Call list_document_changes again to see what is pending now.";

/** The workspace of a document, refused where the person is an apprentice. */
async function editorWorkspace(call: McpCall, documentId: string): Promise<string> {
    const workspace = await documentWorkspace(call, documentId);
    if (modeOf(call.principal, workspace) === "A")
        throw new McpToolError(
            "training_stage_refused",
            "In this workspace your training stage does not allow changing documents from a connected application.",
            "Make the change in LiTT, where a mentor reviews it.",
        );
    return workspace;
}

const clip = (text: string): string => {
    const points = Array.from(text.replace(/\s+/g, " ").trim());
    return points.length > SHOWN_TEXT_CHARS ? `${points.slice(0, SHOWN_TEXT_CHARS - 1).join("")}…` : points.join("");
};

type Shown = { edit_id: string; deleted_text: string; inserted_text: string };

/** One numbered line per change, to read as data inside a single untrusted block. */
function renderChanges(changes: readonly Shown[]): string {
    return changes
        .map((c, i) => {
            const parts = [];
            if (c.deleted_text) parts.push(`delete «${clip(c.deleted_text)}»`);
            if (c.inserted_text) parts.push(`insert «${clip(c.inserted_text)}»`);
            return `${i + 1}. [${c.edit_id}] ${parts.join(", ") || "(no text)"}`;
        })
        .join("\n");
}

type Listed = Shown & { reason: string };

/** A change as it is listed: cut to the budget only when it is larger than the whole of it. */
function fitChange(change: Listed): { shown: Listed; chars: number; total: number } {
    const deleted = Array.from(change.deleted_text);
    const inserted = Array.from(change.inserted_text);
    const reason = Array.from(change.reason);
    const total = deleted.length + inserted.length + reason.length;
    if (total <= MAX_SHOWN_CHANGE_CHARS) return { shown: change, chars: total, total };
    // The reason whole, then the two texts share what is left.
    const room = MAX_SHOWN_CHANGE_CHARS - reason.length;
    const keptDeleted = Math.min(deleted.length, Math.max(Math.floor(room / 2), room - inserted.length));
    const keptInserted = Math.min(inserted.length, room - keptDeleted);
    return {
        shown: { ...change, deleted_text: deleted.slice(0, keptDeleted).join(""), inserted_text: inserted.slice(0, keptInserted).join("") },
        chars: MAX_SHOWN_CHANGE_CHARS,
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

/** Every edit that could not be applied, once each, with its reason in bounded words. */
function refusedEdits(failed: readonly { index: number; reason: string }[], asked: number): string {
    const reasons = new Map<number, string>();
    for (const f of failed) if (!reasons.has(f.index)) reasons.set(f.index, f.reason.slice(0, MAX_REFUSAL_REASON_CHARS));
    const list = [...reasons].map(([index, reason]) => ` edits[${index}]: ${reason}`).join("");
    return `${reasons.size} of ${asked} edit(s) could not be applied, so nothing was written.${list}`;
}

/** A refusal of the edit writer, as this connection says it. */
function refuseEdit(result: { error: string; code?: string; failed?: { index: number; reason: string }[] }, asked: number): never {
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
                "Check that the document is a Word file and that each find text, with its context, appears exactly once (or set occurrence). dry_run: true checks every edit without writing.",
            );
    }
}

const idsHash = (ids: readonly string[]): string => createHash("sha256").update([...ids].sort().join(",")).digest("hex");

/** A refusal of a document service, in the words the module authored. */
function refuseChanges(failure: ServiceFailure, operation: string): never {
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

/** A version of the document a pasante's draft is not yet released from: its text stays in LiTT. */
async function requireReleasable(call: McpCall, documentId: string, versionId: string): Promise<void> {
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

const editSchema = z.object({
    find: z.string().min(1).max(2000).describe("Exact text to replace. As short as possible: just the words or characters that change."),
    replace: z.string().max(5000).describe("The new text. Empty means delete."),
    context_before: z.string().max(500).describe("About 40 characters right before `find`, to locate it without doubt."),
    context_after: z.string().max(500).describe("About 40 characters right after `find`."),
    reason: z.string().max(300).optional().describe("A short reason, shown on the change in LiTT."),
    occurrence: z
        .union([z.number().int().min(1), z.literal("all")])
        .optional()
        .describe(
            'When `find` appears more than once: which appearance to change, counted in document order with the context as given (1 is the first), or "all" to change each one as its own tracked change. Leave it out when the appearance is unique.',
        ),
});

export const editDocumentTool = defineMcpTool({
    name: "edit_document",
    title: "Edit a Word document with tracked changes",
    description:
        "Proposes edits to a Word (.docx) document as TRACKED CHANGES, the same way LiTT's own assistant does: each edit is a minimal substitution of the exact words that change (never a whole paragraph), anchored with the text before and after it; the marks cover whole words and figures. All or nothing: if any edit cannot be applied, nothing is written and every one that failed is named. occurrence picks one of several appearances, or all of them; dry_run: true writes nothing and shows what each edit would strike and insert. The result is a NEW version of the document; the previous version stays. The text is not final until the changes are accepted: use list_document_changes and resolve_document_changes. Read the document first with read_document and pass its version_id as base_version_id: if the document changed since, nothing is written. Needs the permission to edit the document in LiTT.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        base_version_id: idSchema("base_version_id").describe("The version_id you read; the edits are made on that version and refused if the document has moved on."),
        edits: z.array(editSchema).min(1).max(MAX_EDITS_PER_CALL).describe("The substitutions, in document order."),
        dry_run: z.boolean().optional().describe("true: write nothing; answer whether each edit is located, how many places match, and the text it would strike and insert."),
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
        const params = {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            edits: args.edits,
            db: call.db,
            expectedVersionId: args.base_version_id,
        };
        if (args.dry_run) {
            // Checked first: even how many places match says something about the text.
            await requireReleasable(call, args.document_id, args.base_version_id);
            const tried = await applyTrackedEditsToDocument({ ...params, simulate: true });
            if (!tried.ok) refuseEdit(tried, args.edits.length);
            const lines: string[] = [];
            let characters = 0;
            let notShown = 0;
            for (const edit of tried.simulated)
                for (const change of edit.changes) {
                    const size = Array.from(change.deleted_text).length + Array.from(change.inserted_text).length;
                    if (characters + size > MAX_SHOWN_CHANGE_CHARS) {
                        notShown++;
                        continue;
                    }
                    characters += size;
                    lines.push(`edits[${edit.index}]: ${change.deleted_text ? `delete «${change.deleted_text}» ` : ""}${change.inserted_text ? `insert «${change.inserted_text}»` : ""}`);
                }
            // Record what leaves before it leaves.
            if (lines.length) await recordEgressOrFail(call, args.document_id, args.base_version_id, characters);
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
                content: lines.length ? untrusted(lines.join("\n")) : null,
                ...(notShown ? { changes_not_shown: notShown } : {}),
                notice: UNTRUSTED_NOTICE,
                next_step: tried.simulated.every((edit) => edit.located)
                    ? "Call edit_document again without dry_run to propose these changes."
                    : "Fix the edits that were not located: without dry_run, one of them stops the whole call.",
            });
        }
        const result = await applyTrackedEditsToDocument({ ...params, allOrNothing: true });
        if (!result.ok) refuseEdit(result, args.edits.length);
        return mcpText({
            document_id: args.document_id,
            previous_version_id: args.base_version_id,
            version_id: result.version_id,
            version_number: result.version_number,
            applied: result.annotations.length,
            changes: result.annotations.map((a, i) => ({ number: i + 1, edit_id: a.edit_id, reason: a.reason ?? null })),
            training_held: result.training_held,
            summary: `${result.annotations.length} tracked change(s) proposed in version ${result.version_number}. The text is not final until they are accepted.`,
            next_step: "Show the person what changed. To accept or reject, call list_document_changes and then resolve_document_changes.",
            url: documentUrl(typeof doc.project_id === "string" ? doc.project_id : null),
        });
    },
});

// ---------------------------------------------------------------------------
// list_document_changes
// ---------------------------------------------------------------------------

// The cursor names the last change shown, not a position: changes decided between two pages move positions.
type ChangesCursor = { after: { createdAt: string; id: string }; shown: number };

/** A timestamp with its zone, as the database writes it. */
const CURSOR_TIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** An instant that exists: `2026-02-30` has the shape and the database would fail on it. */
function isInstant(value: string): boolean {
    const day = CURSOR_TIME.exec(value)?.[1];
    if (!day || Number.isNaN(Date.parse(value))) return false;
    const midnight = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(midnight.getTime()) && midnight.toISOString().startsWith(day);
}

const encodeChangesCursor = (createdAt: string, id: string, shown: number): string =>
    Buffer.from(JSON.stringify({ c: createdAt, i: id, n: shown }), "utf8").toString("base64url");

/** The cursor is the client's and goes into a filter: only this exact shape is accepted. */
function decodeChangesCursor(cursor: string | undefined): ChangesCursor | null {
    if (!cursor) return null;
    try {
        const { c, i, n } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { c?: unknown; i?: unknown; n?: unknown };
        if (
            typeof c === "string" && isInstant(c) &&
            typeof i === "string" && isUuid(i) &&
            typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100_000
        )
            return { after: { createdAt: c, id: i }, shown: n };
    } catch {
        // falls through to the refusal below
    }
    throw invalidCursor();
}

export const listDocumentChangesTool = defineMcpTool({
    name: "list_document_changes",
    title: "List a document's pending tracked changes",
    description:
        "Lists the tracked changes LiTT proposed in a document that nobody has accepted or rejected yet: an id for each, who proposed them, and the whole text deleted and inserted with the reason of each (as untrusted data), up to 40 000 characters of change text per reply; continue with cursor. Only the changes recorded in LiTT; revisions another author left inside the Word file are not listed and cannot be decided here. Also says whether the person may decide them. Same access as reading the document.",
    inputSchema: z.object({ document_id: idSchema("document_id"), cursor: cursorSchema }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Text of the document leaves LiTT for the client's AI.
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const cursor = decodeChangesCursor(args.cursor);
        const listed = await listPendingChanges(call.db, {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            after: cursor?.after,
        });
        if (!listed.ok) refuseChanges(listed, "list document changes");
        const data = listed.data;
        const shown: ReturnType<typeof fitChange>[] = [];
        let characters = 0;
        for (const change of data.changes.slice(0, LIST_MAX)) {
            const fitted = fitChange(change);
            if (shown.length && characters + fitted.chars > MAX_SHOWN_CHANGE_CHARS) break;
            shown.push(fitted);
            characters += fitted.chars;
        }
        if (shown.length > 0) {
            await requireReleasable(call, args.document_id, data.version_id);
            await recordEgressOrFail(call, args.document_id, data.version_id, characters);
        }
        // Numbered on from what the earlier pages showed.
        const before = cursor?.shown ?? 0;
        const last = shown.length < data.changes.length ? data.changes[shown.length - 1] : undefined;
        return mcpText({
            document_id: args.document_id,
            version_id: data.version_id,
            version_number: data.version_number,
            filename: data.filename,
            can_resolve: data.can_resolve,
            pending_count: data.total,
            shown: shown.length,
            proposed_by: "LiTT",
            changes: shown.map((c, i) => ({
                number: before + i + 1,
                edit_id: c.shown.edit_id,
                ...(c.total > MAX_SHOWN_CHANGE_CHARS ? { clipped: true, total_chars: c.total } : {}),
            })),
            content: shown.length ? untrusted(shown.map((c, i) => listedLine(before + i + 1, c.shown)).join("\n")) : null,
            next_cursor: last ? encodeChangesCursor(last.created_at, last.edit_id, before + shown.length) : null,
            notice: UNTRUSTED_NOTICE,
            next_step: !data.total
                ? "There are no pending changes."
                : !shown.length
                  ? `No pending change is left after this cursor. ${data.total} are pending: call list_document_changes again without cursor to list them from the first.`
                  : data.can_resolve
                    ? "To accept or reject, call resolve_document_changes with the edit_ids (or all: true)."
                    : "The person cannot decide these changes here (they need permission to edit the document, and a Word file).",
        });
    },
});

// ---------------------------------------------------------------------------
// resolve_document_changes
// ---------------------------------------------------------------------------

export const resolveDocumentChangesTool = defineMcpTool({
    name: "resolve_document_changes",
    title: "Accept or reject tracked changes",
    description:
        `Accepts or rejects tracked changes LiTT proposed in a document, in TWO STEPS. Step 1: call it with action and either edit_ids (up to ${MAX_CHANGES_TO_CONFIRM}) or all: true, WITHOUT confirm. Nothing changes: it returns the changes that would be decided, with their text, and a confirm token valid for 10 minutes. SHOW those changes to the person, ask whether to accept or reject them, and only if they say yes, Step 2: call it again with the same arguments plus that confirm token. Never pass confirm without showing the changes and getting a yes. The result is a NEW version of the document; the version that carried the changes stays as it was. If the document changed in between, nothing is written and you must start again. Only editors of the document; only the changes listed by list_document_changes. Nothing is ever deleted.`,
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
            .max(2000)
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
            await recordEgressOrFail(
                call,
                args.document_id,
                versionId,
                selected.reduce((sum, c) => sum + c.deleted_text.length + c.inserted_text.length, 0),
            );
            const { ticket, expiresAt } = signTicket(
                {
                    kind: "edit_resolution",
                    u: userId,
                    g: call.principal.grantId,
                    w: call.workspace ?? "",
                    d: { doc: args.document_id, ver: versionId, act: args.action, ids: hash },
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
                content: untrusted(renderChanges(selected)),
                notice: UNTRUSTED_NOTICE,
                confirm_token: ticket,
                confirm_token_expires_at: expiresAt,
                consequence:
                    args.action === "accept"
                        ? "Accepting makes the proposed text part of the document in a NEW version; the version with the tracked changes stays."
                        : "Rejecting restores the original text in a NEW version; the version with the tracked changes stays.",
                next_step: `Show the person these ${selected.length} change(s) and ask whether to ${args.action} them. If they agree, call resolve_document_changes again with the same arguments and confirm set to confirm_token.`,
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
        });
        if (!resolved.ok) refuseChanges(resolved, "resolve document changes");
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
            });
        } catch (error) {
            // The decision is made and recorded on its rows; the strict row of this call already names it.
            reportError(error, { tags: { component: "mcp", operation: "mcp.resolution_event" } });
        }
        return mcpText({
            document_id: args.document_id,
            action: args.action,
            decided: done.resolved_edit_ids.length,
            previous_version_id: done.from_version_id,
            version_id: done.version_id,
            version_number: done.version_number,
            remaining_pending: done.remaining_pending,
            training_held: done.training_held,
            summary: `${done.resolved_edit_ids.length} change(s) ${args.action === "accept" ? "accepted" : "rejected"} in version ${done.version_number}. The version with the tracked changes was kept.`,
        });
    },
});
