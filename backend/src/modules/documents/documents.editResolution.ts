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
import { selectAllByKey } from "../../lib/batchedQuery";
import { resolveTrackedChange } from "../../lib/docxEditClient";
import { loadActiveVersion } from "../../lib/documentVersions";
import type { ExportChange } from "../../lib/docxEditClient";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { ExtractionBusyError } from "../../lib/extraction/limits";
import { downloadFile } from "../../lib/storage";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { failure, type ServiceResult } from "../../lib/serviceResult";
import { isVersionHeld } from "../../lib/trainingRelease";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { closeRemovedChanges, otherPendingChanges, wIdsOf, writeResolvedVersion, type ResolveVia } from "./documents.edits";

/** The most changes one decision covers: each one is looked up in the file. */
export const MAX_CHANGES_PER_DECISION = 100;

export const VERSION_CHANGED_CODE = "document_version_conflict";
export const CHANGES_CHANGED_CODE = "changes_changed";

const DOCX_TYPES = new Set(["docx"]);

export type PendingChange = {
    edit_id: string;
    change_id: string;
    deleted_text: string;
    inserted_text: string;
    context_before: string;
    context_after: string;
    /** Why it was proposed; "" when none was given. */
    reason: string;
    /** With `edit_id`, the place of the change in the list: a page continues after it. */
    created_at: string;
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

/** The pending changes of a document with the `w:id`s that mark them in the file, for an export with their reasons. */
export async function readPendingChangeMarks(db: Db, documentId: string): Promise<ExportChange[]> {
    type Row = { id: string; ins_w_id: string | null; del_w_id: string | null; inserted_text: string | null; deleted_text: string | null; reason: string | null };
    const rows = await selectAllByKey<Row>("pending change marks", () =>
        db
            .from("document_edits")
            .select("id, ins_w_id, del_w_id, inserted_text, deleted_text, reason")
            .eq("document_id", documentId)
            .eq("status", "pending"),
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
 * The pending changes of a document, oldest first, with the current version
 * they are decided on. `can_resolve` says whether this person may decide them.
 * At most MAX_CHANGES_PER_DECISION + 1 of them; `total` counts all.
 * With `after`, the list is what follows that change (`created_at`, then `id`),
 * whatever was decided before it; `total` still counts all.
 * With `editIds`, the list and `total` are only those of them that are pending,
 * wherever they fall in the whole list.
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
    const pending = db
        .from("document_edits")
        .select(
            "id, change_id, deleted_text, inserted_text, context_before, context_after, reason, created_at",
            after ? undefined : { count: "exact" },
        )
        .eq("document_id", params.documentId)
        .eq("status", "pending");
    const selected = ids ? pending.in("id", ids) : pending;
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
            .eq("status", "pending");
        const whole = await (ids ? counted.in("id", ids) : counted);
        if (whole.error) return { ok: false, kind: "error", error: whole.error };
        total = whole.count;
    }
    const changes = ((data ?? []) as Record<string, string | null>[]).map((r) => ({
        edit_id: r.id as string,
        change_id: r.change_id as string,
        deleted_text: r.deleted_text ?? "",
        inserted_text: r.inserted_text ?? "",
        context_before: r.context_before ?? "",
        context_after: r.context_after ?? "",
        reason: r.reason ?? "",
        created_at: r.created_at as string,
    }));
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
    /** Other changes closed as rejected: they were inside a paragraph the decision removed. */
    closed_edit_ids: string[];
    remaining_pending: number;
    training_held: boolean;
};

/**
 * Accepts or rejects exactly `editIds` on the document's current version,
 * which must still be `expectedVersionId`, as one new version. Nothing is
 * written when the document changed, an id is no longer pending, or a change
 * is no longer in the file.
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
    },
): Promise<ServiceResult<ResolvedChanges>> {
    const { documentId, userId, mode, via } = params;
    const editIds = [...new Set(params.editIds)];
    if (editIds.length === 0) return failure("validation", "No changes to decide");
    if (editIds.length > MAX_CHANGES_PER_DECISION)
        return failure("validation", `At most ${MAX_CHANGES_PER_DECISION} changes can be decided at once`);

    const opened = await openDocument(db, documentId, userId, params.userEmail);
    if (!opened.ok) return opened.failure;
    // Deciding writes a new version: read access is not enough.
    if (!opened.canEdit) return failure("forbidden", DOCUMENT_EDIT_FORBIDDEN);

    const active = await loadActiveVersion(documentId, db);
    if (!active) return failure("not_found", "No file to edit");
    if (active.id !== params.expectedVersionId)
        return failure("conflict", "This document changed. List its changes again.", VERSION_CHANGED_CODE);

    const { data: rows, error: rowsError } = await db
        .from("document_edits")
        .select("id, del_w_id, ins_w_id, status")
        .eq("document_id", documentId)
        .in("id", editIds);
    if (rowsError) return { ok: false, kind: "error", error: rowsError };
    const found = (rows ?? []) as { id: string; del_w_id: string | null; ins_w_id: string | null; status: string }[];
    if (found.length !== editIds.length || found.some((r) => r.status !== "pending"))
        return failure("conflict", "Some of these changes were already decided or no longer exist.", CHANGES_CHANGED_CODE);

    // ONE pass over the file with every id of every change (a paragraph insert carries its mark and its
    // words, a substitution its deletion and insertion). The op says which ids it found: each change must
    // have at least one of its own, or it is not decided the way it was shown.
    const others = await otherPendingChanges(db, documentId, editIds);
    const step = await withLargeFileTurn(active.size_bytes, async () => {
        const raw = await downloadFile(active.storage_path);
        return raw && resolveTrackedChange(Buffer.from(raw), [...new Set(found.flatMap(wIdsOf))], mode, others.flatMap(wIdsOf));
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
    const bytes: Buffer = Buffer.from(step.bytes);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

    const written = await writeResolvedVersion(db, { documentId, userId, active, bytes: ab });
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
    const closed = await closeRemovedChanges(db, { documentId, others, removedIds: step.removedIds, userId, via, versionId: written.version.id });
    if (closed.error) return { ok: false, kind: "error", error: closed.error };
    const { count } = await db
        .from("document_edits")
        .select("id", { count: "exact", head: true })
        .eq("document_id", documentId)
        .eq("status", "pending");
    return {
        ok: true,
        data: {
            from_version_id: active.id,
            version_id: written.version.id,
            version_number: written.version.version_number,
            resolved_edit_ids: editIds,
            closed_edit_ids: closed.closedIds,
            remaining_pending: count ?? 0,
            training_held: await isVersionHeld(db, written.version.id),
        },
    };
}
