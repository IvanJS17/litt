import React from "react";
import { useTranslations } from "use-intl";
import { CitationPillUI } from "@mike/ui";
import type { WordCitation } from "../../../types";
import { citationQuote } from "../../../lib/citations";

interface SourceRow {
  key: string;
  label: string;
  /** `quote` is empty when the citation has no passage to go to: it is listed, but cannot be located. */
  entries: { ref: number; quote: string }[];
}

/** One row per cited source, in order of first citation, as the web groups them. */
export function citationSourceRows(
  citations: readonly WordCitation[] | undefined,
): SourceRow[] {
  const rows = new Map<string, SourceRow>();
  for (const [index, citation] of (citations ?? []).entries()) {
    // A citation without quoted text is still listed (the step above counts it); it just cannot be
    // located in the document.
    const quote = citationQuote(citation);
    const label = (citation.filename ?? citation.case_name ?? "").trim();
    // A citation that does not say where it comes from has no row to sit in.
    if (!label) continue;
    const key = citation.document_id ?? (label || "source");
    const ref =
      typeof citation.ref === "number" && citation.ref > 0
        ? citation.ref
        : index + 1;
    const row = rows.get(key) ?? { key, label, entries: [] };
    row.entries.push({ ref, quote });
    rows.set(key, row);
  }
  return [...rows.values()];
}

/**
 * The short «Citas» list at the end of an answer: each cited source once,
 * with a numbered pill per citation that takes you to the passage in the
 * document. Pills here stand alone, so they are 24 × 24 touch targets.
 */
export function CitationSourcesList({
  citations,
  onLocateCitation,
}: {
  citations: readonly WordCitation[] | undefined;
  onLocateCitation: (quote: string) => void;
}): React.ReactElement | null {
  const t = useTranslations();
  const rows = citationSourceRows(citations);
  if (rows.length === 0) return null;
  return (
    <section aria-label={t("assistant.citationSources.citations")} className="w-full">
      <h3 className="mb-1 font-serif text-sm font-medium text-gray-700">
        {t("assistant.citationSources.citations")}
      </h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.key} className="flex items-start gap-3 font-serif text-sm text-gray-700">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]" title={row.label}>
              {row.label}
            </span>
            <span className="flex max-w-[60%] shrink-0 flex-wrap justify-end gap-1">
              {row.entries.map((entry) => (
                <CitationPillUI
                  key={entry.ref}
                  size="target"
                  aria-label={t("word.citationNumber", { number: entry.ref })}
                  title={entry.quote ? t("word.showInTheDocument") : undefined}
                  disabled={!entry.quote}
                  onClick={() => onLocateCitation(entry.quote)}
                >
                  {entry.ref}
                </CitationPillUI>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
