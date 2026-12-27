// Tracked changes LiTT proposed in a stored .docx, read and decided as a set:
// the pending list of the current version, and accepting or rejecting several
// changes at once as ONE new version (documents.edits.ts decides one at a time
// from the web card). Only changes recorded in document_edits count, never the
// revisions another author left in the file (a counterparty's redline).
//
// The result is a new version on top of the one that carried the changes; that
// version keeps its tracked changes. Each decided row records who decided and
// from where (resolved_by, resolved_via) and the version the decision made.

import { ensureDocAccess } from "../../lib/access";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { readAroundBytes, resolveTrackedChange, type AroundText } from "../../lib/docxEditClient";
import { loadActiveVersion } from "../../lib/documentVersions";
import type { ExportChange } from "../../lib/docxEditClient";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { ExtractionBusyError, ExtractionLimitError } from "../../lib/extraction/limits";
import { reportError } from "../../lib/observability/report";
import { downloadFile } from "../../lib/storage";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { failure, type ServiceResult } from "../../lib/serviceResult";
import { isVersionHeld } from "../../lib/trainingRelease";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import {
    CHANGES_CHANGED_CODE,
    changesClosedBy,
    changesToDecideFirst,
    closeRemovedChanges,
    DECIDE_FIRST_CODE,
    otherPendingChanges,
    wIdsOf,
    writeResolvedVersion,
    type ActiveForWrite,
    type ChangeMarks,
    type ResolveVia,
} from "./documents.edits";

/** The most changes one decision covers: each one is looked up in the file. */
export const MAX_CHANGES_PER_DECISION = 100;

export const VERSION_CHANGED_CODE = "document_version_conflict";
/** A withdrawal named a change this connection did not propose. */
export const NOT_YOUR_CHANGE_CODE = "not_your_change";
/** A withdrawal would also take another pending change out of the file. */
export const WOULD_CLOSE_OTHER_CHANGES_CODE = "would_close_other_changes";
/** A withdrawal would leave only part of another change of the same connection in the file: they go in one call. */
export const WITHDRAW_TOGETHER_CODE = "withdraw_together";
/** An accept would come before a pending insertion it was made on (see documents.edits). */
export { DECIDE_FIRST_CODE };
export { CHANGES_CHANGED_CODE };
/** The most ids a refusal names. */
const MAX_NAMED_CHANGES = 20;

const namedChanges = (ids: readonly string[]): string =>
    `${ids.slice(0, MAX_NAMED_CHANGES).join(", ")}${ids.length > MAX_NAMED_CHANGES ? ", and more" : ""}`;

const DOCX_TYPES = new Set(["docx"]);

/** What makes a recorded change one still to decide: the one filter of the list and of the counts. */
const UNDECIDED = ["status", "pending"] as const;

export type PendingChange = {
    edit_id: string;
    change_id: string;
    deleted_text: string;
    inserted_text: string;
    context_before: string;
    context_after: string;
    /** Why it was proposed; "" when none was given. */
    reason: string;
    /** The batch it was proposed in (apply_document_batch); absent for every other change. */
    batch_id?: string;
    /** Whether the connection `grantId` proposed it; only answered when one is given. */
    own?: boolean;
    /** With `edit_id`, the place of the change in the list: a page continues after it. */
    created_at: string;
    /**
     * Only when asked for: the text of its paragraph before and after it, read
     * from the current file by its marks; null when there is none to give. The
     * `context_before` and `context_after` above are what was recorded with the
     * proposal, not a reading of the file.
     */
    around?: AroundText | null;
};

type DocRow = {
    id: string;
    current_version_id: string | null;
    user_id: string | null;
    project_id: string | null;
    org_id: string | null;
    skill_id: string | null;
    trashed_at: string | null;
};

type Opened =
    | { ok: true; doc: DocRow; canEdit: boolean }
    | { ok: false; failure: ReturnType<typeof failure> | { ok: false; kind: "error"; error: unknown } };

