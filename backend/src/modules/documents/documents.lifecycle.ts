import { processDocumentTextInline } from "./documents.indexing";
import { safeError } from "../../lib/safeError";
import { logError } from "../../lib/log";
import {
  captureInlineDocumentCleanup,
  captureInlineVersionUpdateCleanup,
  completeInlineDocumentCleanup,
} from "./documents.cleanupJobs";
import { changesCounts, type PendingChangesAsRead } from "./documents.outsideFile";
import { type Db } from "../../lib/supabase";
import { resolveTrainingStage } from "../../lib/training";
import { AppError } from "../../lib/appError";
import { heldVersionIds, type ReleaseCandidate } from "../../lib/trainingRelease";

/**
 * Whose content a new version holds, which decides its pasante seal
 * (docs/training.md). Every insertion names one:
 * - `author`: content the actor wrote or produced (upload, edit, generated
 *   file). Sealed with the actor as author when the actor's effective stage
 *   in the document's organization and project is `pasante`. A version made
 *   from another one of the document names it in the row's `base_version_id`:
 *   when that one is held (sealed and not approved for its bytes) the new
 *   version keeps its seal instead, whoever makes it.
 * - `copy`: bytes copied from another version, identified by its id or, when
 *   only the object is known, its storage path. The copy keeps the source's
 *   seal and author, whoever copies it.
 * - `catalog`: material imported from the catalog, never a pasante's.
 */
export type VersionAuthorship =
  | { kind: "author"; userId: string }
  | { kind: "copy"; sourceVersionId: string }
  | { kind: "copy"; sourceStoragePath: string }
  | { kind: "catalog" };

/** What document_versions stores: both set, or both null. */
export type TrainingSeal = {
  training_author_user_id: string | null;
  training_stage: "pasante" | null;
};

const NO_SEAL: TrainingSeal = { training_author_user_id: null, training_stage: null };

export type NewDocumentVersion = {
  authorship: VersionAuthorship;
  id?: string;
  document_id: string;
  storage_path: string;
  pdf_storage_path?: string | null;
  source: string;
  version_number?: number | null;
  filename: string;
  file_type?: string | null;
  size_bytes?: number | null;
  page_count?: number | null;
  textless_page_count?: number | null;
  content_sha256?: string | null;
  /** The connected application this version's file or text arrived through. */
  via_client_id?: string | null;
  /** The label the version is created with (the caller holds it to `isVersionLabel`). */
  label?: string | null;
  /** A user edit: the version it was made on. The RPC refuses it if it is no longer current. */
  base_version_id?: string | null;
};

export type DocumentVersionRecord = Omit<NewDocumentVersion, "authorship"> &
  TrainingSeal & {
  id: string;
  version_number: number;
  created_at: string;
  deleted_at: string | null;
};

/**
 * The upload job an attempt writes for. With it the write is refused, and
 * nothing is written, unless the job is still running and held by that worker:
 * the proof and the write are one database transaction.
 */
export type HeldUploadJob = { jobId: string; workerId: string };

/** The database refused a write because its upload job is no longer held. */
export function isUploadJobNotHeld(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === "55000" && typeof message === "string" && message.includes("upload_job_not_held");
}

/**
 * Trusted persistence operation. The caller must authorize the destination
 * (and independently authorize any copy source). Upload workers use their
 * validated session destination; chat tools use their authorized document
 * store. Number allocation, insertion and activation share one transaction.
 * A stable id makes retries idempotent without overwriting newer work.
 * `overPendingChanges` (writeOverPendingChanges) makes the version current and
 * writes the pending changes with it; `changes` then says how many of each.
 */
