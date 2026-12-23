// Document access guards plus the list/delete operations that are pure
// row-level concerns (no version/storage orchestration beyond cleanup).

import { insertAuditEvent } from "../../lib/audit";
import {
    attachActiveVersionPaths,
    attachLatestVersionNumbers,
} from "../../lib/documentVersions";
import { creatorScopedAllowed, ensureDocAccess } from "../../lib/access";
import { can, type ProjectRole } from "../../lib/permissions";
import { deleteDocumentAndVersionFiles, type Db } from "./documents.shared";

type DocRow = {
    id: string;
    // Nullable since 20260902_01: content in an organization project outlives
    // the account that created it (the FK is ON DELETE SET NULL).
    user_id: string | null;
    project_id: string | null;
    org_id?: string | null;
    // Skill-scoped documents are reachable through skill_shares rather
    // than project sharing, so every access-checked select carries this
    // column: ensureDocAccess consults it, and the version/edit guards
    // combine it with the returned `canEdit`.
    skill_id?: string | null;
    current_version_id?: string | null;
    archived_at?: string | null;
    // In a matter's Papelera: hidden from everything until restored (documents.trash.ts).
    trashed_at?: string | null;
};

/**
 * Load a document row and verify the caller can access it. Returns the row
 * (with whatever columns `select` requested) plus the caller's derived
 * project role and creator flag — callers gate writes with
 * `can(projectRole, "content.edit")` and creator-only actions with
 * `creatorScopedAllowed` — or `{ ok: false }` when the document is missing
 * or inaccessible. Both are `not_found`: someone who may not read a document is not told it exists.
 */
export async function ensureDocumentAccess(
    documentId: string,
    userId: string,
    userEmail: string | undefined,
    db: Db,
    // `includeTrashed` is for the Papelera's own actions (restore, delete for good).
    opts: { select?: string; includeTrashed?: boolean } = {},
): Promise<
    | { ok: true; doc: DocRow; isCreator: boolean; projectRole: ProjectRole }
    | { ok: false; kind: "not_found" }
    | { ok: false; kind: "error"; error: unknown }
> {
    // The archived and Papelera guards below read archived_at and trashed_at, so
    // a caller's own column list cannot leave them out.
    const wanted = opts.select ?? "id, user_id, project_id, org_id, skill_id";
    const missing = ["archived_at", "trashed_at"].filter((column) => !new RegExp(`\\*|\\b${column}\\b`).test(wanted));
    const columns = missing.length ? `${wanted}, ${missing.join(", ")}` : wanted;
    const { data: doc, error } = await db
        .from("documents")
        .select(columns)
        .eq("id", documentId)
        .single();
    if (error && error.code !== "PGRST116")
        return { ok: false, kind: "error", error };
    if (!doc) return { ok: false, kind: "not_found" };
    // `select` is a dynamic string, so supabase-js can't derive the row type.
    const d = doc as unknown as DocRow;
    if (d.archived_at) return { ok: false, kind: "not_found" };
    // What is in a matter's Papelera does not exist for anything but the Papelera.
    if (d.trashed_at && !opts.includeTrashed) return { ok: false, kind: "not_found" };
    const access = await ensureDocAccess({ ...d, trashed_at: null }, userId, userEmail, db);
    if (!access.ok) return { ok: false, kind: "not_found" };
    return {
        ok: true,
        doc: d,
        isCreator: access.isCreator,
        projectRole: access.projectRole,
    };
}

/**
 * May the caller replace or delete this document (or one of its versions)?
 *
 * Two conditions, both required. The operation is authorship-scoped
 * (creatorScopedAllowed: the creator, or the container's Owners once the
 * creator's account is gone; skill documents are managed at the skill
 * share's edit tier instead). AND the caller must still hold content.edit
 * where the document lives now: being the author is provenance, not standing,
 * so a creator whose project role was reduced to Viewer has lost the right to
 * destroy content in that project like every other Viewer.
 */
