// What a matter's documents went through between two instants, for the matter's
// timeline: the documents (those in the Papelera included), the versions that
// arrived or were deleted and the tracked changes proposed and decided. Names,
// numbers and dates only: no text is read. Trusted internal read: the caller
// authorizes the matter first. A failed read throws.

import { attachActiveVersionPaths } from "../../lib/documentVersions";
import { newestRowsInBatches } from "../../lib/newestRows";
import type { Db } from "../../lib/supabase";
import { readDocumentsWithTrashState } from "./documents.trash";
import { withCreatorNames } from "./documents.versions";

export type TimelineDocument = {
    id: string;
    name: string;
    created_at: string | null;
    in_trash: boolean;
    /** Its current version is held for approval (the listing's own rule). */
    held: boolean;
};

/** A matter's documents that are not archived, those in the Papelera included. */
export async function readTimelineDocuments(db: Db, projectId: string): Promise<TimelineDocument[]> {
    type Row = Awaited<ReturnType<typeof readDocumentsWithTrashState>>[number] & { filename?: string | null; training_held?: boolean };
    const rows: Row[] = await readDocumentsWithTrashState(db, projectId);
    return (await attachActiveVersionPaths(db, rows)).map((row) => ({
        id: row.id,
        name: row.filename ?? "Untitled document",
        created_at: row.created_at,
        in_trash: row.in_trash,
        held: !!row.training_held,
    }));
}

export type AddedVersion = {
    id: string;
    document_id: string;
    version_number: number | null;
    label: string | null;
    source: string | null;
    created_at: string;
    via_client_id: string | null;
    created_by_name: string | null;
};
export type DeletedVersion = { id: string; document_id: string; version_number: number | null; deleted_at: string };
export type ProposedChange = { id: string; document_id: string; version_id: string; origin_grant_id: string | null; created_at: string };
export type DecidedChange = {
    id: string;
    document_id: string;
    status: string;
    resolved_at: string;
    resolved_via: string | null;
    resolved_version_id: string | null;
    /** Who decided stays here: only whether it was the asker. */
    by_you: boolean;
};

/** The versions and tracked changes of these documents dated in the window, newest first, each kind up to `limit`. */
export async function readDocumentHistory(
    db: Db,
    { documentIds, userId, since, until, limit }: { documentIds: readonly string[]; userId: string; since: string; until: string; limit: number },
) {
    const dated = <T extends Record<string, unknown>>(table: "document_versions" | "document_edits", columns: string, column: string) =>
        newestRowsInBatches<T>(
            `timeline.${table}.${column}`,
            documentIds,
            (batch) => db.from(table).select(columns, { count: "exact" }).in("document_id", batch).gte(column, since).lte(column, until),
            column,
            limit,
        );
    const added = await dated<Omit<AddedVersion, "created_by_name"> & { created_by: string | null }>(
        "document_versions",
        "id, document_id, version_number, label, source, created_at, created_by, via_client_id",
        "created_at",
    );
    const deleted = await dated<DeletedVersion>("document_versions", "id, document_id, version_number, deleted_at", "deleted_at");
    const proposed = await dated<ProposedChange>("document_edits", "id, document_id, version_id, origin_grant_id, created_at", "created_at");
    const decided = await dated<Omit<DecidedChange, "by_you"> & { resolved_by: string | null }>(
        "document_edits",
        "id, document_id, status, resolved_at, resolved_via, resolved_by, resolved_version_id",
        "resolved_at",
    );
    return {
        added: { ...added, rows: (await withCreatorNames(db, added.rows)) as AddedVersion[] },
        deleted,
        proposed,
        decided: { ...decided, rows: decided.rows.map(({ resolved_by, ...row }): DecidedChange => ({ ...row, by_you: resolved_by === userId })) },
    };
}
