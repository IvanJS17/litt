/**
 * Reading a stored picture and transcribing a stored voice note (docs/media.md), as the background text job of the
 * version: `document.extract_text` hands media versions here. The text it produces is published as the version's
 * text, so the assistant, the search and Donna read it like any other document's.
 *
 *  - A picture is read by the firm's «Modelo de Donna» on the firm's own key, only when that model is known to read
 *    pictures; otherwise it stays unread and says why. No other model is ever tried (AGENTS rule 7).
 *  - A voice note is transcribed with a key the firm saved for OpenAI, Mistral or Groq, in that order; none: it stays
 *    «sin transcribir». A deployment key and a member's personal key are never used for a client's media.
 *  - Both are recorded as `llm.egress` before anything leaves, and counted as the firm's AI usage.
 */

import { createHash } from "node:crypto";
import { AppError } from "../../lib/appError";
import { insertAuditEvent } from "../../lib/audit";
import { recordAiCallUsage } from "../../lib/aiCallUsage";
import { DONNA_MODEL_REQUIRED_CODE } from "../../lib/firmModelDefaults";
import { isAudioDocumentType, isImageDocumentType } from "../../lib/documentTypes";
import { completeText, modelReadsImages } from "../../lib/llm";
import { assertBoundedText } from "../../lib/modelJsonFence";
import { getFirmOwnApiKeys } from "../../lib/providerCredentials/index";
import { pickTranscriptionKey, transcribeAudio, type TranscriptionChoice } from "../../lib/media/transcription";
import { downloadFile } from "../../lib/storage";
import { heldVersionIds } from "../../lib/trainingRelease";
import { DbJobDeferredError, type DbJob } from "../../lib/dbq/types";
import type { Db } from "../../lib/supabase";
import { resolveDonnaChannelRoute } from "../client-profile/client-profile.service";
import { claimVersionText } from "../documents/documents.service";
import { recordChatEgressOrThrow } from "../user/user.service";
import {
  AUDIO_SURFACE,
  IMAGE_READ_MAX_TOKENS,
  IMAGE_READ_SYSTEM_PROMPT,
  IMAGE_READ_TIMEOUT_MS,
  IMAGE_READ_USER,
  IMAGE_SURFACE,
  MAX_IMAGE_TEXT_CHARS,
  MAX_VISION_BYTES,
  MEDIA_READS_PER_FIRM_DAY,
  readText,
  unreadLine,
  type MediaKind,
  type MediaReason,
  type MediaStatus,
} from "./media.shared";

type VersionRow = {
  id: string;
  document_id: string;
  storage_path: string | null;
  file_type: string | null;
  filename: string | null;
  content_sha256: string | null;
  text_revision: string;
  size_bytes: number | null;
  training_stage: "pasante" | null;
};

export type MediaDeps = {
  completeText?: typeof completeText;
  transcribe?: typeof transcribeAudio;
  resolveRoute?: typeof resolveDonnaChannelRoute;
  firmKeys?: typeof getFirmOwnApiKeys;
  fetch?: typeof fetch;
};

type Outcome = { status: Exclude<MediaStatus, "processing">; reason?: MediaReason; text: string; provider?: string; model?: string };

const HOSTS = { openai: "api.openai.com", mistral: "api.mistral.ai", groq: "api.groq.com" } as const;

/** The mediaKind of a stored file type, or null. */
export const mediaKindOf = (fileType: string | null | undefined): MediaKind | null =>
  isImageDocumentType(fileType) ? "image" : isAudioDocumentType(fileType) ? "audio" : null;

const sha256 = (bytes: ArrayBuffer) => createHash("sha256").update(Buffer.from(bytes)).digest("hex");
const mediaTypeOf = (fileType: string) => (fileType === "jpg" || fileType === "jpeg" ? "image/jpeg" : `image/${fileType}`);

/** How many pictures and recordings the firm's keys read in the last 24 hours (the usage the firm already sees). */
async function readsToday(db: Db, orgId: string): Promise<number> {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { count, error } = await db
    .from("ai_call_usage")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .in("surface", [IMAGE_SURFACE, AUDIO_SURFACE])
    .gte("created_at", since);
  if (error) throw error;
  return count ?? 0;
}

