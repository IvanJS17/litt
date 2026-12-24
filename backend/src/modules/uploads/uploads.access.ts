// Authorization for an upload session's destination.
//
// A manifest names where its files should land — a standalone document, a
// project folder, a library folder, a skill asset, or a specific version
// of an existing document. This guard proves the caller may write there
// BEFORE any session row or signed URL exists, so an unauthorized manifest
// never reaches storage.
//
// Every rejection is a 404 unless the caller demonstrably knows the resource:
// a wrong-scope destination must not double as an existence oracle.
//
// The same question is asked again every time a session is used — completing a
// file, signing its upload URLs and, in the worker, right before each write
// (`sessionDestinationWritable`): a session's owner writes only where they may
// write NOW, whatever they could do when it was opened.

import {
  can,
  checkProjectAccess,
  checkSkillAccess,
  skillContentRole,
  creatorScopedAllowed,
  ensureDocAccess,
  resolveStandaloneOrgId,
} from "../../lib/access";
import type { Db } from "../../lib/supabase";
import { VERSION_CONFLICT_CODE } from "../documents/documents.service";
import type {
  ParsedUploadSessionRequest,
  UploadSessionFile,
} from "./uploads.manifest";
import {
  failure,
  internalFailure,
  isEditorSave,
  type UploadOutcome,
} from "./uploads.shared";

/**
 * "Not found" is for skills the caller cannot see at all. A Viewer who can
 * open a skill but not change it gets a refusal that names the reason.
 */
const SKILL_EDIT_FORBIDDEN =
  "You do not have permission to add documents to this skill.";

