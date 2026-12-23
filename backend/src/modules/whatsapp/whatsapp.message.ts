/**
 * Reads what a WhatsApp library message is, as little as LiTT needs: a text, a file (a document), an image or a
 * voice note (both are files too: they are stored, read and transcribed, docs/media.md). Anything else
 * (reactions, stickers, edits, calls, system notices) is not a message of the conversation and is ignored.
 * Pure: reads the object it is given and touches nothing.
 */

import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { mediaFitsItsType } from "../../lib/media/signatures";
import { WHATSAPP_OWN_SENDER, hashWhatsappSender } from "../../lib/whatsappSender";
import { MAX_MESSAGE_CHARS, MAX_SENDER_CHARS } from "./whatsapp.shared";

export type ParsedMessage = {
  waMessageId: string;
  /** Keyed hash of the sender's WhatsApp id and the firm's id: tells two senders apart, never the number. */
  senderHash: string;
  /** The name as WhatsApp shows it, shortened; never a number. */
  senderName: string;
  fromMe: boolean;
  sentAt: Date;
  kind: "text" | "file" | "image" | "voice";
  text: string;
  file: { name: string; mime: string | null; bytes: number | null } | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** Messages the library wraps (ephemeral, view-once, with caption, edited) are read through their wrapper. */
export function unwrap(message: unknown): Record<string, unknown> | null {
  let current = isRecord(message) ? message : null;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const inner = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "documentWithCaptionMessage", "editedMessage"]
      .map((key) => current![key])
      .find(isRecord);
    if (!inner || !isRecord(inner.message)) return current;
    current = inner.message;
  }
  return current;
}

function numberOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return Number(value);
  // The library's Long.
  if (isRecord(value) && typeof value.low === "number") return value.low >>> 0;
  return null;
}

/** Control characters out, whitespace kept as lines, the length bounded. */
export function cleanLine(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, max);
}

export function parseMessage(orgId: string, raw: unknown): ParsedMessage | null {
  if (!isRecord(raw) || !isRecord(raw.key)) return null;
  const waMessageId = str(raw.key.id).slice(0, 128);
  if (!waMessageId) return null;
  const content = unwrap(raw.message);
  if (!content) return null;

  const seconds = numberOf(raw.messageTimestamp);
  const sentAt = new Date(seconds ? seconds * 1000 : Date.now());
  const fromMe = raw.key.fromMe === true;
  const participant = str(raw.key.participant) || str(raw.participant);
  // Keyed with the server's secret (lib/whatsappSender.ts, shared with the client library's authorized people).
  const senderHash = hashWhatsappSender(orgId, fromMe ? WHATSAPP_OWN_SENDER : participant);
  const senderName = fromMe ? "Despacho" : cleanLine(str(raw.pushName), MAX_SENDER_CHARS) || "Participante";
  const base = { waMessageId, senderHash, senderName, fromMe, sentAt };

  const plain = str(content.conversation) || (isRecord(content.extendedTextMessage) ? str(content.extendedTextMessage.text) : "");
  if (plain) {
    const text = cleanLine(plain, MAX_MESSAGE_CHARS);
    return text ? { ...base, kind: "text", text, file: null } : null;
  }
  if (isRecord(content.documentMessage)) {
    const document = content.documentMessage;
    const name = cleanLine(str(document.fileName), 200).replace(/[\\/]/g, "_") || "archivo";
    return {
      ...base,
      kind: "file",
      text: cleanLine(str(document.caption), MAX_MESSAGE_CHARS),
      file: { name, mime: str(document.mimetype) || null, bytes: numberOf(document.fileLength) },
    };
  }
  if (isRecord(content.imageMessage)) {
    const image = content.imageMessage;
    const mime = str(image.mimetype) || null;
    return { ...base, kind: "image", text: cleanLine(str(image.caption), MAX_MESSAGE_CHARS), file: { name: `imagen-${shortId(waMessageId)}.${IMAGE_EXTENSIONS[mimeBase(mime)] ?? "jpg"}`, mime, bytes: numberOf(image.fileLength) } };
  }
  // A voice note, or an audio file a person sent (both are recordings the firm's key may transcribe).
  if (isRecord(content.audioMessage)) {
    const audio = content.audioMessage;
    const mime = str(audio.mimetype) || null;
    return { ...base, kind: "voice", text: "", file: { name: `nota-de-voz-${shortId(waMessageId)}.${AUDIO_EXTENSIONS[mimeBase(mime)] ?? "ogg"}`, mime, bytes: numberOf(audio.fileLength) } };
  }
  return null;
}

const IMAGE_EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heic", "image/gif": "gif" };
const AUDIO_EXTENSIONS: Record<string, string> = { "audio/ogg": "ogg", "audio/opus": "opus", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/wav": "wav", "audio/x-wav": "wav" };
/** `audio/ogg; codecs=opus` → `audio/ogg`. */
const mimeBase = (mime: string | null): string => (mime ?? "").split(";")[0]!.trim().toLowerCase();
/** A short, safe piece of the message's id for a file name (letters and digits only). */
const shortId = (id: string): string => id.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toLowerCase() || "x";

/**
 * The file's own first bytes must fit the type its name claims: a quick check that a file is what it says,
 * before it is stored. It does not make a file safe (there is no antivirus; docs/whatsapp.md says so): a stored
 * file is never opened or run by LiTT outside the isolated extraction process.
 */
export function fitsItsType(extension: string, bytes: Buffer): boolean {
  if (mediaFitsItsType(extension, bytes)) return true;
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  switch (extension) {
    case "pdf":
      return bytes.subarray(0, 1024).includes("%PDF-");
    case "docx":
    case "xlsx":
    case "xlsm":
    case "pptx":
      return starts(0x50, 0x4b);
    case "doc":
    case "xls":
    case "ppt":
      return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    case "md":
      return !bytes.includes(0) && new TextDecoder("utf-8", { fatal: true }).decode(bytes) !== null;
    default:
      return false;
  }
}

/** fitsItsType for a file on disk: the same first bytes, and for Markdown the whole text read in pieces. */
export async function fileFitsItsType(extension: string, path: string): Promise<boolean> {
  if (extension === "md") {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
      if (chunk.includes(0)) return false;
      decoder.decode(chunk, { stream: true });
    }
    decoder.decode();
    return true;
  }
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return fitsItsType(extension, head.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