export function canManageDocument(
    access: { isCreator: boolean; projectRole: ProjectRole },
    doc: { user_id: string | null; skill_id?: string | null },
): boolean {
    if (!can(access.projectRole, "content.edit")) return false;
    return creatorScopedAllowed(access, doc.user_id) || !!doc.skill_id;
}

/**
 * One document, same shape as a list entry. Exists so the client can poll a
 * single document's status while a deferred conversion runs, instead of
 * refetching the whole collection.
 */
export async function getDocument(
    documentId: string,
    userId: string,
    userEmail: string | undefined,
    db: Db,
): Promise<
    | { ok: true; doc: Record<string, unknown> }
    | { ok: false; kind: "not_found" }
    | { ok: false; kind: "error"; error: unknown }
> {
    const access = await ensureDocumentAccess(documentId, userId, userEmail, db, {
        select: "*",
    });
    if (!access.ok) return access;

    const docs = [access.doc] as unknown as {
        id: string;
        current_version_id?: string | null;
    }[];
    await attachLatestVersionNumbers(db, docs);
    await attachActiveVersionPaths(db, docs);
    const canReplace = canManageDocument(access, access.doc);
    return { ok: true, doc: {
        ...docs[0],
        can_edit: canReplace,
        can_delete: canReplace,
        // Saving edits (Word, Markdown, tracked changes) is content.edit, wider than replace/delete.
        can_edit_content: can(access.projectRole, "content.edit"),
    } };

}

// ---------------------------------------------------------------------------
// Delete document
// ---------------------------------------------------------------------------

// Scoped by the same rule as DELETE .../versions/:versionId, not by
// `user_id = me`: that older scope meant an org admin could not remove a
// colleague's document from a matter the firm owns, and — once account
// deletion started blanking documents.user_id instead of destroying org
// content — that NOBODY could remove a departed colleague's document.
export async function deleteDocument(
    documentId: string,
    userId: string,
    db: Db,
    userEmail?: string,
    // The Papelera's own delete names the matter, so a document of another matter is not found.
    opts: { projectId?: string } = {},
): Promise<
    | { ok: true }
    | { ok: false; kind?: undefined; error?: unknown }
    | { ok: false; kind: "forbidden"; detail: string; error?: undefined }
    | { ok: false; kind: "not_in_trash"; detail: string; error?: undefined }
> {
    const { data: doc } = await db
        .from("documents")
        .select("id, user_id, project_id, org_id, skill_id, current_version_id, trashed_at")
        .eq("id", documentId)
        .single();
    if (!doc) return { ok: false };
    const row = doc as DocRow;
    if (opts.projectId !== undefined && row.project_id !== opts.projectId) return { ok: false };
    const access = await ensureDocAccess({ ...row, trashed_at: null }, userId, userEmail, db);
    if (!access.ok) return { ok: false };
    if (!canManageDocument(access, row))
        return {
            ok: false,
            kind: "forbidden",
            detail: "You do not have permission to delete this document.",
        };
    // A matter's document is deleted for good only from its Papelera: moving it there first is the undo.
    if (row.project_id && !row.trashed_at)
        return {
            ok: false,
            kind: "not_in_trash",
            detail: "Move this document to the Papelera first; it is deleted for good from there.",
        };
    // The record of who deleted what is written first: with no record, nothing is deleted.
    if (row.project_id) {
        try {
            const [named] = await attachActiveVersionPaths(db, [{ ...row } as DocRow & { filename?: string | null }]);
            await insertAuditEvent(db, {
                userId,
                userEmail: userEmail ?? null,
                orgId: row.org_id ?? null,
                action: "document.purged",
                surface: "web",
                projectId: row.project_id,
                documentId,
                title: (named as { filename?: string | null }).filename ?? "Untitled document",
                detail: { via: "web", from: "papelera" },
            });
        } catch (error) {
            return { ok: false, error };
        }
    }

    const result = await deleteDocumentAndVersionFiles(db, documentId);
    if (result.error) return { ok: false, error: result.error };
    return { ok: true };
}
