// A batch of tracked-change edits over several documents, from the connected
// application, in two steps with one confirmation from the person.
//
// - prepare_document_batch: simulates and writes nothing. It returns every
//   change of every document (clipped, as marked untrusted data) and, only when
//   the whole list fits in one reply and every item can be applied, a
//   confirmation token for exactly these arguments on exactly these versions.
// - apply_document_batch: writes what was prepared, to every document or none.
//   The changes are proposals like edit_document's: nobody has accepted them,
//   and this connection can still withdraw them.
// - withdraw_document_batch: the connection takes back everything a batch of its
//   own proposed, in every document or none, while nobody has decided any of it.
//   No confirmation, like withdraw_document_changes.
//
// The documents share one workspace and one matter (or have none). Word
// comments are not taken: a comment has no row and could not be withdrawn.
// Where the person is in any training stage the three tools are refused.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { validateParagraphEdit, validateRowEdit, MAX_PARAGRAPH_EDITS, MAX_ROW_EDITS, type ParagraphEditInput, type RowEditInput } from "../../lib/docxEditInput";
import { countCharacters } from "../../lib/documentTextSlices";
import { reportError } from "../../lib/observability/report";
import {
    applyDocumentEditBatch,
    currentStoredObject,
    previewDocumentEdits,
    readDocumentBatch,
    withdrawDocumentBatch,
    BATCH_PARTLY_DECIDED_CODE,
    VERSION_CHANGED_CODE,
    WITHDRAW_TOGETHER_CODE,
    WOULD_CLOSE_OTHER_CHANGES_CODE,
    type BatchDocumentChanges,
    type BatchDocumentEdits,
} from "../documents/documents.service";
import { recordMcpDocumentBatch, recordMcpDocumentBatchWithdrawal } from "./mcp.calls";
import { signTicket, verifyTicket } from "./mcp.tickets";
import { defineMcpTool, mcpText, McpToolError, MCP_MAX_RESULT_CHARS, type McpCall } from "./mcp.tools";
import {
    clip,
    editorWorkspace,
    editSchema,
    MAX_EDITS_PER_CALL,
    MAX_REFUSAL_REASON_CHARS,
    paragraphEditSchema,
    refuseChanges,
    refuseEdit,
    requireReleasable,
    rowEditSchema,
    validated,
    type Refused,
} from "./mcp.tools.documentChanges";
import { emailOf } from "./mcp.tools.documentOps";
import { recordEgressOrFail } from "./mcp.tools.documents";
import { idSchema, loadDocument, notFound, untrusted, UNTRUSTED_NOTICE } from "./mcp.toolkit";

export const MAX_BATCH_DOCUMENTS = 20;
/** The changes one confirmation covers, counted after the simulation: one edit with occurrence "all" makes several. */
export const MAX_BATCH_CHANGES = 100;
/** The refused items named in one reply; the rest are counted. */
const MAX_NAMED_REFUSALS = 50;
/** A confirmation token lives this long. */
const CONFIRM_TTL_SECONDS = 10 * 60;

const batchDocumentSchema = z.strictObject({
    document_id: idSchema("document_id"),
    base_version_id: idSchema("base_version_id").describe("The version_id you read of this document; refused if it has moved on."),
    edits: z.array(editSchema).max(MAX_EDITS_PER_CALL).optional().describe("The substitutions, as in edit_document."),
    paragraph_edits: z.array(paragraphEditSchema).max(MAX_PARAGRAPH_EDITS).optional().describe("Whole paragraphs inserted or deleted, as in edit_document."),
    row_edits: z.array(rowEditSchema).max(MAX_ROW_EDITS).optional().describe("Table rows inserted or deleted, as in edit_document."),
});

const documentsSchema = z
    .array(batchDocumentSchema)
    .min(1)
    .max(MAX_BATCH_DOCUMENTS)
    .describe(`The documents to edit, 1 to ${MAX_BATCH_DOCUMENTS}, each once. Word (.docx) only, all of the same matter (or all in no matter).`);

