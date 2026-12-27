// Tracked-change (assistant edit) operations: accepting / rejecting an
// individual edit in the active DOCX.

import { randomUUID } from "node:crypto";
import type { EditCardMarks } from "@mike/contracts";
import { downloadFile, uploadFile, deleteFileBestEffort, versionStorageKey } from "../../lib/storage";
import {
    requireStorageRoom,
    STORAGE_QUOTA_EXCEEDED_CODE,
    STORAGE_QUOTA_EXCEEDED_DETAIL,
    StorageQuotaExceededError,
} from "../../lib/storageQuota";
import { resolveTrackedChange } from "../../lib/docxEditClient";
import { selectAllByKey } from "../../lib/batchedQuery";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { ExtractionBusyError } from "../../lib/extraction/limits";
import { buildDownloadUrl } from "../../lib/downloadTokens";
import { isVersionHeld } from "../../lib/trainingRelease";
import { contentSha256, loadActiveVersion } from "../../lib/documentVersions";
import { ensureDocAccess } from "../../lib/access";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { type Db } from "./documents.shared";
import { createDocumentVersion, type NewDocumentVersion } from "./documents.lifecycle";
import { isVersionConflict } from "./documents.markdown";
// devLog comes from lib/chat/types (a leaf file — importing the whole chat
// barrel here just for a logger would be a heavy dependency edge).
import { devLog } from "../../lib/log";
import { reportError } from "../../lib/observability/report";

// ---------------------------------------------------------------------------
// The other pending changes of a document, for a decision
// ---------------------------------------------------------------------------

export type ChangeMarks = {
    id: string;
    del_w_id: string | null;
    ins_w_id: string | null;
    /** The connected application's grant that proposed it; null for every other writer. */
    origin_grant_id?: string | null;
};

/** The `w:id`s that mark a recorded change in the file. */
export const wIdsOf = (row: Omit<ChangeMarks, "id">): string[] =>
    [row.del_w_id, row.ins_w_id].filter((v): v is string => typeof v === "string" && v.length > 0);

/** The document's pending changes, each with the numbers of its marks. A failed read throws. */
function pendingChanges(db: Db, documentId: string): Promise<ChangeMarks[]> {
    return selectAllByKey<ChangeMarks>("pending changes", () =>
        db.from("document_edits").select("id, del_w_id, ins_w_id, origin_grant_id").eq("document_id", documentId).eq("status", "pending"),
    );
}

/**
 * The document's pending changes that are not being decided. The file is resolved with their ids, so
 * deciding a paragraph does not take their marks as its own.
 */
export async function otherPendingChanges(db: Db, documentId: string, decidedEditIds: readonly string[]): Promise<ChangeMarks[]> {
    return (await pendingChanges(db, documentId)).filter((row) => !decidedEditIds.includes(row.id));
}

/**
 * The ids of the other pending changes a decision closes: those whose marks are all among `removedIds`,
 * having left the file with a paragraph or a table row it removed, or been rejected with an insertion
 * they were made on. A change with a mark outside that list is not one of them.
 */
export function changesClosedBy(others: readonly ChangeMarks[], removedIds: readonly string[]): string[] {
    const gone = new Set(removedIds);
    return others
        .filter((row) => wIdsOf(row).length > 0 && wIdsOf(row).every((id) => gone.has(id)))
        .map((row) => row.id);
}

/**
 * Closes as rejected the other pending changes the decision took whole (see changesClosedBy), with that
 * decision's person, channel and version. Answers the ids it closed.
 *
 * The decision is already written when this runs: a failure to close is reported here and answers an
 * empty list, so the decision is not said to have failed.
 */
export async function closeRemovedChanges(
    db: Db,
    params: { documentId: string; others: ChangeMarks[]; removedIds: readonly string[]; userId: string; via: ResolveVia; versionId: string },
): Promise<string[]> {
    const closedIds = changesClosedBy(params.others, params.removedIds);
    if (closedIds.length === 0) return closedIds;
    const { error } = await db
        .from("document_edits")
        .update({
            status: "rejected",
            resolved_at: new Date().toISOString(),
            resolved_by: params.userId,
            resolved_via: params.via,
            resolved_version_id: params.versionId,
        })
        .eq("document_id", params.documentId)
        .eq("status", "pending")
        .in("id", closedIds);
    if (!error) return closedIds;
    reportError(error, { tags: { component: "documents", operation: "documents.close_removed_changes" } });
    return [];
}