export async function createDocumentVersion(
  db: Db,
  version: NewDocumentVersion,
  options: { activate?: boolean; job?: HeldUploadJob; overPendingChanges?: PendingChangesAsRead | null } = {},
) {
  let row: Record<string, unknown> & { document_id: string };
  try {
    row = await sealedVersionRow(db, version);
  } catch (error) {
    return { data: null, error: sealFailure(error), changes: undefined };
  }
  const { document_id, ...metadata } = row;
  const carried = options.overPendingChanges;
  const { data: answer, error } = carried
    ? await db.rpc("create_document_version_over_pending_changes", {
        p_document_id: document_id,
        p_version: metadata,
        p_changes: carried,
        ...(options.job ? { p_job_id: options.job.jobId, p_worker_id: options.job.workerId } : {}),
      })
    : options.job
      ? await db.rpc("create_document_version_for_upload_job", {
          p_job_id: options.job.jobId,
          p_worker_id: options.job.workerId,
          p_document_id: document_id,
          p_version: metadata,
          p_activate: options.activate !== false,
        })
      : await db.rpc("create_document_version", {
          p_document_id: document_id,
          p_version: metadata,
          p_activate: options.activate !== false,
        });
  const data = carried ? ((answer as { version?: unknown } | null)?.version ?? null) : answer;
  const written = data as DocumentVersionRecord | null;
  if (!error && written?.id) await processDocumentTextInline(db, [written.id]).catch((err) => logError("document-text", safeError(err)));
  return { data: written, error, ...(carried ? { changes: changesCounts(answer) } : {}) };
}

/** All versions and active pointers commit together, or none do. */
export async function createDocumentVersions(
  db: Db,
  versions: NewDocumentVersion[],
) {
  let rows: Record<string, unknown>[];
  try {
    rows = await Promise.all(versions.map((version) => sealedVersionRow(db, version)));
  } catch (error) {
    return { data: null, error: sealFailure(error) };
  }
  const { data, error } = await db.rpc("create_document_versions", {
    p_versions: rows,
  });
  if (!error && data?.length) await processDocumentTextInline(db, data.map((row: DocumentVersionRecord) => row.id)).catch((err) => logError("document-text", safeError(err)));
  return { data: data as DocumentVersionRecord[] | null, error };
}

/** One document of a batch of edits: the version it was built from and what to write. */
export type DocumentEditBatchItem = {
  baseVersionId: string;
  /** The object the changes were built from: a version can be rewritten under the same id. */
  baseStoragePath: string;
  version: NewDocumentVersion & { id: string };
  /** The change rows, without the document and version the database fills in. */
  edits: Record<string, unknown>[];
};

/**
 * Version rows, change rows and activations of several documents in one
 * transaction: all of them or none. The caller authorizes every destination.
 * A seal that cannot be read throws before anything is sent; `error` is the
 * database's answer (its `details` names the refused document) or the
 * transport's, which proves nothing about what was written.
 */
export async function commitDocumentEditBatch(db: Db, batchId: string, items: DocumentEditBatchItem[]) {
  const rows = await Promise.all(items.map(async (item) => {
    const { document_id, ...version } = await sealedVersionRow(db, item.version);
    return {
      document_id,
      base_version_id: item.baseVersionId,
      base_storage_path: item.baseStoragePath,
      version,
      edits: item.edits,
    };
  }));
  try {
    const { data, error } = await db.rpc("commit_document_edit_batch", { p_batch_id: batchId, p_items: rows });
    if (!error && !data) return { data: null, error: new Error("The batch returned no result") as unknown };
    if (!error) await processDocumentTextInline(db, items.map((item) => item.version.id)).catch((err) => logError("document-text", safeError(err)));
    return { data: data as { document_id: string; version_id: string; version_number: number }[] | null, error: error as unknown };
  } catch (error) {
    return { data: null, error: error as unknown };
  }
}

/** One document of a batch withdrawal: the version its result was built from and what to write. */
export type DocumentBatchWithdrawalItem = {
  baseVersionId: string;
  /** The object the result was built from: a version can be rewritten under the same id. */
  baseStoragePath: string;
  version: NewDocumentVersion & { id: string };
  /** The batch's changes it takes back, and the connection's own that leave the file with them. */
  editIds: string[];
  closedEditIds: string[];
};

