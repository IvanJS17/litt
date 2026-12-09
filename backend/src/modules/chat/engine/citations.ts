import { type DocIndex, type DocStore, resolveDoc, resolveDocLabel } from "./types";
import {
  sourceDocumentType,
  type SourceDocument,
  type SourceDocumentQuote,
} from "../../../lib/sourceDocuments";
import {
  isExternalSourceDocumentId,
  sourceProviderFor,
} from "../../source-documents/sourceDocuments.service";
import { quoteOccursVerbatim } from "./tools/externalSources";
import { extractDelimitedBlock } from "../../../lib/textBlocks";

// ---------------------------------------------------------------------------
// Internal citation parse types
// ---------------------------------------------------------------------------

type DocumentQuote = {
  page: number | string;
  quote: string;
  // Spreadsheet sources are located by cell instead of page: `sheet` is the
  // worksheet name and `cell` is an A1 address or range (e.g. "B7" or "B7:C9").
  sheet?: string;
  cell?: string;
};

type ParsedDocumentCitation = {
  kind: "document";
  ref: number;
  doc_id: string;
  page: number | string;
  quote: string;
  sheet?: string;
  cell?: string;
  quotes: DocumentQuote[];
};

export type ParsedCitation = ParsedDocumentCitation;

export function normalizeCitation(raw: unknown): ParsedCitation | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const markerRef =
    typeof c.marker === "string"
      ? Number(c.marker.match(/^\[(\d+)\]$/)?.[1])
      : NaN;
  const ref =
    typeof c.ref === "number"
      ? c.ref
      : Number.isFinite(markerRef)
        ? markerRef
        : null;
  if (typeof ref !== "number") return null;
  const quote = typeof c.quote === "string" ? c.quote : c.text;

  if (typeof c.doc_id !== "string") return null;
  const quotes = normalizeDocumentCitationQuotes(c);
  if (!quotes.length) {
    if (typeof quote !== "string" || !quote) return null;
    quotes.push({
      page: normalizeCitationPage(c.page),
      quote,
      ...normalizeCellLocator(c),
    });
  }
  return {
    kind: "document",
    ref,
    doc_id: c.doc_id,
    page: quotes[0].page,
    quote: quotes[0].quote,
    sheet: quotes[0].sheet,
    cell: quotes[0].cell,
    quotes,
  };
}

/** Pull an optional spreadsheet `{sheet, cell}` locator off a raw object. */
function normalizeCellLocator(
  c: Record<string, unknown>,
): { sheet?: string; cell?: string } {
  const out: { sheet?: string; cell?: string } = {};
  if (typeof c.sheet === "string" && c.sheet.trim()) out.sheet = c.sheet.trim();
  if (typeof c.cell === "string" && c.cell.trim()) out.cell = c.cell.trim();
  return out;
}

function normalizeCitationPage(value: unknown): number | string {
  if (typeof value === "number") {
    return value;
  } else if (typeof value === "string" && /^\d+\s*-\s*\d+$/.test(value)) {
    return value;
  } else {
    const n = parseInt(String(value ?? ""), 10);
    if (!Number.isFinite(n)) return 1;
    return n;
  }
}

function normalizeDocumentCitationQuotes(
  c: Record<string, unknown>,
): DocumentQuote[] {
  if (!Array.isArray(c.quotes)) return [];
  return c.quotes
    .slice(0, 3)
    .map((raw): DocumentQuote | null => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const row = raw as Record<string, unknown>;
      const text = typeof row.quote === "string" ? row.quote : row.text;
      if (typeof text !== "string" || !text.trim()) return null;
      // Fall back to the top-level sheet/cell so a citation can set them once.
      return {
        page: normalizeCitationPage(row.page ?? c.page),
        quote: text,
        ...normalizeCellLocator({
          sheet: row.sheet ?? c.sheet,
          cell: row.cell ?? c.cell,
        }),
      };
    })
    .filter((quote): quote is DocumentQuote => !!quote);
}

// ---------------------------------------------------------------------------
// Citation block constants and parsers
// ---------------------------------------------------------------------------

