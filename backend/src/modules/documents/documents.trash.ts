// A matter's «Papelera»: the lifecycle of a document that was taken away but
// not deleted (design: «Claude como LiTT», decision Q5).
//
// - `trashDocument` marks a document of a matter as in the Papelera. The row,
//   its versions and its bytes stay exactly as they were; the folder it was in
//   is remembered and `folder_id` is cleared. Hidden from every list, search,
//   conversation, review and connected application until it is restored.
// - `restoreDocument` puts it back in the folder it came from (the top level if
//   that folder is gone).
// - `listTrashedDocuments` is the Papelera view.
// - Deleting for good is `deleteDocument` (documents.access.ts), which refuses a
//   matter's document that is not in the Papelera.
//
// NOTHING HERE EMPTIES THE PAPELERA BY ITSELF (AGENTS: Retention, TD-008). The
// «30 days» (`TRASH_UNDO_DAYS`) are only the window in which a connected
// application may undo with one call and the web shows «restaurar sin más»;
// after them the document stays here, and the web can still restore it, until
// a person with the right to delete it deletes it. No job reads `trashed_at`
// to delete anything (`documentsTrash.noAutoPurge.test.ts`).
//
// Who: the same people who can delete a document today (`canManageDocument`:
// editor rights where it lives, and the creator or the container's owners), so
// the Papelera gives nobody a power the web's delete did not. Every action is
// an insert-only `audit_events` row (surface `web` or `mcp`), written before
// the change, so nothing happens unrecorded.

import { checkProjectAccess, createDocumentAccessChecker } from "../../lib/access";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { insertAuditEvent } from "../../lib/audit";
import { attachActiveVersionPaths } from "../../lib/documentVersions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { canManageDocument, ensureDocumentAccess } from "./documents.access";
import type { Db } from "./documents.shared";

/** How long the person can undo with one click (and a connected application with one call). */
export const TRASH_UNDO_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type TrashChannel = "web" | "mcp";

export const ALREADY_IN_TRASH_CODE = "already_in_trash";
export const NOT_IN_TRASH_CODE = "not_in_trash";
export const NOT_IN_MATTER_CODE = "trash_not_in_matter";
export const INDEX_DOCUMENT_CODE = "index_document";
export const UNDO_WINDOW_PASSED_CODE = "undo_window_passed";
export const MOVE_TO_TRASH_FIRST_CODE = "move_to_trash_first";

type Actor = { userId: string; userEmail: string | undefined };

type DocRow = {
    id: string;
    user_id: string | null;
    project_id: string | null;
    org_id: string | null;
    skill_id: string | null;
    folder_id: string | null;
    current_version_id: string | null;
    trashed_at: string | null;
    trashed_from_folder_id: string | null;
};

const COLUMNS =
    "id, user_id, project_id, org_id, skill_id, folder_id, current_version_id, trashed_at, trashed_from_folder_id";

/** Is the document's undo window still open at `now`? */
export const withinUndoWindow = (trashedAt: string, now = Date.now()): boolean =>
    now - Date.parse(trashedAt) <= TRASH_UNDO_DAYS * DAY_MS;

async function filenameOf(db: Db, doc: DocRow): Promise<string> {
    const [withName] = await attachActiveVersionPaths(db, [{ ...doc } as DocRow & { filename?: string | null }]);
    return (withName as { filename?: string | null }).filename ?? "Untitled document";
}

/**
 * Load the document and the person's right over it. A document they cannot
 * open is not found; one they can open but not manage (a viewer, or an editor
 * who is not its author) is refused in the delete's own words.
 */
async function loadManaged(
    db: Db,
    args: Actor & { documentId: string; projectId?: string },
    verb: string,
): Promise<ServiceResult<{ doc: DocRow; orgId: string | null }>> {
    const access = await ensureDocumentAccess(args.documentId, args.userId, args.userEmail, db, {
        select: COLUMNS,
        includeTrashed: true,
    });
    if (!access.ok) {
        if (access.kind === "error") return internalFailure(access.error);
        return failure("not_found", "Document not found");
    }
    const doc = access.doc as unknown as DocRow;
    if (!doc.project_id || (args.projectId !== undefined && doc.project_id !== args.projectId))
        return failure("not_found", "Document not found");
    if (!canManageDocument(access, doc))
        return failure("forbidden", `You do not have permission to ${verb} this document.`);
    return ok({ doc, orgId: doc.org_id ?? null });
}

export type TrashedDocument = {
    document_id: string;
    project_id: string;
    filename: string;
    trashed_at: string;
    restorable_until: string;
};