/**
 * A change made on the words of an insertion that is still pending is accepted after it, or together
 * with it: accepted first, its words would stay if that insertion were rejected later.
 */
export const DECIDE_FIRST_CODE = "decide_first";

/** The other pending changes an accept waits for: those holding one of the marks the engine reports. */
export function changesToDecideFirst(others: readonly ChangeMarks[], madeOnPendingIds: readonly string[]): string[] {
    const beneath = new Set(madeOnPendingIds);
    return others.filter((row) => wIdsOf(row).some((id) => beneath.has(id))).map((row) => row.id);
}

// ---------------------------------------------------------------------------
// Accept / reject a tracked-change edit
// ---------------------------------------------------------------------------

/** Where a decision was made: recorded with it (document_edits.resolved_via). */
export type ResolveVia = "web" | "word" | "mcp" | "mcp_withdrawal";

type ResolveEditResult =
    | { ok: true; body: Record<string, unknown> }
    /** `edit_ids`: with `decide_first`, the changes to decide before this one. */
    | { ok: false; detail: string; status?: number; code?: string; edit_ids?: string[]; error?: unknown };

// Each lost swap means exactly one competing review landed, so N reviews fired
// together need up to N attempts. Five covers a burst of clicks; the short,
// jittered pause keeps the losers from retrying in step with each other
// (the same shape as Kubernetes client-go's retry.DefaultRetry).
const RESOLVE_ATTEMPTS = 5;
const RETRY_PAUSE_MS = 15;
const EDITING_BUSY = {
    ok: false,
    status: 503,
    code: "edit_unavailable",
    detail: "Editing is busy. Try again in a moment.",
} as const;
const VERSION_CONFLICT = {
    ok: false,
    status: 409,
    detail: "This document changed. Reopen the latest version and try again.",
} as const;

/** What the caller listed is not what the change is now: nothing was written. */
export const CHANGES_CHANGED_CODE = "changes_changed";

const OTHER_MARKS = {
    ok: false,
    status: 409,
    code: CHANGES_CHANGED_CODE,
    detail: "This change's marks are no longer the ones this decision was made on. Read the change again.",
} as const;

/** Whether the row's marks are other than the ones a card had; never for a decision that names none. */
const namesOtherMarks = (row: { del_w_id?: string | null; ins_w_id?: string | null }, cardMarks?: EditCardMarks): boolean =>
    !!cardMarks &&
    ((row.del_w_id || null) !== (cardMarks.del_w_id || null) || (row.ins_w_id || null) !== (cardMarks.ins_w_id || null));

/**
 * `cardMarks`: only a decision taken in the document itself names them, because the card it is recorded on
 * was found by those numbers. A click on a card's button decides the change the person is reading, by its id.
 */
export async function resolveEdit(
    mode: "accept" | "reject",
    documentId: string,
    editId: string,
    userId: string,
    userEmail: string | undefined,
    db: Db,
    via: ResolveVia = "web",
    cardMarks?: EditCardMarks,
): Promise<ResolveEditResult> {
    // Another card may have won the byte swap. Re-read the edit and bytes,
    // but only redo a change that still exists: a competing accept/reject
    // can remove it before its separate status write becomes visible.
    for (let attempt = 1; attempt <= RESOLVE_ATTEMPTS; attempt++) {
        const result = await resolveEditOnce(mode, documentId, editId, userId, userEmail, db, attempt > 1, via, cardMarks);
        if (result !== "retry") return result;
        if (attempt < RESOLVE_ATTEMPTS) {
            await new Promise((resolve) =>
                setTimeout(resolve, RETRY_PAUSE_MS * attempt * (0.5 + Math.random())),
            );
        }
    }
    return VERSION_CONFLICT;
}

