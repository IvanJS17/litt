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
import { documentSuffix, hasPageMarks } from "../../../lib/documentTypes";
import { quoteOccursVerbatim } from "./tools/externalSources";

// ---------------------------------------------------------------------------
// Internal citation parse types
// ---------------------------------------------------------------------------

type DocumentQuote = {
  /** Absent when the model named none, and for a source without `[Page N]` marks. */
  page?: number | string;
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
  page?: number | string;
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

function normalizeCitationPage(value: unknown): number | string | undefined {
  if (typeof value === "number") {
    return value;
  } else if (typeof value === "string" && /^\d+\s*-\s*\d+$/.test(value)) {
    return value;
  } else {
    const n = parseInt(String(value ?? ""), 10);
    return Number.isFinite(n) ? n : undefined;
  }
}

/** The quotes without a page: the number a model gives for a source without page marks is not a place in it. */
function withoutPages(quotes: DocumentQuote[]): DocumentQuote[] {
  return quotes.map(({ page: _page, ...quote }) => quote);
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
    quote: citation.quote,
    quotes: withoutPages(citation.quotes),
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
  const paged = hasPageMarks(requestScopedDocument?.file_type || documentSuffix(filename));
  const citedQuotes = paged ? citation.quotes : withoutPages(citation.quotes);
  const quotes: SourceDocumentQuote[] = citedQuotes.map((quote) => ({
    quote: quote.quote,
    target: {
      ...(quote.page !== undefined ? { page: quote.page } : {}),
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
    page: citedQuotes[0].page,
    quote: citation.quote,
    sheet: citation.sheet,
    cell: citation.cell,
    quotes: citedQuotes,
  };
}