export async function validateDestinationAccess(
  manifest: ParsedUploadSessionRequest,
  userId: string,
  userEmail: string | undefined,
  db: Db,
  // Later steps ask only about authority. What the manifest says about the
  // destination's state (folders, the version it was based on, the file type)
  // was settled at the opening, and a retry after a commit must not trip on it.
  {
    authorityOnly = false,
    viaClientId,
  }: { authorityOnly?: boolean; viaClientId?: string } = {},
): Promise<UploadOutcome> {
  const destination = manifest.destination as Record<string, unknown>;

  if (manifest.purpose === "document_create") {
    // Uploaded on its own, a document belongs to the workspace the manifest
    // names: an organization the caller belongs to, or Personal.
    let workspaceOrgId: string | null = null;
    if (destination.scope === "standalone" || destination.scope === "library") {
      const workspace = await resolveStandaloneOrgId(db, {
        userId,
        orgId: destination.org_id,
      });
      if (!workspace.ok) return failure(400, { detail: workspace.detail });
      workspaceOrgId = workspace.orgId;
    }
    if (destination.scope === "standalone") return { ok: true };
    if (destination.scope === "skill") {
      const skillId = destination.skill_id as string;
      const { data: skill, error } = await db
        .from("skills")
        .select("id, user_id, type")
        .eq("id", skillId)
        .maybeSingle();
      if (error) return internalFailure(error);
      if (!skill || skill.type !== "assistant") {
        return failure(404, { detail: "Skill not found or not editable" });
      }
      const skillAccess = await checkSkillAccess(
        skillId,
        userId,
        userEmail,
        db,
      );
      // Same split as the project branch below: a skill the caller cannot
      // see is "not found"; a skill they can open but not edit is refused
      // with the reason, so a Viewer is not told it vanished.
      if (!skillAccess.ok)
        return failure(404, { detail: "Skill not found or not editable" });
      if (!can(skillContentRole(skillAccess), "content.edit"))
        return failure(403, { detail: SKILL_EDIT_FORBIDDEN });
      return { ok: true };
    }
    if (destination.scope === "project") {
      const projectId = destination.project_id as string;
      const access = await checkProjectAccess(projectId, userId, userEmail, db);
      // Uploading into a project is content work: a viewer can open the
      // project but must not be able to open an upload session into it. That
      // viewer is refused, not told the project vanished.
      if (!access.ok) return failure(404, { detail: "Project not found" });
      if (!can(access.projectRole, "content.edit"))
        return failure(403, {
          detail: "You do not have permission to write in this project.",
        });
      const folderIds = Array.from(
        new Set(
          [
            destination.folder_id as string | null | undefined,
            ...manifest.files.map((file) => file.target_folder_id),
          ].filter((value): value is string => !!value),
        ),
      );
      if (!authorityOnly && folderIds.length) {
        const { data, error } = await db
          .from("project_subfolders")
          .select("id")
          .eq("project_id", projectId)
          .in("id", folderIds);
        if (error) return internalFailure(error);
        if ((data ?? []).length !== folderIds.length) {
          return failure(404, { detail: "Folder not found" });
        }
      }
      return { ok: true };
    }

    const folderIds = Array.from(
      new Set(
        [
          destination.folder_id as string | null | undefined,
          ...manifest.files.map((file) => file.target_folder_id),
        ].filter((value): value is string => !!value),
      ),
    );
    if (authorityOnly || !folderIds.length) return { ok: true };
    // A folder is in one workspace: a document filed under an organization
    // cannot land in a Personal folder, nor the other way round.
    const folders = db
      .from("library_folders")
      .select("id")
      .eq("user_id", userId)
      .eq("library_kind", destination.library_kind as string);
    const { data, error } = await (
      workspaceOrgId
        ? folders.eq("org_id", workspaceOrgId)
        : folders.is("org_id", null)
    ).in("id", folderIds);
    if (error) return internalFailure(error);
    if ((data ?? []).length !== folderIds.length) {
      return failure(404, { detail: "Folder not found" });
    }
    return { ok: true };
  }

  if (
    manifest.purpose === "document_version_create" ||
    manifest.purpose === "document_version_replace"
  ) {
    const documentId = destination.document_id as string;
    const { data: document, error } = await db
      .from("documents")
      .select("id, user_id, project_id, org_id, skill_id, current_version_id, archived_at, trashed_at")
      .eq("id", documentId)
      .maybeSingle();
    if (error) return internalFailure(error);
    // An archived document, or one in a matter's Papelera, is not found, as in ensureDocumentAccess.
    if (!document || document.archived_at || document.trashed_at)
      return failure(404, { detail: "Document not found" });
    const access = await ensureDocAccess(document, userId, userEmail, db);
    const canEditContent =
      access.ok && can(access.projectRole, "content.edit");
    // Replacing a version is creator-scoped (with the admin heir once the
    // creator's account is gone); skill assets stay editable at the
    // skill share's edit tier.
    const canReplace =
      access.ok &&
      (creatorScopedAllowed(access, document.user_id) ||
        (Boolean(document.skill_id) && canEditContent));
    // Split, the way the project branch above already splits: no verdict at
    // all is a 404, and a caller who can open the document but not write to
    // it is refused by name. Collapsing both into 404 told every Viewer
    // their document had disappeared the moment they tried to upload.
    if (!access.ok) return failure(404, { detail: "Document not found" });
    if (!canEditContent)
      return failure(403, {
        detail: "You do not have permission to edit content in this project.",
      });
    if (manifest.purpose === "document_version_replace" && !canReplace)
      return failure(403, {
        detail: "You do not have permission to replace this version.",
      });
    if (manifest.purpose === "document_version_create") {
      const baseVersionId = destination.base_version_id as string | undefined;
      if (authorityOnly || !baseVersionId) return { ok: true };
      // An editor save: only a DOCX. With or without the editor, a base
      // version is only written on top of while it is the current one.
      if (
        isEditorSave(destination, viaClientId) &&
        manifest.files[0].file_type !== "docx"
      )
        return failure(400, {
          detail: "Only Word documents can be saved from the editor.",
        });
      if (document.current_version_id !== baseVersionId)
        return failure(409, {
          detail:
            "This document changed since you opened it. Reload it to continue.",
          code: VERSION_CONFLICT_CODE,
        });
      return { ok: true };
    }

    if (authorityOnly) return { ok: true };
    const { data: version, error: versionError } = await db
      .from("document_versions")
      .select("id, file_type, deleted_at")
      .eq("id", destination.version_id as string)
      .eq("document_id", documentId)
      .maybeSingle();
    if (versionError) return internalFailure(versionError);
    if (!version || version.deleted_at) {
      return failure(404, { detail: "Version not found" });
    }
    if (
      version.file_type &&
      version.file_type !== manifest.files[0].file_type
    ) {
      return failure(400, {
        detail: `Uploaded file type (${manifest.files[0].file_type}) does not match version type (${version.file_type}).`,
      });
    }
    return { ok: true };
  }

  const skillId = destination.skill_id as string;
  const { data: skill, error } = await db
    .from("skills")
    .select("id, user_id, type")
    .eq("id", skillId)
    .maybeSingle();
  if (error) return internalFailure(error);
  if (!skill) {
    return failure(404, { detail: "Skill not found or not editable" });
  }

  const skillAccess = await checkSkillAccess(
    skillId,
    userId,
    userEmail,
    db,
  );
  if (!skillAccess.ok) {
    return failure(404, { detail: "Skill not found or not editable" });
  }
  if (!can(skillContentRole(skillAccess), "content.edit")) {
    return failure(403, { detail: SKILL_EDIT_FORBIDDEN });
  }
  if (skill.type === "tabular") {
    return failure(400, {
      detail: "Assets are only supported for assistant skills",
    });
  }

  // Compatibility validation for in-flight sessions created by the previous
  // release. New clients use document_version_create.
  if (!authorityOnly && manifest.purpose === "skill_reference_replace") {
    const { data: asset, error: assetError } = await db
      .from("documents")
      .select("id")
      .eq("id", destination.reference_id as string)
      .eq("skill_id", skillId)
      .maybeSingle();
    if (assetError) return internalFailure(assetError);
    if (!asset) return failure(404, { detail: "Asset not found" });
  }
  return { ok: true };
}

