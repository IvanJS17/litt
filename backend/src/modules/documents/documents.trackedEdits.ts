// Tracked-change edits to a stored .docx: the edits become a new, active
// document version with one document_edits row per change, which the user
// later accepts or rejects. The assistant's edit_document tool and playbook
// reviews both write through here, so version creation stays in this module.

import crypto from "node:crypto";
import type { EditAnnotation } from "@mike/contracts";
import { can, ensureDocAccess } from "../../lib/access";
import { applyTrackedEdits, type CommentEditInput, type EditInput, type FormatEditInput, type ParagraphEditInput, type RowEditInput } from "../../lib/docxEditClient";
import { contentSha256, loadActiveVersion } from "../../lib/documentVersions";
import { buildDownloadUrl } from "../../lib/downloadTokens";
import { isVersionHeld } from "../../lib/trainingRelease";
import {
  requireStorageRoom,
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../lib/storageQuota";
import { deleteFileBestEffort, downloadFile, uploadFile } from "../../lib/storage";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { stripInvalidXmlChars } from "../../lib/xmlText";
import { readAnnexLocale } from "../../lib/methodology/locale";
import { profileAttributionName } from "../../lib/userLookup";
import { ExtractionBusyError, ExtractionLimitError } from "../../lib/extraction/isolated";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { isVersionConflict } from "./documents.markdown";
import {
  activateDocumentVersion,
  createDocumentVersion,
  discardUnactivatedDocumentVersion,
  updateDocumentVersion,
  type NewDocumentVersion,
  type VersionAuthorship,
} from "./documents.lifecycle";

/**
 * Resolve the current .docx bytes for a document, preferring the active
 * tracked-changes version if one exists, else the original upload.
 */
export async function loadCurrentVersionBytes(
  documentId: string,
  db: Db,
  versionId?: string | null,
): Promise<{ bytes: Buffer; storage_path: string } | null> {
  const active = await loadActiveVersion(documentId, db, versionId);
  if (!active) return null;
  const raw = await downloadFile(active.storage_path);
  if (!raw) return null;
  return { bytes: Buffer.from(raw), storage_path: active.storage_path };
}

/** The longest reason kept with a change (document_edits.reason), in Unicode characters. */
export const MAX_EDIT_REASON_CHARS = 2000;

/** A reason as the column holds it: text PostgreSQL accepts, bounded; null when there is none. */
const storedReason = (reason: string | undefined): string | null => {
  const clean = stripInvalidXmlChars(String(reason ?? "")).trim();
  return clean ? Array.from(clean.slice(0, MAX_EDIT_REASON_CHARS * 2)).slice(0, MAX_EDIT_REASON_CHARS).join("") : null;
};

/** One change as it would be proposed, named by the list and position of the item that asks for it. */
export type ProposedChange = { list: EditList; index: number; deleted_text: string; inserted_text: string };

/** What one text edit would do: nothing has been written. */
export type SimulatedEdit = {
  index: number;
  /** Whether every change it asks for can be made. */
  located: boolean;
  matches: number;
  reasons: string[];
  changes: { deleted_text: string; inserted_text: string }[];
};

/** The list of the call an edit came in: what a refusal names it with. */
export type EditList = "edits" | "format_edits" | "paragraph_edits" | "row_edits" | "comment_edits";
export type RefusedEdit = { list: EditList; index: number; reason: string };

type EditRefusal = {
  ok: false;
  error: string;
  code?: string;
  /** With `allOrNothing`: every edit that could not be applied. */
  failed?: RefusedEdit[];
};

type EditParams = {
  documentId: string;
  userId: string;
  /**
   * The caller's authenticated email, needed to resolve direct (email-keyed)
   * grants in the write check below. Without it only creator and
   * organization access count, which fails closed.
   */
  userEmail?: string | null;
  edits: EditInput[];
  /** Tracked format changes (font, size, bold, italic, «format like»), validated by the caller. */
  formats?: FormatEditInput[];
  /** Tracked whole-paragraph inserts and deletes (numbering kept), validated by the caller. */
  paragraphs?: ParagraphEditInput[];
  /** Tracked table-row inserts and deletes, validated by the caller. */
  rows?: RowEditInput[];
  /** Operations on the file's native Word comments (add, reply, resolve), validated by the caller. */
  comments?: CommentEditInput[];
  db: Db;
  /** A long-running review must not apply suggestions to a newer document. */
  expectedVersion?: { id: string; storagePath: string };
  /**
   * The version the caller read (a connected application names it): when the
   * document's current version is another one, nothing is written.
   */
  expectedVersionId?: string;
  /**
   * If provided, append these edits to the existing turn-scoped version
   * (overwrites the file at storagePath and reuses the document_versions
   * row) instead of creating a new version. Used to collapse multiple
   * edit_document tool calls within a single assistant turn into one
   * version.
   */
  reuseVersion?: {
    versionId: string;
    versionNumber: number;
    storagePath: string;
    /** The version that was current before the turn's first edit: what «volver a la versión anterior» restores. */
    previousVersionId?: string;
  };
  /**
   * The assistant turn's signal. Checked once the edit is computed and before
   * anything is written: a turn stopped while the source was downloading
   * publishes no new version.
   */
  signal?: AbortSignal;
  /** Write nothing unless every edit, of every kind, can be applied. */
  allOrNothing?: boolean;
  /** Write nothing: answer what each text edit would do, and which of the rest cannot be applied. */
  simulate?: boolean;
  /**
   * The connected application's grant proposing these changes: that connection
   * may withdraw them while nobody has decided them. No other writer sets it.
   */
  originGrantId?: string;
};

type AppliedEdits = {
      ok: true;
      version_id: string;
      version_number: number;
      storage_path: string;
      download_url: string;
      /** A pasante's unapproved version (docs/training.md): no download link. */
      training_held: boolean;
      annotations: EditAnnotation[];
      errors: { index: number; reason: string }[];
      /** Format changes written, tracked in the file (the person accepts or rejects them in the editor). */
      formats: { index: number; paragraph: string; changes: string[] }[];
      format_errors: { index: number; reason: string }[];
      /** Paragraphs inserted or deleted, tracked in the file; each one is also an annotation. */
      paragraph_errors: { index: number; reason: string }[];
      /** Table rows inserted or deleted are annotations too. */
      row_errors: { index: number; reason: string }[];
      /** Comments written (native Word comments: no accept/reject), and the ones refused with their reason. */
      comments: { index: number; op?: "add" | "reply" | "resolve"; anchor: string; comment_id?: string; text: string; author: string }[];
      comment_errors: { index: number; reason: string }[];
      /** The version that was current before this turn's first edit (undo target). */
      previous_version_id: string;
};

type Simulation = {
  ok: true;
  simulated: SimulatedEdit[];
  /** The paragraphs and table rows that would go or be added; `index` is the position in the list given. */
  paragraph_changes: ProposedChange[];
  row_changes: ProposedChange[];
  paragraph_errors: { index: number; reason: string }[];
  row_errors: { index: number; reason: string }[];
  comment_errors: { index: number; reason: string }[];
};

type EditedFile = Awaited<ReturnType<typeof applyTrackedEdits>>;

/** The edits applied to the current version's bytes: nothing has been stored or written. */
export type TrackedEditsBuild = {
  ok: true;
  activeVersion: NonNullable<Awaited<ReturnType<typeof loadActiveVersion>>>;
  applied: {
    bytes: Buffer;
    textChanges: EditedFile["changes"];
    errors: EditedFile["errors"];
    matches: EditedFile["matches"];
    formats: EditedFile["formats"];
    formatErrors: EditedFile["formatErrors"];
    paragraphs: EditedFile["paragraphs"];
    paragraphErrors: EditedFile["paragraphErrors"];
    rows: EditedFile["rows"];
    rowErrors: EditedFile["rowErrors"];
    comments: EditedFile["comments"];
    commentErrors: EditedFile["commentErrors"];
  };
};

/**
 * The part of an edit that writes nothing: access and permission to edit the
 * document, its current version, and the edited file with its changes and
 * refusals. Every writer of tracked changes in this module builds through it.
 */
export async function buildTrackedEdits(
  params: Pick<EditParams, "documentId" | "userId" | "userEmail" | "edits" | "formats" | "paragraphs" | "rows" | "comments" | "db" | "expectedVersion" | "expectedVersionId">,
): Promise<TrackedEditsBuild | EditRefusal> {
  const { documentId, userId, userEmail, edits, db } = params;

  const { data: doc } = await db
    .from("documents")
    .select("id, user_id, project_id, org_id, skill_id, trashed_at")
    .eq("id", documentId)
    .single();
  if (!doc) return { ok: false, error: "Document not found." };

  // The write is authorized against THIS document, not the turn. Whether a
  // turn may write at all (`allowDocumentMutation`) is decided from the
  // chat's container, but the chat's attachments can come from anywhere the
  // caller can read — a standalone chat, or a project chat that attached a
  // document from another project. Reading is not editing: a Viewer on the
  // document's project must not get a new active version through the
  // assistant when the version routes would refuse them.
  const access = await ensureDocAccess(
    doc as {
      user_id: string | null;
      project_id: string | null;
      org_id?: string | null;
      skill_id?: string | null;
      trashed_at: string | null;
    },
    userId,
    userEmail,
    db,
  );
  if (!access.ok) return { ok: false, code: "not_found", error: "Document not found." };
  if (!can(access.projectRole, "content.edit"))
    return {
      ok: false,
      code: "forbidden",
      error:
        "You do not have permission to edit this document. Use replicate_document to make an editable copy instead.",
    };

  const activeVersion = await loadActiveVersion(documentId, db);
  if (params.expectedVersion && (
    activeVersion?.id !== params.expectedVersion.id ||
    activeVersion.storage_path !== params.expectedVersion.storagePath
  )) {
    return { ok: false, error: "This document changed. Run the review again before applying its suggestions." };
  }
  if (params.expectedVersionId && activeVersion?.id !== params.expectedVersionId) {
    return { ok: false, code: "document_version_conflict", error: "This document changed after it was read. Read the latest version and try again." };
  }
  if (!activeVersion) return { ok: false, error: "Could not load document bytes." };

  const { data: authorProfile } = await db
    .from("user_profiles")
    .select("display_name, email")
    .eq("user_id", userId)
    .maybeSingle();
  const author = profileAttributionName(authorProfile, "LiTT");
  // The mark of who a comment is for is written in the person's language, as the clean copy's name is.
  const commentLocale = params.comments?.some((c) => c.op !== "resolve" && c.audience)
    ? await readAnnexLocale(db, userId)
    : undefined;

  let applied: Awaited<ReturnType<typeof applyTrackedEdits>> | null;
  try {
    applied = await withLargeFileTurn(activeVersion.size_bytes, async () => {
      const raw = await downloadFile(activeVersion.storage_path).catch((error: unknown) => {
        reportError(error, { tags: { component: "documents", operation: "documents.edit" } });
        return null;
      });
      // The file is opened in the isolated parser process, never here.
      return raw && applyTrackedEdits(Buffer.from(raw), edits, { author, formats: params.formats, paragraphs: params.paragraphs, rows: params.rows, comments: params.comments, commentLocale });
    });
  } catch (error) {
    if (error instanceof ExtractionLimitError) return { ok: false, error: "The document is too large to edit here." };
    if (error instanceof ExtractionBusyError)
      return { ok: false, code: "edit_unavailable", error: "Editing is busy. Try again in a moment." };
    reportError(error, { tags: { component: "documents", operation: "documents.edit" } });
    return { ok: false, error: "The document could not be edited." };
  }
  if (!applied) return { ok: false, error: "Could not load document bytes." };
  const { bytes, changes: textChanges, errors, matches = [], formats, formatErrors, paragraphs = [], paragraphErrors = [], rows = [], rowErrors = [], comments = [], commentErrors = [] } = applied;
  return {
    ok: true,
    activeVersion,
    applied: { bytes, textChanges, errors, matches, formats, formatErrors, paragraphs, paragraphErrors, rows, rowErrors, comments, commentErrors },
  };
}

/** Every item of the call the engine could not apply, with its list and position. */
export function failedEdits(applied: TrackedEditsBuild["applied"]): RefusedEdit[] {
  const named = (list: EditList, refused: readonly { index: number; reason: string }[]): RefusedEdit[] =>
    refused.map(({ index, reason }) => ({ list, index, reason }));
  return [
    ...named("edits", applied.errors),
    ...named("format_edits", applied.formatErrors),
    ...named("paragraph_edits", applied.paragraphErrors),
    ...named("row_edits", applied.rowErrors),
    ...named("comment_edits", applied.commentErrors),
  ];
}

/** The changes that get a row: a paragraph or table-row insert or delete is one pending change like a substitution, and its id is the one of its mark. */
export function changesOf(applied: TrackedEditsBuild["applied"]) {
  return [...applied.textChanges, ...applied.paragraphs, ...applied.rows];
}

/** What a person is shown before the changes are written: substitutions, then paragraphs, then table rows. */
export function proposedChanges(applied: TrackedEditsBuild["applied"]): ProposedChange[] {
  const view = (list: EditList, index: number, c: { deletedText: string; insertedText: string }) =>
    ({ list, index, deleted_text: c.deletedText, inserted_text: c.insertedText });
  return [
    ...applied.textChanges.map((c) => view("edits", c.editIndex ?? 0, c)),
    ...applied.paragraphs.map((c) => view("paragraph_edits", c.index, c)),
    ...applied.rows.map((c) => view("row_edits", c.index, c)),
  ];
}

/** What a change row holds of the change itself. */
export function changeColumns(c: ReturnType<typeof changesOf>[number], originGrantId?: string) {
  return {
    change_id: c.id,
    del_w_id: c.delId ?? null,
    ins_w_id: c.insId ?? null,
    deleted_text: c.deletedText,
    inserted_text: c.insertedText,
    context_before: c.contextBefore ?? "",
    context_after: c.contextAfter ?? "",
    reason: storedReason(c.reason),
    ...(originGrantId ? { origin_grant_id: originGrantId } : {}),
  };
}

export const editedVersionPath = (userId: string, documentId: string): string =>
  `documents/${userId}/${documentId}/edits/${crypto.randomUUID().replace(/-/g, "")}.docx`;

/**
 * Inherit the filename from the most recent prior version so user-applied
 * renames carry forward through further edits. Malformed legacy rows without a
 * filename get a neutral placeholder, not the parent document filename. The
 * version number is not written into the stored name: the UI shows it as a tag
 * and the file name convention adds it when the file leaves.
 */
export async function inheritedFilename(db: Db, documentId: string): Promise<string> {
  const { data: prevRow, error } = await db
    .from("document_versions")
    .select("filename, created_at")
    .eq("document_id", documentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // A name that could not be read must not rename the document.
  if (error) throw error;
  return (prevRow?.filename as string | null)?.trim() || "Untitled document";
}

/** The version row an edit writes: who wrote it, what it was made on and what it stores. */
export function editedVersion(args: {
  authorship: VersionAuthorship;
  baseVersionId?: string;
  documentId: string;
  storagePath: string;
  filename: string;
  bytes: Buffer;
}): NewDocumentVersion {
  return {
    authorship: args.authorship,
    ...(args.baseVersionId ? { base_version_id: args.baseVersionId } : {}),
    document_id: args.documentId,
    storage_path: args.storagePath,
    source: "assistant_edit",
    filename: args.filename,
    file_type: "docx",
    size_bytes: args.bytes.byteLength,
    page_count: null,
    content_sha256: contentSha256(args.bytes),
  };
}

export function applyTrackedEditsToDocument(
  params: EditParams & { simulate: true },
): Promise<Simulation | EditRefusal>;
export function applyTrackedEditsToDocument(params: EditParams): Promise<AppliedEdits | EditRefusal>;
export async function applyTrackedEditsToDocument(
  params: EditParams,
): Promise<AppliedEdits | Simulation | EditRefusal> {
  const { documentId, userId, edits, db, reuseVersion } = params;

  const built = await buildTrackedEdits(params);
  if (!built.ok) return built;
  const { activeVersion, applied } = built;
  const { bytes: editedBytes, errors, matches, formats, formatErrors, paragraphErrors, rowErrors, comments, commentErrors } = applied;
  let versionFilename = activeVersion.filename?.trim() || "Untitled document";
  // Both answers leave before anything is asked of the store or written.
  if (params.simulate) {
    const proposed = proposedChanges(applied);
    return {
      ok: true,
      simulated: edits.map((_, index) => {
        const reasons = errors.filter((e) => e.index === index).map((e) => e.reason);
        return {
          index,
          located: reasons.length === 0,
          matches: matches[index] ?? 0,
          reasons,
          changes: proposed
            .filter((c) => c.list === "edits" && c.index === index)
            .map((c) => ({ deleted_text: c.deleted_text, inserted_text: c.inserted_text })),
        };
      }),
      paragraph_changes: proposed.filter((c) => c.list === "paragraph_edits"),
      row_changes: proposed.filter((c) => c.list === "row_edits"),
      paragraph_errors: paragraphErrors,
      row_errors: rowErrors,
      comment_errors: commentErrors,
    };
  }
  const failed = failedEdits(applied);
  if (params.allOrNothing && failed.length > 0)
    return { ok: false, code: "edit_not_applied", error: failed[0].reason, failed };
  const changes = changesOf(applied);

  if (changes.length === 0 && formats.length === 0 && comments.length === 0) {
    return {
      ok: false,
      error:
        errors[0]?.reason ??
        formatErrors[0]?.reason ??
        paragraphErrors[0]?.reason ??
        rowErrors[0]?.reason ??
        commentErrors[0]?.reason ??
        "No edits could be applied. Refine context_before/context_after and retry.",
    };
  }

  const ab = editedBytes.buffer.slice(
    editedBytes.byteOffset,
    editedBytes.byteOffset + editedBytes.byteLength,
  ) as ArrayBuffer;

  if (params.signal?.aborted) {
    return { ok: false, error: "The turn was stopped before the edit was saved." };
  }

  // Asked before the edited bytes are stored, like an upload.
  try {
    await requireStorageRoom(
      db,
      { purpose: "document_version_create", destination: { document_id: documentId }, userId },
      // Reusing a version replaces its bytes: only the growth is added.
      reuseVersion
        ? Math.max(0, editedBytes.byteLength - (activeVersion.size_bytes ?? 0))
        : editedBytes.byteLength,
    );
  } catch (error) {
    if (error instanceof StorageQuotaExceededError)
      return { ok: false, code: STORAGE_QUOTA_EXCEEDED_CODE, error: STORAGE_QUOTA_EXCEEDED_DETAIL };
    throw error;
  }

  let versionRowId = "";
  let newPath = "";
  let nextVersionNumber = 0;
  // A sealed version keeps its content (docs/training.md): when the version
  // to reuse is sealed, this edit is written as a new version instead.
  let reused = false;
  let baseSealed = false;

  if (reuseVersion) {
    // Reuse the version number, but never overwrite bytes an extraction job
    // may be reading. Publish the new path/hash together after storage succeeds.
    if (activeVersion.id !== reuseVersion.versionId || activeVersion.storage_path !== reuseVersion.storagePath) {
      return { ok: false, error: "This document changed. Read the latest version and try again." };
    }
    newPath = editedVersionPath(userId, documentId);
    versionRowId = reuseVersion.versionId;
    nextVersionNumber = reuseVersion.versionNumber;

    await uploadFile(newPath, ab, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const updated = await updateDocumentVersion(db, documentId, versionRowId, {
      storage_path: newPath,
      file_type: "docx", size_bytes: editedBytes.byteLength, page_count: null,
      content_sha256: contentSha256(editedBytes), pdf_storage_path: null,
    }, { actorUserId: userId, expectedStoragePath: reuseVersion.storagePath });
    if ("sealed" in updated && updated.sealed) {
      // Falls through to the new-version path below with the stored object.
      baseSealed = true;
    } else if (updated.error || !updated.data) {
      // A transport/database error may arrive after the update committed. Only
      // an acknowledged no-row result proves this new object is unreferenced;
      // deleting it on an ambiguous failure could destroy the saved document.
      if (!updated.error) await deleteFileBestEffort(newPath, "assistant-edit-conflict");
      return { ok: false, error: "Failed to update document version. Read the latest version and try again." };
    } else {
      reused = true;
    }
  }
  if (!reused) {
    if (!newPath) {
      newPath = editedVersionPath(userId, documentId);
      await uploadFile(
        newPath,
        ab,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
    }

    // A sealed version could not be rewritten: this adds a whole version.
    if (baseSealed) {
      try {
        await requireStorageRoom(
          db,
          { purpose: "document_version_create", destination: { document_id: documentId }, userId },
          editedBytes.byteLength,
        );
      } catch (error) {
        // Either way nothing references the uploaded object.
        await deleteFileBestEffort(newPath, "assistant-edit-conflict");
        if (!(error instanceof StorageQuotaExceededError)) throw error;
        return { ok: false, code: STORAGE_QUOTA_EXCEEDED_CODE, error: STORAGE_QUOTA_EXCEEDED_DETAIL };
      }
    }

    versionFilename = await inheritedFilename(db, documentId);

    const { data: versionRow, error: verErr } = await createDocumentVersion(db, editedVersion({
        // Written because its base was sealed: it keeps that seal.
        authorship: baseSealed && reuseVersion
          ? { kind: "copy", sourceVersionId: reuseVersion.versionId }
          : { kind: "author", userId },
        // Otherwise made from the version it read (the document's current
        // one): when that is held, so is this one.
        baseVersionId: baseSealed && reuseVersion ? undefined : activeVersion.id,
        documentId,
        storagePath: newPath,
        filename: versionFilename,
        bytes: editedBytes,
      }), { activate: false });
    if (verErr || !versionRow) {
      // The document moved on after this edit was read: the version was
      // refused and nothing references the uploaded object.
      if (isVersionConflict(verErr)) {
        await deleteFileBestEffort(newPath, "assistant-edit-conflict");
        return { ok: false, code: "document_version_conflict", error: "The document changed while it was being edited. Read the latest version and try again." };
      }
      return { ok: false, error: "Failed to record document version." };
    }
    versionRowId = versionRow.id as string;
    nextVersionNumber = versionRow.version_number;
  }

  // Insert one row per change (a format change has none: it is a tracked change in the file)
  const editRows = changes.map((c) => ({
    document_id: documentId,
    version_id: versionRowId,
    ...changeColumns(c, params.originGrantId),
    status: "pending" as const,
  }));
  const { data: insertedEdits, error: editsErr } = editRows.length === 0
    ? { data: [] as never[], error: null }
    : await db
        .from("document_edits")
        .insert(editRows)
        .select(
          "id, change_id, del_w_id, ins_w_id, deleted_text, inserted_text, context_before, context_after",
        );

  if (editsErr || !insertedEdits) {
    // Never made current: remove the version this save made (never a reused one).
    if (!reused) await discardUnactivatedDocumentVersion(db, documentId, versionRowId);
    return { ok: false, error: "Failed to record edits." };
  }

  const activation = await activateDocumentVersion(db, documentId, versionRowId, activeVersion.id);
  if (activation.error || !activation.activated) {
    // Another save became current after this one read its base.
    if (isVersionConflict(activation.error)) {
      // The refusal is final: remove what this save wrote, as a refusal at
      // creation leaves nothing. A reused version is the document's own
      // earlier version, never removed.
      if (!reused) await discardUnactivatedDocumentVersion(db, documentId, versionRowId);
      return { ok: false, code: "document_version_conflict", error: "The document changed while it was being edited. Read the latest version and try again." };
    }
    return { ok: false, error: "Failed to activate document version." };
  }

  const annotations: EditAnnotation[] = insertedEdits.map(
    (r: {
      id: string;
      change_id: string;
      deleted_text: string;
      inserted_text: string;
      context_before: string | null;
      context_after: string | null;
    }) => {
      const src = changes.find((c) => c.id === r.change_id);
      return {
        kind: "edit",
        edit_id: r.id,
        document_id: documentId,
        version_id: versionRowId,
        version_number: nextVersionNumber,
        change_id: r.change_id,
        del_w_id: src?.delId,
        ins_w_id: src?.insId,
        ...(src?.wIds && src.wIds.length > 1 ? { w_ids: src.wIds } : {}),
        deleted_text: r.deleted_text ?? "",
        inserted_text: r.inserted_text ?? "",
        context_before: r.context_before ?? "",
        context_after: r.context_after ?? "",
        // The change as a lawyer reads it, widened by the rewriter against the real text
        // (docxEditDisplay.ts). Not a column: it lives in the stored event, and an old
        // event without it shows the plain minimal diff.
        ...(src?.displayDeleted !== undefined && src.displayInserted !== undefined
          ? { display_deleted: src.displayDeleted, display_inserted: src.displayInserted }
          : {}),
        reason: src?.reason,
        status: "pending",
      };
    },
  );

  // Persistent, non-expiring permalink. The backend streams fresh bytes
  // on each request, so this URL stays valid as long as the file exists.
  const resolvedFilename = versionFilename.trim() || "Untitled document.docx";
  const permalink = buildDownloadUrl(newPath, resolvedFilename);

  return {
    ok: true,
    version_id: versionRowId,
    version_number: nextVersionNumber,
    storage_path: newPath,
    download_url: permalink,
    training_held: await isVersionHeld(db, versionRowId),
    annotations,
    errors,
    formats,
    format_errors: formatErrors,
    paragraph_errors: paragraphErrors,
    row_errors: rowErrors,
    comments,
    comment_errors: commentErrors,
    previous_version_id: reuseVersion?.previousVersionId ?? activeVersion.id,
  };
}
