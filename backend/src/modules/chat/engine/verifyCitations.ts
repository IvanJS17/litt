import type { QuoteVerification } from "./types";
import { sourceProviderFor } from "../../source-documents/sourceDocuments.service";
import { quoteOccursVerbatim } from "./tools/externalSources";
import { normalizeWithMap, type NormalizeOptions } from "./tools/documentOps";

// Mirrors the frontend: cross-page quotes join two page segments with this
// sentinel (see expandDocumentQuoteEntry in
// frontend/src/app/components/shared/types.ts).
const PAGE_BREAK_SENTINEL = "[[PAGE_BREAK]]";
const ELLIPSIS_PATTERN = /\.{3}|…/;

// Cross-page quote fragments should straddle one page boundary, but extracted
// text may place headers, footers, or footnotes between them. Keep the bound
// deliberately generous while refusing to join passages from distant pages.
const MAX_PAGE_BREAK_SPAN_CHARS = 5_000;

// Repeated phrases require trying later occurrences when an early match cannot
// form a valid chain. Bound that search and fail closed on pathological input.
const MAX_LOCATE_ATTEMPTS = 64;

// Source-text sentinels returned by readDocumentContent when a document can't
// be read. Treat these as "no source" so every quote falls back to unverified
// rather than false-negative matching against the literal error string.
const UNREADABLE_SOURCES = new Set([
  "Document could not be read.",
  "Document not found.",
  "Document processing is busy. Try again shortly.",
]);

type QuoteLocation = { start: number; end: number; excerpt: string };
type QuoteVerificationResult = QuoteVerification & {
  needs_correction: boolean;
};

// Tiers 2 and 3: whitespace + case, then also punctuation-tolerant.
const CHEAP_TIERS: NormalizeOptions[] = [{}, { stripPunctuation: true }];
// Tier 4: words hyphenated at a line end in the extracted text ("indem-",
// newline, "nification"), quoted joined. Tried, and indexed, only after the
// cheap tiers miss, and only for a source that has a line-end hyphen at all.
const LINE_END_HYPHEN_TIERS: NormalizeOptions[] = [
  { joinLineEndHyphens: "keep" },
  { joinLineEndHyphens: "drop" },
  { stripPunctuation: true, joinLineEndHyphens: "drop" },
];
const MAY_HAVE_LINE_END_HYPHEN = /[-\u2010\u2011\u00ad][^\S\n\r]*[\n\r]/;

// Cached indexes are keyed by EVERY option: an index built with one join mode
// served to another tier would match text that tier is meant to reject.
const optionsKey = (opts: NormalizeOptions) =>
  `${opts.stripPunctuation ? "strip" : "punct"}/${opts.joinLineEndHyphens ?? "nojoin"}`;

type QuoteSource = {
  source: string;
  normalized: Map<string, ReturnType<typeof normalizeWithMap>>;
  needles: Map<string, string>;
  mayHaveLineEndHyphen?: boolean;
};
const prepareSource = (source: string): QuoteSource => ({ source, normalized: new Map(), needles: new Map() });

function lineEndHyphenTiers(prepared: QuoteSource): NormalizeOptions[] {
  prepared.mayHaveLineEndHyphen ??= MAY_HAVE_LINE_END_HYPHEN.test(prepared.source);
  return prepared.mayHaveLineEndHyphen ? LINE_END_HYPHEN_TIERS : [];
}

/** Request-local reuse: text changes create a new index; nothing crosses users or turns. */
export function createQuoteVerifier(source: string) {
  const prepared = prepareSource(source);
  return (quote: string) => verifyQuoteAgainstSource(source, quote, prepared);
}

function verifierCache() {
  const byText = new Map<string, ReturnType<typeof createQuoteVerifier>>();
  return (source: string) => {
    let verify = byText.get(source);
    if (!verify) { verify = createQuoteVerifier(source); byText.set(source, verify); }
    return verify;
  };
}