async function openDocument(
    db: Db,
    documentId: string,
    userId: string,
    userEmail: string | null | undefined,
): Promise<Opened> {
    const { data: doc, error } = await db
        .from("documents")
        .select("id, current_version_id, user_id, project_id, org_id, skill_id, trashed_at")
        .eq("id", documentId)
        .maybeSingle();
    if (error) return { ok: false, failure: { ok: false, kind: "error", error } };
    if (!doc) return { ok: false, failure: failure("not_found", "Document not found") };
    const access = await ensureDocAccess(doc as DocRow, userId, userEmail, db);
    // A stranger gets "not found", like the web.
    if (!access.ok) return { ok: false, failure: failure("not_found", "Document not found") };
    return { ok: true, doc: doc as DocRow, canEdit: can(access.projectRole, "content.edit") };
}

/** A timestamp with its zone, as the database writes it. */
const CURSOR_TIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/;

/**
 * An instant that exists and PostgreSQL accepts: `2026-02-30` has the shape and
 * the database would fail on it, as on the year 0000 or an offset past ±15:59.
 */
export function isChangeInstant(value: string): boolean {
    const match = CURSOR_TIME.exec(value);
    const day = match?.[1];
    if (!match || !day || day.startsWith("0000") || Number.isNaN(Date.parse(value))) return false;
    if (match[3] !== "Z" && (Number(match[4]) > 15 || Number(match[5]) > 59)) return false;
    const midnight = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(midnight.getTime()) && midnight.toISOString().startsWith(day);
}

/**
 * How many changes each of several documents has to decide, as
 * listPendingChanges would total them. Trusted internal read: the caller
 * authorizes the documents first. A failed read throws.
 */
export async function countPendingChanges(db: Db, documentIds: Iterable<string>): Promise<Map<string, number>> {
    type Row = { id: string; document_id: string };
    const rows = await selectInBatches<Row>("pending change counts", documentIds, (batch) =>
        selectAllByKey<Row>("pending change counts", () =>
            db.from("document_edits").select("id, document_id").in("document_id", batch).eq(...UNDECIDED),
        ),
    );
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.document_id, (counts.get(row.document_id) ?? 0) + 1);
    return counts;
}

/**
 * The pending changes of each of several documents, as the `w:id`s of the marks
 * of each one (`wIdsOf`, what listPendingChanges and a decision look for in the
 * file). Trusted internal read, as countPendingChanges. A failed read throws.
 */
export async function readPendingChangeIds(db: Db, documentIds: Iterable<string>): Promise<Map<string, string[][]>> {
    type Row = { id: string; document_id: string; del_w_id: string | null; ins_w_id: string | null };
    const rows = await selectInBatches<Row>("pending change ids", documentIds, (batch) =>
        selectAllByKey<Row>("pending change ids", () =>
            db.from("document_edits").select("id, document_id, del_w_id, ins_w_id").in("document_id", batch).eq(...UNDECIDED),
        ),
    );
    const changes = new Map<string, string[][]>();
    for (const row of rows) {
        const list = changes.get(row.document_id) ?? [];
        changes.set(row.document_id, list);
        list.push(wIdsOf(row));
    }
    return changes;
}

/** The pending changes of a document with the `w:id`s that mark them in the file, for an export with their reasons. */
export async function readPendingChangeMarks(db: Db, documentId: string): Promise<ExportChange[]> {
    type Row = { id: string; ins_w_id: string | null; del_w_id: string | null; inserted_text: string | null; deleted_text: string | null; reason: string | null };
    const rows = await selectAllByKey<Row>("pending change marks", () =>
        db
            .from("document_edits")
            .select("id, ins_w_id, del_w_id, inserted_text, deleted_text, reason")
            .eq("document_id", documentId)
            .eq(...UNDECIDED),
    );
    return rows.map((r) => ({
        insId: r.ins_w_id,
        delId: r.del_w_id,
        insertedText: r.inserted_text ?? "",
        deletedText: r.deleted_text ?? "",
        reason: r.reason ?? "",
    }));
}

/**
 * The text around each change, read from the current file by the `w:id`s of its
 * marks. Never fails: null for all when the file cannot be read, and what is not
 * expected of a reading is reported once.
 */
