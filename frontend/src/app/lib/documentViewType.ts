export type DocumentViewType = "pdf" | "docx" | "spreadsheet" | "markdown" | "image" | "audio";

type LegacyDocViewType = Extract<DocumentViewType, "pdf" | "docx">;

export interface ResolveDocumentViewTypeOptions {
  filename?: string | null;
  fileType?: string | null;
  /** Legacy .doc files require a PDF rendition because DocxView cannot parse them. */
  legacyDocViewType?: LegacyDocViewType;
  /** Some stored Word documents have a generated PDF preview. */
  preferPdfForWord?: boolean;
}

type DocumentTypeToken =
  "pdf" | "doc" | "docx" | "spreadsheet" | "presentation" | "markdown" | "image" | "audio" | "other";

function documentTypeToken(
  value: string | null | undefined,
): DocumentTypeToken {
  const lowered = (value ?? "").trim().toLowerCase();
  // A MIME type may carry parameters (`text/markdown; charset=utf-8`); only
  // the type itself says what the document is.
  const normalized = /^[a-z0-9.+-]+\/[a-z0-9.+-]+\s*;/.test(lowered)
    ? lowered.split(";", 1)[0].trim()
    : lowered;
  if (!normalized) return "other";

  if (normalized.includes("spreadsheet") || normalized.includes("ms-excel")) {
    return "spreadsheet";
  }
  if (normalized.includes("wordprocessing") || normalized.includes("msword")) {
    return normalized.includes("openxml") ? "docx" : "doc";
  }
  if (normalized.includes("presentation")) return "presentation";
  if (normalized === "application/pdf") return "pdf";
  if (normalized === "text/markdown") return "markdown";
  if (normalized.startsWith("image/")) return "image";
  if (normalized.startsWith("audio/")) return "audio";

  const withoutQuery = normalized.split(/[?#]/, 1)[0];
  const token = withoutQuery.includes(".")
    ? (withoutQuery.split(".").pop() ?? "")
    : withoutQuery;

  if (token === "xlsx" || token === "xlsm" || token === "xls") {
    return "spreadsheet";
  }
  if (token === "docx" || token === "word") return "docx";
  if (token === "doc") return "doc";
  if (token === "pptx" || token === "ppt") return "presentation";
  if (token === "pdf") return "pdf";
  if (token === "md" || token === "markdown") return "markdown";
  if (token === "jpg" || token === "jpeg" || token === "png" || token === "webp") return "image";
  if (token === "ogg" || token === "opus" || token === "m4a" || token === "mp3" || token === "wav") return "audio";
  return "other";
}

/**
 * Resolve the shared viewer used for a document-like asset. Markdown has its
 * own viewer (it is the file's text). Unsupported and
 * presentation formats fall back to PdfView because the backend supplies a
 * PDF rendition for those formats where required.
 */
export function resolveDocumentViewType({
  filename,
  fileType,
  legacyDocViewType = "pdf",
  preferPdfForWord = false,
}: ResolveDocumentViewTypeOptions): DocumentViewType {
  const fileTypeToken = documentTypeToken(fileType);
  const filenameToken = documentTypeToken(filename);

  if (fileTypeToken === "spreadsheet" || filenameToken === "spreadsheet") {
    return "spreadsheet";
  }

  if (fileTypeToken === "markdown" || filenameToken === "markdown") {
    return "markdown";
  }

  // A picture or a voice note has its own viewer (the file and what the firm's key read or heard of it).
  if (fileTypeToken === "image" || filenameToken === "image") return "image";
  if (fileTypeToken === "audio" || filenameToken === "audio") return "audio";

  const wordToken =
    fileTypeToken === "doc" || fileTypeToken === "docx"
      ? fileTypeToken
      : filenameToken === "doc" || filenameToken === "docx"
        ? filenameToken
        : null;
  if (wordToken) {
    if (preferPdfForWord) return "pdf";
    return wordToken === "doc" ? legacyDocViewType : "docx";
  }

  return "pdf";
}