/** Move a matter's document to the Papelera. Nothing is deleted. */
export async function trashDocument(
    db: Db,
    args: Actor & { documentId: string; projectId?: string; via: TrashChannel },
): Promise<ServiceResult<TrashedDocument>> {
    const loaded = await loadManaged(db, args, "move to the Papelera");
    if (!loaded.ok) return loaded;
    const { doc } = loaded.data;
    const projectId = doc.project_id as string;
    if (doc.trashed_at) return failure("conflict", "This document is already in the Papelera.", ALREADY_IN_TRASH_CODE);

    // The matter's index is written by LiTT and regenerated from the tree: it is not a document to take away.
    const { data: project, error: projectError } = await db
        .from("projects")
        .select("index_document_id")
        .eq("id", projectId)
        .maybeSingle();
    if (projectError) return internalFailure(projectError);
    if ((project as { index_document_id?: string | null } | null)?.index_document_id === doc.id)
        return failure("conflict", "The matter's index is generated by LiTT and cannot be moved to the Papelera.", INDEX_DOCUMENT_CODE);

    const filename = await filenameOf(db, doc);
    const now = new Date().toISOString();
    try {
        await insertAuditEvent(db, {
            userId: args.userId,
            userEmail: args.userEmail ?? null,
            orgId: doc.org_id,
            action: "document.trashed",
            surface: args.via,
            projectId,
            documentId: doc.id,
            title: filename,
            detail: { via: args.via, from_folder_id: doc.folder_id },
        });
    } catch (error) {
        return internalFailure(error);
    }
    const { data: moved, error } = await db
        .from("documents")
        .update({
            trashed_at: now,
            trashed_by: args.userId,
            trashed_via: args.via,
            trashed_from_folder_id: doc.folder_id,
            folder_id: null,
            updated_at: now,
        })
        .eq("id", doc.id)
        .is("trashed_at", null)
        .select("id");
    if (error) return internalFailure(error);
    if (!moved || moved.length === 0)
        return failure("conflict", "This document is already in the Papelera.", ALREADY_IN_TRASH_CODE);
    return ok({
        document_id: doc.id,
        project_id: projectId,
        filename,
        trashed_at: now,
        restorable_until: new Date(Date.parse(now) + TRASH_UNDO_DAYS * DAY_MS).toISOString(),
    });
}

export type RestoredDocument = {
    document_id: string;
    project_id: string;
    filename: string;
    folder_id: string | null;
    /** The folder it came from is gone: it is back at the matter's top level. */
    folder_missing: boolean;
};

/**
 * Put a document back where it was. `undoWindowOnly` is for a connected
 * application, which undoes within `TRASH_UNDO_DAYS`; the web can restore for as
 * long as the document is in the Papelera, because nothing else removes it.
 */
export async function restoreDocument(
    db: Db,
    args: Actor & { documentId: string; projectId?: string; via: TrashChannel; undoWindowOnly?: boolean },
): Promise<ServiceResult<RestoredDocument>> {
    const loaded = await loadManaged(db, args, "restore");
    if (!loaded.ok) return loaded;
    const { doc } = loaded.data;
    const projectId = doc.project_id as string;
    if (!doc.trashed_at) return failure("conflict", "This document is not in the Papelera.", NOT_IN_TRASH_CODE);
    if (args.undoWindowOnly && !withinUndoWindow(doc.trashed_at))
        return failure(
            "conflict",
            `More than ${TRASH_UNDO_DAYS} days have passed since this document was moved to the Papelera. It is still there: restore it in LiTT.`,
            UNDO_WINDOW_PASSED_CODE,
        );

    let folderId: string | null = null;
    if (doc.trashed_from_folder_id) {
        const { data: folder, error } = await db
            .from("project_subfolders")
            .select("id")
            .eq("id", doc.trashed_from_folder_id)
            .eq("project_id", projectId)
            .maybeSingle();
        if (error) return internalFailure(error);
        folderId = folder ? doc.trashed_from_folder_id : null;
    }
    const folderMissing = !!doc.trashed_from_folder_id && folderId === null;

    const filename = await filenameOf(db, doc);
    try {
        await insertAuditEvent(db, {
            userId: args.userId,
            userEmail: args.userEmail ?? null,
            orgId: doc.org_id,
            action: "document.restored",
            surface: args.via,
            projectId,
            documentId: doc.id,
            title: filename,
            detail: { via: args.via, to_folder_id: folderId, folder_missing: folderMissing },
        });
    } catch (error) {
        return internalFailure(error);
    }
    const { data: restored, error } = await db
        .from("documents")
        .update({
            trashed_at: null,
            trashed_by: null,
            trashed_via: null,
            trashed_from_folder_id: null,
            folder_id: folderId,
            updated_at: new Date().toISOString(),
        })
        .eq("id", doc.id)
        .not("trashed_at", "is", null)
        .select("id");
    if (error) return internalFailure(error);
    if (!restored || restored.length === 0)
        return failure("conflict", "This document is not in the Papelera.", NOT_IN_TRASH_CODE);
    return ok({ document_id: doc.id, project_id: projectId, filename, folder_id: folderId, folder_missing: folderMissing });
}

