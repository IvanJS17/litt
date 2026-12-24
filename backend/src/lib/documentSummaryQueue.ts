// Queueing the summary of a document version (docs/document-summary.md).
//
// In lib because two places start the job and neither may import the other's
// module: the summaries module (opening a document, «Volver a generar») and the
// scan reading job of the documents module, which continues a summary that
// was waiting for the reading to finish.
import { readAuthorizationStamp } from "./authorizationEpoch";
import { enqueueDbJob } from "./dbq/enqueue";
import type { Db } from "./supabase";

export const DOCUMENT_SUMMARY_JOB = "document.summary";
/** A retry after a timeout can bill the same document twice, so a job gets one attempt. */
export const DOCUMENT_SUMMARY_MAX_ATTEMPTS = 1;

/** One live job per version and bytes; also how a row is asked whether its job exists. */
export const documentSummaryJobKey = (versionId: string, revision: string): string =>
    `${DOCUMENT_SUMMARY_JOB}:${versionId}:${revision}`;

/**
 * Queue the job for a summary row that is already `generating`. No key and no text in the payload:
 * the job takes the model from the row, and resolves its key and reads the text when it runs.
 */
export async function enqueueDocumentSummary(
    db: Db,
    args: { documentId: string; versionId: string; revision: string; userId: string; orgId: string | null },
): Promise<void> {
    await enqueueDbJob(db, {
        kind: DOCUMENT_SUMMARY_JOB,
        payload: {
            documentId: args.documentId,
            versionId: args.versionId,
            revision: args.revision,
            userId: args.userId,
            authorization: await readAuthorizationStamp(db, args.orgId),
        },
        dedupeKey: documentSummaryJobKey(args.versionId, args.revision),
        maxAttempts: DOCUMENT_SUMMARY_MAX_ATTEMPTS,
    });
}

/**
 * A scan reading of `versionId` has been saved and published: if the person opened the document while it was
 * being read (the summary row waits), the summary starts now. A document nobody opened has no row, so reading
 * a scan on upload never starts a summary. Never throws; whatever it skips, opening the document tries again.
 */
export async function continueSummaryAfterScan(db: Db, versionId: string): Promise<void> {
    try {
        const { data: row } = await db
            .from("document_version_summaries")
            .select("version_id, source_revision, requested_by")
            .eq("version_id", versionId)
            .eq("status", "waiting_scan")
            .maybeSingle();
        const waiting = row as { source_revision: string; requested_by: string | null } | null;
        if (!waiting?.requested_by) return;
        const { data: version } = await db
            .from("document_versions")
            .select("document_id, text_revision")
            .eq("id", versionId)
            .is("deleted_at", null)
            .maybeSingle();
        const v = version as { document_id: string; text_revision: string | null } | null;
        if (!v || v.text_revision !== waiting.source_revision) return;
        // A document in a matter's Papelera has no summary started for it until it is restored.
        const { data: doc } = await db.from("documents").select("org_id").eq("id", v.document_id).is("trashed_at", null).maybeSingle();
        if (!doc) return;
        const claimed = await db
            .from("document_version_summaries")
            .update({ status: "generating", error_kind: null, updated_at: new Date().toISOString() })
            .eq("version_id", versionId)
            .eq("source_revision", waiting.source_revision)
            .eq("status", "waiting_scan")
            .select("version_id");
        if (claimed.error || !(claimed.data ?? []).length) return;
        try {
            await enqueueDocumentSummary(db, {
                documentId: v.document_id,
                versionId,
                revision: waiting.source_revision,
                userId: waiting.requested_by,
                orgId: (doc as { org_id: string | null }).org_id ?? null,
            });
        } catch {
            // A row that says «generating» with no job behind it would wait forever.
            await db
                .from("document_version_summaries")
                .update({ status: "failed", error_kind: "summary_unavailable", updated_at: new Date().toISOString() })
                .eq("version_id", versionId)
                .eq("source_revision", waiting.source_revision)
                .eq("status", "generating");
        }
    } catch {
        // Opening the document starts it again.
    }
}
