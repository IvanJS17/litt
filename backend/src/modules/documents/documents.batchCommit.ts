// What writing several documents in one transaction needs around it: the files
// are stored first (each counted in its space's running total), one
// database call writes every row, and the answer says whether the stored files
// are kept. Used by the batch of edits and by its withdrawal.

import { logError } from "../../lib/log";
import { reportError } from "../../lib/observability/report";
import { safeError } from "../../lib/safeError";
import { deleteFileBestEffort } from "../../lib/storage";
import { resolveUploadSpace } from "../../lib/storageQuota";
import type { Db } from "../../lib/supabase";
import { processDocumentTextInline } from "./documents.indexing";

/** Removes stored files no version row can reference. */
export async function discardUploads(paths: readonly string[], stage: string): Promise<void> {
  for (const path of paths) await deleteFileBestEffort(path, stage);
}

/**
 * A storage limit is a space's, so what a batch already stored in it counts
 * too. For each new file: its destination and that running total, which the
 * writer then asks `requireStorageRoom` for.
 */
export function batchSpaceTotals(db: Db, userId: string) {
  const bytesOfSpace = new Map<string, number>();
  return async (documentId: string, byteLength: number) => {
    const destination = { purpose: "document_version_create" as const, destination: { document_id: documentId }, userId };
    const space = await resolveUploadSpace(db, destination);
    if (!space.ok) throw new Error(space.detail);
    const spaceKey = `${space.space.orgId ?? ""}:${space.space.userId ?? ""}`;
    const total = (bytesOfSpace.get(spaceKey) ?? 0) + byteLength;
    bytesOfSpace.set(spaceKey, total);
    return { destination, total };
  };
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

export type BatchCommitOutcome =
  /** Written: the number of each new version, by its id. */
  | { ok: true; numbers: Map<string, number> }
  /** Proven not written, and the stored files removed. `documentId` is the one the database names. */
  | { ok: false; unconfirmed: false; message?: string; documentId?: string }
  /** It may have committed and the versions could not be read back: the files are kept. */
  | { ok: false; unconfirmed: true };

/**
 * Runs the one database call of a batch whose files are already stored, and
 * settles them by its answer. The new versions' ids are chosen by the caller,
 * so an ambiguous answer is settled by reading them back: they are written
 * together or not at all.
 */
export async function settleBatchCommit(
  db: Db,
  args: {
    commit: () => Promise<{ data: { version_id: string; version_number: number }[] | null; error: unknown }>;
    uploaded: readonly string[];
    versionIds: string[];
    /** Refusals that are an answer for the caller, not a failure to report. */
    expected: readonly string[];
    operation: string;
    discardStage: string;
  },
): Promise<BatchCommitOutcome> {
  let committed: Awaited<ReturnType<typeof args.commit>>;
  try {
    committed = await args.commit();
  } catch (error) {
    // Thrown before anything was sent (a seal that could not be read).
    await discardUploads(args.uploaded, args.discardStage);
    throw error;
  }
  if (!committed.error && committed.data)
    return { ok: true, numbers: new Map(committed.data.map((row) => [row.version_id, row.version_number])) };

  const { details, message } = (committed.error ?? {}) as { details?: unknown; message?: unknown };
  const nothingWritten = provesNothingWritten(committed.error);
  const expected = nothingWritten && typeof message === "string" && args.expected.includes(message);
  if (!expected) reportError(committed.error, { tags: { component: "documents", operation: args.operation } });
  if (nothingWritten) {
    await discardUploads(args.uploaded, args.discardStage);
    return {
      ok: false,
      unconfirmed: false,
      ...(typeof message === "string" ? { message } : {}),
      ...(typeof details === "string" ? { documentId: details } : {}),
    };
  }
  const { data, error } = await db.from("document_versions").select("id, version_number").in("id", args.versionIds);
  const found = (data ?? []) as { id: string; version_number: number }[];
  if (!error && found.length === args.versionIds.length) {
    await processDocumentTextInline(db, args.versionIds).catch((err) => logError("document-text", safeError(err)));
    return { ok: true, numbers: new Map(found.map((row) => [row.id, row.version_number])) };
  }
  return { ok: false, unconfirmed: true };
}
