import { BoundedTextError, replaceInlineCitations } from "./modelJsonFence";

export const ALLOWED_DOCUMENT_TYPES = new Set([
  "pdf",
  "docx",
  "doc",
  "xlsx",
  "xlsm",
  "xls",
  "pptx",
  "ppt",
  "md",
]);

/**
 * Pictures and voice recordings (docs/media.md). They are NOT office documents: only a person's upload and a
 * WhatsApp group's files may store them (`ALLOWED_UPLOAD_TYPES`); an email attachment keeps the office types above.
 * `heic` is only ever received: it is converted to `jpg` before it is stored, so no stored document has that type.
 */
export const IMAGE_DOCUMENT_TYPES = new Set(["jpg", "jpeg", "png", "webp"]);
export const AUDIO_DOCUMENT_TYPES = new Set(["ogg", "opus", "m4a", "mp3", "wav"]);
export const ALLOWED_UPLOAD_TYPES = new Set([...ALLOWED_DOCUMENT_TYPES, ...IMAGE_DOCUMENT_TYPES, ...AUDIO_DOCUMENT_TYPES]);
export const ALLOWED_UPLOAD_TYPES_LABEL = "pdf, docx, doc, xlsx, xlsm, xls, pptx, ppt, md, jpg, png, webp, ogg, opus, m4a, mp3, wav";
/** A picture is stored up to 20 MB, a recording up to 25 MB (the smallest limit among the transcription providers). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function isImageDocumentType(fileType: string | null | undefined) {
  return IMAGE_DOCUMENT_TYPES.has((fileType ?? "").toLowerCase());
}
export function isAudioDocumentType(fileType: string | null | undefined) {
  return AUDIO_DOCUMENT_TYPES.has((fileType ?? "").toLowerCase());
}
export function isMediaDocumentType(fileType: string | null | undefined) {
  return isImageDocumentType(fileType) || isAudioDocumentType(fileType);
}
/** The most bytes a PDF may have (scans and deeds), and so the most any stored file has: the database checks this one number. */
export const MAX_DOCUMENT_UPLOAD_BYTES = 200 * 1024 * 1024;
/** Word, Excel, PowerPoint and Markdown. */
export const MAX_OFFICE_TEXT_BYTES = 50 * 1024 * 1024;

/**
 * The most bytes a new file of this type may have, whatever door it comes through (web, API, MCP, WhatsApp, email).
 * The one rule by type; the client keeps a copy (packages/client/src/documentUploadTypes.ts) that a test compares.
 * Reading a stored file is not limited by it.
 */
export function maxBytesForDocumentType(fileType: string | null | undefined): number {
  if (isImageDocumentType(fileType)) return MAX_IMAGE_BYTES;
  if (isAudioDocumentType(fileType)) return MAX_AUDIO_BYTES;
  return (fileType ?? "").toLowerCase() === "pdf" ? MAX_DOCUMENT_UPLOAD_BYTES : MAX_OFFICE_TEXT_BYTES;
}

export const ALLOWED_DOCUMENT_TYPES_LABEL =
  "pdf, docx, doc, xlsx, xlsm, xls, pptx, ppt, md";

// The lowercased extension of a filename, or "" when it has none. Three call
// sites spelled this out with the same semantics; the other extension readers
// in the tree differ deliberately (they keep the dot, or fall back to the whole
// name when there is none) and are left alone.
export function documentSuffix(filename: string): string {
  return filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
}

/**
 * The extension a file name ends in, with its dot (".docx"), or "" when it ends in none: a final dot and one to six
 * letters or digits, one letter at least. Any other ending is part of the name ("Acuerdo v1.2", "Contrato Sr. Parte A").
 */
export function nameExtension(filename: string): string {
  const ending = /\.([a-z0-9]{1,6})$/i.exec(filename);
  return ending && /[a-z]/i.test(ending[1]!) ? ending[0] : "";
}

const WORD_TYPES = new Set(["docx", "doc"]);
const SPREADSHEET_TYPES = new Set(["xlsx", "xlsm", "xls"]);
const PRESENTATION_TYPES = new Set(["pptx", "ppt"]);

/**
 * Markdown is stored and served as UTF-8 text, byte for byte. It has no
 * signature to check (the upload worker validates UTF-8 instead), no PDF
 * rendition and no pages.
 */
export function isMarkdownDocumentType(fileType: string | null | undefined) {
  return (fileType ?? "").toLowerCase() === "md";
}

