// Reads one email (RFC 822 source) into its subject, readable text and the
// attachments LiTT may keep. It runs only inside the isolated parser process
// (see ops.ts): a message comes from outside, and decoding its MIME structure,
// character sets and HTML is heavy work on untrusted bytes.

import { validateDocxPackage } from "../docxpackagevalidation";
import { ALLOWED_DOCUMENT_TYPES, documentSuffix } from "../documentTypes";

export type MailParseArgs = {
  maxAttachments: number;
  maxAttachmentBytes: number;
  maxChars: number;
};

export type MailAttachment = { filename: string; fileType: string; bytes: Uint8Array };

export type MailParseResult = {
  subject: string | null;
  /** The readable text of the message, cut at `maxChars`. */
  text: string;
  attachments: MailAttachment[];
  /** What was not kept, by reason: only the counts. */
  leftOut: { type: number; size: number; count: number };
};

const DEFAULTS: MailParseArgs = { maxAttachments: 10, maxAttachmentBytes: 15 * 1024 * 1024, maxChars: 50_000 };
/** An HTML part longer than this is not converted to text. */
const MAX_HTML_CHARS = 1_000_000;
/** A file name is shortened to this before it is stored. */
const MAX_FILENAME_CHARS = 120;

/** A file name that is safe to store: no path, no control characters, bounded. */
export function safeAttachmentName(raw: string | undefined | null, index: number): string {
  const base = (raw ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .normalize("NFC")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return `adjunto-${index + 1}`;
  if (cleaned.length <= MAX_FILENAME_CHARS) return cleaned;
  const dot = cleaned.lastIndexOf(".");
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : "";
  return `${cleaned.slice(0, MAX_FILENAME_CHARS - extension.length)}${extension}`;
}

export async function parseMail(bytes: ArrayBuffer, args?: Partial<MailParseArgs>): Promise<MailParseResult> {
  const limits = { ...DEFAULTS, ...args };
  const { simpleParser } = await import("mailparser");
  const parsed = await simpleParser(Buffer.from(bytes), {
    skipImageLinks: true,
    skipTextToHtml: true,
    skipTextLinks: true,
    maxHtmlLengthToParse: MAX_HTML_CHARS,
  });
  const attachments: MailAttachment[] = [];
  const leftOut = { type: 0, size: 0, count: 0 };
  let index = -1;
  for (const attachment of parsed.attachments ?? []) {
    index += 1;
    // A picture shown inside the message (a logo, a signature) is part of its look, not a document.
    if (attachment.related === true || attachment.contentDisposition === "inline") {
      if (!attachment.filename || /^image\//i.test(attachment.contentType ?? "")) continue;
    }
    const filename = safeAttachmentName(attachment.filename, index);
    const fileType = documentSuffix(filename);
    if (!ALLOWED_DOCUMENT_TYPES.has(fileType)) {
      leftOut.type += 1;
      continue;
    }
    const content = attachment.content;
    if (!content || content.length === 0 || content.length > limits.maxAttachmentBytes) {
      leftOut.size += 1;
      continue;
    }
    if (attachments.length >= limits.maxAttachments) {
      leftOut.count += 1;
      continue;
    }
    const bytes = new Uint8Array(content);
    // The same check an uploaded Word file passes before it is stored.
    if (fileType === "docx" && !(await validateDocxPackage(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer))) {
      leftOut.type += 1;
      continue;
    }
    attachments.push({ filename, fileType, bytes });
  }
  const text = (parsed.text ?? "").replace(/\r\n?/g, "\n").trim();
  return {
    subject: parsed.subject?.trim() || null,
    text: text.length > limits.maxChars ? text.slice(0, limits.maxChars) : text,
    attachments,
    leftOut,
  };
}