export type TrashListEntry = {
    document_id: string;
    filename: string;
    file_type: string | null;
    size_bytes: number | null;
    trashed_at: string;
    trashed_via: TrashChannel | null;
    trashed_by_you: boolean;
    /** Until when one click (or one call from a connected application) undoes it. */
    restorable_until: string;
    within_undo_window: boolean;
    from_folder_id: string | null;
    from_folder_name: string | null;
    can_restore: boolean;
    can_delete: boolean;
};

/**
 * How many of a matter's documents went to the Papelera after `since`. A count
 * only, for a view of the whole matter: the caller authorizes the matter first.
 * A failed read throws.
 */
export async function countTrashedSince(db: Db, projectId: string, since: string): Promise<number> {
    const rows = await selectAllByKey<{ id: string }>("papelera.since", () =>
        db.from("documents").select("id").eq("project_id", projectId).is("archived_at", null).gt("trashed_at", since),
    );
    return rows.length;
}

/**
 * A matter's documents that are not archived, saying which are in the Papelera,
 * for a view of the whole matter: the caller authorizes the matter first. A
 * failed read throws.
 */
export async function readDocumentsWithTrashState(
    db: Db,
    projectId: string,
): Promise<{ id: string; current_version_id: string | null; created_at: string | null; in_trash: boolean }[]> {
    type Row = { id: string; current_version_id: string | null; created_at: string | null; trashed_at: string | null };
    const rows = await selectAllByKey<Row>("papelera.matter_documents", () =>
        db.from("documents").select("id, current_version_id, created_at, trashed_at").eq("project_id", projectId).is("archived_at", null),
    );
    return rows.map(({ trashed_at, ...row }) => ({ ...row, in_trash: !!trashed_at }));
}

/** The Papelera of a matter, newest first. For anyone who can open the matter. */
export async function listTrashedDocuments(
    db: Db,
    args: Actor & { projectId: string },
): Promise<ServiceResult<{ entries: TrashListEntry[]; undo_days: number }>> {
    const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
    if (!access.ok) return failure("not_found", "Project not found");
    try {
        const docs = await selectAllByKey<Record<string, unknown>>("papelera.documents", () =>
            db
                .from("documents")
                .select(`${COLUMNS}, trashed_by, trashed_via`)
                .eq("project_id", args.projectId)
                .not("trashed_at", "is", null),
        );
        const rows = (await attachActiveVersionPaths(db, docs as never[])) as unknown as (DocRow & {
            trashed_by: string | null;
            trashed_via: string | null;
            filename?: string | null;
            file_type?: string | null;
            size_bytes?: number | null;
        })[];
        const folderIds = [...new Set(rows.map((r) => r.trashed_from_folder_id).filter((id): id is string => !!id))];
        const folders = new Map(
            (
                await selectInBatches<{ id: string; name: string }>("papelera.folders", folderIds, (batch) =>
                    db.from("project_subfolders").select("id, name").eq("project_id", args.projectId).in("id", batch),
                )
            ).map((f) => [f.id, f.name]),
        );
        const check = createDocumentAccessChecker(args.userId, args.userEmail, db);
        const entries: TrashListEntry[] = [];
        for (const row of rows) {
            const verdict = await check({ ...row, trashed_at: null });
            const manage = verdict.ok && canManageDocument(verdict, row);
            const trashedAt = row.trashed_at as string;
            entries.push({
                document_id: row.id,
                filename: row.filename ?? "Untitled document",
                file_type: row.file_type ?? null,
                size_bytes: row.size_bytes ?? null,
                trashed_at: trashedAt,
                trashed_via: row.trashed_via === "web" || row.trashed_via === "mcp" ? row.trashed_via : null,
                trashed_by_you: row.trashed_by === args.userId,
                restorable_until: new Date(Date.parse(trashedAt) + TRASH_UNDO_DAYS * DAY_MS).toISOString(),
                within_undo_window: withinUndoWindow(trashedAt),
                from_folder_id: row.trashed_from_folder_id,
                from_folder_name: row.trashed_from_folder_id ? (folders.get(row.trashed_from_folder_id) ?? null) : null,
                can_restore: manage,
                can_delete: manage,
            });
        }
        entries.sort((a, b) => (a.trashed_at < b.trashed_at ? 1 : a.trashed_at > b.trashed_at ? -1 : a.document_id < b.document_id ? -1 : 1));
        return ok({ entries, undo_days: TRASH_UNDO_DAYS });
    } catch (error) {
        return internalFailure(error);
    }
}
