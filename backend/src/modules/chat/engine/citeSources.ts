import {
  createCitation,
  normalizeCitation,
  type ParsedCitation,
} from "./citations";
import {
  resolveDoc,
  resolveDocLabel,
  type DocIndex,
  type DocStore,
  type TabularCellStore,
} from "./types";
import type {
  CitationsRecordedEvent,
  SourceDocumentType,
} from "@mike/contracts";
import { sourceDocumentType } from "../../../lib/sourceDocuments";
import { createQuoteVerifier, verifyCitations } from "./verifyCitations";

/**
 * The assistant records what its answer cites with this tool before it
 * writes the answer (web chat, matter chat and their subagents). A tool call
 * is structured, checked when it is made, and answered, so a quote that is
 * not in its source is returned to the model, to be corrected before the
 * prose that relies on it is written.
 *
 * LiTT: every quote goes through the exact-quote verification
 * (verifyCitations), a document the conversation does not hold is refused,
 * and the recorded citations are what the Jev check and the legal-source
 * check read at the end of the turn. Every surface records this way: the web
 * chat, the matter chat, the Word chat (its active document) and the tabular
 * review (the cell variant of the tool, `tabularCitations`).
 */
export const CITE_SOURCES_TOOL_NAME = "cite_sources";

/** An answer cites at most this many entries. */
export const MAX_CITATIONS = 50;
/** How much of a quote the tool result repeats back when it flags it. */
const MAX_ECHOED_QUOTE_CHARS = 160;
/** How much of a model-written document id the tool result repeats back. */
const MAX_ECHOED_ID_CHARS = 80;

const TOOL_DESCRIPTION =
  "Record the passages your answer will cite. Call it after your research and BEFORE you write the answer, with one entry per [N] marker the answer will contain and one quote per entry, then write the answer placing those markers. Each quote is checked against its source and the result lists any that were not found, so you can correct them first. To drop a claim, pass its refs in drop_refs, with citations: [] if dropping only. Calling it again adds entries; an entry whose ref was already recorded replaces it. Skip this call if there is nothing to record or withdraw.";

const REF_PROPERTY = {
  type: "integer",
  minimum: 1,
  description:
    "The marker number: the entry with ref 2 backs every [2] in the answer. Every quote has its own ref. Refs run 1 through N with no gaps.",
};

/** The tool for one kind of source: `properties` are the entry's own. */
function citeSourcesTool(
  properties: Record<string, unknown>,
  required: string[],
) {
  return {
    type: "function",
    function: {
      name: CITE_SOURCES_TOOL_NAME,
      description: TOOL_DESCRIPTION,
      parameters: {
        type: "object",
        properties: {
          drop_refs: {
            type: "array",
            maxItems: MAX_CITATIONS,
            items: { type: "integer", minimum: 1 },
            description:
              "Previously recorded refs to remove before recording the supplied citations.",
          },
          citations: {
            type: "array",
            maxItems: MAX_CITATIONS,
            description:
              "One entry per citation marker, in the order the markers first appear in the answer.",
            items: {
              type: "object",
              properties: { ref: REF_PROPERTY, ...properties },
              required: ["ref", ...required],
            },
          },
        },
        required: ["citations"],
      },
    },
  };
}

/** A document (or the Word chat's active document) is cited by passage. */
export const CITE_DOCUMENTS_TOOL = citeSourcesTool(
  {
    doc_id: {
      type: "string",
      description:
        'The document\'s exact chat-local label, such as "doc-0". Never a filename or document UUID.',
    },
    quote: {
      type: "string",
      description:
        "The one passage this marker cites: continuous, exact verbatim text from the source, ideally 25 words or fewer. For a spreadsheet, the plain cell value. Give each further passage its own entry and ref.",
    },
    page: {
      type: "string",
      description:
        'The sequential [Page N] marker number, such as "3", or "41-42" for one quote crossing a page break (mark the break with [[PAGE_BREAK]]). Omit for unpaginated files and spreadsheets.',
    },
    sheet: {
      type: "string",
      description: "Spreadsheets only: the sheet name.",
    },
    cell: {
      type: "string",
      description:
        'Spreadsheets only: the A1 address or range quoted, such as "B7" or "B7:C9"; for a merged cell, the full range from its tag.',
    },
  },
  ["doc_id", "quote"],
);