async function textAround(active: ActiveForWrite, marks: string[][], chars: number): Promise<(AroundText | null)[]> {
    const none = marks.map(() => null);
    if (!DOCX_TYPES.has((active.file_type ?? "").toLowerCase())) return none;
    try {
        return await withLargeFileTurn(active.size_bytes, async () => {
            const raw = await downloadFile(active.storage_path);
            if (!raw) throw new Error("The current version's file is not in storage");
            return readAroundBytes(Buffer.from(raw), marks, chars);
        });
    } catch (error) {
        // A file past the limits and a busy reader are ordinary answers.
        if (!(error instanceof ExtractionLimitError || error instanceof ExtractionBusyError))
            reportError(error, { tags: { component: "documents", operation: "documents.changes_around" } });
        return none;
    }
}

/**
 * The pending changes of a document, oldest first, with the current version
 * they are decided on. `can_resolve` says whether this person may decide them.
 * At most MAX_CHANGES_PER_DECISION + 1 of them; `total` counts all.
 * With `after`, the list is what follows that change (`created_at`, then `id`),
 * whatever was decided before it; `total` still counts all.
 * With `editIds`, the list and `total` are only those of them that are pending,
 * wherever they fall in the whole list.
 * With `grantId`, each change says whether that connection proposed it (`own`),
 * and with `onlyOfGrant` the list and `total` are only those it proposed.
 * With `around`, the file is downloaded once and each change carries the text of
 * its paragraph around it, at most that many characters a side.
 * `after` goes into a filter as written: only a timestamp the database accepts and a uuid get there.
 */
export async function listPendingChanges(
    db: Db,
    params: {
        documentId: string;
        userId: string;
        userEmail?: string | null;
        after?: { createdAt: string; id: string };
        editIds?: readonly string[];
        grantId?: string;
        onlyOfGrant?: boolean;
        around?: number;
    },
): Promise<
    ServiceResult<{
        version_id: string;
        version_number: number | null;
        filename: string | null;
        file_type: string | null;
        can_edit: boolean;
        can_resolve: boolean;
        changes: PendingChange[];
        total: number;
    }>
> {
    const opened = await openDocument(db, params.documentId, params.userId, params.userEmail);
    if (!opened.ok) return opened.failure;
    const active = await loadActiveVersion(params.documentId, db);
    if (!active) return failure("not_found", "No file to read");
    const ids = params.editIds ? [...new Set(params.editIds)] : null;
    const { after } = params;
    if (after && !(isChangeInstant(after.createdAt) && isUuid(after.id)))
        return failure("validation", "That page position is not valid.", "invalid_cursor");
    const { grantId } = params;
    const onlyOf = params.onlyOfGrant ? grantId : undefined;
    const pending = db
        .from("document_edits")
        .select(
            `id, change_id, deleted_text, inserted_text, context_before, context_after, reason, created_at, origin_grant_id, batch_id${params.around === undefined ? "" : ", del_w_id, ins_w_id"}`,
            after ? undefined : { count: "exact" },
        )
        .eq("document_id", params.documentId)
        .eq(...UNDECIDED);
    const named = ids ? pending.in("id", ids) : pending;
    const selected = onlyOf ? named.eq("origin_grant_id", onlyOf) : named;
    // The timestamp is quoted: its `:`, `.` and `+` are reserved inside an `or`.
    const following = after
        ? selected.or(`created_at.gt."${after.createdAt}",and(created_at.eq."${after.createdAt}",id.gt.${after.id})`)
        : selected;
    const { data, error, count } = await following
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(MAX_CHANGES_PER_DECISION + 1);
    if (error) return { ok: false, kind: "error", error };
    let total = count;
    // The filter above leaves out what came before `after`, so the whole list is counted apart.
    if (after) {
        const counted = db
            .from("document_edits")
            .select("id", { count: "exact", head: true })
            .eq("document_id", params.documentId)
            .eq(...UNDECIDED);
        const countedNamed = ids ? counted.in("id", ids) : counted;
        const whole = await (onlyOf ? countedNamed.eq("origin_grant_id", onlyOf) : countedNamed);
        if (whole.error) return { ok: false, kind: "error", error: whole.error };
        total = whole.count;
    }
    const found = (data ?? []) as unknown as Record<string, string | null>[];
    const changes: PendingChange[] = found.map((r) => ({
        edit_id: r.id as string,
        change_id: r.change_id as string,
        deleted_text: r.deleted_text ?? "",
        inserted_text: r.inserted_text ?? "",
        context_before: r.context_before ?? "",
        context_after: r.context_after ?? "",
        reason: r.reason ?? "",
        created_at: r.created_at as string,
        ...(grantId ? { own: r.origin_grant_id === grantId } : {}),
        ...(r.batch_id ? { batch_id: r.batch_id } : {}),
    }));
    if (params.around !== undefined && changes.length) {
        const marks = found.map((r) => wIdsOf({ del_w_id: r.del_w_id ?? null, ins_w_id: r.ins_w_id ?? null }));
        const read = await textAround(active, marks, params.around);
        changes.forEach((change, index) => (change.around = read[index] ?? null));
    }
    return {
        ok: true,
        data: {
            version_id: active.id,
            version_number: active.version_number,
            filename: active.filename,
            file_type: active.file_type,
            can_edit: opened.canEdit,
            can_resolve: opened.canEdit && DOCX_TYPES.has((active.file_type ?? "").toLowerCase()),
            changes,
            total: total ?? changes.length,
        },
    };
}