/**
 * Takes back a batch of edits: every document's new version, its changes closed
 * as the connection's withdrawal and the activation, in one transaction. As
 * commitDocumentEditBatch: the caller authorizes, and `error` is the database's
 * answer (its `details` names the refused document) or the transport's.
 */
export async function commitDocumentBatchWithdrawal(
  db: Db,
  batch: { batchId: string; originGrantId: string; userId: string },
  items: DocumentBatchWithdrawalItem[],
) {
  const rows = await Promise.all(items.map(async (item) => {
    const { document_id, ...version } = await sealedVersionRow(db, item.version);
    return {
      document_id,
      base_version_id: item.baseVersionId,
      base_storage_path: item.baseStoragePath,
      version,
      edit_ids: item.editIds,
      closed_edit_ids: item.closedEditIds,
    };
  }));
  try {
    const { data, error } = await db.rpc("withdraw_document_edit_batch", {
      p_batch_id: batch.batchId,
      p_grant_id: batch.originGrantId,
      p_user_id: batch.userId,
      p_items: rows,
    });
    if (!error && !data) return { data: null, error: new Error("The batch returned no result") as unknown };
    if (!error) await processDocumentTextInline(db, items.map((item) => item.version.id)).catch((err) => logError("document-text", safeError(err)));
    return { data: data as { document_id: string; version_id: string; version_number: number }[] | null, error: error as unknown };
  } catch (error) {
    return { data: null, error: error as unknown };
  }
}

/**
 * Call after dependent edit rows are persisted. Reject stale/deleted targets.
 * `baseVersionId` is the document's current version as the caller read it
 * (null: the document has no current version yet). When another version is
 * current, nothing changes and `error` is the version-conflict refusal
 * (`isVersionConflict`).
 */
export async function activateDocumentVersion(
  db: Db,
  documentId: string,
  versionId: string,
  baseVersionId: string | null,
) {
  const { data, error } = await db.rpc("activate_document_version", {
    p_document_id: documentId,
    p_version_id: versionId,
    p_base_version_id: baseVersionId,
  });
  return { activated: data === true, error };
}

/**
 * Remove a version that never became current, with the edit rows that point at
 * it (they go with the row); the object it stored is released by the cleanup
 * the removal records. The database decides under the document lock: it never
 * removes the document's current version (a person deleting the current one
 * promotes the newest live version, which can be this one). BEST EFFORT and
 * never throws: the outcome is already decided, and a failure here costs only
 * the leftover version, which no one has read.
 */
export async function discardUnactivatedDocumentVersion(
  db: Db,
  documentId: string,
  versionId: string,
): Promise<void> {
  try {
    // Only with the job queue disabled: names the object's keys before the row
    // goes, as deleteVersion does. A read; it removes nothing.
    const keys = await captureInlineDocumentCleanup(db, { versionIds: [versionId] });
    const { data, error } = await db.rpc("discard_unactivated_document_version", {
      p_document_id: documentId,
      p_version_id: versionId,
    });
    if (error) {
      logError("documents/discard-version", safeError(error));
      return;
    }
    if (data === true) await completeInlineDocumentCleanup(db, keys);
  } catch (err) {
    logError("documents/discard-version", safeError(err));
  }
}

export type DocumentVersionPatch = Partial<
  Omit<NewDocumentVersion, "id" | "document_id" | "source" | "version_number">
> & {
  content_sha256?: string | null;
  created_at?: string;
};

/**
 * Only live versions within the authorized document can be replaced.
 * `actorUserId` is who changes the bytes: a pasante seals the version as its
 * author. The stored file and content hash of an already sealed version are
 * never changed: the update itself is conditioned on the version being
 * unsealed, and the refusal is answered as `{ data: null, error: null,
 * sealed: true }`, so the caller writes a new version instead
 * (docs/training.md). A patch that touches neither (metadata) is unaffected.
 */
