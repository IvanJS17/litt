// The text job of a stored version (`document.extract_text`): an office file or a PDF is parsed by the documents
// module; a picture or a voice note is read or transcribed by the media module (docs/media.md). Cross-domain, so it
// lives here and the registry composes it.
import { handleDocumentExtractText, markDocumentTextFailed } from "../../modules/documents/documents.service";
import { handleMediaRead, markMediaFailed, mediaKindOf } from "../../modules/media/media.service";
import type { DbJob } from "../../lib/dbq/types";
import type { Db } from "../../lib/supabase";

async function isMedia(db: Db, job: DbJob): Promise<boolean> {
  const { versionId } = job.payload;
  if (typeof versionId !== "string") return false;
  const { data } = await db.from("document_versions").select("file_type").eq("id", versionId).maybeSingle();
  return mediaKindOf((data as { file_type: string | null } | null)?.file_type) !== null;
}

export async function handleDocumentText(db: Db, job: DbJob): Promise<void> {
  if (await isMedia(db, job)) return handleMediaRead(db, job);
  return handleDocumentExtractText(db, job);
}

export async function markDocumentTextJobFailed(db: Db, job: DbJob): Promise<void> {
  await markDocumentTextFailed(db, job);
  await markMediaFailed(db, job);
}