export const CITATIONS_OPEN_TAG = "<CITATIONS>";
export const CITATIONS_CLOSE_TAG = "</CITATIONS>";

type CitationParseDiagnostics = {
  hasBlock: boolean;
  rawLength: number;
  error: string | null;
};

export function parseCitationsWithDiagnostics(text: string): {
  citations: ParsedCitation[];
  diagnostics: CitationParseDiagnostics;
} {
  const raw = extractDelimitedBlock(
    text,
    CITATIONS_OPEN_TAG,
    CITATIONS_CLOSE_TAG,
  );
  if (raw === null) {
    return { citations: [], diagnostics: { hasBlock: false, rawLength: 0, error: null } };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return {
        citations: [],
        diagnostics: { hasBlock: true, rawLength: raw.length, error: "CITATIONS block JSON was not an array." },
      };
    }
    return {
      citations: parsed.map(normalizeCitation).filter((c): c is ParsedCitation => c !== null),
      diagnostics: { hasBlock: true, rawLength: raw.length, error: null },
    };
  } catch (error) {
    return {
      citations: [],
      diagnostics: {
        hasBlock: true,
        rawLength: raw.length,
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function parseCitations(text: string): ParsedCitation[] {
  return parseCitationsWithDiagnostics(text).citations;
}

/**
 * Completed citation objects from a CITATIONS block that is still streaming.
 *
 * The parser keeps its scan state between `push` calls, so each delta costs
 * work proportional to its own length: nothing already scanned is read,
 * split or JSON-parsed again. `push` returns only the citations completed by
 * that delta. Like the whole-buffer parse it replaces, it stops at the close
 * tag (even one split across deltas) or at the array's closing `]`, and skips
 * an object that does not parse as a citation.
 */
export function createPartialCitationParser(): {
  push: (delta: string) => ParsedCitation[];
} {
  let finished = false;
  let arrayStarted = false;
  let inString = false;
  let escaped = false;
  let depth = 0;
  // Text of the object being read, from its `{` up to the end of the
  // previous delta; the current delta's part is sliced once it closes.
  let objectCarry: string | null = null;
  // How many leading characters of CITATIONS_CLOSE_TAG the input has
  // just matched. The tag's characters never change the JSON scan state,
  // so the scan can run ahead before the tag is recognised.
  let closeMatched = 0;

  const push = (delta: string): ParsedCitation[] => {
    const completed: ParsedCitation[] = [];
    if (finished) return completed;
    let objectStart = objectCarry === null ? -1 : 0;
    for (let i = 0; i < delta.length; i += 1) {
      const char = delta[i];
      if (char === CITATIONS_CLOSE_TAG[closeMatched]) {
        closeMatched += 1;
        if (closeMatched === CITATIONS_CLOSE_TAG.length) {
          finished = true;
          break;
        }
      } else {
        closeMatched = char === CITATIONS_CLOSE_TAG[0] ? 1 : 0;
      }
      if (!arrayStarted) {
        if (char === "[") arrayStarted = true;
        continue;
      }
      if (escaped) { escaped = false; continue; }
      if (char === "\\") { escaped = inString; continue; }
      if (char === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (char === "{") {
        if (depth === 0) {
          objectStart = i;
          objectCarry = "";
        }
        depth += 1;
      } else if (char === "}") {
        if (depth === 0) continue;
        depth -= 1;
        if (depth === 0 && objectCarry !== null) {
          const raw = objectCarry + delta.slice(objectStart, i + 1);
          objectCarry = null;
          objectStart = -1;
          try {
            const citation = normalizeCitation(JSON.parse(raw));
            if (citation) completed.push(citation);
          } catch { /* ignore incomplete/malformed partial object */ }
        }
      } else if (char === "]" && depth === 0) {
        finished = true;
        break;
      }
    }
    if (!finished && objectCarry !== null) {
      objectCarry += delta.slice(Math.max(objectStart, 0));
    }
    return completed;
  };
  return { push };
}

export function parsePartialCitationObjects(text: string): ParsedCitation[] {
  return createPartialCitationParser().push(text);
}

/**
 * A citation of a source read from a provider during this request. The source
 * is not an upload: there is no page or version. A provider that verifies
 * quotes exactly accepts a quote only when it occurs verbatim in the canonical
 * text, so a changed legal quotation can never be surfaced as verified; such a
 * citation is returned null when any quote fails. The citation carries the
 * provider's reference, never the text: the panel reads it again.
 */
function createExternalSourceCitation(
  citation: ParsedDocumentCitation,
  label: string,
  document: SourceDocument,
  text: string,
) {
  const exact = sourceProviderFor(document.document_id)?.quoteVerification !== "fuzzy";
  if (exact && citation.quotes.some(({ quote }) => !quoteOccursVerbatim(text, quote))) {
    return null;
  }
  const subdocumentId = document.subdocuments?.[0]?.document_id;
  const quotes: SourceDocumentQuote[] = citation.quotes.map((quote) => ({
    quote: quote.quote,
    verification: { verified: exact },
    target: subdocumentId ? { subdocument_id: subdocumentId } : {},
  }));
  return {
    type: "citation_data",
    kind: "document",
    ref: citation.ref,
    document: { ...document, quotes },
    doc_id: label,
    document_id: document.document_id,
    version_id: null,
    version_number: null,
    filename: document.title,
    verified: exact,
    page: citation.page,
    quote: citation.quote,
    quotes: citation.quotes,
  };
}

/**
 * Builds the citation annotation for one parsed citation, or null when it
 * names a request-scoped external source of an exact provider whose quotes do
 * not occur verbatim in it, or a provider id that was never read in this
 * request (callers drop those).
 */
export function createCitation(
  citation: ParsedCitation,
  docIndex: DocIndex,
  docStore?: DocStore,
) {
  // Resolve the id as the document tools do (label, filename, document id),
  // so a citation is stored as the one by label would be.
  const label =
    (docStore && resolveDocLabel(citation.doc_id, docStore, docIndex)) ||
    citation.doc_id;
  const docInfo = resolveDoc(label, docIndex);
  const requestScopedDocument = docStore?.get(label);
  if (docStore && requestScopedDocument?.external_source) {
    // A title names a source only when it names one document: with two
    // sharing it, the first would take quotes meant for the other.
    if (!docStore.has(citation.doc_id) && citation.doc_id === requestScopedDocument.filename) {
      let sameTitle = 0;
      for (const entry of docStore.values()) {
        if (entry.filename === citation.doc_id) sameTitle += 1;
      }
      if (sameTitle > 1) return null;
    }
    return createExternalSourceCitation(
      citation,
      label,
      requestScopedDocument.external_source,
      requestScopedDocument.inline_text ?? "",
    );
  }
  // A provider's document id cited without that source having been read in
  // this request has no text to verify against: it never becomes a citation.
  if (
    isExternalSourceDocumentId(citation.doc_id) ||
    (docInfo && isExternalSourceDocumentId(docInfo.document_id))
  ) {
    return null;
  }
  const documentId = docInfo?.document_id ?? label;
  const filename =
    docInfo?.filename ?? requestScopedDocument?.filename ?? citation.doc_id;
  const quotes: SourceDocumentQuote[] = citation.quotes.map((quote) => ({
    quote: quote.quote,
    target: {
      page: quote.page,
      ...(quote.sheet ? { sheet: quote.sheet } : {}),
      ...(quote.cell ? { cell: quote.cell } : {}),
    },
  }));
  return {
    type: "citation_data",
    kind: "document",
    ref: citation.ref,
    document: {
      document_id: documentId,
      title: filename,
      type: sourceDocumentType(filename),
      metadata: [],
      quotes,
      version_id: docInfo?.version_id ?? null,
      version_number: docInfo?.version_number ?? null,
    },
    doc_id: citation.doc_id,
    document_id: docInfo?.document_id,
    version_id: docInfo?.version_id ?? null,
    version_number: docInfo?.version_number ?? null,
    filename,
    page: citation.page,
    quote: citation.quote,
    sheet: citation.sheet,
    cell: citation.cell,
    quotes: citation.quotes,
  };
}
