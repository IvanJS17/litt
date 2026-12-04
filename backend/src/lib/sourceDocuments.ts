export type { SourceDocumentType } from "@mike/contracts";
import type { SourceDocument, SourceDocumentType } from "@mike/contracts";

export type { SourceDocumentMetadata } from "@mike/contracts";
export type { SourceDocumentAction } from "@mike/contracts";
export type { SourceDocumentQuote } from "@mike/contracts";
export type { SourceSubdocument } from "@mike/contracts";
export type { SourceDocument } from "@mike/contracts";

export function sourceDocumentType(filename: string): SourceDocumentType {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (extension === "docx" || extension === "doc") return "docx";
  if (extension === "xlsx" || extension === "xlsm" || extension === "xls") {
    return "spreadsheet";
  }
  return "pdf";
}

/**
 * A provider-backed source read during one request, for example a document a
 * connector tool returned. `document` is the panel document without its body;
 * `text` is the complete canonical text, which cited quotes are verified
 * against and which the panel reads again from the provider when the source is
 * opened later, so no copy is stored with the chat.
 */
export type ExternalSource = { text: string; document: SourceDocument };