/**
 * Above this length only an exact match is tried: the tolerant tiers index the
 * whole source synchronously, so one miss on a very large text would hold the
 * process for seconds. Larger sources fail closed (not verified).
 */
const MAX_TOLERANT_SOURCE_CHARS = 1_000_000;

/**
 * Locate `quote` inside `source`, returning the exact original substring
 * (`excerpt`) plus its char offsets into `source`. Tries progressively more
 * tolerant matchers and returns the first hit:
 *   1. exact substring
 *   2. whitespace + case normalized
 *   3. whitespace + case + punctuation normalized (tolerant/fuzzy)
 *   4. as 2 and 3, with words hyphenated at a line end joined
 * Offsets index into the EXTRACTED source text, not the raw file bytes.
 */
export function locateQuote(
  source: string,
  quote: string,
  prepared = prepareSource(source),
): QuoteLocation | null {
  if (!source || !quote) return null;

  // Tier 1: exact.
  const exactIdx = source.indexOf(quote);
  if (exactIdx >= 0) {
    return { start: exactIdx, end: exactIdx + quote.length, excerpt: quote };
  }
  if (source.length > MAX_TOLERANT_SOURCE_CHARS) return null;

  for (const opts of [...CHEAP_TIERS, ...lineEndHyphenTiers(prepared)]) {
    const location = locateNormalized(prepared, quote, opts);
    if (location) return location;
  }
  return null;
}

const earliest = (locations: (QuoteLocation | null)[]) =>
  locations.reduce<QuoteLocation | null>((first, candidate) =>
    candidate && (!first || candidate.start < first.start) ? candidate : first, null);

/** Locate a quote at or after `from`, preserving offsets into `source`. */
function locateQuoteFrom(
  prepared: QuoteSource,
  quote: string,
  from: number,
): QuoteLocation | null {
  const { source } = prepared;
  if (from >= source.length) return null;
  const offset = Math.max(0, from);
  const exactIndex = source.indexOf(quote, offset);
  const exact = exactIndex >= 0 ? { start: exactIndex, end: exactIndex + quote.length, excerpt: quote } : null;
  if (source.length > MAX_TOLERANT_SOURCE_CHARS) return exact;
  const at = (opts: NormalizeOptions) => locateNormalized(prepared, quote, opts, offset);
  // Line-end hyphen indexes are built only when no cheap tier matches.
  return earliest([exact, ...CHEAP_TIERS.map(at)]) ?? earliest(lineEndHyphenTiers(prepared).map(at));
}

/**
 * Locate segments in document order with a bounded gap. Backtracking lets a
 * later occurrence of repeated text satisfy the complete chain.
 */
function locateSegmentsInOrder(
  prepared: QuoteSource,
  segments: string[],
  maxGap: number,
): QuoteLocation[] | null {
  let attempts = 0;

  const search = (
    index: number,
    from: number,
    previousEnd: number | null,
  ): QuoteLocation[] | null => {
    if (index === segments.length) return [];

    let cursor = from;
    while (attempts < MAX_LOCATE_ATTEMPTS) {
      attempts += 1;
      const location = locateQuoteFrom(prepared, segments[index], cursor);
      if (!location) return null;
      if (previousEnd !== null && location.start - previousEnd > maxGap) {
        return null;
      }

      const remaining = search(index + 1, location.end, location.end);
      if (remaining) return [location, ...remaining];

      cursor = location.start + 1;
    }

    return null;
  };

  return search(0, 0, null);
}