export type ResolvedChanges = {
    /** The version the changes were decided on; it keeps them. */
    from_version_id: string;
    version_id: string;
    version_number: number;
    resolved_edit_ids: string[];
    /** Other changes closed as rejected: they left with a removed paragraph or row, or were made on a rejected insertion. */
    closed_edit_ids: string[];
    remaining_pending: number;
    /** Of those, the ones the withdrawing connection proposed; only on a withdrawal. */
    remaining_own_pending?: number;
    training_held: boolean;
};

export type ResolutionRequest = {
    mode: "accept" | "reject";
    documentId: string;
    editIds: string[];
    expectedVersionId: string;
    userId: string;
    userEmail?: string | null;
    withdrawingGrantId?: string;
    /** Refuse a current version that is not a Word file (`not_a_word_document`). */
    wordOnly?: boolean;
    /** The changes are a batch's: a later change outside it cannot be added to the call. */
    wholeBatch?: boolean;
};

/** A decision worked out and not yet written. */
export type ResolutionPlan = {
    /** The version the changes are decided on. */
    active: ActiveForWrite;
    editIds: string[];
    /** The file with the decision applied. */
    bytes: ArrayBuffer;
    /** The document's other pending changes, and the marks the result no longer has. */
    others: ChangeMarks[];
    removedIds: string[];
    /** The other pending changes writing this closes too. */
    closedEditIds: string[];
};

/**
 * The part of a decision that writes nothing: access, the current version, the
 * rows, the engine and, on a withdrawal, the rules about what it may take.
 * resolveChanges writes its result; a batch withdrawal writes several at once.
 */
