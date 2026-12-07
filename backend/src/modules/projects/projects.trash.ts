// The matter's «Papelera», as the matter sees it (design: «Claude como LiTT»,
// decision Q5). The lifecycle of a trashed document belongs to the documents
// module (`documents.trash.ts`); this file adds what is the matter's: the
// matter must own the document, and its index (written by LiTT from the tree)
// is refreshed so it no longer lists what was taken away, or lists it again.
//
// The web's routes and the connected applications' tools both come through
// here, so they apply the same rules. Nothing here deletes anything except
// `purgeMatterDocument`, which is the web's existing delete (the same right,
// the same record), allowed only for a document that is already in the Papelera.
// Nothing empties the Papelera by itself.

import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import {
  deleteDocument,
  listTrashedDocuments,
  MOVE_TO_TRASH_FIRST_CODE,
  restoreDocument,
  trashDocument,
  type RestoredDocument,
  type TrashChannel,
  type TrashedDocument,
  type TrashListEntry,
} from "../documents/documents.service";
import { refreshMatterIndex } from "./projects.organize";
import type { Db } from "./projects.shared";

type Actor = { userId: string; userEmail: string | undefined };

export async function trashMatterDocument(
  db: Db,
  args: Actor & { projectId: string; documentId: string; via: TrashChannel },
): Promise<ServiceResult<TrashedDocument & { index_updated: boolean }>> {
  const moved = await trashDocument(db, args);
  if (!moved.ok) return moved;
  const indexUpdated = await refreshMatterIndex(db, args);
  return ok({ ...moved.data, index_updated: indexUpdated });
}

export async function restoreMatterDocument(
  db: Db,
  args: Actor & { projectId: string; documentId: string; via: TrashChannel; undoWindowOnly?: boolean },
): Promise<ServiceResult<RestoredDocument & { index_updated: boolean }>> {
  const restored = await restoreDocument(db, args);
  if (!restored.ok) return restored;
  const indexUpdated = await refreshMatterIndex(db, args);
  return ok({ ...restored.data, index_updated: indexUpdated });
}

export const listMatterTrash = (
  db: Db,
  args: Actor & { projectId: string },
): Promise<ServiceResult<{ entries: TrashListEntry[]; undo_days: number }>> => listTrashedDocuments(db, args);

/**
 * Delete a document for good, from the Papelera: the web's existing delete
 * (editor rights where it lives, and its creator or the container's owners),
 * refused for anything that is not in the Papelera. Only a person does this:
 * no connected application has a tool that calls it.
 */
export async function purgeMatterDocument(
  db: Db,
  args: Actor & { projectId: string; documentId: string },
): Promise<ServiceResult<{ index_updated: boolean }>> {
  const deleted = await deleteDocument(args.documentId, args.userId, db, args.userEmail, { projectId: args.projectId });
  if (!deleted.ok) {
    if (deleted.kind === "forbidden") return failure("forbidden", deleted.detail);
    if (deleted.kind === "not_in_trash") return failure("conflict", deleted.detail, MOVE_TO_TRASH_FIRST_CODE);
    if (deleted.error) return internalFailure(deleted.error);
    return failure("not_found", "Document not found");
  }
  return ok({ index_updated: await refreshMatterIndex(db, args) });
}