function locateNormalized(
  prepared: QuoteSource,
  quote: string,
  opts: NormalizeOptions,
  from = 0,
): QuoteLocation | null {
  const tier = optionsKey(opts);
  let normalized = prepared.normalized.get(tier);
  if (!normalized) {
    normalized = normalizeWithMap(prepared.source, opts);
    prepared.normalized.set(tier, normalized);
  }
  const { norm, origIdx } = normalized;
  const key = `${tier}:${quote}`;
  let needle = prepared.needles.get(key);
  if (needle === undefined) {
    needle = normalizeWithMap(quote, opts).norm.trim();
    prepared.needles.set(key, needle);
  }
  if (!needle) return null;
  // Locate the normalized offset in O(log L), without rebuilding a suffix map.
  let low = 0, high = origIdx.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (origIdx[mid] < from) low = mid + 1; else high = mid;
  }
  const pos = norm.indexOf(needle, low);
  if (pos < 0) return null;
  const start = origIdx[pos] ?? 0;
  const end = origIdx[pos + needle.length - 1] + 1;
  return { start, end, excerpt: prepared.source.slice(start, end) };
}

/**
 * Verify a single model quote against the source text, returning the
 * per-quote verification record. Cross-page quotes and quotes abbreviated with
 * `...` or `…` are split and each segment verified independently; char offsets
 * are only attached for contiguous single-segment quotes.
 */
export function verifyQuoteAgainstSource(
  source: string,
  quote: string,
  prepared = prepareSource(source),
): QuoteVerificationResult {
  if (!source || UNREADABLE_SOURCES.has(source)) {
    return { verified: false, needs_correction: false };
  }

  if (quote.includes(PAGE_BREAK_SENTINEL)) {
    const segments = quote
      .split(PAGE_BREAK_SENTINEL)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (!segments.length) return { verified: false, needs_correction: false };

    // Verify each segment independently (segments may contain ellipsis,
    // handled recursively by the ellipsis branch below).
    const verified = segments.map((seg) =>
      verifyQuoteAgainstSource(source, seg, prepared),
    );
    if (verified.some((result) => !result.verified)) {
      return { verified: false, needs_correction: false };
    }

    // Enforce document order and proximity across every plain-text fragment.
    // Including all ellipsis fragments makes the next page begin after the
    // preceding page segment's complete matched span, not merely its start.
    const anchorSegments = segments.flatMap((segment) => {
      const fragments = segment
        .split(ELLIPSIS_PATTERN)
        .map((fragment) => fragment.trim())
        .filter((fragment) => /[\p{L}\p{N}]/u.test(fragment));
      return fragments.length > 0 ? fragments : [segment];
    });
    const anchors = locateSegmentsInOrder(
      prepared,
      anchorSegments,
      MAX_PAGE_BREAK_SPAN_CHARS,
    );
    if (!anchors) {
      return { verified: false, needs_correction: false };
    }

    return {
      verified: true,
      needs_correction: verified.some((result) => result.needs_correction),
      source_excerpt: verified
        .map((result, index) => result.source_excerpt ?? segments[index])
        .join(` ${PAGE_BREAK_SENTINEL} `),
    };
  }

  // The document viewers treat ASCII and Unicode ellipses as omission
  // separators and highlight each quoted segment independently. Mirror that
  // behavior here so a legitimate abbreviated quote is not rejected merely
  // because text was intentionally omitted between its verbatim segments.
  if (ELLIPSIS_PATTERN.test(quote)) {
    const segments = quote
      .split(ELLIPSIS_PATTERN)
      .map((segment) => segment.trim())
      // Match the viewers' normalization: punctuation-only remnants (for
      // example, the fourth dot in "....") do not form quoted segments.
      .filter((segment) => /[\p{L}\p{N}]/u.test(segment));
    if (!segments.length) return { verified: false, needs_correction: false };
    const located = segments.map((segment) => ({
      segment,
      location: locateQuote(source, segment, prepared),
    }));
    if (located.some(({ location }) => !location)) {
      return { verified: false, needs_correction: false };
    }
    return {
      verified: true,
      needs_correction: located.some(
        ({ segment, location }) => location!.excerpt !== segment,
      ),
      source_excerpt: located
        .map(({ location }) => location!.excerpt)
        .join(" ... "),
    };
  }

  const loc = locateQuote(source, quote, prepared);
  if (!loc) return { verified: false, needs_correction: false };
  return {
    verified: true,
    needs_correction: loc.excerpt !== quote,
    start_char: loc.start,
    end_char: loc.end,
    source_excerpt: loc.excerpt,
  };
}

