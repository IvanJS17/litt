"use client";

import type { AppTranslate } from "@/i18n/Translate";
import { isCitedByPage } from "../shared/types";

const INLINE_METADATA_RE = /\[\[((?:[^\[\]]|\[[^\]]*\])+)\]\]/g;

export interface ParsedCitation {
    documentId?: string;
    page?: number;
    sheet?: string;
    cell?: string;
    quote: string;
}

/** The file behind a citation: its document's, or the row's own when the citation names none. */
export type SourceFilename = (documentId: string | undefined) => string | undefined;

/** A marker always carries a page, also for a file that has none to name: those lose it here, before anything shows it. */
export function withRealPages(citations: ParsedCitation[], filenameOf: SourceFilename): ParsedCitation[] {
    return citations.map((citation) =>
        isCitedByPage(filenameOf(citation.documentId) ?? "") ? citation : { ...citation, page: undefined },
    );
}

/** Where the citation is in its source: the cell of a spreadsheet, the page of a file with pages, or null. */
export function citationLocation(citation: ParsedCitation, t: AppTranslate): string | null {
    if (citation.sheet && citation.cell) return `${citation.sheet}!${citation.cell}`;
    return citation.page ? t("shared.types.page", { page: citation.page }) : null;
}

export function citationTitle(citation: ParsedCitation, t: AppTranslate): string {
    const location = citationLocation(citation, t);
    return location ? `${location}: "${citation.quote}"` : `"${citation.quote}"`;
}

/**
 * Replaces [[page:n||quote:...]] markers with `§idx§` placeholders.
 * Returns the processed string and an ordered array of extracted citation data.
 */
export function preprocessCitations(text: string): {
    processed: string;
    citations: ParsedCitation[];
} {
    const citations: ParsedCitation[] = [];
    INLINE_METADATA_RE.lastIndex = 0;
    const processed = text.replace(
        INLINE_METADATA_RE,
        (fullMarker, rawMetadata: string) => {
            const pageCitation = parsePageCitation(rawMetadata);
            const spreadsheetCitation = parseSpreadsheetCitation(rawMetadata);
            const citation = pageCitation ?? spreadsheetCitation;
            if (!citation) return fullMarker;

            const idx = citations.length;
            citations.push(citation);
            return `§${idx}§`;
        },
    );
    return { processed, citations };
}

function parsePageCitation(metadata: string): ParsedCitation | null {
    const match = metadata.match(
        /^(?:document:([^|]+)\|\|)?page:(\d+)\|\|(?:quote:)?([\s\S]+)$/i,
    );
    if (!match) return null;
    return {
        documentId: match[1]?.trim() || undefined,
        page: parseInt(match[2], 10),
        quote: match[3].trim(),
    };
}

function parseSpreadsheetCitation(metadata: string): ParsedCitation | null {
    const quoteSeparator = metadata.search(/\|\|quote:/i);
    if (quoteSeparator < 0) return null;

    const locatorMetadata = metadata.slice(0, quoteSeparator);
    const quote = metadata
        .slice(quoteSeparator)
        .replace(/^\|\|quote:/i, "")
        .trim();
    if (!quote) return null;

    const fields = new Map<string, string>();
    for (const part of locatorMetadata.split("||")) {
        const separator = part.indexOf(":");
        if (separator < 0) continue;
        const key = part.slice(0, separator).trim().toLowerCase();
        const value = part.slice(separator + 1).trim();
        if (value) fields.set(key, value);
    }

    const sheet = fields.get("sheet");
    const row = fields.get("row");
    const column = fields.get("col") ?? fields.get("column");
    const cell = fields.get("cell") ?? (column && row ? `${column}${row}` : undefined);
    if (!sheet || !cell) return null;

    return {
        documentId: fields.get("document"),
        sheet,
        cell,
        quote,
    };
}