async function resolveEditOnce(
    mode: "accept" | "reject",
    documentId: string,
    editId: string,
    userId: string,
    userEmail: string | undefined,
    db: Db,
    retrying: boolean,
    via: ResolveVia,
    cardMarks: EditCardMarks | undefined,
): Promise<ResolveEditResult | "retry"> {
    devLog(`[edit-resolution] incoming ${mode}`, {
        userId,
        documentId,
        editId,
    });

    const { data: edit, error: editErr } = await db
        .from("document_edits")
        .select("id, document_id, change_id, del_w_id, ins_w_id, status")
        .eq("id", editId)
        .eq("document_id", documentId)
        .single();
    devLog(`[edit-resolution] fetched edit row`, { edit, editErr });
    if (!edit) {
        devLog(`[edit-resolution] edit not found, returning 404`);
        return { ok: false, detail: "Edit not found" };
    }
    // Idempotent: if the edit is already resolved, return the current doc
    // state so stale UI (e.g. an old chat reloaded in a new session) can
    // reconcile without throwing.
    if (edit.status !== "pending") {
        devLog(`[edit-resolution] edit already resolved`, {
            editId,
            status: edit.status,
        });
        const { data: doc } = await db
            .from("documents")
            .select("current_version_id, user_id, project_id, org_id, skill_id, trashed_at")
            .eq("id", documentId)
            .single();
        if (!doc) {
            devLog(`[edit-resolution] doc not found for resolved edit`);
            return { ok: false, detail: "Document not found" };
        }
        const accessResolved = await ensureDocAccess(doc, userId, userEmail, db);
        if (!accessResolved.ok) {
            devLog(`[edit-resolution] doc access denied for resolved edit`);
            return { ok: false, detail: "Document not found" };
        }
        if (namesOtherMarks(edit, cardMarks)) return OTHER_MARKS;
        const activeForResolved = await loadActiveVersion(documentId, db);
        const payload = {
            ok: true,
            already_resolved: true,
            status: edit.status,
            version_id: doc.current_version_id ?? null,
            download_url: activeForResolved
                ? buildDownloadUrl(
                      activeForResolved.storage_path,
                      activeForResolved.filename?.trim() || "Untitled document.docx",
                  )
                : null,
            // A pasante\'s unapproved version: the card hides its download link.
            training_held: doc.current_version_id
                ? await isVersionHeld(db, doc.current_version_id)
                : false,
            remaining_pending: 0,
        };
        devLog(`[edit-resolution] returning already-resolved payload`, payload);
        return { ok: true, body: payload };
    }

    const { data: doc, error: docErr } = await db
        .from("documents")
        .select("id, current_version_id, user_id, project_id, org_id, skill_id, trashed_at")
        .eq("id", documentId)
        .single();
    devLog(`[edit-resolution] fetched doc`, { doc, docErr });
    if (!doc) return { ok: false, detail: "Document not found" };
    const access = await ensureDocAccess(doc, userId, userEmail, db);
    // Resolving an edit rewrites the version's bytes, so read access is not
    // enough. A stranger still gets 404; a Viewer who can open the document
    // is told why instead of being told it is missing.
    if (!access.ok) return { ok: false, detail: "Document not found" };
    if (!can(access.projectRole, "content.edit"))
        return { ok: false, status: 403, detail: DOCUMENT_EDIT_FORBIDDEN };
    // Before the file or anything else is read: these numbers belong to another file.
    if (namesOtherMarks(edit, cardMarks)) return OTHER_MARKS;

    const active = await loadActiveVersion(documentId, db);
    const latestPath = active?.storage_path ?? null;
    devLog(`[edit-resolution] resolved latestPath`, {
        latestPath,
        current_version_id: doc.current_version_id,
    });
    if (!active || !latestPath) return { ok: false, detail: "No file to edit" };

    // Read after the version. A file from outside that became current since the change was read gave its
    // marks other numbers, or closed it (documents.outsideFile.ts): the decision starts over with what
    // the change is now, never with the numbers of another file.
    const pending = await pendingChanges(db, documentId);
    const asNow = pending.find((row) => row.id === editId);
    if (!asNow || (asNow.del_w_id ?? null) !== (edit.del_w_id ?? null) || (asNow.ins_w_id ?? null) !== (edit.ins_w_id ?? null)) return "retry";
    const wIds = wIdsOf(edit);
    const others = pending.filter((row) => row.id !== editId);
    const resolved = await withLargeFileTurn(active.size_bytes, async () => {
        const raw = await downloadFile(latestPath);
        devLog(`[edit-resolution] downloaded bytes`, {
            byteLength: raw?.byteLength ?? 0,
        });
        return raw && resolveTrackedChange(Buffer.from(raw), wIds, mode, others.map(wIdsOf));
    }).catch((error: unknown) => {
        if (error instanceof ExtractionBusyError) return "busy" as const;
        throw error;
    });
    if (resolved === "busy") return EDITING_BUSY;
    if (!resolved) return { ok: false, detail: "Document bytes not available" };
    const { bytes: resolvedBytes, found, removedIds, rejectedWithIds, madeOnPendingIds, tooLarge } = resolved;
    if (tooLarge)
        return { ok: false, status: 413, detail: "The document is too large to edit here." };
    devLog(`[edit-resolution] resolveTrackedChange result`, {
        mode,
        change_id: edit.change_id,
        wIds,
        found,
        resolvedByteLength: resolvedBytes?.byteLength ?? 0,
    });
    if (!found) {
        // The winner may have made the opposite decision. A missing change
        // cannot establish our requested outcome; leave its status alone.
        if (retrying) return VERSION_CONFLICT;
        devLog(
            `[edit-resolution] change_id not found in docx — updating status only`,
        );
        // Still update DB status so the UI reflects the decision — the change
        // may have been auto-consumed by a previous accept/reject pass.
        const { error: updErr } = await db
            .from("document_edits")
            .update({
                status: mode === "accept" ? "accepted" : "rejected",
                resolved_at: new Date().toISOString(),
                resolved_by: userId,
                resolved_via: via,
            })
            .eq("id", editId)
            // Closed meanwhile (a file from outside closed it): the decision does not write over that.
            .eq("status", "pending");
        devLog(`[edit-resolution] status-only update`, { updErr });
        const payload = {
            ok: true,
            version_id: doc.current_version_id,
            download_url: buildDownloadUrl(
                latestPath,
                active?.filename?.trim() || "Untitled document.docx",
            ),
            // A pasante\'s unapproved version: the card hides its download link.
            training_held: doc.current_version_id
                ? await isVersionHeld(db, doc.current_version_id)
                : false,
            remaining_pending: 0,
        };
        devLog(`[edit-resolution] returning not-found payload`, payload);
        return { ok: true, body: payload };
    }

    const decideFirst = changesToDecideFirst(others, madeOnPendingIds);
    if (decideFirst.length)
        return {
            ok: false,
            status: 409,
            code: DECIDE_FIRST_CODE,
            detail: "This change was made on the text of another change that is still pending. Decide that one first.",
            edit_ids: decideFirst,
        };

    // The decision never rewrites a version: it is written as the next one, on
    // top of the version that carried the change, which stays as it was (with
    // its tracked changes) so the two can be compared and the decision undone.
    const ab = resolvedBytes.buffer.slice(
        resolvedBytes.byteOffset,
        resolvedBytes.byteOffset + resolvedBytes.byteLength,
    ) as ArrayBuffer;
    const written = await writeResolvedVersion(db, { documentId, userId, active, bytes: ab });
    if (written === "retry") return "retry";
    if (!written.ok) return written.result;
    const resultVersionId = written.version.id;
    const nextPath = written.storagePath;

    const { error: statusErr } = await db
        .from("document_edits")
        .update({
            status: mode === "accept" ? "accepted" : "rejected",
            resolved_at: new Date().toISOString(),
            resolved_by: userId,
            resolved_via: via,
            resolved_version_id: resultVersionId,
        })
        .eq("id", editId)
        // The row that was read and is still to decide, never one a file from outside closed meanwhile.
        .eq("status", "pending");
    devLog(`[edit-resolution] updated document_edits status`, {
        editId,
        newStatus: mode === "accept" ? "accepted" : "rejected",
        statusErr,
    });
    const closed = await closeRemovedChanges(db, { documentId, others, removedIds: [...removedIds, ...rejectedWithIds], userId, via, versionId: resultVersionId });
    devLog(`[edit-resolution] closed with this decision`, closed);
    const { count: remainingPending } = await db
        .from("document_edits")
        .select("id", { count: "exact", head: true })
        .eq("document_id", documentId)
        .eq("status", "pending");
    devLog(`[edit-resolution] remaining pending count`, { remainingPending });

    const payload = {
        ok: true,
        version_id: resultVersionId,
        download_url: buildDownloadUrl(
            nextPath,
            active.filename?.trim() || "Untitled document.docx",
        ),
        // A pasante\'s unapproved version: the card hides its download link.
        training_held: resultVersionId
            ? await isVersionHeld(db, resultVersionId)
            : false,
        remaining_pending: remainingPending ?? 0,
        // The other cards this decision closed too, for the screen to mark them.
        ...(closed.length ? { closed_edit_ids: closed } : {}),
    };
    devLog(`[edit-resolution] returning success payload`, payload);
    return { ok: true, body: payload };
}

