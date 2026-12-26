// Tracked-change edits to several .docx documents as one delivery: previewed
// without writing, then applied all or none. Each document is built and written
// by the same code as a single edit (documents.trackedEdits); what differs is
// that the files are stored first and every row is written and activated in one
// database transaction.

import crypto from "node:crypto";
import type { EditInput, ParagraphEditInput, RowEditInput } from "../../lib/docxEditClient";
import { loadActiveVersion, currentDocumentName } from "../../lib/documentVersions";
import { uploadFile } from "../../lib/storage";
import {
  requireStorageRoom,
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../lib/storageQuota";
import type { Db } from "../../lib/supabase";
import { batchSpaceTotals, discardUploads, settleBatchCommit } from "./documents.batchCommit";
import { commitDocumentEditBatch, type DocumentEditBatchItem } from "./documents.lifecycle";
import {
  buildTrackedEdits,
  changeColumns,
  changesOf,
  editedVersion,
  editedVersionPath,
  failedEdits,
  proposedChanges,
  type ProposedChange,
  type RefusedEdit,
  type TrackedEditsBuild,
} from "./documents.trackedEdits";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const NOTHING_APPLIES = "No edits could be applied. Refine context_before/context_after and retry.";

export type BatchDocumentEdits = {
  documentId: string;
  /** The version the caller read: nothing is written when it is no longer current. */
  baseVersionId: string;
  edits: EditInput[];
  paragraphs: ParagraphEditInput[];
  rows: RowEditInput[];
};

type BatchPerson = { userId: string; userEmail?: string | null };

/** A document's refusal, in the codes the single edit answers with. */
export type BatchEditRefusal = { ok: false; code?: string; error: string; failed?: RefusedEdit[] };

export type DocumentEditPreview = {
  ok: true;
  /** The object the preview read. */
  storagePath: string;
  title: string;
  changes: ProposedChange[];
  /** The items that cannot be applied: any of them stops the whole batch. */
  failed: RefusedEdit[];
};

async function build(
  db: Db,
  person: BatchPerson,
  item: BatchDocumentEdits,
): Promise<TrackedEditsBuild | BatchEditRefusal> {
  const active = await loadActiveVersion(item.documentId, db);
  if (active && active.file_type !== "docx")
    return { ok: false, code: "not_a_word_document", error: "Only Word (.docx) documents can be edited." };
  return buildTrackedEdits({
    documentId: item.documentId,
    userId: person.userId,
    userEmail: person.userEmail,
    edits: item.edits,
    paragraphs: item.paragraphs,
    rows: item.rows,
    comments: [],
    db,
    expectedVersionId: item.baseVersionId,
  });
}

const refusedOf = (built: TrackedEditsBuild): RefusedEdit[] => {
  const failed = failedEdits(built.applied);
  if (failed.length > 0 || changesOf(built.applied).length > 0) return failed;
  return [{ list: "edits", index: 0, reason: NOTHING_APPLIES }];
};

/** The stored object of a document's current version: what a confirmation is bound to. The caller has checked access. */
export async function currentStoredObject(db: Db, documentId: string): Promise<string | null> {
  return (await loadActiveVersion(documentId, db))?.storage_path ?? null;
}

/** What one document of a batch would become. Writes nothing. */
export async function previewDocumentEdits(
  db: Db,
  args: BatchPerson & { item: BatchDocumentEdits },
): Promise<DocumentEditPreview | BatchEditRefusal> {
  const built = await build(db, args, args.item);
  if (!built.ok) return built;
  return {
    ok: true,
    storagePath: built.activeVersion.storage_path,
    title: built.activeVersion.filename?.trim() || "Untitled document",
    changes: proposedChanges(built.applied),
    failed: refusedOf(built),
  };
}

export type AppliedBatchDocument = {
  documentId: string;
  fromVersionId: string;
  versionId: string;
  versionNumber: number;
  edits: { id: string; reason: string | null }[];
};

export type DocumentEditBatchResult =
  | { ok: true; documents: AppliedBatchDocument[] }
  | (BatchEditRefusal & { documentId?: string });

const BATCH_STALE = "This document changed after the changes were prepared. Nothing was written.";

type Prepared = Omit<DocumentEditBatchItem, "edits"> & { documentId: string; edits: (ReturnType<typeof changeColumns> & { id: string })[] };

const DISCARD_STAGE = "assistant-edit-conflict";

/**
 * Applies the edits to every document, or to none. Files first: each document
 * is built again from its base, the storage limit is asked for all the bytes
 * the batch adds to its space so far, and the file is stored. Then one
 * transaction writes every version and change row and activates them. The
 * caller has checked the person may act on each document through its channel.
 */
export async function applyDocumentEditBatch(
  db: Db,
  args: BatchPerson & {
    batchId: string;
    originGrantId: string;
    documents: (BatchDocumentEdits & { baseStoragePath: string })[];
  },
): Promise<DocumentEditBatchResult> {
  const { userId, batchId } = args;
  const prepared: Prepared[] = [];
  const uploaded: string[] = [];
  const spaceTotals = batchSpaceTotals(db, userId);
  let refusal: (BatchEditRefusal & { documentId: string }) | null = null;

  try {
    for (const item of args.documents) {
      const { documentId } = item;
      const built = await build(db, args, item);
      if (!built.ok) {
        refusal = { ...built, documentId };
        break;
      }
      if (built.activeVersion.storage_path !== item.baseStoragePath) {
        refusal = { ok: false, code: "batch_stale", error: BATCH_STALE, documentId };
        break;
      }
      const failed = refusedOf(built);
      if (failed.length > 0) {
        refusal = { ok: false, code: "edit_not_applied", error: failed[0].reason, failed, documentId };
        break;
      }
      const { bytes } = built.applied;
      const { destination, total } = await spaceTotals(documentId, bytes.byteLength);
      try {
        await requireStorageRoom(db, destination, total);
      } catch (error) {
        if (!(error instanceof StorageQuotaExceededError)) throw error;
        refusal = { ok: false, code: STORAGE_QUOTA_EXCEEDED_CODE, error: STORAGE_QUOTA_EXCEEDED_DETAIL, documentId };
        break;
      }
      const storagePath = editedVersionPath(userId, documentId);
      const filename = await currentDocumentName(db, documentId);
      // Listed before the upload: a lost response can leave the object behind.
      uploaded.push(storagePath);
      await uploadFile(storagePath, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, DOCX_MIME);
      prepared.push({
        documentId,
        baseVersionId: built.activeVersion.id,
        baseStoragePath: item.baseStoragePath,
        version: {
          ...editedVersion({
            authorship: { kind: "author", userId },
            baseVersionId: built.activeVersion.id,
            documentId,
            storagePath,
            filename,
            bytes,
          }),
          id: crypto.randomUUID(),
        },
        edits: changesOf(built.applied).map((c) => ({ id: crypto.randomUUID(), ...changeColumns(c, args.originGrantId) })),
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

  const answer = (numbers: Map<string, number>): DocumentEditBatchResult => ({
    ok: true,
    documents: prepared.map((item) => ({
      documentId: item.documentId,
      fromVersionId: item.baseVersionId,
      versionId: item.version.id,
      versionNumber: numbers.get(item.version.id)!,
      edits: item.edits.map(({ id, reason }) => ({ id, reason })),
    })),
  });

  const outcome = await settleBatchCommit(db, {
    commit: () => commitDocumentEditBatch(db, batchId, prepared),
    uploaded,
    versionIds: prepared.map((item) => item.version.id),
    // A document that moved on while the batch was written.
    expected: ["document_version_conflict"],
    operation: "documents.edit_batch",
    discardStage: DISCARD_STAGE,
  });
  if (outcome.ok) return answer(outcome.numbers);
  if (outcome.unconfirmed)
    return {
      ok: false,
      code: "batch_unconfirmed",
      error: "LiTT could not confirm whether the changes were saved.",
    };
  const stale = outcome.message === "document_version_conflict";
  return {
    ok: false,
    code: stale ? "batch_stale" : "batch_not_written",
    error: stale ? BATCH_STALE : "The changes to this document could not be saved. Nothing was written.",
    ...(outcome.documentId ? { documentId: outcome.documentId } : {}),
  };
}