/** A tabular review is cited by cell: the ones read with read_table_cells. */
export const CITE_TABLE_CELLS_TOOL = citeSourcesTool(
  {
    col_index: {
      type: "integer",
      minimum: 0,
      description: "The 0-based number of the COL the cell is in.",
    },
    row_index: {
      type: "integer",
      minimum: 0,
      description: "The 0-based number of the ROW the cell is in.",
    },
    quote: {
      type: "string",
      description:
        "The one passage this marker cites: continuous, exact verbatim text from the cell's summary. Give each further passage its own entry and ref.",
    },
  },
  ["col_index", "row_index", "quote"],
);

export type RecordedCitation = Record<string, unknown> & { ref: number };
type CitedSource = CitationsRecordedEvent["sources"][number];
type NotFound = { ref: number; quote: string };

/**
 * One kind of source the tool can cite (a document, or a tabular review's
 * cells): how an entry becomes a citation, how its quote is checked, and what
 * the timeline calls its source.
 */
export type CitationKind = {
  tool: ReturnType<typeof citeSourcesTool>;
  /** What an entry must carry, for the tool's error message. */
  entryShape: string;
  /** Asked once at the start of each call, before its entries are built. */
  begin?(): Promise<void>;
  build(
    raw: unknown,
  ): { citation: RecordedCitation } | { ref: number | null; error: string };
  verify(
    built: RecordedCitation[],
  ): Promise<{
    citations: RecordedCitation[];
    notFound: NotFound[];
    /** Quotes whose source text could not be had: nothing is known about them. */
    notChecked?: NotFound[];
  }>;
  /**
   * The end of the turn: the recorded citations once more, in ref order, as
   * the answer keeps them (a source the reader can no longer open is not
   * served, the quotes are checked again).
   */
  finalize?(citations: RecordedCitation[]): Promise<RecordedCitation[]>;
  sourceOf(citation: RecordedCitation): CitedSource;
  /** What makes two citations the same source in the timeline. */
  sourceKey(citation: RecordedCitation): string;
};

const ONE_QUOTE_PER_ENTRY =
  "An entry cites one quote. Give every further quote its own entry and ref, and its own marker in the answer.";

/** An entry that lists several quotes, whatever its shape. */
const listsSeveralQuotes = (raw: unknown) => {
  const quotes = (raw as { quotes?: unknown } | null)?.quotes;
  return Array.isArray(quotes) && quotes.length > 1;
};

const SOURCE_TYPES: ReadonlySet<SourceDocumentType> = new Set([
  "docx",
  "pdf",
  "spreadsheet",
  "case",
  "legislation",
  "legal_research",
]);

const echo = (quote: string) =>
  quote.length > MAX_ECHOED_QUOTE_CHARS
    ? `${quote.slice(0, MAX_ECHOED_QUOTE_CHARS)}…`
    : quote;

const echoId = (id: string) =>
  id.length > MAX_ECHOED_ID_CHARS ? `${id.slice(0, MAX_ECHOED_ID_CHARS)}…` : id;

function entryRef(raw: unknown): number | null {
  const ref = (raw as { ref?: unknown } | null)?.ref;
  return typeof ref === "number" && Number.isSafeInteger(ref) ? ref : null;
}

/** `read`, memoized by document for one verification pass. */
export function onceEach(
  read: (docId: string) => Promise<string>,
): (docId: string) => Promise<string> {
  const byDocId = new Map<string, Promise<string>>();
  return (docId) => {
    let pending = byDocId.get(docId);
    if (!pending) {
      pending = read(docId);
      byDocId.set(docId, pending);
    }
    return pending;
  };
}

export type DocumentCitationDeps = {
  docIndex: DocIndex;
  docStore: DocStore;
  /**
   * Reads a document's text through the turn's own reader (the person's
   * access, the document's current version). Each record call reads a
   * document once; a source the reader can no longer open reads as empty,
   * so its quotes are not verified.
   */
  readSourceText: (docId: string) => Promise<string>;
};

/** Why an entry the normalizer accepted still cannot be cited. */
function unknownSource(
  citation: ParsedCitation,
  deps: DocumentCitationDeps,
): string | null {
  const known =
    resolveDocLabel(citation.doc_id, deps.docStore, deps.docIndex) ??
    resolveDoc(citation.doc_id, deps.docIndex);
  return known
    ? null
    : `"${echoId(citation.doc_id)}" is not a document in this conversation. Use its chat-local label, such as "doc-0".`;
}

