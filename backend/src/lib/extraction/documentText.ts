import { extractDocxReadingText } from "../docxTrackedChanges";
import { withDocxNotes } from "../docxNotes";
import { extractPdfTextForIndex } from "../pdfText";
import type { OcrFill } from "../ocr/pages";
import { docxToPdf } from "../convert";
import { extractPresentationText } from "../officeText";
import { spreadsheetToLLMText } from "../spreadsheet";
import { decodeMarkdownBytes, isMarkdownDocumentType, isSpreadsheetDocumentType, requiresLibreOfficeTextExtraction } from "../documentTypes";

/**
 * Complete text, for reading. For a Word file it is the accepted body as a person
 * reads it (`extractDocxReadingText`, which has text the edit matcher cannot
 * rewrite), followed by its comments, footnotes and endnotes (see docxNotes.ts).
 * What locates or edits text uses `extractDocxBodyText` instead.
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
    text = await extractDocxReadingText(Buffer.from(raw));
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
