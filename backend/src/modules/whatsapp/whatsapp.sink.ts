/**
 * What happens to a message of an ASSIGNED group (docs/whatsapp.md): the sink the ingestion boundary hands it to.
 * It keeps a minimal record (who as WhatsApp shows the name, what, when) until the message's batch closes
 * (`whatsapp.batch.ts`), and a file of an allowed type is stored at once in the matter's folder «WhatsApp»,
 * because WhatsApp's copy of it does not wait. Nothing is sent to the group, except by the group door
 * (`whatsapp.door.ts`) for a message that mentions Donna or replies to her in a matter that turned that on.
 *
 * A file that is not stored is NOT silently lost: the conversation says «archivo no guardado» and why. Images and
 * voice notes are files too (docs/media.md): downloaded within their limits, checked by their first bytes (a phone's
 * HEIC picture is converted to JPEG in the isolated process), stored in the same folder, and read or transcribed
 * with the firm's own key by the document text job; the batch writes what they said into the conversation.
 */

import { recordAudit } from "../../lib/audit";
import { ALLOWED_DOCUMENT_TYPES, documentSuffix, isMediaDocumentType, MAX_IMAGE_BYTES, maxBytesForDocumentType } from "../../lib/documentTypes";
import { convertHeicToJpeg, type HeicConversion } from "../../lib/media/heic";
import { isHeicExtension, mediaFitsItsType } from "../../lib/media/signatures";
import { storageEnabled } from "../../lib/storage";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { AppError } from "../../lib/appError";
import { storeWhatsappFile } from "../documents/documents.service";
import type { DonnaDoor } from "./whatsapp.door";
import type { AssignedMessageSink } from "./whatsapp.ingest";
import { fileFitsItsType, fitsItsType, parseMessage, type ParsedMessage } from "./whatsapp.message";
import type { LocalFile } from "../../lib/localFile";
import { MAX_FILES_PER_GROUP_DAY, MAX_FILE_BYTES, type WaIncoming } from "./whatsapp.shared";

const UNIQUE_VIOLATION = "23505";

export type SinkDeps = {
  db: Db;
  store?: typeof storeWhatsappFile;
  now?: () => number;
  /** HEIC → JPEG, in the isolated extraction process (tests replace it). */
  convertHeic?: HeicConversion;
  /** Whether the server can keep what arrives; without storage a message is not recorded (the page says so). */
  storage?: () => boolean;
  /**
   * Donna's group door (`whatsapp.door.ts`). Without it nothing is ever sent. With it, only a message that mentions the
   * linked account or replies to Donna, in a matter whose switch is on, is anything but W-3.
   */
  door?: DonnaDoor;
};

type GroupRow = { assigned_by: string | null; project_id: string | null };

/** Why a file was not stored: the words the conversation uses. */
const WHY = {
  type: "tipo de archivo no permitido",
  size: "pesa demasiado",
  download: "no se pudo descargar",
  content: "su contenido no corresponde a su tipo",
  daily: "se alcanzó el límite de archivos del día",
  convert: "no se pudo convertir la imagen",
  full: "no hay espacio de almacenamiento",
  access: "no hay permiso para guardar en el asunto",
  unavailable: "el almacenamiento no está disponible",
} as const;

function extensionOf(name: string): string {
  return documentSuffix(name);
}