type DocQuoteEntry = { page: number | string; quote: string };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Swap corrected quote text into the annotation's normalized document. */
function withVerifiedDocumentQuotes(
  documentValue: unknown,
  verifiedQuotes: { quote: string; verification: QuoteVerification }[],
): Record<string, unknown> | undefined {
  const document = record(documentValue);
  if (!document) return undefined;
  const documentQuotes = Array.isArray(document.quotes) ? document.quotes : [];
  return {
    ...document,
    quotes: documentQuotes.map((value, index) => {
      const quote = record(value);
      const verifiedQuote = verifiedQuotes[index];
      return quote && verifiedQuote
        ? {
            ...quote,
            quote: verifiedQuote.quote,
            verification: verifiedQuote.verification,
          }
        : value;
    }),
  };
}

/**
 * Attach server-side verification to one document citation annotation.
 * Source text is fetched once via `getSourceText(doc_id)` and each quote is
 * located in it; corrected quotes have the exact source excerpt swapped in so
 * the UI never shows drifted text.
 */
export async function verifyDocumentCitationAnnotation(
  annotation: unknown,
  getSourceText: (docId: string) => Promise<string>,
  verifierFor = verifierCache(),
): Promise<unknown> {
  if (!annotation || typeof annotation !== "object") return annotation;
  const a = annotation as Record<string, unknown>;
  const docId = typeof a.doc_id === "string" ? a.doc_id : null;
  if (!docId) return annotation;

  const entries: DocQuoteEntry[] = Array.isArray(a.quotes)
    ? (a.quotes as DocQuoteEntry[])
    : typeof a.quote === "string"
      ? [{ page: (a.page as number | string) ?? 1, quote: a.quote }]
      : [];
  if (!entries.length) return annotation;

  let source: string;
  try {
    source = await getSourceText(docId);
  } catch {
    source = "";
  }

  // A provider that verifies quotes exactly gets no fuzzy correction: a
  // changed legal quotation must never be surfaced as the source's words.
  const exact =
    sourceProviderFor(String(record(a.document)?.document_id ?? ""))
      ?.quoteVerification === "exact";
  const verifiedQuotes = entries.map((entry) => {
    const result = exact
      ? { verified: quoteOccursVerbatim(source, entry.quote), needs_correction: false }
      : verifierFor(source)(entry.quote);
    const { needs_correction, ...verification } = result;
    // Swap the exact source text into the displayed quote when it drifted,
    // so a drifted quote is never surfaced as the source's words.
    const quote =
      needs_correction && verification.source_excerpt
        ? verification.source_excerpt
        : entry.quote;
    return { ...entry, quote, verification };
  });

  const verified = verifiedQuotes.every((q) => q.verification.verified);

  const verifiedDocument = withVerifiedDocumentQuotes(
    a.document,
    verifiedQuotes,
  );

  return {
    ...a,
    quote: verifiedQuotes[0]?.quote ?? a.quote,
    quotes: verifiedQuotes,
    verified,
    ...(verifiedDocument ? { document: verifiedDocument } : {}),
  };
}

/**
 * Verify a batch of citation annotations against the extracted text of the
 * documents they cite. Every annotation goes through the same resolver, so a
 * citation can never silently bypass verification.
 */
export async function verifyCitations(
  annotations: unknown[],
  getSourceText: (docId: string) => Promise<string>,
): Promise<unknown[]> {
  const verifierFor = verifierCache();
  return Promise.all(
    annotations.map((annotation) =>
      verifyDocumentCitationAnnotation(annotation, getSourceText, verifierFor),
    ),
  );
}