export async function updateDocumentVersion(
  db: Db,
  documentId: string,
  versionId: string,
  patch: DocumentVersionPatch,
  options: {
    actorUserId: string;
    expectedStoragePath?: string;
    expectedContentSha256?: string | null;
    /** The write is made in the same transaction that proves this job is held. */
    job?: HeldUploadJob;
    /** The pending changes written with a new file of the current version (writeOverPendingChanges); needs `job`. */
    overPendingChanges?: PendingChangesAsRead | null;
  },
) {
  const carried = options.overPendingChanges;
  // The rows cannot go in a second write, and only the job's replacement is a database function.
  if (carried && !options.job)
    return { data: null, error: new AppError("db.query_failed", "Pending changes are written with an upload job's replacement only") };
  let seal: TrainingSeal;
  try {
    seal = await authorSeal(db, documentId, options.actorUserId);
  } catch (error) {
    return { data: null, error: sealFailure(error) };
  }
  const keys = await captureInlineVersionUpdateCleanup(
    db,
    documentId,
    versionId,
    patch,
  );
  const changesContent = "storage_path" in patch || "content_sha256" in patch;
  const values = seal.training_stage ? { ...patch, ...seal } : patch;
  let result;
  let changes: ReturnType<typeof changesCounts> | undefined;
  if (options.job) {
    const expected: Record<string, unknown> = {};
    if (options.expectedStoragePath !== undefined) expected.storage_path = options.expectedStoragePath;
    if (options.expectedContentSha256 !== undefined) expected.content_sha256 = options.expectedContentSha256;
    const replacement = {
      p_job_id: options.job.jobId,
      p_worker_id: options.job.workerId,
      p_document_id: documentId,
      p_version_id: versionId,
      p_patch: values,
      p_expect: expected,
    };
    const { data: answer, error } = carried
      ? await db.rpc("replace_document_version_over_pending_changes", { ...replacement, p_changes: carried })
      : await db.rpc("replace_document_version_for_upload_job", replacement);
    const data = carried ? (answer as { version?: unknown } | null)?.version : answer;
    if (carried) changes = changesCounts(answer);
    result = { data: (data ?? null) as Record<string, unknown> | null, error };
  } else {
    let query = db
      .from("document_versions")
      .update(values)
      .eq("id", versionId)
      .eq("document_id", documentId)
      .is("deleted_at", null);
    if (changesContent) query = query.is("training_stage", null);
    if (options.expectedStoragePath !== undefined)
      query = query.eq("storage_path", options.expectedStoragePath);
    if (options.expectedContentSha256 !== undefined)
      query = options.expectedContentSha256 === null
        ? query.is("content_sha256", null)
        : query.eq("content_sha256", options.expectedContentSha256);
    result = await query
      .select(
        "id, version_number, source, created_at, filename, file_type, size_bytes, page_count, textless_page_count",
      )
      .maybeSingle();
  }
  if (!result.error && !result.data && changesContent) {
    // No row matched. Tell a sealed version apart from a lost comparison: it is
    // sealed only if every expectation the caller gave still holds.
    const { data: row, error: readError } = await db
      .from("document_versions")
      .select("training_stage, storage_path, content_sha256")
      .eq("id", versionId)
      .eq("document_id", documentId)
      .maybeSingle();
    if (readError) return { data: null, error: readError };
    const current = row as { training_stage: string | null; storage_path: string | null; content_sha256: string | null } | null;
    if (
      current?.training_stage &&
      (options.expectedStoragePath === undefined || current.storage_path === options.expectedStoragePath) &&
      (options.expectedContentSha256 === undefined || (current.content_sha256 ?? null) === options.expectedContentSha256)
    )
      return { data: null, error: null, sealed: true as const };
  }
  if (!result.error && result.data)
    await completeInlineDocumentCleanup(db, keys);
  if (!result.error && result.data && ("storage_path" in patch || "content_sha256" in patch || "file_type" in patch)) await processDocumentTextInline(db, [versionId]).catch((err) => logError("document-text", safeError(err)));
  return changes ? { ...result, changes } : result;
}