type BatchItem = z.infer<typeof batchDocumentSchema>;

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** One written form of the validated arguments: the call's order, keys sorted, absent lists left out. */
const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
};

/** The versions and stored objects the server read, one per document in the call's order. */
const basesHash = (bases: readonly (readonly [string, string | null, string | null])[]): string => sha256(JSON.stringify(bases));

const askedOf = (item: BatchItem): number => (item.edits?.length ?? 0) + (item.paragraph_edits?.length ?? 0) + (item.row_edits?.length ?? 0);

/**
 * Where a document is in a list of ids, or -1. A caller may write an id in
 * capitals and the database writes it in lower case: both name the same one.
 */
const indexOfDocument = (ids: readonly string[], documentId: string | undefined): number => {
    const wanted = documentId?.toLowerCase();
    return ids.findIndex((id) => id.toLowerCase() === wanted);
};

/**
 * A refusal about one document, naming it, with the code a single edit would give. `index` is its place in the
 * call's `documents`. A call that carries no list (a batch taken back by its id) gives null: the id alone says
 * which document, and a place in a list the caller never wrote would point at another one.
 */
async function named<T>(index: number | null, documentId: string, work: () => Promise<T>): Promise<T> {
    try {
        return await work();
    } catch (error) {
        if (!(error instanceof McpToolError)) throw error;
        const where = index === null ? `Document ${documentId}` : `documents[${index}] (${documentId})`;
        throw new McpToolError(error.code, `${where}: ${error.message}`, error.suggestedAction, error.retry);
    }
}

function checkList(documents: readonly BatchItem[]): void {
    const seen = new Set<string>();
    documents.forEach((item, index) => {
        const id = item.document_id.toLowerCase();
        if (seen.has(id))
            throw new McpToolError("duplicate_document", `documents[${index}] (${item.document_id}) is already in the list.`, "Give each document once, with all its edits.");
        seen.add(id);
        if (askedOf(item) === 0)
            throw new McpToolError("invalid_arguments", `documents[${index}] (${item.document_id}): give at least one item in edits, paragraph_edits or row_edits.`);
    });
}

/**
 * The document as a destination of this batch: the person may change documents
 * in its workspace, which is the call's, and it is of the first one's matter.
 */
async function destination(call: McpCall, documentId: string, index: number, first: { projectId: string | null } | null) {
    // The first document's workspace is the call's: the runner resolved it.
    if (index > 0 && (await editorWorkspace(call, documentId)) !== call.workspace)
        throw new McpToolError("mixed_workspace", "This document is in another workspace than the first one. Nothing was written.", "Make one batch per workspace.");
    const { doc } = await loadDocument(call, documentId);
    const projectId = typeof doc.project_id === "string" ? doc.project_id : null;
    if (first && projectId !== first.projectId)
        throw new McpToolError("mixed_matter", "This document is of another matter than the first one. Nothing was written.", "Make one batch per matter.");
    return { currentVersionId: doc.current_version_id ?? null, projectId };
}

/** The lists of one document as the writer takes them, with the items the validator refused. */
function itemsOf(item: BatchItem) {
    const paragraphs = validated<ParagraphEditInput>("paragraph_edits", item.paragraph_edits ?? [], (raw) => validateParagraphEdit(raw, { byNumber: true }));
    const rows = validated<RowEditInput>("row_edits", item.row_edits ?? [], validateRowEdit);
    const input: BatchDocumentEdits = {
        documentId: item.document_id,
        baseVersionId: item.base_version_id,
        edits: item.edits ?? [],
        paragraphs: paragraphs.edits,
        rows: rows.edits,
    };
    /** A position among the items that passed the validator, back to the position in the call. */
    const inCall = (list: string, index: number): number =>
        list === "paragraph_edits" ? paragraphs.positions[index] : list === "row_edits" ? rows.positions[index] : index;
    return { input, inCall, invalid: [...paragraphs.refused, ...rows.refused] };
}

const moved = () =>
    new McpToolError(
        VERSION_CHANGED_CODE,
        "This document changed after you read it. Nothing was written.",
        "Read the document again with read_document and prepare the batch with the new version_id.",
    );