export async function planResolution(db: Db, params: ResolutionRequest): Promise<ServiceResult<ResolutionPlan>> {
    const { documentId, userId, mode, withdrawingGrantId } = params;
    const editIds = [...new Set(params.editIds)];
    if (withdrawingGrantId !== undefined && mode !== "reject") return failure("validation", "A withdrawal only rejects");
    if (editIds.length === 0) return failure("validation", "No changes to decide");
    if (editIds.length > MAX_CHANGES_PER_DECISION)
        return failure("validation", `At most ${MAX_CHANGES_PER_DECISION} changes can be decided at once`);

    const opened = await openDocument(db, documentId, userId, params.userEmail);
    if (!opened.ok) return opened.failure;
    // Deciding writes a new version: read access is not enough.
    if (!opened.canEdit) return failure("forbidden", DOCUMENT_EDIT_FORBIDDEN);

    const active = await loadActiveVersion(documentId, db);
    if (!active) return failure("not_found", "No file to edit");
    if (params.wordOnly && !DOCX_TYPES.has((active.file_type ?? "").toLowerCase()))
        return failure("unprocessable", "Only the changes of a Word document can be withdrawn here.", "not_a_word_document");
    if (active.id !== params.expectedVersionId)
        return failure("conflict", "This document changed. List its changes again.", VERSION_CHANGED_CODE);

    const { data: rows, error: rowsError } = await db
        .from("document_edits")
        .select("id, del_w_id, ins_w_id, status, origin_grant_id")
        .eq("document_id", documentId)
        .in("id", editIds);
    if (rowsError) return { ok: false, kind: "error", error: rowsError };
    const found = (rows ?? []) as { id: string; del_w_id: string | null; ins_w_id: string | null; status: string; origin_grant_id?: string | null }[];
    if (found.length !== editIds.length || found.some((r) => r.status !== "pending"))
        return failure("conflict", "Some of these changes were already decided or no longer exist.", CHANGES_CHANGED_CODE);
    if (withdrawingGrantId !== undefined && found.some((r) => r.origin_grant_id !== withdrawingGrantId))
        return failure("conflict", "Some of these changes were not proposed by this connection.", NOT_YOUR_CHANGE_CODE);

    // ONE pass over the file with every id of every change (a paragraph insert carries its mark and its
    // words, a substitution its deletion and insertion). The op says which ids it found: each change must
    // have at least one of its own, or it is not decided the way it was shown.
    const others = await otherPendingChanges(db, documentId, editIds);
    const otherIds = others.flatMap(wIdsOf);
    // On a withdrawal: the marks of the other pending changes that the result no longer has.
    const lost = new Set<string>();
    const step = await withLargeFileTurn(active.size_bytes, async () => {
        const raw = await downloadFile(active.storage_path);
        if (!raw) return raw;
        const decided = await resolveTrackedChange(Buffer.from(raw), [...new Set(found.flatMap(wIdsOf))], mode, others.map(wIdsOf));
        // `removedIds` names what left with a paragraph or a row. A change made inside the text being taken back
        // leaves without it, and so does one that shares a `w:id` with it: compare the file before and after.
        if (withdrawingGrantId !== undefined && otherIds.length && !decided.tooLarge) {
            const before = await resolveTrackedChange(Buffer.from(raw), otherIds, mode);
            const after = await resolveTrackedChange(Buffer.from(decided.bytes), otherIds, mode);
            const kept = new Set(after.foundIds);
            for (const id of before.foundIds) if (!kept.has(id)) lost.add(id);
        }
        return decided;
    }).catch((error: unknown) => {
        if (error instanceof ExtractionBusyError) return "busy" as const;
        throw error;
    });
    if (step === "busy") return failure("unavailable", "Editing is busy. Try again in a moment.");
    if (!step) return failure("unavailable", "The document could not be loaded");
    if (step.tooLarge) return failure("unprocessable", "The document is too large to edit here.", "document_too_large");
    const seen = new Set(step.foundIds);
    if (!step.found || found.some((row) => !wIdsOf(row).some((id) => seen.has(id))))
        return failure("conflict", "Some of these changes are no longer in the document.", CHANGES_CHANGED_CODE);
    const decideFirst = changesToDecideFirst(others, step.madeOnPendingIds);
    if (decideFirst.length)
        // `edit_ids`: the changes to decide before these, as the web card's refusal carries them.
        return Object.assign(
            failure(
                "conflict",
                `These changes were made on the text of ${decideFirst.length} change(s) still pending: ${namedChanges(decideFirst)}. Nothing was written.`,
                DECIDE_FIRST_CODE,
            ),
            { edit_ids: decideFirst },
        );
    const rejectedWith = new Set(step.rejectedWithIds);
    const removedIds = [...new Set([...(step.removedIds ?? []), ...rejectedWith, ...lost])];
    if (withdrawingGrantId !== undefined) {
        const gone = new Set(removedIds);
        const touched = others.filter((row) => wIdsOf(row).some((id) => gone.has(id)));
        // Nobody confirms a withdrawal: it never takes another's change with it, whole or in part.
        if (touched.some((row) => row.origin_grant_id !== withdrawingGrantId))
            return failure("conflict", "Withdrawing these would also remove a pending change this connection did not propose.", WOULD_CLOSE_OTHER_CHANGES_CODE);
        // Its own change made on the words being taken back is withdrawn in the same call or not at all: it is
        // never closed unasked. One that leaves whole with a paragraph or a row is closed below.
        const together = touched.filter((row) => !wIdsOf(row).every((id) => gone.has(id) && !rejectedWith.has(id)));
        if (together.length)
            return failure(
                "conflict",
                `This connection made ${together.length} later change(s) on the text these proposed. ${params.wholeBatch ? "They are not part of this batch" : "Withdraw them in the same call"}: ${namedChanges(together.map((row) => row.id))}.`,
                WITHDRAW_TOGETHER_CODE,
            );
    }
    const bytes: Buffer = Buffer.from(step.bytes);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return { ok: true, data: { active, editIds, bytes: ab, others, removedIds, closedEditIds: changesClosedBy(others, removedIds) } };
}

