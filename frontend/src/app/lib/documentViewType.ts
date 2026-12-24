/**
 * The viewer a document-like file opens in. DOCX and PPTX are drawn in the
 * browser from their own bytes; the legacy binary Office formats (.doc, .ppt)
 * and anything unrecognised reach PdfView as a PDF rendition.
 */
export type DocumentViewType =
  "pdf" | "docx" | "presentation" | "spreadsheet" | "markdown" | "image" | "audio";

type LegacyDocViewType = Extract<DocumentViewType, "pdf" | "docx">;

export interface ResolveDocumentViewTypeOptions {
  filename?: string | null;
  fileType?: string | null;
  /** Legacy .doc files require a PDF rendition because DocxView cannot parse them. */
  legacyDocViewType?: LegacyDocViewType;
  /** For a source served only as a PDF (a skill add-on asset's display URL). */
  preferPdfForWord?: boolean;
}

type DocumentTypeToken =
  "pdf" | "doc" | "docx" | "spreadsheet" | "ppt" | "pptx" | "markdown" | "image" | "audio" | "other";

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
  if (normalized.includes("presentationml")) return "pptx";
  if (normalized.includes("ms-powerpoint")) return "ppt";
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
  if (token === "pptx") return "pptx";
  if (token === "ppt") return "ppt";
  if (token === "pdf") return "pdf";
  if (token === "md" || token === "markdown") return "markdown";
  if (token === "jpg" || token === "jpeg" || token === "png" || token === "webp") return "image";
  if (token === "ogg" || token === "opus" || token === "m4a" || token === "mp3" || token === "wav") return "audio";
  return "other";
}

/**
 * Resolve the shared viewer used for a document-like asset. Markdown has its
 * own viewer (it is the file's text). A .pptx is recognised by its filename as
 * well as its type, because the wire's document type has no presentation kind
 * and calls it "pdf". Unsupported formats and legacy .ppt fall back to PdfView
 * because the backend supplies a PDF rendition for them.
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

  const presentationToken =
    fileTypeToken === "ppt" || fileTypeToken === "pptx"
      ? fileTypeToken
      : filenameToken === "ppt" || filenameToken === "pptx"
        ? filenameToken
        : null;
  if (presentationToken === "pptx") return "presentation";

  return "pdf";
}

/**
 * The wire document type for a file, for a `PanelDocument` built on the
 * client. The wire has no presentation kind: a deck travels as "pdf" and is
 * told apart again by its title when the panel resolves its viewer.
 */
export function resolvePanelDocumentType(
  options: ResolveDocumentViewTypeOptions,
): Exclude<DocumentViewType, "presentation"> {
  const viewType = resolveDocumentViewType(options);
  return viewType === "presentation" ? "pdf" : viewType;
}

/** What a summary can be made of: the types the viewer reads as text (a sheet, a picture or a voice note has no prose). */
export function supportsDocumentSummary(viewType: DocumentViewType): boolean {
  return viewType === "pdf" || viewType === "docx" || viewType === "presentation" || viewType === "markdown";
}