/** How one entry becomes a citation and how its quotes are checked. */
export function documentCitations(deps: DocumentCitationDeps): CitationKind {
  return {
    tool: CITE_DOCUMENTS_TOOL,
    entryShape: "ref, doc_id and quote",
    build(raw) {
      if (listsSeveralQuotes(raw)) {
        return { ref: entryRef(raw), error: ONE_QUOTE_PER_ENTRY };
      }
      const parsed = normalizeCitation(raw);
      if (!parsed) {
        return {
          ref: entryRef(raw),
          error:
            "Each entry needs a positive integer ref, a doc_id and one quote. Give every further quote its own entry and ref, and its own marker in the answer.",
        };
      }
      if (!Number.isSafeInteger(parsed.ref) || parsed.ref < 1) {
        return { ref: null, error: "A ref is a positive integer." };
      }
      const unknown = unknownSource(parsed, deps);
      if (unknown) return { ref: parsed.ref, error: unknown };
      const citation = createCitation(parsed, deps.docIndex, deps.docStore);
      return citation
        ? { citation: citation as RecordedCitation }
        : {
            ref: parsed.ref,
            error:
              "The quote does not occur verbatim in that source. Copy it exactly from the text you read.",
          };
    },
    async verify(built) {
      const citations = (await verifyCitations(
        built,
        onceEach(deps.readSourceText),
      )) as RecordedCitation[];
      const notFound: NotFound[] = [];
      const notChecked: NotFound[] = [];
      for (const citation of citations) {
        for (const row of (citation.quotes ?? []) as {
          quote?: unknown;
          verification?: { verified?: unknown; not_checked?: unknown };
        }[]) {
          if (
            row.verification?.verified === false &&
            typeof row.quote === "string"
          ) {
            (row.verification.not_checked ? notChecked : notFound).push({ ref: citation.ref, quote: echo(row.quote) });
          }
        }
      }
      return { citations, notFound, notChecked };
    },
    sourceKey(citation) {
      return JSON.stringify([
        "document",
        citation.document_id ?? citation.doc_id,
        citation.version_id ?? citation.version_number ?? null,
      ]);
    },
    sourceOf(citation) {
      const document = citation.document as
        | { type?: unknown; title?: unknown }
        | undefined;
      const named = citation.filename;
      const name =
        typeof named === "string" && named.trim()
          ? named.trim()
          : typeof document?.title === "string" && document.title.trim()
            ? document.title.trim()
            : "A document";
      const type = SOURCE_TYPES.has(document?.type as SourceDocumentType)
        ? (document!.type as SourceDocumentType)
        : sourceDocumentType(name);
      return { name, type, ref: citation.ref };
    },
  };
}

// ---------------------------------------------------------------------------
// Tabular review cells
// ---------------------------------------------------------------------------

const isIndex = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * Citations of a tabular review's cells, checked against what was read.
 *
 * `readableRows` is asked at the start of each call and again at the end of
 * the turn (the same question read_table_cells asks, `readableTableRowIds`):
 * a row the reader can no longer open is not served, so its cells are neither
 * recorded nor kept (rule 2). It fails closed: a review that cannot be
 * checked serves nothing.
 */
export function tabularCitations(
  store: TabularCellStore,
  readableRows: () => Promise<ReadonlySet<string> | null>,
): CitationKind {
  let readable: ReadonlySet<string> | null = null;
  const summaryOf = (citation: RecordedCitation) => {
    const column = store.columns[citation.col_index as number];
    const document = store.documents[citation.row_index as number];
    return column && document
      ? (store.cells.get(`${column.index}:${document.id}`)?.summary ?? "")
      : "";
  };
  const check = (citations: RecordedCitation[]) => {
    const notFound: NotFound[] = [];
    const checked = citations.map((citation) => {
      const result = createQuoteVerifier(summaryOf(citation))(
        citation.quote as string,
      );
      if (!result.verified) {
        notFound.push({ ref: citation.ref, quote: echo(citation.quote as string) });
      }
      // A drifted quote is shown as the cell's own words.
      const quote =
        result.needs_correction && result.source_excerpt
          ? result.source_excerpt
          : citation.quote;
      return { ...citation, quote, verified: result.verified };
    });
    return { citations: checked, notFound };
  };
  return {
    tool: CITE_TABLE_CELLS_TOOL,
    entryShape: "ref, col_index, row_index and quote",
    async begin() {
      readable = await readableRows().catch(() => null);
    },
    build(raw) {
      const entry = (raw ?? {}) as Record<string, unknown>;
      const ref = entryRef(raw);
      if (listsSeveralQuotes(raw)) return { ref, error: ONE_QUOTE_PER_ENTRY };
      const { col_index: col, row_index: row, quote } = entry;
      if (
        ref === null ||
        ref < 1 ||
        !isIndex(col) ||
        !isIndex(row) ||
        typeof quote !== "string" ||
        !quote.trim()
      ) {
        return {
          ref,
          error:
            "Each entry needs a positive integer ref, a col_index and row_index, and a quote.",
        };
      }
      if (!readable) return { ref, error: "The table could not be read." };
      const column = store.columns[col];
      const document = store.documents[row];
      if (!column || !document || !readable.has(document.id)) {
        return { ref, error: `COL:${col} ROW:${row} is not a cell of this review.` };
      }
      const cell = store.cells.get(`${column.index}:${document.id}`);
      if (cell === undefined) {
        return {
          ref,
          error: `Read COL:${col} ROW:${row} with read_table_cells before citing it.`,
        };
      }
      if (!cell?.summary) return { ref, error: `COL:${col} ROW:${row} is empty.` };
      return {
        citation: {
          type: "tabular_citation",
          ref,
          col_index: col,
          row_index: row,
          col_name: column.name,
          doc_name: document.filename,
          quote,
        },
      };
    },
    async verify(built) {
      return check(built);
    },
    async finalize(citations) {
      await this.begin!();
      const open = readable;
      const stillReadable = citations.filter((citation) => {
        const document = store.documents[citation.row_index as number];
        return !!open && !!document && open.has(document.id);
      });
      return check(stillReadable).citations;
    },
    sourceOf(citation) {
      const name = String(citation.doc_name);
      return { name, type: sourceDocumentType(name), ref: citation.ref };
    },
    sourceKey(citation) {
      return JSON.stringify(["row", citation.row_index]);
    },
  };
}