/** Decoded as the file is, BOM included: the text of a .md is the file. */
export function decodeMarkdownBytes(
  bytes: ArrayBuffer | Uint8Array,
  options: { fatal?: boolean } = {},
): string {
  return new TextDecoder("utf-8", {
    fatal: options.fatal ?? false,
    ignoreBOM: true,
  }).decode(bytes);
}

export function isWordDocumentType(fileType: string | null | undefined) {
  return WORD_TYPES.has((fileType ?? "").toLowerCase());
}

export function isSpreadsheetDocumentType(fileType: string | null | undefined) {
  return SPREADSHEET_TYPES.has((fileType ?? "").toLowerCase());
}

export function isPresentationDocumentType(fileType: string | null | undefined) {
  return PRESENTATION_TYPES.has((fileType ?? "").toLowerCase());
}

export function shouldConvertToPdf(fileType: string | null | undefined) {
  const normalized = (fileType ?? "").toLowerCase();
  // Spreadsheets are intentionally excluded: they are rendered natively as a
  // grid in the frontend (Fortune-sheet) from the raw file bytes rather than a
  // PDF rendition, which clipped wide/large sheets.
  return (
    isWordDocumentType(normalized) || isPresentationDocumentType(normalized)
  );
}

/**
 * The legacy binary Office types, which nothing but LibreOffice reads. Every
 * other allowed type has an in-process reader — docx via the tracked-changes
 * extractor (mammoth as fallback), pptx via officeText, spreadsheets via
 * SheetJS, pdf via pdfjs — and docx and pptx are drawn by the browser from
 * their own bytes. So .doc and .ppt are the only ones whose text is worth
 * precomputing, and the only ones that store a PDF rendition when they are
 * uploaded, copied or imported. `shouldConvertToPdf` is what a display
 * converts on demand.
 */
export function requiresLibreOfficeTextExtraction(
  fileType: string | null | undefined,
) {
  const normalized = (fileType ?? "").toLowerCase();
  return normalized === "doc" || normalized === "ppt";
}

/**
 * Whether the text read from a file of this type carries `[Page N]` marks, so that a citation of it has a page to name:
 * a PDF, and the two types read through one. A Word, PowerPoint, Excel or Markdown file has none.
 */
export function hasPageMarks(fileType: string | null | undefined) {
  return (fileType ?? "").toLowerCase() === "pdf" || requiresLibreOfficeTextExtraction(fileType);
}

/** A whole line that is one of those marks (lib/pdfText.ts writes them): not a line of the document. */
export const PAGE_MARK_LINE = /^\[Page \d{1,7}(?: form fields)?\]$/;

/**
 * A table cell's text as it leaves LiTT: its citation markers were stored with `page:N` also for a file that has no
 * pages (`hasPageMarks`), and there they lose it. `files` are the cell's documents by id; `ownId`, the one a marker
 * that names none belongs to.
 */
export function withoutUnpagedMarks(
  text: string,
  files: ReadonlyMap<string, { filename?: string | null; file_type?: string | null }>,
  ownId: string | null | undefined,
): string {
  try {
    return replaceInlineCitations(text, (marker, metadata) => {
      const found = /^(?:document:([^|]+)\|\|)?page:\d+\|\|/i.exec(metadata);
      if (!found) return marker;
      const file = files.get(found[1]?.trim() || ownId || "");
      if (hasPageMarks(file?.file_type || documentSuffix(file?.filename ?? ""))) return marker;
      const source = found[1] === undefined ? "" : `document:${found[1]}||`;
      return `[[${source}${metadata.slice(found[0].length)}]]`;
    });
  } catch (error) {
    // Over the bound on a model's reply: it is not scanned, and stays as stored.
    if (error instanceof BoundedTextError) return text;
    throw error;
  }
}

export function contentTypeForDocumentType(fileType: string | null | undefined) {
  switch ((fileType ?? "").toLowerCase()) {
    case "pdf":
      return "application/pdf";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "doc":
      return "application/msword";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "xlsm":
      return "application/vnd.ms-excel.sheet.macroEnabled.12";
    case "xls":
      return "application/vnd.ms-excel";
    case "pptx":
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "ppt":
      return "application/vnd.ms-powerpoint";
    case "md":
      return "text/markdown; charset=utf-8";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "ogg":
    case "opus":
      return "audio/ogg";
    case "m4a":
      return "audio/mp4";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    default:
      return "application/octet-stream";
  }
}
