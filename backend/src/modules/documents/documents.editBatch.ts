// Tracked-change edits to several .docx documents as one delivery: previewed
// without writing, then applied all or none. Each document is built and written
// by the same code as a single edit (documents.trackedEdits); what differs is
// that the files are stored first and every row is written and activated in one
// database transaction.

import crypto from "node:crypto";
import type { EditInput, ParagraphEditInput, RowEditInput } from "../../lib/docxEditClient";
import { loadActiveVersion } from "../../lib/documentVersions";
import { reportError } from "../../lib/observability/report";
import { logError } from "../../lib/log";
import { safeError } from "../../lib/safeError";
import { deleteFileBestEffort, uploadFile } from "../../lib/storage";
import {
  requireStorageRoom,
  resolveUploadSpace,
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../lib/storageQuota";
import type { Db } from "../../lib/supabase";
import { processDocumentTextInline } from "./documents.indexing";
import { commitDocumentEditBatch, type DocumentEditBatchItem } from "./documents.lifecycle";
import {
  buildTrackedEdits,
  changeColumns,
  changesOf,
  editedVersion,
  editedVersionPath,
  failedEdits,
  inheritedFilename,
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

/** Removes stored files no version row can reference. */
async function discardUploads(paths: readonly string[]): Promise<void> {
  for (const path of paths) await deleteFileBestEffort(path, "assistant-edit-conflict");
}

/**
 * Whether the database's answer proves its transaction wrote nothing: a data,
 * constraint, rollback, access or raised-exception SQLSTATE. Anything else (a
 * connection cut after sending) may follow a commit.
 */
const provesNothingWritten = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^(22|23|40|42|P0)/.test(code);
};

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
  const bytesOfSpace = new Map<string, number>();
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
      // The limit is a space's: what this batch already stored in it counts too.
      const destination = { purpose: "document_version_create" as const, destination: { document_id: documentId }, userId };
      const space = await resolveUploadSpace(db, destination);
      if (!space.ok) throw new Error(space.detail);
      const spaceKey = `${space.space.orgId ?? ""}:${space.space.userId ?? ""}`;
      const total = (bytesOfSpace.get(spaceKey) ?? 0) + bytes.byteLength;
      bytesOfSpace.set(spaceKey, total);
      try {
        await requireStorageRoom(db, destination, total);
      } catch (error) {
        if (!(error instanceof StorageQuotaExceededError)) throw error;
        refusal = { ok: false, code: STORAGE_QUOTA_EXCEEDED_CODE, error: STORAGE_QUOTA_EXCEEDED_DETAIL, documentId };
        break;
      }
      const storagePath = editedVersionPath(userId, documentId);
      const filename = await inheritedFilename(db, documentId);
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
      await discardUploads(uploaded);
      return refusal;
    }
  } catch (error) {
    await discardUploads(uploaded);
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

  let committed: Awaited<ReturnType<typeof commitDocumentEditBatch>>;
  try {
    committed = await commitDocumentEditBatch(db, batchId, prepared);
  } catch (error) {
    // Thrown before anything was sent (a seal that could not be read).
    await discardUploads(uploaded);
    throw error;
  }
  if (!committed.error && committed.data)
    return answer(new Map(committed.data.map((row) => [row.version_id, row.version_number])));

  const { details, message } = (committed.error ?? {}) as { details?: unknown; message?: unknown };
  const nothingWritten = provesNothingWritten(committed.error);
  // A document that moved on while the batch was written is an answer for the caller, not a failure to report.
  const stale = nothingWritten && message === "document_version_conflict";
  if (!stale) reportError(committed.error, { tags: { component: "documents", operation: "documents.edit_batch" } });
  if (nothingWritten) {
    await discardUploads(uploaded);
    return {
      ok: false,
      code: stale ? "batch_stale" : "batch_not_written",
      error: stale ? BATCH_STALE : "The changes to this document could not be saved. Nothing was written.",
      ...(typeof details === "string" ? { documentId: details } : {}),
    };
  }
  // It may have committed: the files are kept and the versions, whose ids were
  // chosen here, are read back. They are written together or not at all.
  const ids = prepared.map((item) => item.version.id);
  const { data, error } = await db.from("document_versions").select("id, version_number").in("id", ids);
  const found = (data ?? []) as { id: string; version_number: number }[];
  if (!error && found.length === ids.length) {
    await processDocumentTextInline(db, ids).catch((err) => logError("document-text", safeError(err)));
    return answer(new Map(found.map((row) => [row.id, row.version_number])));
  }
  return {
    ok: false,
    code: "batch_unconfirmed",
    error: "LiTT could not confirm whether the changes were saved.",
  };
}