// ---------------------------------------------------------------------------
// Recorder
// ---------------------------------------------------------------------------

/** Each source once, under its lowest ref (citations come in ref order). */
function uniqueSources(
  citations: RecordedCitation[],
  kind: CitationKind,
): CitedSource[] {
  const byKey = new Map<string, CitedSource>();
  for (const citation of citations) {
    const key = kind.sourceKey(citation);
    if (!byKey.has(key)) byKey.set(key, kind.sourceOf(citation));
  }
  return [...byKey.values()];
}

/**
 * Collects one answer's citations from its cite_sources calls. Each call is
 * verified as it arrives, and the recorded citations are what the answer's
 * citations event carries.
 */
export function createCitationRecorder(kind: CitationKind) {
  const byRef = new Map<number, RecordedCitation>();

  /** The tool result for the model, and the timeline event for the call. */
  const record = async (
    input: unknown,
  ): Promise<{ content: string; event: CitationsRecordedEvent }> => {
    const args = input as { citations?: unknown; drop_refs?: unknown } | null;
    const entries = args?.citations;
    const { drop_refs: drop = [] } = args ?? {};
    if (
      !Array.isArray(entries) ||
      !Array.isArray(drop) ||
      drop.length > MAX_CITATIONS ||
      !drop.every((ref) => Number.isSafeInteger(ref) && ref > 0) ||
      (entries.length === 0 && drop.length === 0)
    ) {
      return {
        content: JSON.stringify({
          error: `Pass a non-empty citations array: one entry per [N] marker, each with ${kind.entryShape}, or citations: [] with positive integer drop_refs (up to ${MAX_CITATIONS}).`,
        }),
        // Shown as a call that recorded nothing.
        event: {
          type: "citations_recorded",
          refs: [],
          sources: [],
          quotes_not_found: 0,
          rejected: 0,
        },
      };
    }

    await kind.begin?.();
    const rejected: { ref: number | null; error: string }[] = [];
    const built = new Map<number, RecordedCitation>();
    // The cap counts citations, not entries, so invalid entries cannot
    // crowd out a valid one.
    const refsAfterCall = new Set(byRef.keys());
    for (const ref of drop) refsAfterCall.delete(ref);
    for (const raw of entries.slice(0, MAX_CITATIONS * 2)) {
      const result = kind.build(raw);
      if ("error" in result) {
        rejected.push(result);
        continue;
      }
      const { ref } = result.citation;
      // A ref sent twice in one call would silently lose one of its quotes.
      if (built.has(ref)) {
        rejected.push({
          ref,
          error: `Ref ${ref} is already used by another entry in this call. Give every quote its own ref.`,
        });
        continue;
      }
      if (!refsAfterCall.has(ref) && refsAfterCall.size >= MAX_CITATIONS) {
        rejected.push({
          ref,
          error: `An answer can cite at most ${MAX_CITATIONS} entries.`,
        });
        continue;
      }
      refsAfterCall.add(ref);
      built.set(ref, result.citation);
    }

    const { citations: verified, notFound, notChecked = [] } = await kind.verify([
      ...built.values(),
    ]);
    const removed: number[] = [];
    for (const ref of drop) {
      if (byRef.delete(ref) && !built.has(ref)) removed.push(ref);
    }
    for (const citation of verified) byRef.set(citation.ref, citation);

    const refs = [...byRef.keys()].sort((a, b) => a - b);
    const gapless = refs.every((ref, index) => ref === index + 1);
    const notes: string[] = [];
    if (notFound.length) {
      notes.push(
        "Some quotes were not found in their source. Call cite_sources again with the same ref and a quote copied exactly from the source, or drop the claim and remove its ref with drop_refs.",
      );
    }
    if (notChecked.length) {
      notes.push(
        "The check could not run for the quotes in quotes_not_checked: their source text was not available just now. This says nothing about whether they are correct, so do not drop, rewrite or call them wrong for this reason; they stay recorded, marked as not checked.",
      );
    }
    if (rejected.length) {
      notes.push("Rejected entries were not recorded; correct and resend them.");
    }
    if (!gapless) {
      notes.push(
        "Recorded refs have gaps. Number markers 1 through N in first-appearance order.",
      );
    }
    notes.push(
      "Then write the answer with an inline [N] marker for each recorded ref, where the claim it supports appears. Do not list the citations or quotes in the answer.",
    );

    const thisCall = [...verified].sort((a, b) => a.ref - b.ref);
    return {
      content: JSON.stringify({
        recorded_refs: refs,
        ...(notFound.length ? { quotes_not_found: notFound } : {}),
        ...(notChecked.length ? { quotes_not_checked: notChecked } : {}),
        ...(rejected.length ? { rejected } : {}),
        next: notes.join(" "),
      }),
      event: {
        type: "citations_recorded",
        refs: [...new Set(thisCall.map((c) => c.ref))],
        ...(removed.length ? { removed_refs: removed } : {}),
        sources: uniqueSources(thisCall, kind),
        quotes_not_found: notFound.length,
        rejected: rejected.length,
      },
    };
  };

  return {
    record,
    /** The recorded citations, in ref order. */
    citations(): RecordedCitation[] {
      return [...byRef.values()].sort((a, b) => a.ref - b.ref);
    },
  };
}