async function readImage(db: Db, version: VersionRow, doc: { org_id: string | null; user_id: string; project_id: string | null }, deps: MediaDeps): Promise<Outcome> {
  const unread = (reason: MediaReason): Outcome => ({ status: "unread", reason, text: unreadLine("image", reason) });
  if ((version.size_bytes ?? 0) > MAX_VISION_BYTES) return unread("too_large");
  if (!doc.org_id) return unread("no_firm");
  // The firm's chosen Donna model on the firm's own key, or nothing: no fallback to another model or key.
  const routed = await (deps.resolveRoute ?? resolveDonnaChannelRoute)(db, { userId: doc.user_id, orgId: doc.org_id });
  if (!routed.ok) {
    if (routed.kind === "error") throw routed.error;
    return unread(routed.code === DONNA_MODEL_REQUIRED_CODE ? "no_donna_model" : "no_firm_key");
  }
  const { resolved, route } = routed.data;
  if (!modelReadsImages(route.model)) return unread("no_vision");
  if ((await readsToday(db, doc.org_id)) >= MEDIA_READS_PER_FIRM_DAY) return unread("daily_cap");
  const bytes = await downloadFile(version.storage_path!);
  if (!bytes) throw new Error("media_source_unavailable");
  if (version.content_sha256 && version.content_sha256 !== sha256(bytes)) throw new Error("media_source_changed");
  // Recorded before the picture leaves; if it cannot be recorded, nothing is sent (the job tries again).
  await recordChatEgressOrThrow(db, {
    userId: doc.user_id,
    orgId: doc.org_id,
    chatId: null,
    projectId: doc.project_id,
    surface: IMAGE_SURFACE,
    resolved,
    extra: { version_id: version.id, bytes: String(bytes.byteLength) },
  });
  let usage = { inputTokens: null as number | null, outputTokens: null as number | null };
  const answer = await (deps.completeText ?? completeText)({
    model: route.model,
    systemPrompt: IMAGE_READ_SYSTEM_PROMPT,
    user: IMAGE_READ_USER,
    maxTokens: IMAGE_READ_MAX_TOKENS,
    apiKeys: resolved.apiKeys,
    abortSignal: AbortSignal.timeout(IMAGE_READ_TIMEOUT_MS),
    images: [{ data: new Uint8Array(bytes), mediaType: mediaTypeOf((version.file_type ?? "").toLowerCase()) }],
    usage: { userId: doc.user_id, orgId: doc.org_id, surface: "client_work" },
    onUsage: (reported) => {
      usage = reported;
    },
  });
  await recordAiCallUsage(db, { surface: IMAGE_SURFACE, userId: doc.user_id, orgId: doc.org_id, projectId: doc.project_id, provider: route.provider, model: route.model }, usage);
  // What a model says about a picture is text from outside: bounded before anything keeps or reads it (rule 4).
  const text = assertBoundedText(answer, MAX_IMAGE_TEXT_CHARS * 4).replaceAll("\0", "").trim().slice(0, MAX_IMAGE_TEXT_CHARS);
  if (!text) return { status: "failed", reason: "provider_error", text: unreadLine("image", "provider_error"), provider: route.provider, model: route.model };
  return { status: "ready", text: readText("image", text), provider: route.provider, model: route.model };
}

async function transcribeVoice(db: Db, version: VersionRow, doc: { org_id: string | null; user_id: string; project_id: string | null }, deps: MediaDeps): Promise<Outcome> {
  const untranscribed = (reason: MediaReason): Outcome => ({ status: "untranscribed", reason, text: unreadLine("audio", reason) });
  if (!doc.org_id) return untranscribed("no_firm");
  // Only keys the firm itself saved: never the deployment's, never a member's.
  const choice: TranscriptionChoice | null = pickTranscriptionKey(await (deps.firmKeys ?? getFirmOwnApiKeys)(doc.org_id, db));
  if (!choice) return untranscribed("no_transcription_key");
  if ((await readsToday(db, doc.org_id)) >= MEDIA_READS_PER_FIRM_DAY) return untranscribed("daily_cap");
  const bytes = await downloadFile(version.storage_path!);
  if (!bytes) throw new Error("media_source_unavailable");
  if (version.content_sha256 && version.content_sha256 !== sha256(bytes)) throw new Error("media_source_changed");
  await insertAuditEvent(db, {
    userId: doc.user_id,
    orgId: doc.org_id,
    action: "llm.egress",
    surface: AUDIO_SURFACE,
    projectId: doc.project_id,
    model: choice.model,
    detail: { provider: choice.provider, credential_ref: `org:${doc.org_id}:${choice.provider}`, host: HOSTS[choice.provider], version_id: version.id, bytes: String(bytes.byteLength) },
  });
  const heard = await (deps.transcribe ?? transcribeAudio)(choice, new Uint8Array(bytes), { fetch: deps.fetch });
  await recordAiCallUsage(db, { surface: AUDIO_SURFACE, userId: doc.user_id, orgId: doc.org_id, projectId: doc.project_id, provider: choice.provider, model: choice.model }, { inputTokens: null, outputTokens: null });
  if (!heard) return { status: "ready", text: readText("audio", "(no se entendió nada)"), provider: choice.provider, model: choice.model };
  return { status: "ready", text: readText("audio", heard), provider: choice.provider, model: choice.model };
}

