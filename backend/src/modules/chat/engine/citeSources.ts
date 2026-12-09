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
} from "./types";
import type {
  CitationsRecordedEvent,
  SourceDocumentType,
} from "@mike/contracts";
import { sourceDocumentType } from "../../../lib/sourceDocuments";
import { verifyCitations } from "./verifyCitations";

/**
 * The assistant records what its answer cites with this tool before it
 * writes the answer (web chat, matter chat and their subagents). A tool call
 * is structured, checked when it is made, and answered, so a quote that is
 * not in its source is returned to the model, to be corrected before the
 * prose that relies on it is written.
 *
 * LiTT: every quote goes through the same exact-quote verification as the
 * <CITATIONS> block did (verifyCitations), a document the conversation does
 * not hold is refused, and the recorded citations are what the Jev check and
 * the legal-source check read at the end of the turn. The Word chat and the
 * tabular review keep the block until stage 2 of T17.
 */
export const CITE_SOURCES_TOOL_NAME = "cite_sources";

/** An answer cites at most this many entries. */
export const MAX_CITATIONS = 50;
const MAX_QUOTES_PER_CITATION = 3;
/** How much of a quote the tool result repeats back when it flags it. */
const MAX_ECHOED_QUOTE_CHARS = 160;
/** How much of a model-written document id the tool result repeats back. */
const MAX_ECHOED_ID_CHARS = 80;

const TOOL_DESCRIPTION =
  "Record the passages your answer will cite. Call it after your research and BEFORE you write the answer, with one entry per [N] marker the answer will contain, then write the answer placing those markers. Each quote is checked against its source and the result lists any that were not found, so you can correct them first. To drop a claim, pass its refs in drop_refs, with citations: [] if dropping only. Calling it again adds entries; an entry whose ref was already recorded replaces it. Skip this call if there is nothing to record or withdraw.";

export const CITE_DOCUMENTS_TOOL = {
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
            properties: {
              ref: {
                type: "integer",
                minimum: 1,
                description:
                  "The marker number: the entry with ref 2 backs every [2] in the answer. Refs run 1 through N with no gaps.",
              },
              doc_id: {
                type: "string",
                description:
                  'The document\'s exact chat-local label, such as "doc-0". Never a filename or document UUID.',
              },
              quotes: {
                type: "array",
                minItems: 1,
                maxItems: MAX_QUOTES_PER_CITATION,
                description:
                  "The passages that support the claim: one by default, at most three.",
                items: {
                  type: "object",
                  properties: {
                    quote: {
                      type: "string",
                      description:
                        "Exact verbatim text from the source, ideally 25 words or fewer. For a spreadsheet, the plain cell value.",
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
                  required: ["quote"],
                },
              },
            },
            required: ["ref", "doc_id", "quotes"],
          },
        },
      },
      required: ["citations"],
    },
  },
};

type RecordedCitation = Record<string, unknown> & { ref: number };
type CitedSource = CitationsRecordedEvent["sources"][number];
type NotFound = { ref: number; quote: string };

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
export function documentCitations(deps: DocumentCitationDeps) {
  return {
    build(
      raw: unknown,
    ): { citation: RecordedCitation } | { ref: number | null; error: string } {
      const parsed = normalizeCitation(raw);
      if (!parsed) {
        return {
          ref: entryRef(raw),
          error:
            "Each entry needs a positive integer ref, a doc_id and at least one quote.",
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
              "The quotes do not occur verbatim in that source. Copy them exactly from the text you read.",
          };
    },
    async verify(
      built: RecordedCitation[],
    ): Promise<{ citations: RecordedCitation[]; notFound: NotFound[] }> {
      const citations = (await verifyCitations(
        built,
        onceEach(deps.readSourceText),
      )) as RecordedCitation[];
      const notFound: NotFound[] = [];
      for (const citation of citations) {
        for (const row of (citation.quotes ?? []) as {
          quote?: unknown;
          verification?: { verified?: unknown };
        }[]) {
          if (
            row.verification?.verified === false &&
            typeof row.quote === "string"
          ) {
            notFound.push({ ref: citation.ref, quote: echo(row.quote) });
          }
        }
      }
      return { citations, notFound };
    },
    sourceOf(citation: RecordedCitation): CitedSource {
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

export type CitationKind = ReturnType<typeof documentCitations>;

/** Each source once, under its lowest ref (citations come in ref order). */
function uniqueSources(
  citations: RecordedCitation[],
  sourceOf: CitationKind["sourceOf"],
): CitedSource[] {
  const byKey = new Map<string, CitedSource>();
  for (const citation of citations) {
    const key = JSON.stringify([
      "document",
      citation.document_id ?? citation.doc_id,
      citation.version_id ?? citation.version_number ?? null,
    ]);
    if (!byKey.has(key)) byKey.set(key, sourceOf(citation));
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
          error: `Pass a non-empty citations array: one entry per [N] marker, each with ref, doc_id and quotes, or citations: [] with positive integer drop_refs (up to ${MAX_CITATIONS}).`,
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

    const { citations: verified, notFound } = await kind.verify([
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
        ...(rejected.length ? { rejected } : {}),
        next: notes.join(" "),
      }),
      event: {
        type: "citations_recorded",
        refs: [...new Set(thisCall.map((c) => c.ref))],
        ...(removed.length ? { removed_refs: removed } : {}),
        sources: uniqueSources(thisCall, kind.sourceOf),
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