export function createWhatsappSink(deps: SinkDeps): AssignedMessageSink {
  const store = deps.store ?? storeWhatsappFile;
  const now = deps.now ?? Date.now;
  const storageOn = deps.storage ?? (() => storageEnabled);

  const convertHeic = deps.convertHeic ?? convertHeicToJpeg;

  /** fileLine, and then the file a large download left on disk is removed, stored or not (lib/localFile.ts). */
  async function keepFile(...[target, group, message, incoming]: Parameters<typeof fileLine>): ReturnType<typeof fileLine> {
    let onDisk: LocalFile | undefined;
    const download = incoming.download;
    try {
      return await fileLine(target, group, message, {
        ...incoming,
        download: download && (async (maxBytes) => {
          const got = await download(maxBytes);
          if (got && !Buffer.isBuffer(got)) onDisk = got;
          return got;
        }),
      });
    } finally {
      await onDisk?.discard();
    }
  }

  /** The line of the conversation for a file, a picture or a voice note: stored, or the reason it was not. */
  async function fileLine(
    target: { orgId: string; groupJid: string; projectId: string },
    group: GroupRow,
    message: ParsedMessage,
    incoming: WaIncoming,
  ): Promise<{ line: string; document?: { document_id: string; version_id: string } }> {
    const file = message.file!;
    const noun = message.kind === "image" ? "imagen" : message.kind === "voice" ? "nota de voz" : "archivo";
    const missed = (why: string) => ({ line: `[${noun} no guardad${message.kind === "file" ? "o" : "a"}: ${file.name} (${why})]` });
    let extension = extensionOf(file.name);
    const heic = message.kind !== "voice" && isHeicExtension(extension);
    const media = isMediaDocumentType(extension) || heic;
    if (message.kind !== "file" ? !media : !ALLOWED_DOCUMENT_TYPES.has(extension) && !media) return missed(WHY.type);
    // The same limit the person's own upload has (20 MB a picture, 25 MB a recording), and the file limit for the rest.
    const limit = heic ? MAX_IMAGE_BYTES : media ? maxBytesForDocumentType(extension) : MAX_FILE_BYTES;
    if (file.bytes !== null && file.bytes > limit) return missed(WHY.size);
    if (!incoming.download || !group.assigned_by) return missed(WHY.download);

    const since = new Date(now() - 24 * 3_600_000).toISOString();
    const { data: today } = await deps.db
      .from("whatsapp_messages")
      .select("id")
      .eq("org_id", target.orgId)
      .eq("group_jid", target.groupJid)
      .in("kind", ["file", "image", "voice"])
      .not("document_id", "is", null)
      .gte("created_at", since)
      .limit(MAX_FILES_PER_GROUP_DAY);
    if (((today ?? []) as unknown[]).length >= MAX_FILES_PER_GROUP_DAY) return missed(WHY.daily);

    let bytes: Buffer | LocalFile | null;
    try {
      bytes = await incoming.download(limit);
    } catch {
      return missed(WHY.download);
    }
    if (!bytes) return missed(WHY.download);
    if ((Buffer.isBuffer(bytes) ? bytes.byteLength : bytes.size) > limit) return missed(WHY.size);
    let fits = false;
    try {
      if (!Buffer.isBuffer(bytes)) fits = !media && (await fileFitsItsType(extension, bytes.path));
      else fits = media ? mediaFitsItsType(extension, bytes) : fitsItsType(extension, bytes);
    } catch {
      fits = false;
    }
    if (!fits) return missed(WHY.content);

    let filename = file.name;
    // A HEIC picture is at most MAX_IMAGE_BYTES, so it is always in memory.
    if (heic && Buffer.isBuffer(bytes)) {
      // A phone's picture is decoded outside this process, within limits; if that cannot be done nothing is stored.
      try {
        bytes = await convertHeic(bytes);
      } catch {
        return missed(WHY.convert);
      }
      if (bytes.byteLength > MAX_IMAGE_BYTES || !mediaFitsItsType("jpg", bytes)) return missed(WHY.convert);
      extension = "jpg";
      filename = filename.replace(/\.(heic|heif)$/i, ".jpg");
    }

    const stored = await store(deps.db, {
      projectId: target.projectId,
      orgId: target.orgId,
      userId: group.assigned_by,
      filename,
      bytes,
      fileType: extension,
    });
    if (!stored.ok) {
      if (stored.kind === "error") throw stored.error;
      if (stored.code === "storage_quota_exceeded") return missed(WHY.full);
      if (stored.kind === "forbidden" || stored.kind === "not_found") return missed(WHY.access);
      return missed(WHY.unavailable);
    }
    const line = message.kind === "image" ? `[imagen: ${stored.data.filename}]` : message.kind === "voice" ? `[nota de voz: ${stored.data.filename}]` : `[archivo guardado: ${stored.data.filename}]`;
    return { line, document: { document_id: stored.data.document_id, version_id: stored.data.version_id } };
  }

  return async (target, incoming) => {
    // The server cannot keep it: nothing is held that no batch could write (the firm's page says why, whatsapp.batch.ts).
    if (!storageOn()) return;
    const message = parseMessage(target.orgId, incoming.raw);
    if (!message) return;
    const { data: groupData, error: groupError } = await deps.db
      .from("whatsapp_groups")
      .select("assigned_by, project_id")
      .eq("org_id", target.orgId)
      .eq("group_jid", target.groupJid)
      .maybeSingle();
    if (groupError) throw groupError;
    const group = groupData as GroupRow | null;
    if (!group || group.project_id !== target.projectId) return;

    // The group door decides only for a message addressed to Donna (a mention or a reply to her); null for every other one, which then
    // follows W-3 exactly as before.
    const doorPlan = deps.door ? await deps.door.plan(target, incoming, message) : null;

    // The record first: a message the library delivers twice is stored once, and its file is fetched once.
    const { error: insertError } = await deps.db.from("whatsapp_messages").insert({
      org_id: target.orgId,
      group_jid: target.groupJid,
      project_id: target.projectId,
      wa_message_id: message.waMessageId,
      sender_hash: message.senderHash,
      sender_name: message.senderName,
      body: null,
      kind: message.kind,
      from_me: message.fromMe,
      sent_at: message.sentAt.toISOString(),
      status: "batching",
      claimed_at: new Date(now()).toISOString(),
      created_at: new Date(now()).toISOString(),
      // Held for the door from the start, so a batch that closes while the door works does not also make a petition of it.
      ...(doorPlan ? { donna_state: "processing" } : {}),
    });
    if (insertError) {
      if ((insertError as { code?: string }).code === UNIQUE_VIOLATION) return;
      throw insertError;
    }

    let line = message.text;
    let document: { document_id: string; version_id: string } | undefined;
    if (message.kind === "image" || message.kind === "voice" || message.kind === "file") {
      let kept;
      try {
        kept = await keepFile(target, group, message, incoming);
      } catch (error) {
        reportError(new AppError("whatsapp.file_failed", "[whatsapp] a file could not be stored", { cause: error }), { tags: { operation: "whatsapp.sink.file" } });
        const noun = message.kind === "image" ? "imagen no guardada" : message.kind === "voice" ? "nota de voz no guardada" : "archivo no guardado";
        kept = { line: `[${noun}: ${message.file!.name} (${WHY.unavailable})]` };
      }
      document = kept.document;
      line = message.text ? `${kept.line} ${message.text}` : kept.line;
    }

    // Now the message waits for its batch.
    const { error: updateError } = await deps.db
      .from("whatsapp_messages")
      .update({ body: line, status: "pending", claimed_at: null, document_id: document?.document_id ?? null, version_id: document?.version_id ?? null })
      .eq("org_id", target.orgId)
      .eq("group_jid", target.groupJid)
      .eq("wa_message_id", message.waMessageId)
      .eq("status", "batching");
    if (updateError) throw updateError;
    await deps.db.from("whatsapp_groups").update({ last_message_at: new Date(now()).toISOString() }).eq("org_id", target.orgId).eq("group_jid", target.groupJid);
    if (document)
      await recordAudit(deps.db, {
        userId: group.assigned_by ?? "",
        orgId: target.orgId,
        action: "whatsapp.file_stored",
        surface: "organization",
        projectId: target.projectId,
        detail: { org_id: target.orgId, project_id: target.projectId, document_id: document.document_id, version_id: document.version_id },
      });
    // The message is stored as W-3 stores it; now the door answers it (it never throws).
    if (doorPlan && deps.door) await deps.door.run(doorPlan, incoming, message);
  };
}
