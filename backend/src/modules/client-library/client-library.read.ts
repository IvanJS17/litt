/**
 * The client library of a matter, derived when it is read. The stored record
 * is only the lawyer's decisions (`client_library_events`, insert-only); what
 * counts NOW is computed from it and from the live document:
 *
 *   - the newest event of a document must be a mark;
 *   - the document must still be in this matter's project, not in the
 *     Papelera, not archived, and open to the reader;
 *   - the marked version must be the document's CURRENT version. A newer
 *     version without a mark does not count: the piece is listed as
 *     `newer_version`, and a lawyer marks the current version to bring it
 *     back. Editing never carries a mark forward;
 *   - the matter must not be archived (an archived matter counts nothing).
 *
 * Nothing is copied: a removed mark, a trashed or deleted document, a new
 * version or an archived matter stops a piece from counting with no write.
 */

import type { ClientLibrary, ClientLibraryPiece } from "@mike/contracts";
import { filterAccessibleDocumentIds } from "../../lib/access";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { authorizeLibrary, type LibraryAccess } from "./client-library.access";
import type { ClientLibraryActor } from "./client-library.shared";

export type LibraryEvent = {
  id: string;
  seq: number;
  document_id: string;
  version_id: string;
  action: "marked" | "unmarked";
  actor_user_id: string | null;
  created_at: string;
};

const EVENT_COLUMNS = "id, seq, document_id, version_id, action, actor_user_id, created_at";

/** The newest event of each document of a matter, ordered by when that event happened. */
export async function latestEvents(db: Db, matterId: string): Promise<LibraryEvent[]> {
  const rows = await selectAllByKey<LibraryEvent>(
    "client library events",
    () => db.from("client_library_events").select(EVENT_COLUMNS).eq("matter_id", matterId),
  );
  const newest = new Map<string, LibraryEvent>();
  for (const row of [...rows].sort((a, b) => Number(a.seq) - Number(b.seq))) newest.set(row.document_id, row);
  return [...newest.values()].sort((a, b) => Number(a.seq) - Number(b.seq));
}

type DocRow = {
  id: string;
  project_id: string | null;
  trashed_at: string | null;
  archived_at: string | null;
  current_version_id: string | null;
};
type VersionRow = { id: string; version_number: number | null; filename: string | null };

async function namesOf(db: Db, ids: readonly (string | null)[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string | null>();
  if (unique.length === 0) return names;
  const profiles = await loadCreatorProfiles(db, unique.map((user_id) => ({ user_id })));
  for (const id of unique) {
    const profile = profiles.get(id);
    names.set(id, profile?.display_name ?? profile?.email ?? null);
  }
  return names;
}

/** The pieces of the library the reader can open now, newest mark first. Throws on a failed read. */
export async function readPieces(
  db: Db,
  access: LibraryAccess,
  reader: { userId: string; userEmail?: string | null },
): Promise<ClientLibraryPiece[]> {
  if (access.archived) return [];
  // Newest mark first.
  const marked = (await latestEvents(db, access.matterId)).filter((event) => event.action === "marked").reverse();
  if (marked.length === 0) return [];
  const ids = marked.map((event) => event.document_id);

  const documents = await selectInBatches<DocRow>("client library documents", ids, (batch) =>
    db.from("documents").select("id, project_id, trashed_at, archived_at, current_version_id").in("id", batch),
  );
  const live = new Map(
    documents
      .filter((doc) => doc.project_id === access.projectId && !doc.trashed_at && !doc.archived_at && doc.current_version_id)
      .map((doc) => [doc.id, doc]),
  );
  const readable = new Set(await filterAccessibleDocumentIds([...live.keys()], reader.userId, reader.userEmail, db));
  const shown = marked.filter((event) => readable.has(event.document_id));
  if (shown.length === 0) return [];

  const versionIds = [...new Set(shown.flatMap((event) => [event.version_id, live.get(event.document_id)!.current_version_id!]))];
  const versions = new Map(
    (
      await selectInBatches<VersionRow>("client library versions", versionIds, (batch) =>
        db.from("document_versions").select("id, version_number, filename").in("id", batch),
      )
    ).map((version) => [version.id, version]),
  );
  const names = await namesOf(db, shown.map((event) => event.actor_user_id));

  return shown.map((event): ClientLibraryPiece => {
      const currentId = live.get(event.document_id)!.current_version_id!;
      return {
        document_id: event.document_id,
        filename: versions.get(currentId)?.filename ?? null,
        state: event.version_id === currentId ? "current" : "newer_version",
        marked_version_id: event.version_id,
        marked_version_number: versions.get(event.version_id)?.version_number ?? null,
        current_version_id: currentId,
        current_version_number: versions.get(currentId)?.version_number ?? null,
        marked_by: event.actor_user_id,
        marked_by_name: event.actor_user_id ? (names.get(event.actor_user_id) ?? null) : null,
        marked_at: event.created_at,
      };
  });
}

/**
 * The library of the matter bound to `projectId`, for an active member who is
 * not in training. A matter that is not a retainer has none.
 */
export async function getClientLibrary(db: Db, actor: ClientLibraryActor): Promise<ServiceResult<ClientLibrary>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: false });
    if (!access.ok) return access;
    if (!access.data.isRetainer) return ok({ retainer: false, can_write: false, pieces: [] });
    const pieces = await readPieces(db, access.data, actor);
    return ok({ retainer: true, can_write: access.data.canWrite && !access.data.archived, pieces });
  } catch (error) {
    return internalFailure(error);
  }
}