/** The RPC row for a new version: its metadata, who wrote it and the seal it carries. */
async function sealedVersionRow(
  db: Db,
  version: NewDocumentVersion,
): Promise<Record<string, unknown> & { document_id: string }> {
  const { authorship, ...metadata } = version;
  const seal = await resolveSeal(db, version.document_id, authorship, version.base_version_id);
  const row =
    authorship.kind === "author" ? { ...metadata, created_by: authorship.userId } : metadata;
  return seal.training_stage ? { ...row, ...seal } : row;
}

/**
 * The seal a new version gets. A read failure throws: writing the version
 * without its seal would release a pasante's work unapproved.
 */
async function resolveSeal(
  db: Db,
  documentId: string,
  authorship: VersionAuthorship,
  baseVersionId?: string | null,
): Promise<TrainingSeal> {
  if (authorship.kind === "catalog") return NO_SEAL;
  if (authorship.kind === "author") {
    if (!baseVersionId) return authorSeal(db, documentId, authorship.userId);
    // Made from a version: when that one is held (sealed and not approved for
    // its bytes: the rule every blocked output uses) so is this one, whoever
    // makes it. A base that cannot be read or found never reads as "not held".
    const { data, error } = await db
      .from("document_versions")
      .select("id, training_author_user_id, training_stage, content_sha256")
      .eq("id", baseVersionId);
    if (error) throw error;
    const base = ((data ?? []) as (TrainingSeal & ReleaseCandidate)[])[0];
    if (!base)
      throw new AppError("training.copy_source_missing", "The version this one is made from was not found");
    const held = await heldVersionIds(db, [base]);
    if (!held.ok)
      throw "error" in held ? held.error : new AppError("db.query_failed", "The approvals could not be read");
    if (!held.data.has(base.id)) return authorSeal(db, documentId, authorship.userId);
    return heldCopySeal(db, documentId, base);
  }
  let query = db
    .from("document_versions")
    .select("training_author_user_id, training_stage");
  query =
    "sourceVersionId" in authorship
      ? query.eq("id", authorship.sourceVersionId)
      : query.eq("storage_path", authorship.sourceStoragePath);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as TrainingSeal[];
  // A source that vanished cannot vouch for being unsealed: refuse the copy.
  if (rows.length === 0)
    throw new AppError("training.copy_source_missing", "The copied version's source was not found");
  // Several rows can share an object; any seal among them is kept.
  const sealed = rows.find(
    (row) => row.training_stage === "pasante" && row.training_author_user_id,
  );
  if (!sealed) return NO_SEAL;
  return heldCopySeal(db, documentId, sealed);
}

/** The held source's seal for a new version in `documentId`. */
async function heldCopySeal(db: Db, documentId: string, sealed: TrainingSeal): Promise<TrainingSeal> {
  // Approval is decided inside an organization (documents.trainingApproval):
  // a sealed copy outside one could never be released, so it is not made.
  const { data: target, error: targetError } = await db
    .from("documents")
    .select("org_id")
    .eq("id", documentId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!(target as { org_id: string | null } | null)?.org_id)
    throw new AppError(
      "training.copy_without_org",
      "A pasante's version cannot be copied outside an organization",
    );
  return { training_author_user_id: sealed.training_author_user_id, training_stage: "pasante" };
}

/** Sealed with `userId` as author when they are a pasante where the document lives. */
export async function authorSeal(
  db: Db,
  documentId: string,
  userId: string,
): Promise<TrainingSeal> {
  const { data, error } = await db
    .from("documents")
    .select("org_id, project_id")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  const doc = data as { org_id: string | null; project_id: string | null } | null;
  if (!doc?.org_id) return NO_SEAL;
  const stage = await resolveTrainingStage(db, userId, {
    orgId: doc.org_id,
    projectId: doc.project_id,
  });
  return stage === "pasante"
    ? { training_author_user_id: userId, training_stage: "pasante" }
    : NO_SEAL;
}

function sealFailure(cause: unknown): Error {
  return cause instanceof Error
    ? cause
    : new AppError("db.query_failed", "Failed to read the training seal", { cause });
}