/**
 * Accepts or rejects exactly `editIds` on the document's current version,
 * which must still be `expectedVersionId`, as one new version. Nothing is
 * written when the document changed, an id is no longer pending, or a change
 * is no longer in the file.
 *
 * With `withdrawingGrantId` a connected application takes back its own
 * proposals: only a rejection, every id proposed by that connection, and
 * nothing written when it would also take another connection's or person's
 * pending change, or part of one, out of the file, or part of another change
 * of its own, or would reject one of those because it was made on the text
 * being taken back.
 *
 * With `expectedClosedEditIds`, what the person was shown would be closed
 * too, nothing is written unless the decision closes exactly those.
 */
export async function resolveChanges(
    db: Db,
    params: {
        mode: "accept" | "reject";
        documentId: string;
        editIds: string[];
        expectedVersionId: string;
        userId: string;
        userEmail?: string | null;
        via: ResolveVia;
        withdrawingGrantId?: string;
        expectedClosedEditIds?: readonly string[];
    },
): Promise<ServiceResult<ResolvedChanges>> {
    const { documentId, userId, mode, via, withdrawingGrantId } = params;
    const planned = await planResolution(db, params);
    if (!planned.ok) return planned;
    const { active, editIds, bytes, others, removedIds, closedEditIds } = planned.data;
    if (params.expectedClosedEditIds) {
        const expected = new Set(params.expectedClosedEditIds);
        if (closedEditIds.length !== expected.size || closedEditIds.some((id) => !expected.has(id)))
            return failure("conflict", "What this decision would also close has changed. List the changes again.", CHANGES_CHANGED_CODE);
    }

    const written = await writeResolvedVersion(db, { documentId, userId, active, bytes });
    if (written === "retry")
        return failure("conflict", "This document changed. List its changes again.", VERSION_CHANGED_CODE);
    if (!written.ok) {
        const { result } = written;
        // The storage limit: refused with its own code and wording.
        if (result.status === 413) return failure("unprocessable", result.detail, result.code);
        return { ok: false, kind: "error", error: result.error ?? new Error(result.detail) };
    }

    const { error: statusError } = await db
        .from("document_edits")
        .update({
            status: mode === "accept" ? "accepted" : "rejected",
            resolved_at: new Date().toISOString(),
            resolved_by: userId,
            resolved_via: via,
            resolved_version_id: written.version.id,
        })
        .eq("document_id", documentId)
        .eq("status", "pending")
        .in("id", editIds);
    if (statusError) return { ok: false, kind: "error", error: statusError };
    const closed = await closeRemovedChanges(db, { documentId, others, removedIds, userId, via, versionId: written.version.id });
    const stillPending = () =>
        db.from("document_edits").select("id", { count: "exact", head: true }).eq("document_id", documentId).eq(...UNDECIDED);
    const { count } = await stillPending();
    const own = withdrawingGrantId === undefined ? null : await stillPending().eq("origin_grant_id", withdrawingGrantId);
    return {
        ok: true,
        data: {
            from_version_id: active.id,
            version_id: written.version.id,
            version_number: written.version.version_number,
            resolved_edit_ids: editIds,
            closed_edit_ids: closed,
            remaining_pending: count ?? 0,
            ...(own ? { remaining_own_pending: own.count ?? 0 } : {}),
            training_held: await isVersionHeld(db, written.version.id),
        },
    };
}