/** The job: read or transcribe the version, publish its text and record what happened. Idempotent; a provider failure throws so the job retries. */
export async function handleMediaRead(db: Db, job: DbJob, deps: MediaDeps = {}): Promise<void> {
  const { versionId, revision } = job.payload;
  if (typeof versionId !== "string" || typeof revision !== "string") return;
  const { data: versionData, error } = await db
    .from("document_versions")
    .select("id, document_id, storage_path, file_type, filename, content_sha256, text_revision, size_bytes, training_stage")
    .eq("id", versionId)
    .eq("text_revision", revision)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  const version = versionData as VersionRow | null;
  if (!version?.storage_path) return; // superseded or deleted work is a successful no-op
  const kind = mediaKindOf(version.file_type);
  if (!kind) return;
  const { data: docData, error: docError } = await db.from("documents").select("org_id, user_id, project_id, trashed_at").eq("id", version.document_id).maybeSingle();
  if (docError) throw docError;
  const doc = docData as { org_id: string | null; user_id: string; project_id: string | null; trashed_at: string | null } | null;
  if (!doc) return;
  // What is in a matter's Papelera is not sent anywhere: the job looks again later, and reads it once it is restored.
  if (doc.trashed_at) throw new DbJobDeferredError(new Date(Date.now() + 6 * 3_600_000).toISOString(), "media_in_papelera");
  if (!(await claimVersionText(db, versionId, revision))) return; // already published, replaced, or deleted
  await saveState(db, { versionId, revision, kind, status: "processing" });

  let outcome: Outcome;
  const held = await heldVersionIds(db, [{ id: version.id, training_stage: version.training_stage, content_sha256: version.content_sha256 }]);
  if (!held.ok) throw held.kind === "error" ? held.error : new Error("release state unreadable");
  if (held.data.size > 0) outcome = { status: kind === "image" ? "unread" : "untranscribed", reason: "held", text: unreadLine(kind, "held") };
  else outcome = kind === "image" ? await readImage(db, version, doc, deps) : await transcribeVoice(db, version, doc, deps);

  const { error: publishError } = await db.rpc("publish_document_text", {
    p_version_id: versionId,
    p_revision: revision,
    p_text: outcome.text,
    p_sha256: version.content_sha256 ?? "",
    p_textless_pages: null,
  });
  if (publishError) throw publishError;
  await saveState(db, { versionId, revision, kind, status: outcome.status, reason: outcome.reason ?? null, provider: outcome.provider ?? null, model: outcome.model ?? null });
}

/** The job ran out of attempts: the version says the provider could not read it (its text is marked failed by the document hook). */
export async function markMediaFailed(db: Db, job: DbJob): Promise<void> {
  const { versionId, revision } = job.payload;
  if (typeof versionId !== "string" || typeof revision !== "string") return;
  await db
    .from("document_version_media")
    .update({ status: "failed", reason: "provider_error", updated_at: new Date().toISOString() })
    .eq("version_id", versionId)
    .eq("source_revision", revision)
    .eq("status", "processing");
}

async function saveState(
  db: Db,
  args: { versionId: string; revision: string; kind: MediaKind; status: MediaStatus; reason?: MediaReason | null; provider?: string | null; model?: string | null },
): Promise<void> {
  const { error } = await db.from("document_version_media").upsert(
    {
      version_id: args.versionId,
      source_revision: args.revision,
      kind: args.kind,
      status: args.status,
      reason: args.reason ?? null,
      provider: args.provider ?? null,
      model: args.model ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "version_id" },
  );
  if (error) throw new AppError("media.state_failed", "[media] could not record the state of a picture or voice note", { cause: error });
}
