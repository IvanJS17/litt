/**
 * Who may use the client library of a matter, asked of the server on every
 * request. The library belongs to the matter bound to a project: the caller
 * must be an active member of that matter (the organization role opens
 * nothing by itself, as everywhere in a matter). Writing needs the owner or
 * editor seat of the matter, a retainer matter, and a person who is not in
 * training. Nothing is cached.
 */

import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isTrainingMember } from "../../lib/training";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember, type MatterAccess } from "../matters/matters.service";
import {
  CLIENT_LIBRARY_MATTER_ARCHIVED_CODE,
  CLIENT_LIBRARY_NOT_RETAINER_CODE,
  CLIENT_LIBRARY_TRAINEE_CODE,
  type ClientLibraryActor,
} from "./client-library.shared";

export type LibraryAccess = MatterAccess & { archived: boolean };

const NOT_FOUND = "Not found";

const traineeFailure = () =>
  failure("forbidden", "People in training do not manage the client library.", CLIENT_LIBRARY_TRAINEE_CODE);

/**
 * The caller's access to the library of the matter bound to `projectId`.
 * `write` asks for the owner or editor seat, a retainer matter that is not
 * archived, and a person who is not in training; a read asks for a seat and a
 * person who is not in training (a matter that is not a retainer reads as
 * having no library).
 */
export async function authorizeLibrary(
  db: Db,
  actor: ClientLibraryActor,
  options: { write: boolean },
): Promise<ServiceResult<LibraryAccess>> {
  if (typeof actor.projectId !== "string" || !isUuid(actor.projectId)) return failure("not_found", NOT_FOUND);
  try {
    const { data: matter, error } = await db
      .from("matters")
      .select("id, status")
      .eq("project_id", actor.projectId)
      .maybeSingle();
    if (error) return internalFailure(error);
    const row = matter as { id?: string; status?: string } | null;
    if (!row?.id) return failure("not_found", NOT_FOUND);
    const access = await authorizeMatterMember(db, {
      userId: actor.userId,
      userEmail: actor.userEmail,
      projectId: actor.projectId,
      matterId: row.id,
      write: options.write,
    });
    if (!access.ok) return access;
    const archived = row.status === "archived";
    if (options.write) {
      if (!access.data.isRetainer)
        return failure("conflict", "The matter is not a retainer.", CLIENT_LIBRARY_NOT_RETAINER_CODE);
      if (await isTrainingMember(db, actor.userId, access.data.organizationId)) return traineeFailure();
      if (archived)
        return failure("conflict", "The matter is archived.", CLIENT_LIBRARY_MATTER_ARCHIVED_CODE);
    } else if (access.data.isRetainer && (await isTrainingMember(db, actor.userId, access.data.organizationId))) {
      return traineeFailure();
    }
    return ok({ ...access.data, archived });
  } catch (error) {
    return internalFailure(error);
  }
}
