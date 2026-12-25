// The parsers the isolated extraction process may run, by name. Everything here
// does CPU-bound work on the whole file, so it runs outside the calling process (see
// isolated.ts). Keep imports parser-only: this module is all the parser process loads.

import { validateDocxPackage } from "../docxpackagevalidation";
import { extractDocxBodyText, extractDocxReadingText } from "../docxTrackedChanges";
import { docxNotesSection, withDocxNotes } from "../docxNotes";
import { compareDocx } from "../docxCompare";
import { runDocxEdit } from "../docxEdit";
import type { DocxEditArgs } from "../docxEditInput";
import { docxToMarkdown } from "../docxMarkdown";
import { inspectDocx } from "../docxInventory";
import { extractPresentationText } from "../officeText";
import { extractLegacyOfficeText, extractPdfPageTexts, extractPdfTextForModel, findTextlessPdfPages } from "../pdfText";
import { copyPdfPages } from "../pdfSplit";
import { spreadsheetToLLMText } from "../spreadsheet";
import { decodeMarkdownBytes } from "../documentTypes";
import { extractDocumentMarkdown } from "./documentMarkdown";
import { extractDocumentText } from "./documentText";
import { extractPlaybookStructure } from "./playbookStructure";
import { parseMail, type MailParseArgs } from "./mailParse";
import type { OcrFill } from "../ocr/pages";

/** A fetched HTML page's main content as Markdown (the page's own address resolves its links). */
async function webPageMarkdown(bytes: ArrayBuffer, args?: { url: string }): Promise<{ title: string | null; text: string }> {
  const [{ parseHTML }, { Defuddle }] = await Promise.all([import("linkedom"), import("defuddle/node")]);
  const { document } = parseHTML(new TextDecoder().decode(bytes));
  const page = await Defuddle(document as unknown as Document, args?.url ?? "", { markdown: true });
  return { title: page.title?.trim() || null, text: page.content ?? "" };
}

async function mammothRawText(bytes: ArrayBuffer): Promise<string> {
  const mammoth = await import("mammoth");
  return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
}

/** A phone's HEIC picture as JPEG: decoded in this process, whose size, time and memory are limited (docs/media.md). */
async function heicToJpeg(bytes: ArrayBuffer): Promise<Uint8Array> {
  const { default: convert } = await import("heic-convert");
  return new Uint8Array(await convert({ buffer: Buffer.from(bytes), format: "JPEG", quality: 0.8 }));
}

export const EXTRACTION_OPS = {
  /** A HEIC picture a phone sends, as JPEG (a WhatsApp group's image): the decoder runs here, never in the API. */
  heicToJpeg: (bytes: ArrayBuffer) => heicToJpeg(bytes),
  validateDocxPackage: async (bytes: ArrayBuffer) => ({ text: "", valid: await validateDocxPackage(bytes) }),
  /** Search index text (document.extract_text). */
  documentText: (bytes: ArrayBuffer, fileType: string, ocr?: OcrFill) =>
    extractDocumentText(bytes, fileType, ocr),
  /** Tabular review source markdown. */
  documentMarkdown: (bytes: ArrayBuffer, fileType: string, ocr?: OcrFill) =>
    extractDocumentMarkdown(bytes, fileType, ocr),
  /** A person's Word → Markdown conversion. Unlike documentMarkdown it throws on an unreadable file. */
  docxMarkdown: (bytes: ArrayBuffer) => docxToMarkdown(bytes),
  /** A person's comparison of two Word files: one packed buffer in (see packComparePair), the redlined .docx out. Loads the WASM engine, so it runs here, bounded by the parser's limits. */
  docxCompare: (bytes: ArrayBuffer) => compareDocx(bytes),
  /** Edits to a stored Word file (tracked substitutions and format changes, accepting or rejecting a change, a clean copy): bytes in, packed bytes and summary out (lib/docxEdit.ts). The only place a Word package is opened to be changed. */
  docxEdit: (bytes: ArrayBuffer, _fileType: string, _ocr?: OcrFill, args?: unknown) => runDocxEdit(bytes, args as DocxEditArgs),
  /** What a conversion would lose from a Word file. Unzips the package, so it runs here, bounded by the parser's size, time and memory limits. */
  docxInventory: (bytes: ArrayBuffer) => inspectDocx(bytes),
  /** The pages of a PDF with no text layer: the only ones a scan reading sends. */
  pdfTextlessPages: (bytes: ArrayBuffer) => findTextlessPdfPages(bytes),
  /** Text of each page (a scan reading merged in) and the pages still unread: what Split reads. */
  pdfPageTexts: (bytes: ArrayBuffer, _fileType: string, ocr?: OcrFill) => extractPdfPageTexts(bytes, ocr),
  /** One new PDF per group of 1-indexed pages (args.groups), copying the original pages. */
  pdfCopyPages: (bytes: ArrayBuffer, _fileType: string, _ocr?: OcrFill, args?: { groups: number[][] }) =>
    copyPdfPages(bytes, args?.groups ?? []),
  /** read_document views, one per file type. */
  pdfForModel: (bytes: ArrayBuffer) => extractPdfTextForModel(bytes),
  // The accepted body as a person reads it, text the edit matcher cannot rewrite
  // included, with mammoth as the fallback when it comes back empty, then the
  // file's comments and notes. Whatever matches or edits uses docxBodyText.
  docxText: async (bytes: ArrayBuffer) =>
    withDocxNotes((await extractDocxReadingText(Buffer.from(bytes))) || (await mammothRawText(bytes)), Buffer.from(bytes)),
  /** Exactly the accepted body text the tracked-change matcher anchors against, with no fallback: empty when the body has no text. */
  docxBodyText: (bytes: ArrayBuffer) => extractDocxBodyText(Buffer.from(bytes)),
  /** The comments, footnotes and endnotes alone (what a review reads as context, never to locate text): empty when there are none or they cannot be read. */
  docxNotes: async (bytes: ArrayBuffer) => {
    try {
      return await docxNotesSection(Buffer.from(bytes));
    } catch {
      return "";
    }
  },
  /** The paragraphs and table cells of a playbook to import (.docx or .pdf), numbered so its rules can cite them. */
  playbookStructure: (bytes: ArrayBuffer, fileType: string) => extractPlaybookStructure(bytes, fileType),
  spreadsheet: async (bytes: ArrayBuffer) =>
    spreadsheetToLLMText(Buffer.from(bytes)),
  presentation: (bytes: ArrayBuffer) =>
    extractPresentationText(Buffer.from(bytes)),
  /** A Markdown file is its own text. */
  markdownText: (bytes: ArrayBuffer) => decodeMarkdownBytes(bytes),
  legacyOfficeText: (bytes: ArrayBuffer) => extractLegacyOfficeText(bytes),
  rawText: (bytes: ArrayBuffer) => mammothRawText(bytes),
  /** An email's subject, text and the attachments LiTT may keep (email intake): the message comes from outside, so it is decoded here. */
  mailParse: (bytes: ArrayBuffer, _fileType: string, _ocr?: OcrFill, args?: unknown) => parseMail(bytes, args as Partial<MailParseArgs> | undefined),
  /** read_webpage: untrusted HTML is parsed here, never in the API process. */
  webPageMarkdown: (bytes: ArrayBuffer, _fileType: string, _ocr?: OcrFill, args?: unknown) => webPageMarkdown(bytes, args as { url: string } | undefined),
};

export type ExtractionOps = typeof EXTRACTION_OPS;
export type ExtractionOp = keyof ExtractionOps;
