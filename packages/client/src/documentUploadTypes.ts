import { clientTranslator } from "./locale";

// The one list of document types a person can upload. The web app and the
// Word add-in both read it; the server keeps its own authoritative copy in
// backend/src/lib/documentTypes.ts (a test keeps the two in step).

export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  "pdf",
  "docx",
  "doc",
  "xlsx",
  "xlsm",
  "xls",
  "pptx",
  "ppt",
  "md",
] as const;

/**
 * Pictures and voice notes: documents of a MATTER only (docs/media.md), where the firm's key reads them. The server
 * keeps its own list (`IMAGE_DOCUMENT_TYPES`, `AUDIO_DOCUMENT_TYPES`); a test keeps the two in step.
 */
export const MEDIA_DOCUMENT_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "ogg", "opus", "m4a", "mp3", "wav"] as const;

/** What a matter's file picker offers: the document types and the pictures and recordings. */
export const MATTER_DOCUMENT_ACCEPT = [...SUPPORTED_DOCUMENT_EXTENSIONS, ...MEDIA_DOCUMENT_EXTENSIONS].map((extension) => `.${extension}`).join(",");

const MIB = 1024 * 1024;
/**
 * The most bytes a new file may have, by its type. The server's rule (`maxBytesForDocumentType`) is the authoritative
 * one; a test keeps these numbers in step with it.
 */
export const UPLOAD_CAPS_MB = { pdf: 200, office: 50, image: 20, audio: 25 } as const;

export function maxUploadBytes(filename: string): number {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  if (extension === "pdf") return UPLOAD_CAPS_MB.pdf * MIB;
  if (["jpg", "jpeg", "png", "webp"].includes(extension)) return UPLOAD_CAPS_MB.image * MIB;
  if (["ogg", "opus", "m4a", "mp3", "wav"].includes(extension)) return UPLOAD_CAPS_MB.audio * MIB;
  return UPLOAD_CAPS_MB.office * MIB;
}

/** The value for an `<input type="file" accept>` attribute. */
export const SUPPORTED_DOCUMENT_ACCEPT = SUPPORTED_DOCUMENT_EXTENSIONS.map(
  (extension) => `.${extension}`,
).join(",");

/** Says which types are accepted, so a refusal tells the person what to pick. */
export function unsupportedDocumentWarningMessage(): string {
  return clientTranslator()("documents.upload.unsupportedType");
}

const SUPPORTED_EXTENSION_SET: ReadonlySet<string> = new Set(
  SUPPORTED_DOCUMENT_EXTENSIONS,
);

const MEDIA_EXTENSION_SET: ReadonlySet<string> = new Set(MEDIA_DOCUMENT_EXTENSIONS);

/**
 * True when the last extension of `filename` is an uploadable type. A picture or a recording counts only when the
 * place it goes to is a matter (`media`).
 */
export function hasSupportedDocumentExtension(filename: string, options: { media?: boolean } = {}): boolean {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (!extension) return false;
  return SUPPORTED_EXTENSION_SET.has(extension) || (options.media === true && MEDIA_EXTENSION_SET.has(extension));
}