export type CitationRecorder = ReturnType<typeof createCitationRecorder>;

/**
 * The answer's citation markers, [1] or [1, 2]: the same pattern the web app
 * turns into citation links (preprocessCitations in
 * frontend/src/app/components/assistant/message/citationUtils.ts).
 */
const CITATION_MARKER = /\[(\d+(?:,\s*\d+)*)\]/g;

/**
 * The refs the answer's markers use that no recorded citation backs, in
 * ascending order. A number past the citation cap ([2024]) is not a ref.
 */
export function unrecordedMarkerRefs(
  answer: string,
  recorded: Iterable<number>,
): number[] {
  const known = new Set(recorded);
  const missing = new Set<number>();
  for (const [, refs] of answer.matchAll(CITATION_MARKER)) {
    for (const ref of refs.split(",").map(Number)) {
      if (ref >= 1 && ref <= MAX_CITATIONS && !known.has(ref)) missing.add(ref);
    }
  }
  return [...missing].sort((a, b) => a - b);
}

/**
 * What the model is told when its finished answer has unrecorded markers.
 * A notice, not an order: a bracketed number can be part of a quote, a
 * paragraph reference or a footnote rather than a citation marker.
 */
export function unrecordedMarkersNotice(refs: number[]): string {
  const markers = refs.map((ref) => `[${ref}]`).join(", ");
  const one = refs.length === 1;
  return `Note: your answer contains ${markers}, which ${one ? "looks like a citation marker" : "look like citation markers"}, but no citation was recorded for ${one ? "it" : "them"}. If ${one ? "it is a citation" : "any of them are citations"}, record ${one ? "it" : "those"} with ${CITE_SOURCES_TOOL_NAME} under the same ref, quoting the passage that supports the claim. If ${one ? "it is" : "they are"} part of the text for another reason, such as a quote, a paragraph reference or a footnote, no action is needed. Your answer has already been sent, so do not write anything further.`;
}

/**
 * A cite_sources input limited to adding `refs`. After the answer has been
 * sent, a late call may only record what it left out: dropping or replacing
 * a citation would change one the user has already seen.
 */
export function onlyAddingRefs(
  input: unknown,
  refs: ReadonlySet<number>,
): { citations: unknown[] } {
  const entries = (input as { citations?: unknown } | null)?.citations;
  return {
    citations: Array.isArray(entries)
      ? entries.filter((entry) => {
          const ref = (entry as { ref?: unknown } | null)?.ref;
          return typeof ref === "number" && refs.has(ref);
        })
      : [],
  };
}
