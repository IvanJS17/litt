// A matter's index follows an upload: once, when the whole session has ended
// with documents in the matter, in the name of the person who uploaded.

import { accountErasureRequested } from "../../lib/access";
import { currentConfirmedEmail } from "../../lib/confirmedEmail";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { refreshMatterIndex } from "../projects/projects.service";
import type { UploadSessionRow } from "./uploads.shared";

// One refresh of a matter at a time in this process: two files of a session can
// end together, and each would otherwise write the matter's first index.
const inTurn = new Map<string, Promise<void>>();

async function refresh(db: Db, projectId: string, userId: string): Promise<void> {
  try {
    // Nothing is written for an account whose erasure was requested.
    if (await accountErasureRequested(db, userId)) return;
    await refreshMatterIndex(db, {
      projectId,
      userId,
      userEmail: (await currentConfirmedEmail(db, userId)) || undefined,
    });
  } catch (error) {
    reportError(error, {
      tags: { component: "upload-sessions", stage: "matter-index" },
    });
  }
}

/**
 * `status` is what refresh_upload_session_status just answered. Never fails:
 * the upload has already ended.
 */
export async function indexUploadedMatter(
  db: Db,
  session: Pick<UploadSessionRow, "purpose" | "destination" | "user_id">,
  status: unknown,
): Promise<void> {
  if (status !== "completed" || session.purpose !== "document_create") return;
  const projectId = session.destination.project_id;
  if (typeof projectId !== "string") return;
  const next: Promise<void> = (inTurn.get(projectId) ?? Promise.resolve())
    .then(() => refresh(db, projectId, session.user_id))
    .finally(() => {
      if (inTurn.get(projectId) === next) inTurn.delete(projectId);
    });
  inTurn.set(projectId, next);
  await next;
}
