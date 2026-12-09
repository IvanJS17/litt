/**
 * What the page and a batch ask about a stored picture or voice note: its state (read, unread and why, processing,
 * failed) and the text it produced. The caller has already checked that the reader can open the document (the
 * route does, through the documents module); a batch reads documents of its own matter.
 */

import { ensureDocAccess, getOrgRole, isOrgAdmin } from "../../lib/access";
import { loadVersionTextState } from "../../lib/documentTextCache";
import { loadActiveVersion } from "../../lib/documentVersions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { mediaKindOf, type MediaDeps } from "./media.read";
import { causeNoLongerHolds } from "./media.outdated";
import { unreadLine, type MediaKind, type MediaReason, type MediaStatus } from "./media.shared";

export type MediaView = {
  kind: MediaKind;
  status: MediaStatus;
  reason: MediaReason | null;
  provider: string | null;
  /** The reading or the transcript (with its label), or the line that says why there is none; null while it is not ready. */
  text: string | null;
  /** The reason it was left unread was about the firm's setup and no longer holds: a new version would be read. */
  outdated?: true;
  /** The firm whose settings this reader can change (an owner or admin of the document's firm), so the page can link to them. */
  settings_org_id?: string;
};

type Row = { version_id: string; source_revision: string; kind: MediaKind; status: MediaStatus; reason: MediaReason | null; provider: string | null };

/** The state of each version that is a picture or a recording, by version id; one that has no row yet is processing. */
export async function loadMediaStates(db: Db, versions: readonly { id: string; file_type: string | null; text_revision?: string | null }[]): Promise<Map<string, Omit<MediaView, "text">>> {
  const media = versions.filter((version) => mediaKindOf(version.file_type));
  const states = new Map<string, Omit<MediaView, "text">>();
  if (media.length === 0) return states;
  const { data, error } = await db.from("document_version_media").select("version_id, source_revision, kind, status, reason, provider").in("version_id", media.map((version) => version.id));
  if (error) throw error;
  const rows = new Map(((data ?? []) as Row[]).map((row) => [row.version_id, row]));
  for (const version of media) {
    const row = rows.get(version.id);
    const kind = mediaKindOf(version.file_type)!;
    // A row of an older revision (the bytes changed since) is not this version's state.
    const current = row && (!version.text_revision || row.source_revision === version.text_revision) ? row : null;
    states.set(version.id, { kind, status: current?.status ?? "processing", reason: current?.reason ?? null, provider: current?.provider ?? null });
  }
  return states;
}

/** The state and the text of one version. A document that is not a picture or a recording has none. */
export async function loadMediaView(
  db: Db,
  documentId: string,
  version: { id: string; file_type: string | null; text_revision?: string | null },
  owner?: { orgId: string | null; userId: string; deps?: Pick<MediaDeps, "resolveRoute" | "firmKeys"> },
): Promise<MediaView | null> {
  const state = (await loadMediaStates(db, [version])).get(version.id);
  if (!state) return null;
  if (state.status === "processing") return { ...state, text: null };
  const text = (await loadVersionTextState(db, documentId, version.id))?.text ?? null;
  const outdated = owner ? await causeNoLongerHolds(db, { kind: state.kind, reason: state.reason, orgId: owner.orgId, userId: owner.userId }, owner.deps) : false;
  return { ...state, text: text ?? (state.reason ? unreadLine(state.kind, state.reason) : null), ...(outdated ? { outdated: true as const } : {}) };
}

/**
 * The state and text of a document's picture or voice note for a person who asks: the same access the file itself has
 * (AGENTS rule 2: content computed from a document is served when the reader can open the document now), never from the Papelera.
 */
export async function getDocumentMedia(
  db: Db,
  args: { documentId: string; userId: string; userEmail: string | undefined; versionId: string | null; deps?: Pick<MediaDeps, "resolveRoute" | "firmKeys"> },
): Promise<ServiceResult<MediaView>> {
  try {
    const { data, error } = await db.from("documents").select("id, user_id, project_id, org_id, workflow_id, trashed_at").eq("id", args.documentId).maybeSingle();
    if (error) return internalFailure(error);
    const doc = data as { id: string; user_id: string | null; project_id: string | null; org_id: string | null; workflow_id: string | null; trashed_at: string | null } | null;
    if (!doc || !(await ensureDocAccess(doc, args.userId, args.userEmail, db)).ok) return failure("not_found", "Document not found");
    const active = await loadActiveVersion(args.documentId, db, args.versionId);
    if (!active) return failure("not_found", "No file available");
    const view = await loadMediaView(db, args.documentId, active, { orgId: doc.org_id, userId: doc.user_id ?? args.userId, deps: args.deps });
    const admin = view && doc.org_id && isOrgAdmin(await getOrgRole(args.userId, doc.org_id, db));
    return view ? ok(admin && doc.org_id ? { ...view, settings_org_id: doc.org_id } : view) : failure("not_found", "This document is not a picture or a voice note");
  } catch (error) {
    return internalFailure(error);
  }
}
