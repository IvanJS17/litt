// The state of several documents at once, for a view of a whole matter: the
// current version, whether it is held for training, whether its text is ready,
// the changes still to decide and what changed since an instant. Counts, names
// and dates only: no text is read. Trusted internal read: the caller
// authorizes the documents first.

import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { loadVersionTextStatuses, type VersionTextStatus } from "../../lib/documentTextCache";
import { attachActiveVersionPaths } from "../../lib/documentVersions";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { countPendingChanges } from "./documents.editResolution";

/**
 * A held draft says what the document listing says of it: its current version's
 * id and number, and that it is held. Its version carries no label or date,
 * its other values are null and its three `changes_*` counts are zero.
 */
export type DocumentState = {
    current_version: { id: string; number: number | null; label?: string | null; created_at?: string | null } | null;
    training_held: boolean;
    pending_changes: number | null;
    text: VersionTextStatus | null;
    /** Versions that arrived since the instant; zero without one. */
    new_versions: number | null;
    /** Changes proposed, accepted and rejected since the instant; zero without one. */
    changes_proposed: number;
    changes_accepted: number;
    changes_rejected: number;
};

type ChangedRow = { id: string; document_id: string; status?: string };

/** The rows of `table` of these documents dated after `since` in `column`, complete. */
const datedAfter = (db: Db, documentIds: string[], table: "document_versions" | "document_edits", column: "created_at" | "resolved_at", since: string) =>
    selectInBatches<ChangedRow>("document changes since", documentIds, (batch) =>
        selectAllByKey<ChangedRow>("document changes since", () => {
            const query = db
                .from(table)
                .select(table === "document_edits" ? "id, document_id, status" : "id, document_id")
                .in("document_id", batch)
                .gt(column, since);
            // A deleted version is not one that arrived.
            return table === "document_versions" ? query.is("deleted_at", null) : query;
        }),
    );

const countBy = (rows: ChangedRow[]) => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.document_id, (counts.get(row.document_id) ?? 0) + 1);
    return counts;
};

export async function readDocumentStates(
    db: Db,
    documents: readonly { id: string; current_version_id: string | null }[],
    since: string | null,
): Promise<ServiceResult<Map<string, DocumentState>>> {
    try {
        // The listing's own rule says which current versions are held.
        type ListedRow = { id: string; current_version_id: string | null; training_held?: boolean; active_version_number?: number | null };
        const listed = await attachActiveVersionPaths(db, documents.map((document): ListedRow => ({ ...document })));
        const open = listed.filter((document) => !document.training_held);
        const openIds = open.map((document) => document.id);
        const versionIds = open.flatMap((document) => (document.current_version_id ? [document.current_version_id] : []));
        type VersionRow = { id: string; label: string | null; created_at: string | null };
        const versions = new Map(
            (
                await selectInBatches<VersionRow>("current versions", versionIds, (batch) =>
                    db.from("document_versions").select("id, label, created_at").in("id", batch).is("deleted_at", null),
                )
            ).map((version) => [version.id, version]),
        );
        const texts = await loadVersionTextStatuses(db, versionIds);
        const pending = await countPendingChanges(db, openIds);
        const added = countBy(since ? await datedAfter(db, openIds, "document_versions", "created_at", since) : []);
        const proposed = countBy(since ? await datedAfter(db, openIds, "document_edits", "created_at", since) : []);
        const decided = since ? await datedAfter(db, openIds, "document_edits", "resolved_at", since) : [];
        const accepted = countBy(decided.filter((row) => row.status === "accepted"));
        const rejected = countBy(decided.filter((row) => row.status === "rejected"));

        return ok(
            new Map(
                listed.map((document): [string, DocumentState] => {
                    const id = document.current_version_id;
                    const number = document.active_version_number ?? null;
                    if (document.training_held)
                        return [document.id, {
                            current_version: id ? { id, number } : null,
                            training_held: true,
                            pending_changes: null,
                            text: null,
                            new_versions: null,
                            changes_proposed: 0,
                            changes_accepted: 0,
                            changes_rejected: 0,
                        }];
                    const version = id ? versions.get(id) : undefined;
                    return [document.id, {
                        current_version: version ? { id: version.id, number, label: version.label ?? null, created_at: version.created_at } : null,
                        training_held: false,
                        // With no live version there is nothing the changes could be decided on.
                        pending_changes: version ? (pending.get(document.id) ?? 0) : 0,
                        text: (version && texts.get(version.id)) || "not_ready",
                        new_versions: added.get(document.id) ?? 0,
                        changes_proposed: proposed.get(document.id) ?? 0,
                        changes_accepted: accepted.get(document.id) ?? 0,
                        changes_rejected: rejected.get(document.id) ?? 0,
                    }];
                }),
            ),
        );
    } catch (error) {
        return internalFailure(error);
    }
}
