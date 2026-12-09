/**
 * What happens to a message of an ASSIGNED group (docs/whatsapp.md): the sink the ingestion boundary hands it to.
 * It keeps a minimal record (who as WhatsApp shows the name, what, when) until the message's batch closes
 * (`whatsapp.batch.ts`), and a file of an allowed type is stored at once in the matter's folder «WhatsApp»,
 * because WhatsApp's copy of it does not wait. Nothing is ever sent to the group.
 *
 * A file that is not stored is NOT silently lost: the conversation says «archivo no guardado» and why. Images and
 * voice notes are not processed in this slice: a line says one was sent, no bytes are kept.
 */

import { recordAudit } from "../../lib/audit";
import { ALLOWED_DOCUMENT_TYPES, documentSuffix } from "../../lib/documentTypes";
import { storageEnabled } from "../../lib/storage";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { AppError } from "../../lib/appError";
import { storeWhatsappFile } from "../documents/documents.service";
import type { AssignedMessageSink } from "./whatsapp.ingest";
import { fitsItsType, parseMessage, type ParsedMessage } from "./whatsapp.message";
import { MAX_FILES_PER_GROUP_DAY, MAX_FILE_BYTES, type WaIncoming } from "./whatsapp.shared";

const UNIQUE_VIOLATION = "23505";

export type SinkDeps = {
  db: Db;
  store?: typeof storeWhatsappFile;
  now?: () => number;
  /** Whether the server can keep what arrives; without storage a message is not recorded (the page says so). */
  storage?: () => boolean;
};

type GroupRow = { assigned_by: string | null; project_id: string | null };

/** Why a file was not stored: the words the conversation uses. */
const WHY = {
  type: "tipo de archivo no permitido",
  size: "pesa demasiado",
  download: "no se pudo descargar",
  content: "su contenido no corresponde a su tipo",
  daily: "se alcanzó el límite de archivos del día",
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

  /** The line of the conversation for a file: stored, or the reason it was not. */
  async function keepFile(
    target: { orgId: string; groupJid: string; projectId: string },
    group: GroupRow,
    message: ParsedMessage,
    incoming: WaIncoming,
  ): Promise<{ line: string; document?: { document_id: string; version_id: string } }> {
    const file = message.file!;
    const missed = (why: string) => ({ line: `[archivo no guardado: ${file.name} (${why})]` });
    const extension = extensionOf(file.name);
    if (!ALLOWED_DOCUMENT_TYPES.has(extension)) return missed(WHY.type);
    if (file.bytes !== null && file.bytes > MAX_FILE_BYTES) return missed(WHY.size);
    if (!incoming.download || !group.assigned_by) return missed(WHY.download);

    const since = new Date(now() - 24 * 3_600_000).toISOString();
    const { data: today } = await deps.db
      .from("whatsapp_messages")
      .select("id")
      .eq("org_id", target.orgId)
      .eq("group_jid", target.groupJid)
      .eq("kind", "file")
      .not("document_id", "is", null)
      .gte("created_at", since)
      .limit(MAX_FILES_PER_GROUP_DAY);
    if (((today ?? []) as unknown[]).length >= MAX_FILES_PER_GROUP_DAY) return missed(WHY.daily);

    let bytes: Buffer | null;
    try {
      bytes = await incoming.download(MAX_FILE_BYTES);
    } catch {
      return missed(WHY.download);
    }
    if (!bytes) return missed(WHY.download);
    if (bytes.byteLength > MAX_FILE_BYTES) return missed(WHY.size);
    let fits = false;
    try {
      fits = fitsItsType(extension, bytes);
    } catch {
      fits = false;
    }
    if (!fits) return missed(WHY.content);

    const stored = await store(deps.db, {
      projectId: target.projectId,
      orgId: target.orgId,
      userId: group.assigned_by,
      filename: file.name,
      bytes,
      fileType: extension,
    });
    if (!stored.ok) {
      if (stored.kind === "error") throw stored.error;
      if (stored.code === "storage_quota_exceeded") return missed(WHY.full);
      if (stored.kind === "forbidden" || stored.kind === "not_found") return missed(WHY.access);
      return missed(WHY.unavailable);
    }
    return { line: `[archivo guardado: ${stored.data.filename}]`, document: { document_id: stored.data.document_id, version_id: stored.data.version_id } };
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
    });
    if (insertError) {
      if ((insertError as { code?: string }).code === UNIQUE_VIOLATION) return;
      throw insertError;
    }

    let line = message.text;
    let document: { document_id: string; version_id: string } | undefined;
    if (message.kind === "image") line = `[imagen]${message.text ? ` ${message.text}` : ""}`;
    else if (message.kind === "voice") line = "[nota de voz]";
    else if (message.kind === "file") {
      let kept;
      try {
        kept = await keepFile(target, group, message, incoming);
      } catch (error) {
        reportError(new AppError("whatsapp.file_failed", "[whatsapp] a file could not be stored", { cause: error }), { tags: { operation: "whatsapp.sink.file" } });
        kept = { line: `[archivo no guardado: ${message.file!.name} (${WHY.unavailable})]` };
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
  };
}