const resolveWorkspace = (args: { documents: BatchItem[] }, call: McpCall) =>
    named(0, args.documents[0].document_id, () => editorWorkspace(call, args.documents[0].document_id));

// ---------------------------------------------------------------------------
// prepare_document_batch
// ---------------------------------------------------------------------------

export const prepareDocumentBatchTool = defineMcpTool({
    name: "prepare_document_batch",
    title: "Prepare edits to several documents",
    description:
        `Step 1 of editing several Word (.docx) documents of one matter at once. It WRITES NOTHING: it simulates the edits of every document (the same edits, paragraph_edits and row_edits as edit_document; no Word comments) and returns, per document, every change that would be proposed with the text deleted and inserted (each cut at 200 characters, as untrusted data). When every item can be applied, there are at most ${MAX_BATCH_CHANGES} changes and the whole list fits in the reply, it also returns a confirm_token valid for 10 minutes. SHOW the whole list to the person and ask them to confirm; only if they say yes, call apply_document_batch with the same documents and confirm set to that token. Without a token the reply says why (items that cannot be applied, too many changes, or documents_not_shown: split the batch). Any document that cannot be edited refuses the whole call and is named. Needs the permission to edit each document.`,
    inputSchema: z.object({ documents: documentsSchema }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Text of the documents leaves LiTT for the client's AI.
    audit: "strict",
    auditRefs: () => ({}),
    resolveWorkspace,
    handler: async (args, call) => {
        checkList(args.documents);
        const person = { userId: call.principal.userId, userEmail: await emailOf(call) };
        const prepared: {
            item: BatchItem;
            title: string;
            storagePath: string;
            lines: string[];
            characters: number;
        }[] = [];
        const notApplied: { document_id: string; list: string; index: number; reason: string }[] = [];
        let first: { projectId: string | null } | null = null;
        let changeCount = 0;
        for (const [index, item] of args.documents.entries()) {
            await named(index, item.document_id, async () => {
                const at = await destination(call, item.document_id, index, first);
                first ??= { projectId: at.projectId };
                if (at.currentVersionId !== item.base_version_id) throw moved();
                // Before anything is simulated: even how many places match says something about the text.
                await requireReleasable(call, item.document_id, item.base_version_id);
                const { input, inCall, invalid } = itemsOf(item);
                const preview = await previewDocumentEdits(call.db, { ...person, item: input });
                if (!preview.ok) refuseEdit(preview, askedOf(item));
                const valid = input.edits.length + input.paragraphs.length + input.rows.length;
                const refused: Refused[] = [
                    ...invalid,
                    ...(valid ? preview.failed.map((f) => ({ ...f, index: inCall(f.list, f.index) })) : []),
                ];
                for (const f of refused)
                    notApplied.push({ document_id: item.document_id, list: f.list, index: f.index, reason: f.reason.slice(0, MAX_REFUSAL_REASON_CHARS) });
                let characters = 0;
                const lines = preview.changes.map((change, number) => {
                    const deleted = clip(change.deleted_text);
                    const inserted = clip(change.inserted_text);
                    characters += countCharacters(deleted) + countCharacters(inserted);
                    const parts = [...(deleted ? [`delete «${deleted}»`] : []), ...(inserted ? [`insert «${inserted}»`] : [])];
                    return `${number + 1}. ${change.list}[${inCall(change.list, change.index)}]: ${parts.join(", ") || "(no text)"}`;
                });
                changeCount += lines.length;
                prepared.push({ item, title: preview.title, storagePath: preview.storagePath, lines, characters });
            });
        }

        const tooMany = changeCount > MAX_BATCH_CHANGES;
        const problem = notApplied.length
            ? { code: "edit_not_applied", detail: `${notApplied.length} item(s) cannot be applied (see not_applied). No confirmation was made.` }
            : tooMany
              ? { code: "too_many_changes", detail: `The batch makes ${changeCount} changes; ${MAX_BATCH_CHANGES} at most can be confirmed at once. No confirmation was made.` }
              : null;
        const confirmation = problem
            ? null
            : signTicket(
                  {
                      kind: "document_batch",
                      u: call.principal.userId,
                      g: call.principal.grantId,
                      w: call.workspace ?? "",
                      d: {
                          id: randomUUID(),
                          batch: sha256(canonical(args.documents)),
                          base: basesHash(prepared.map((p) => [p.item.document_id, p.item.base_version_id, p.storagePath])),
                      },
                  },
                  Date.now(),
                  CONFIRM_TTL_SECONDS,
              );
        const marker = randomBytes(9).toString("base64url");
        const entries = prepared.map((p) => ({
            document_id: p.item.document_id,
            title: p.title,
            base_version_id: p.item.base_version_id,
            change_count: p.lines.length,
            // Past the cap nothing of the text leaves: the batch has to be split first.
            changes: p.lines.length && !tooMany ? untrusted(p.lines.join("\n"), marker) : null,
        }));
        const reply = (kept: number) => {
            const whole = kept === entries.length;
            return mcpText({
                nothing_written: true,
                ...(whole && confirmation
                    ? { confirmation_required: true, confirm_token: confirmation.ticket, confirm_token_expires_at: confirmation.expiresAt }
                    : {}),
                ...(!whole
                    ? { problem: { code: "list_too_long", detail: "The whole list does not fit in one reply, so no confirmation was made. Split the batch." } }
                    : problem
                      ? { problem }
                      : {}),
                document_count: entries.length,
                change_count: changeCount,
                ...(notApplied.length
                    ? {
                          not_applied: notApplied.slice(0, MAX_NAMED_REFUSALS),
                          ...(notApplied.length > MAX_NAMED_REFUSALS ? { not_applied_not_listed: notApplied.length - MAX_NAMED_REFUSALS } : {}),
                      }
                    : {}),
                documents: entries.slice(0, kept),
                ...(whole ? {} : { documents_not_shown: entries.slice(kept).map((e) => e.document_id) }),
                notice: UNTRUSTED_NOTICE,
                next_step:
                    whole && confirmation
                        ? `Show the person the whole list of ${changeCount} change(s) in ${entries.length} document(s) and ask them to confirm. Only if they agree, call apply_document_batch with the same documents and confirm set to confirm_token.`
                        : "Nothing can be applied from this reply. Fix what the problem names, or split the batch, and call prepare_document_batch again.",
            });
        };
        // The exact text of the reply is measured before anything is recorded as sent.
        let kept = entries.length;
        while (kept > 0 && reply(kept).content[0]!.text.length > MCP_MAX_RESULT_CHARS) kept -= 1;
        // Record what leaves, and only that, before it leaves.
        if (!tooMany)
            for (const p of prepared.slice(0, kept))
                if (p.characters) await recordEgressOrFail(call, p.item.document_id, p.item.base_version_id, p.characters);
        return reply(kept);
    },
});

// ---------------------------------------------------------------------------
// apply_document_batch
// ---------------------------------------------------------------------------

const AGAIN = "Call prepare_document_batch again, show the person the list and ask again.";

export const applyDocumentBatchTool = defineMcpTool({
    name: "apply_document_batch",
    title: "Apply prepared edits to several documents",
    description:
        "Step 2: applies the batch prepare_document_batch simulated, to EVERY document or to none. Call it only after the person has seen the whole list and said yes, with the same documents and the confirm token of step 1. Each document gets a NEW version with its changes as pending tracked changes (not final until accepted); while nobody has decided any of them, withdraw_document_batch takes the whole batch back, and withdraw_document_changes takes them back document by document. If anything moved or the arguments differ, nothing is written. A second call with a used token writes nothing: the documents have moved on.",
    inputSchema: z.object({
        documents: documentsSchema,
        confirm: z.string().max(2000).describe("The confirm_token of prepare_document_batch. Pass it only after the person has seen the list and said yes."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It changes several documents at once: the client asks the person for its own confirmation.
    destructive: true,
    // A used token is stale: the documents have moved on.
    idempotent: true,
    heavy: "sync",
    audit: "strict",
    // The call is about several documents: none is named as its own.
    auditRefs: () => ({}),
    resolveWorkspace,
    handler: async (args, call) => {
        checkList(args.documents);
        const checked = verifyTicket(args.confirm, "document_batch");
        if (!checked.ok)
            throw new McpToolError(
                checked.reason === "expired" ? "confirmation_expired" : "confirmation_invalid",
                checked.reason === "expired" ? "The confirmation expired. Nothing was written." : "That confirmation is not valid. Nothing was written.",
                AGAIN,
            );
        const claims = checked.claims;
        if (claims.u !== call.principal.userId || claims.g !== call.principal.grantId || claims.w !== (call.workspace ?? ""))
            throw new McpToolError("confirmation_invalid", "That confirmation was not given to this connection in this workspace. Nothing was written.", AGAIN);
        if (claims.d.batch !== sha256(canonical(args.documents)))
            throw new McpToolError("batch_changed", "The documents or their edits are not the ones prepared. Nothing was written.", AGAIN);

        const person = { userId: call.principal.userId, userEmail: await emailOf(call) };
        let first: { projectId: string | null } | null = null;
        const bases: [string, string | null, string | null][] = [];
        const movedOn: string[] = [];
        const paths: string[] = [];
        for (const [index, item] of args.documents.entries()) {
            await named(index, item.document_id, async () => {
                const at = await destination(call, item.document_id, index, first);
                first ??= { projectId: at.projectId };
                const stored = await currentStoredObject(call.db, item.document_id);
                bases.push([item.document_id, at.currentVersionId, stored]);
                paths.push(stored ?? "");
                if (at.currentVersionId !== item.base_version_id) movedOn.push(`documents[${index}] (${item.document_id})`);
            });
        }
        if (claims.d.base !== basesHash(bases))
            throw new McpToolError(
                "batch_stale",
                `${movedOn.length ? `${movedOn.join(", ")} changed` : "A document changed"} after the changes were prepared. Nothing was written.`,
                AGAIN,
            );

        const items = [];
        for (const [index, item] of args.documents.entries()) {
            items.push(
                await named(index, item.document_id, async () => {
                    await requireReleasable(call, item.document_id, item.base_version_id);
                    const { input, invalid } = itemsOf(item);
                    if (invalid.length) refuseEdit({ error: "", code: "edit_not_applied", failed: invalid }, askedOf(item));
                    return { ...input, baseStoragePath: paths[index] };
                }),
            );
        }
        const applied = await applyDocumentEditBatch(call.db, {
            ...person,
            batchId: claims.d.id,
            originGrantId: call.principal.grantId,
            documents: items,
        });
        if (!applied.ok) {
            if (applied.code === "batch_unconfirmed")
                throw new McpToolError(
                    applied.code,
                    applied.error,
                    "Check each document with list_document_changes before preparing anything again.",
                );
            const index = indexOfDocument(args.documents.map((d) => d.document_id), applied.documentId);
            const refuse = async (): Promise<never> => {
                if (applied.code === VERSION_CHANGED_CODE || applied.code === "batch_stale")
                    throw new McpToolError("batch_stale", "This document changed after the changes were prepared. Nothing was written.", AGAIN);
                if (applied.code === "batch_not_written") throw new McpToolError(applied.code, applied.error, "Try again in a moment.");
                const { inCall } = index >= 0 ? itemsOf(args.documents[index]) : { inCall: (_: string, i: number) => i };
                refuseEdit(
                    { ...applied, failed: applied.failed?.map((f) => ({ ...f, index: inCall(f.list, f.index) })) },
                    index >= 0 ? askedOf(args.documents[index]) : 0,
                );
            };
            return index >= 0 ? named(index, args.documents[index].document_id, refuse) : refuse();
        }

        try {
            await recordMcpDocumentBatch(call.db, {
                principal: call.principal,
                workspace: call.workspace,
                projectId: (first as { projectId: string | null } | null)?.projectId ?? null,
                batchId: claims.d.id,
                documents: applied.documents.map((d) => ({ ...d, editIds: d.edits.map((e) => e.id) })),
            });
        } catch (error) {
            // The batch is written and recorded on its rows; the strict row of this call already names the person.
            reportError(error, { tags: { component: "mcp", operation: "mcp.document_batch_event" } });
        }
        const changeCount = applied.documents.reduce((sum, d) => sum + d.edits.length, 0);
        return mcpText({
            batch_id: claims.d.id,
            document_count: applied.documents.length,
            change_count: changeCount,
            documents: applied.documents.map((d) => ({
                document_id: d.documentId,
                previous_version_id: d.fromVersionId,
                version_id: d.versionId,
                version_number: d.versionNumber,
                changes: d.edits.map((e, i) => ({ number: i + 1, edit_id: e.id, reason: e.reason })),
            })),
            summary: `${changeCount} tracked change(s) proposed in ${applied.documents.length} document(s). The text is not final until they are accepted.`,
            next_step:
                "Tell the person what was proposed. To accept or reject, call list_document_changes and resolve_document_changes per document. While nobody has decided any of them, withdraw_document_batch with this batch_id takes the whole batch back; withdraw_document_changes takes them back one document at a time.",
        });
    },
});

// ---------------------------------------------------------------------------
// withdraw_document_batch
// ---------------------------------------------------------------------------

/**
 * The batch's documents as this connection sees them. A batch that does not
 * exist and another connection's are answered alike.
 */
async function ownBatch(call: McpCall, batchId: string): Promise<BatchDocumentChanges[]> {
    const documents = await readDocumentBatch(call.db, { batchId: batchId.toLowerCase(), originGrantId: call.principal.grantId });
    if (documents.length === 0) throw notFound("The batch");
    return documents;
}

const BY_DOCUMENT = "Withdraw what is left document by document with withdraw_document_changes.";

export const withdrawDocumentBatchTool = defineMcpTool({
    name: "withdraw_document_batch",
    title: "Withdraw your own batch of changes",
    description:
        "Takes back EVERYTHING a batch of apply_document_batch proposed that nobody has decided, in all its documents or in none. No confirmation is needed. Each document with pending changes of the batch gets a NEW version with the original text in their place; the versions with the tracked changes stay. Give batch_id, as apply_document_batch returned it and list_document_changes shows it. If a person already accepted or rejected any change of the batch, nothing is written (batch_partly_decided): use withdraw_document_changes document by document for what is left. Documents with nothing pending are skipped and listed in nothing_pending. A refusal about one document (as withdraw_document_changes would give it) refuses the whole call and names it. It cannot withdraw what another connection proposed. Only editors of every document it writes.",
    inputSchema: z.object({ batch_id: idSchema("batch_id") }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // The owner's decision: no confirmation. It only undoes this connection's own proposals.
    destructive: false,
    // A second call finds nothing pending.
    idempotent: true,
    heavy: "sync",
    audit: "strict",
    // The call is about several documents: none is named as its own.
    auditRefs: () => ({}),
    // The batch's first document, in id order, places the call.
    resolveWorkspace: async (args, call) => {
        const [first] = await ownBatch(call, args.batch_id);
        return named(null, first.documentId, () => editorWorkspace(call, first.documentId));
    },
    handler: async (args, call) => {
        const batchId = args.batch_id.toLowerCase();
        const documents = await ownBatch(call, batchId);
        const indexOf = (documentId: string | undefined) => indexOfDocument(documents.map((d) => d.documentId), documentId);
        const pending = documents.filter((d) => d.pendingEditIds.length > 0);
        const nothingPending = documents.filter((d) => d.pendingEditIds.length === 0).map((d) => d.documentId);

        // Every document to be written is one the person may reach, in the call's workspace.
        for (const d of pending) {
            await named(null, d.documentId, async () => {
                if ((await editorWorkspace(call, d.documentId)) !== call.workspace)
                    throw new McpToolError("mixed_workspace", "This document is in another workspace than the first one of the batch. Nothing was written.", BY_DOCUMENT);
            });
        }
        const decided = documents.filter((d) => d.decidedByPerson).map((d) => d.documentId);
        if (decided.length)
            throw new McpToolError(
                BATCH_PARTLY_DECIDED_CODE,
                `A person already accepted or rejected changes of this batch in ${decided.join(", ")}. Nothing was written.`,
                BY_DOCUMENT,
            );

        const items: { documentId: string; baseVersionId: string; editIds: string[] }[] = [];
        let projectId: string | null = null;
        for (const d of pending) {
            await named(null, d.documentId, async () => {
                const { doc } = await loadDocument(call, d.documentId);
                const versionId = doc.current_version_id;
                if (!versionId) throw new McpToolError("no_version", "This document has no version yet.");
                // As its sibling tools: nothing is done on a version held for a mentor's approval.
                await requireReleasable(call, d.documentId, versionId);
                projectId ??= typeof doc.project_id === "string" ? doc.project_id : null;
                items.push({ documentId: d.documentId, baseVersionId: versionId, editIds: d.pendingEditIds });
            });
        }

        const done = await withdrawDocumentBatch(call.db, {
            batchId,
            originGrantId: call.principal.grantId,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            documents: items,
        });
        if (!done.ok) {
            const { failure, documentId } = done;
            const refuse = async (): Promise<never> => {
                if (failure.kind === "conflict") {
                    if (failure.code === VERSION_CHANGED_CODE)
                        throw new McpToolError(failure.code, "This document changed while the batch was being withdrawn. Nothing was written.", "Call withdraw_document_batch again.");
                    if (failure.code === WOULD_CLOSE_OTHER_CHANGES_CODE)
                        throw new McpToolError(failure.code, `${failure.detail} Nothing was written.`, "To reject them, call resolve_document_changes, which the person confirms.");
                    if (failure.code === WITHDRAW_TOGETHER_CODE)
                        throw new McpToolError(
                            failure.code,
                            `${failure.detail} Nothing was written.`,
                            "Withdraw those on this document with withdraw_document_changes (or all of this connection's there, with all: true), then call withdraw_document_batch again.",
                        );
                    if (failure.code === BATCH_PARTLY_DECIDED_CODE) throw new McpToolError(failure.code, failure.detail, BY_DOCUMENT);
                }
                if (failure.kind === "unavailable" && failure.code === "batch_unconfirmed")
                    throw new McpToolError(failure.code, failure.detail, "Check each document with list_document_changes before calling this again.");
                refuseChanges(failure, "withdraw document batch");
            };
            // Named as the batch holds it, and only when it is one of the batch's.
            const at = indexOf(documentId);
            return at >= 0 ? named(null, documents[at].documentId, refuse) : refuse();
        }

        if (done.documents.length) {
            try {
                await recordMcpDocumentBatchWithdrawal(call.db, {
                    principal: call.principal,
                    workspace: call.workspace,
                    projectId,
                    batchId,
                    documents: done.documents,
                });
            } catch (error) {
                // The withdrawal is made and recorded on its rows; the strict row of this call already names the person.
                reportError(error, { tags: { component: "mcp", operation: "mcp.document_batch_event" } });
            }
        }
        const withdrawn = done.documents.reduce((sum, d) => sum + d.withdrawnEditIds.length, 0);
        return mcpText({
            batch_id: batchId,
            withdrawn,
            documents: done.documents.map((d) => ({
                document_id: d.documentId,
                previous_version_id: d.fromVersionId,
                version_id: d.versionId,
                version_number: d.versionNumber,
                withdrawn_edit_ids: d.withdrawnEditIds,
                closed_edit_ids: d.closedEditIds,
                remaining_pending: d.remainingPending,
            })),
            nothing_pending: nothingPending,
            summary: withdrawn
                ? `${withdrawn} change(s) withdrawn in ${done.documents.length} document(s), each as a new version. The versions with the tracked changes were kept.`
                : "This batch has no pending change left. Nothing was written.",
        });
    },
});