export type ActiveForWrite = NonNullable<Awaited<ReturnType<typeof loadActiveVersion>>>;

/** Where the version a decision makes is stored. */
export const resolvedVersionPath = (userId: string, documentId: string, active: ActiveForWrite): string =>
    versionStorageKey(userId, documentId, randomUUID(), active.filename || "document.docx");

/**
 * The version row of a decision: the result of `active` with the decided
 * changes, stored at `storagePath`. Every writer of a decision uses it.
 */
export function resolvedVersion(params: {
    documentId: string;
    userId: string;
    active: ActiveForWrite;
    storagePath: string;
    bytes: ArrayBuffer;
}): NewDocumentVersion {
    const { documentId, userId, active, storagePath, bytes } = params;
    return {
        // A sealed version's result keeps its seal and author, whoever decides;
        // otherwise the result is the deciding person's own work on the
        // version they read (a held base keeps its hold either way).
        authorship: active.training_stage
            ? { kind: "copy", sourceVersionId: active.id }
            : { kind: "author", userId },
        document_id: documentId,
        storage_path: storagePath,
        source: "user_edit",
        filename: active.filename || "document.docx",
        file_type: active.file_type,
        size_bytes: bytes.byteLength,
        content_sha256: contentSha256(bytes),
        base_version_id: active.id,
    };
}

