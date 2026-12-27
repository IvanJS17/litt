// A connected application takes back a whole batch of edits it proposed, while
// nobody has decided any of it: every pending change of the batch in every
// document, or nothing. Each document is worked out by the same code as a
// withdrawal of its own (documents.editResolution planResolution); what differs
// is that the files are stored first and every row is written and activated in
// one database transaction.

import crypto from "node:crypto";
import { selectAllByKey } from "../../lib/batchedQuery";
import { uploadFile } from "../../lib/storage";
import {
  requireStorageRoom,
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../lib/storageQuota";
import { failure, type ServiceFailure } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { batchSpaceTotals, discardUploads, settleBatchCommit } from "./documents.batchCommit";
import { resolvedVersion, resolvedVersionPath } from "./documents.edits";
import { CHANGES_CHANGED_CODE, planResolution, VERSION_CHANGED_CODE } from "./documents.editResolution";
import { commitDocumentBatchWithdrawal, type DocumentBatchWithdrawalItem } from "./documents.lifecycle";

/** A person accepted or rejected a change of the batch: it can no longer be taken back whole. */
export const BATCH_PARTLY_DECIDED_CODE = "batch_partly_decided";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DISCARD_STAGE = "edit-resolution-conflict";

/** One document of a batch, as one connection sees it. */
export type BatchDocumentChanges = {
  documentId: string;
  /** The changes of the batch still pending. */
  pendingEditIds: string[];
  /** Whether a person accepted or rejected one of them. */
  decidedByPerson: boolean;
};

/**
 * The documents of a batch with the changes this connection proposed in it, in
 * document order. Empty for a batch that does not exist and for another
 * connection's. It says nothing about access: the caller checks each document.
 */
export async function readDocumentBatch(
  db: Db,
  args: { batchId: string; originGrantId: string },
): Promise<BatchDocumentChanges[]> {
  type Row = { id: string; document_id: string; status: string; resolved_via: string | null };
  const rows = await selectAllByKey<Row>("changes of a batch", () =>
    db
      .from("document_edits")
      .select("id, document_id, status, resolved_via")
      .eq("batch_id", args.batchId)
      .eq("origin_grant_id", args.originGrantId),
  );
  const byDocument = new Map<string, BatchDocumentChanges>();
  for (const row of rows) {
    const document = byDocument.get(row.document_id) ?? { documentId: row.document_id, pendingEditIds: [], decidedByPerson: false };
    byDocument.set(row.document_id, document);
    if (row.status === "pending") document.pendingEditIds.push(row.id);
    // As withdraw_document_edit_batch: a change closed as 'gone' was decided by nobody.
    else if (row.status === "accepted" || (row.status === "rejected" && row.resolved_via !== "mcp_withdrawal")) document.decidedByPerson = true;
  }
  return [...byDocument.values()].sort((a, b) => (a.documentId < b.documentId ? -1 : 1));
}

export type WithdrawnBatchDocument = {
  documentId: string;
  fromVersionId: string;
  versionId: string;
  versionNumber: number;
  withdrawnEditIds: string[];
  /** Other changes of the connection that left the file with them. */
  closedEditIds: string[];
  /** Every pending change left in the document, whoever proposed it. */
  remainingPending: number;
};

export type DocumentBatchWithdrawal =
  | { ok: true; documents: WithdrawnBatchDocument[] }
  /** Nothing was written (or, `batch_unconfirmed`, it cannot be told). `documentId` is the one it is about. */
  | { ok: false; documentId?: string; failure: ServiceFailure };

const NOT_WRITTEN = "The withdrawal could not be saved. Nothing was written.";

/** What the database's refusal of the whole transaction says, in the codes a withdrawal answers with. */
function refusedByDatabase(message: string | undefined): ServiceFailure {
  switch (message) {
    case "document_version_conflict":
      return failure("conflict", "This document changed. Nothing was written.", VERSION_CHANGED_CODE);
    case "changes_changed":
    case "batch_changed":
      return failure("conflict", "Some of these changes were already decided or no longer exist. Nothing was written.", CHANGES_CHANGED_CODE);
    case BATCH_PARTLY_DECIDED_CODE:
      return failure("conflict", "A person already decided changes of this batch. Nothing was written.", BATCH_PARTLY_DECIDED_CODE);
    default:
      return failure("unavailable", NOT_WRITTEN, "batch_not_written");
  }
}

/**
 * Takes back `documents` of a batch, all or none. Files first: each document's
 * result is worked out and stored, then one transaction writes every version,
 * closes the changes and activates. The caller has checked the person may act
 * on each document through its channel, and names the version it read.
 */
export async function withdrawDocumentBatch(
  db: Db,
  args: {
    batchId: string;
    originGrantId: string;
    userId: string;
    userEmail?: string | null;
    documents: { documentId: string; baseVersionId: string; editIds: string[] }[];
  },
): Promise<DocumentBatchWithdrawal> {
  const { batchId, originGrantId, userId } = args;
  if (args.documents.length === 0) return { ok: true, documents: [] };
  const prepared: (DocumentBatchWithdrawalItem & { documentId: string })[] = [];
  const uploaded: string[] = [];
  const spaceTotals = batchSpaceTotals(db, userId);
  let refusal: { ok: false; documentId: string; failure: ServiceFailure } | null = null;

  try {
    for (const { documentId, baseVersionId, editIds } of args.documents) {
      const planned = await planResolution(db, {
        mode: "reject",
        documentId,
        editIds,
        expectedVersionId: baseVersionId,
        userId,
        userEmail: args.userEmail,
        withdrawingGrantId: originGrantId,
        wordOnly: true,
        wholeBatch: true,
      });
      if (!planned.ok) {
        refusal = { ok: false, documentId, failure: planned };
        break;
      }
      const { active, bytes, closedEditIds } = planned.data;
      const { destination, total } = await spaceTotals(documentId, bytes.byteLength);
      try {
        await requireStorageRoom(db, destination, total);
      } catch (error) {
        if (!(error instanceof StorageQuotaExceededError)) throw error;
        refusal = { ok: false, documentId, failure: failure("unprocessable", STORAGE_QUOTA_EXCEEDED_DETAIL, STORAGE_QUOTA_EXCEEDED_CODE) };
        break;
      }
      const storagePath = resolvedVersionPath(userId, documentId, active);
      // Listed before the upload: a lost response can leave the object behind.
      uploaded.push(storagePath);
      await uploadFile(storagePath, bytes, DOCX_MIME);
      prepared.push({
        documentId,
        baseVersionId: active.id,
        baseStoragePath: active.storage_path,
        version: { ...resolvedVersion({ documentId, userId, active, storagePath, bytes }), id: crypto.randomUUID() },
        editIds: planned.data.editIds,
        closedEditIds,
      });
    }
    if (refusal) {
      await discardUploads(uploaded, DISCARD_STAGE);
      return refusal;
    }
  } catch (error) {
    await discardUploads(uploaded, DISCARD_STAGE);
    throw error;
  }

  const outcome = await settleBatchCommit(db, {
    commit: () => commitDocumentBatchWithdrawal(db, { batchId, originGrantId, userId }, prepared),
    uploaded,
    versionIds: prepared.map((item) => item.version.id),
    // Something moved on or was decided while the withdrawal was written.
    expected: ["document_version_conflict", "changes_changed", "batch_changed", BATCH_PARTLY_DECIDED_CODE],
    operation: "documents.batch_withdrawal",
    discardStage: DISCARD_STAGE,
  });
  if (!outcome.ok) {
    if (outcome.unconfirmed)
      return { ok: false, failure: failure("unavailable", "LiTT could not confirm whether the withdrawal was saved.", "batch_unconfirmed") };
    return { ok: false, ...(outcome.documentId ? { documentId: outcome.documentId } : {}), failure: refusedByDatabase(outcome.message) };
  }

  const documents: WithdrawnBatchDocument[] = [];
  for (const item of prepared) {
    const { count } = await db
      .from("document_edits")
      .select("id", { count: "exact", head: true })
      .eq("document_id", item.documentId)
      .eq("status", "pending");
    documents.push({
      documentId: item.documentId,
      fromVersionId: item.baseVersionId,
      versionId: item.version.id,
      versionNumber: outcome.numbers.get(item.version.id)!,
      withdrawnEditIds: item.editIds,
      closedEditIds: item.closedEditIds,
      remainingPending: count ?? 0,
    });
  }
  return { ok: true, documents };
}