/**
 * May this session's owner write to its destination right now? One answer for
 * every step that turns a session into bytes or rows, with the refusal the
 * opening would give today. Asks about authority only: membership, the matter
 * wall, the role, and for a replacement the creator scope.
 */
/**
 * The shared verdicts (`lib/access`) answer "no access" when a read of theirs
 * fails. A step that ends or refuses an upload on that answer would turn a
 * database hiccup into a refusal, so the reads made for a verdict are
 * watched: a refusal during which one of them failed is not a refusal.
 */
function watchReads(db: Db): { db: Db; failure: () => unknown } {
  let failure: unknown;
  const watch = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(object, property) {
        const value = Reflect.get(object, property, object);
        if (typeof value !== "function") return value;
        if (property === "then")
          return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            value
              .call(object, (result: { error?: unknown } | null) => {
                if (result?.error) failure ??= result.error;
                return result;
              })
              .then(resolve, reject);
        return (...args: unknown[]) => {
          const result = value.apply(object, args);
          return result && typeof result === "object" ? watch(result) : result;
        };
      },
    });
  return { db: watch(db), failure: () => failure };
}

export async function sessionDestinationWritable(
  db: Db,
  session: {
    purpose: string;
    destination: Record<string, unknown>;
    user_id: string;
    user_email: string | null;
  },
  files: Array<Pick<UploadSessionFile, "target_folder_id" | "file_type">>,
): Promise<UploadOutcome> {
  const watched = watchReads(db);
  let verdict: UploadOutcome;
  try {
    verdict = await validateDestinationAccess(
      {
        purpose: session.purpose,
        destination: session.destination,
        expected_total_bytes: 0,
        files,
      } as unknown as ParsedUploadSessionRequest,
      session.user_id,
      session.user_email ?? undefined,
      watched.db,
      { authorityOnly: true },
    );
  } catch (error) {
    // A membership read that failed throws; it is not a refusal either.
    if (watched.failure()) return internalFailure(error);
    throw error;
  }
  const failedRead = watched.failure();
  if (!verdict.ok && verdict.kind !== "internal" && failedRead)
    return internalFailure(failedRead);
  return verdict;
}