/**
 * Stores `bytes` as the next version of the document, made from `active`, and
 * makes it current. Shared by the one-change decision above and the batch in
 * documents.editResolution.ts, so both write the same way: the version that
 * carried the changes is never rewritten.
 *
 * `"retry"`: the document moved on after `active` was read; nothing was
 * written and the caller reads again.
 */
export async function writeResolvedVersion(
    db: Db,
    params: { documentId: string; userId: string; active: ActiveForWrite; bytes: ArrayBuffer },
): Promise<
    | { ok: true; version: { id: string; version_number: number }; storagePath: string }
    | { ok: false; result: Extract<ResolveEditResult, { ok: false }> }
    | "retry"
> {
    const { documentId, userId, active, bytes } = params;
    try {
        await requireStorageRoom(
            db,
            { purpose: "document_version_create", destination: { document_id: documentId }, userId },
            bytes.byteLength,
        );
    } catch (error) {
        if (error instanceof StorageQuotaExceededError)
            return {
                ok: false,
                result: {
                    ok: false,
                    status: 413,
                    code: STORAGE_QUOTA_EXCEEDED_CODE,
                    detail: STORAGE_QUOTA_EXCEEDED_DETAIL,
                },
            };
        return { ok: false, result: { ok: false, detail: "Failed to resolve edit", error } };
    }
    const nextPath = resolvedVersionPath(userId, documentId, active);
    await uploadFile(nextPath, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const created = await createDocumentVersion(db, resolvedVersion({ documentId, userId, active, storagePath: nextPath, bytes }));
    // The document moved on: nothing was written, so retry on the new state.
    if (isVersionConflict(created.error)) {
        await deleteFileBestEffort(nextPath, "edit-resolution-conflict");
        return "retry";
    }
    if (created.error || !created.data)
        // On a database error the commit outcome may be unknown: keep the object.
        return { ok: false, result: { ok: false, detail: "Failed to resolve edit", error: created.error ?? undefined } };
    return {
        ok: true,
        version: { id: created.data.id, version_number: created.data.version_number },
        storagePath: nextPath,
    };
}
