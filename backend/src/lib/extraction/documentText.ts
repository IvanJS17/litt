import { extractDocxBodyText } from "../docxTrackedChanges";
import { withDocxNotes } from "../docxNotes";
import { extractPdfTextForIndex } from "../pdfText";
import type { OcrFill } from "../ocr/pages";
import { docxToPdf } from "../convert";
import { extractPresentationText } from "../officeText";
import { spreadsheetToLLMText } from "../spreadsheet";
import { decodeMarkdownBytes, isMarkdownDocumentType, isSpreadsheetDocumentType, requiresLibreOfficeTextExtraction } from "../documentTypes";

/**
 * Complete text, using the same accepted DOCX view as the edit matcher. For a
 * Word file the body is followed by its comments, footnotes and endnotes (see
 * docxNotes.ts): readers see them, and the body they match against is unchanged.
 */
export async function extractDocumentText(raw: ArrayBuffer, fileType: string, ocr?: OcrFill) {
  const type = fileType.toLowerCase();
  if (type === "pdf") return extractPdfTextForIndex(raw, ocr);
  // A Markdown file is its own text: no conversion, no page count.
  if (isMarkdownDocumentType(type)) return { text: decodeMarkdownBytes(raw), textlessPageCount: null };
  if (requiresLibreOfficeTextExtraction(type)) {
    const pdf = await docxToPdf(Buffer.from(raw));
    return extractPdfTextForIndex(Uint8Array.from(pdf).buffer);
  }
  let text: string;
  if (type === "docx") {
    text = await extractDocxBodyText(Buffer.from(raw));
    if (!text) text = (await (await import("mammoth")).extractRawText({ buffer: Buffer.from(raw) })).value;
    text = await withDocxNotes(text, Buffer.from(raw));
  } else if (isSpreadsheetDocumentType(type)) {
    text = spreadsheetToLLMText(Buffer.from(raw));
  } else if (type === "pptx") {
    text = await extractPresentationText(Buffer.from(raw));
  } else {
    throw new Error("document_text_unsupported_format");
  }
  return { text, textlessPageCount: null };
}
