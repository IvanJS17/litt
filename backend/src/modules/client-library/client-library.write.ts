/**
 * Marking a document version «para el cliente», and removing the mark. Each
 * is one insert-only event written before anything answers success: the row
 * is the record. A mark is for one version, the document's current one; the
 * current state is derived from the events (client-library.read.ts).
 */

import type { ClientLibraryMarkResult } from "@mike/contracts";
import { filterAccessibleDocumentIds } from "../../lib/access";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeLibrary, type LibraryAccess } from "./client-library.access";
import {
  CLIENT_LIBRARY_VERSION_NOT_CURRENT_CODE,
  isRecord,
  type ClientLibraryActor,
} from "./client-library.shared";

const NOT_FOUND = "Not found";

/** The newest event of one document in a matter, or null. */
async function newestEvent(db: Db, matterId: string, documentId: string) {
  const { data, error } = await db
    .from("client_library_events")
    .select("seq, version_id, action")
    .eq("matter_id", matterId)
    .eq("document_id", documentId)
    .order("seq", { ascending: false })
    .limit(1);
  if (error) throw new Error("Client library read failed", { cause: error });
  return ((data ?? [])[0] as { version_id: string; action: "marked" | "unmarked" } | undefined) ?? null;
}

async function record(
  db: Db,
  access: LibraryAccess,
  actor: ClientLibraryActor,
  documentId: string,
  versionId: string,
  action: "marked" | "unmarked",
) {
  const { error } = await db.from("client_library_events").insert({
    matter_id: access.matterId,
    document_id: documentId,
    version_id: versionId,
    action,
    actor_user_id: actor.userId,
  });
  if (error) throw new Error("Client library write failed", { cause: error });
}

/**
 * Marks `versionId` of a document of the matter as for the client. The version
 * must be the document's current one. Marking the version that is already
 * marked changes nothing; marking another replaces the previous mark.
 */
export async function markClientLibraryDocument(
  db: Db,
  actor: ClientLibraryActor & { documentId: unknown; body: unknown },
): Promise<ServiceResult<ClientLibraryMarkResult>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const { documentId } = actor;
    if (typeof documentId !== "string" || !isUuid(documentId)) return failure("not_found", NOT_FOUND);
    const versionId = isRecord(actor.body) ? actor.body.version_id : undefined;
    if (typeof versionId !== "string" || !isUuid(versionId))
      return failure("validation", "version_id must be the id of a document version.");

    const { data, error } = await db
      .from("documents")
      .select("id, project_id, trashed_at, archived_at, current_version_id")
      .eq("id", documentId)
      .eq("project_id", access.data.projectId)
      .maybeSingle();
    if (error) return internalFailure(error);
    const doc = data as { trashed_at: string | null; archived_at: string | null; current_version_id: string | null } | null;
    if (!doc || doc.trashed_at || doc.archived_at) return failure("not_found", NOT_FOUND);
    // The caller must be able to open the document now, like any reader of it.
    if (!(await filterAccessibleDocumentIds([documentId], actor.userId, actor.userEmail, db)).includes(documentId))
      return failure("not_found", NOT_FOUND);
    if (!doc.current_version_id || doc.current_version_id !== versionId)
      return failure("conflict", "Only the current version of a document can be marked.", CLIENT_LIBRARY_VERSION_NOT_CURRENT_CODE);
    const { data: version, error: versionError } = await db
      .from("document_versions")
      .select("id, deleted_at")
      .eq("id", versionId)
      .eq("document_id", documentId)
      .maybeSingle();
    if (versionError) return internalFailure(versionError);
    if (!version || (version as { deleted_at: string | null }).deleted_at)
      return failure("conflict", "Only the current version of a document can be marked.", CLIENT_LIBRARY_VERSION_NOT_CURRENT_CODE);

    const newest = await newestEvent(db, access.data.matterId, documentId);
    if (newest?.action === "marked" && newest.version_id === versionId)
      return ok({ document_id: documentId, version_id: versionId, marked: true, changed: false });
    await record(db, access.data, actor, documentId, versionId, "marked");
    return ok({ document_id: documentId, version_id: versionId, marked: true, changed: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Removes the mark of a document. It needs only the library's own record, so
 * it also works for a document that is in the Papelera: removing a mark never
 * widens what anyone can reach. Removing a mark that is not there changes nothing.
 */
export async function unmarkClientLibraryDocument(
  db: Db,
  actor: ClientLibraryActor & { documentId: unknown },
): Promise<ServiceResult<ClientLibraryMarkResult>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const { documentId } = actor;
    if (typeof documentId !== "string" || !isUuid(documentId)) return failure("not_found", NOT_FOUND);
    const newest = await newestEvent(db, access.data.matterId, documentId);
    if (!newest || newest.action !== "marked")
      return ok({ document_id: documentId, version_id: null, marked: false, changed: false });
    await record(db, access.data, actor, documentId, newest.version_id, "unmarked");
    return ok({ document_id: documentId, version_id: null, marked: false, changed: true });
  } catch (error) {
    return internalFailure(error);
  }
}
