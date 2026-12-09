/**
 * Reads what a WhatsApp library message is, as little as LiTT needs: a text, a file (a document), or a
 * placeholder for an image or a voice note (those are not processed yet, docs/whatsapp.md). Anything else
 * (reactions, stickers, edits, calls, system notices) is not a message of the conversation and is ignored.
 * Pure: reads the object it is given and touches nothing.
 */

import { createHmac } from "node:crypto";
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
function unwrap(message: unknown): Record<string, unknown> | null {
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
  // Keyed with the server's secret: a stolen copy of the table cannot be reversed by trying phone numbers.
  const senderHash = createHmac("sha256", process.env.USER_API_KEYS_ENCRYPTION_SECRET ?? "").update(`${orgId}:${fromMe ? "me" : participant}`).digest("hex").slice(0, 32);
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
  if (isRecord(content.imageMessage)) return { ...base, kind: "image", text: cleanLine(str(content.imageMessage.caption), MAX_MESSAGE_CHARS), file: null };
  if (isRecord(content.audioMessage) && content.audioMessage.ptt === true) return { ...base, kind: "voice", text: "", file: null };
  return null;
}

/**
 * The file's own first bytes must fit the type its name claims: a quick check that a file is what it says,
 * before it is stored. It does not make a file safe (there is no antivirus; docs/whatsapp.md says so): a stored
 * file is never opened or run by LiTT outside the isolated extraction process.
 */
export function fitsItsType(extension: string, bytes: Buffer): boolean {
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
