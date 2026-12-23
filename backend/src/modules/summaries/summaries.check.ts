// What the model answered, checked against what it read (docs/document-summary.md).
//
// The answer is bounded (lib/modelJsonFence) before it is parsed. Every citation must be found in the text the model
// was given, with the matching a tabular review cell gets (`createTextQuoteCheck`); a sentence or point left without
// a verified citation is dropped, a key datum whose quote is not found loses its value. Nothing here interprets the
// words of the answer: it compares structured fields and looks quotes up in the text.

import { BoundedTextError, stripCodeFence } from "../../lib/modelJsonFence";
import { createTextQuoteCheck } from "../tabular/tabular.service";
import {
    KEY_DATA_FIELDS,
    SUMMARY_INPUT_MAX_CHARS,
    type KeyDataField,
    type KeyDatum,
    type SummaryCitation,
    type SummaryContent,
    type SummaryPoint,
    type SummarySentence,
} from "./summaries.shared";

const PAGE_MARK = "[Page ";
const MAX_ABOUT = 2;
const MAX_POINTS = 20;
const MAX_KEY_DATA = 20;
const MAX_PARTIES = 8;
const MAX_CITATIONS_PER_ITEM = 4;
const QUOTE_MIN = 4;
const QUOTE_MAX = 600;
const ABSENT_PHRASE = "no aparece en el documento";

type PageMark = { page: number; start: number };

/** The `[Page N]` marks of a text, in order. Plain scanning: cost in proportion to the text. */
export function pageMarks(text: string): PageMark[] {
    const marks: PageMark[] = [];
    let from = 0;
    for (;;) {
        const at = text.indexOf(PAGE_MARK, from);
        if (at < 0) return marks;
        let end = at + PAGE_MARK.length;
        while (end < text.length && text.charCodeAt(end) >= 48 && text.charCodeAt(end) <= 57) end += 1;
        const digits = text.slice(at + PAGE_MARK.length, end);
        if (digits && text.charCodeAt(end) === 93 /* ] */) marks.push({ page: Number(digits), start: at });
        from = end;
    }
}

/** The text a model is given: whole, or cut before the page that would pass the bound. */
export function boundSummarySource(text: string): { text: string; truncated: { last_page: number | null } | null } {
    if (text.length <= SUMMARY_INPUT_MAX_CHARS) return { text, truncated: null };
    let cut = SUMMARY_INPUT_MAX_CHARS;
    const marks = pageMarks(text.slice(0, SUMMARY_INPUT_MAX_CHARS));
    // Cut at the start of the last page mark inside the bound, so no page is half read.
    const last = marks.length > 1 ? marks[marks.length - 1] : null;
    if (last) cut = last.start;
    const kept = text.slice(0, cut).trimEnd();
    const kept_marks = pageMarks(kept);
    return { text: kept, truncated: { last_page: kept_marks.length ? kept_marks[kept_marks.length - 1].page : null } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

export const oneLine = (value: unknown, max: number): string => {
    if (typeof value !== "string") return "";
    // Single-spaced and bounded: a label or title is one line of the screen.
    return value.split(/\s+/).filter(Boolean).join(" ").slice(0, max);
};

function createCitationChecker(source: string) {
    const marks = pageMarks(source);
    const check = createTextQuoteCheck(source);
    const sectionChecks = new Map<number, ReturnType<typeof createTextQuoteCheck> | null>();
    const section = (page: number) => {
        if (!sectionChecks.has(page)) {
            const index = marks.findIndex((mark) => mark.page === page);
            sectionChecks.set(
                page,
                index < 0 ? null : createTextQuoteCheck(source.slice(marks[index].start, marks[index + 1]?.start ?? source.length)),
            );
        }
        return sectionChecks.get(page) ?? null;
    };
    const pageAt = (offset: number): number | null => {
        let page: number | null = null;
        for (const mark of marks) {
            if (mark.start > offset) break;
            page = mark.page;
        }
        return page;
    };
    return (raw: unknown): SummaryCitation | null => {
        if (!isRecord(raw) || typeof raw.quote !== "string") return null;
        const quote = raw.quote.trim();
        if (quote.length < QUOTE_MIN || quote.length > QUOTE_MAX) return null;
        // On the page the model named first; anywhere in the text otherwise. The page shown is where the quote
        // really is, never the one the model claimed.
        const claimed = typeof raw.page === "number" && Number.isSafeInteger(raw.page) ? section(raw.page) : null;
        const inPage = claimed?.(quote);
        const found = inPage ? { ...inPage, start: inPage.start + (marks.find((mark) => mark.page === raw.page)?.start ?? 0) } : check(quote);
        if (!found || found.excerpt.length > QUOTE_MAX || found.excerpt.includes(PAGE_MARK)) return null;
        return { page: pageAt(found.start), quote: found.excerpt };
    };
}

function citationsOf(raw: unknown, cite: (c: unknown) => SummaryCitation | null): SummaryCitation[] {
    if (!Array.isArray(raw)) return [];
    const out: SummaryCitation[] = [];
    for (const item of raw.slice(0, MAX_CITATIONS_PER_ITEM * 2)) {
        const verified = cite(item);
        if (verified && !out.some((c) => c.quote === verified.quote)) out.push(verified);
        if (out.length >= MAX_CITATIONS_PER_ITEM) break;
    }
    return out;
}

/**
 * The summary the model wrote, reduced to what its quotes prove. Null when the answer is not the JSON that was asked
 * for, or when nothing in it survives the check.
 */
export function checkSummaryAnswer(raw: string, source: string): Omit<SummaryContent, "truncated"> | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(stripCodeFence(raw));
    } catch (error) {
        if (error instanceof BoundedTextError) return null;
        return null;
    }
    if (!isRecord(parsed)) return null;
    const cite = createCitationChecker(source);

    const about: SummarySentence[] = [];
    for (const item of Array.isArray(parsed.about) ? parsed.about.slice(0, MAX_ABOUT * 2) : []) {
        if (!isRecord(item)) continue;
        const text = oneLine(item.text, 600);
        const citations = citationsOf(item.citations, cite);
        if (text && citations.length) about.push({ text, citations });
        if (about.length >= MAX_ABOUT) break;
    }

    const key_data: KeyDatum[] = [];
    const seen = new Set<KeyDataField>();
    let parties = 0;
    for (const item of Array.isArray(parsed.key_data) ? parsed.key_data.slice(0, MAX_KEY_DATA * 2) : []) {
        if (!isRecord(item)) continue;
        const field = KEY_DATA_FIELDS.find((name) => name === item.field);
        if (!field) continue;
        if (field === "party" ? parties >= MAX_PARTIES : seen.has(field)) continue;
        const label = field === "party" ? oneLine(item.label, 60) || null : null;
        const value = oneLine(item.value, 300);
        if (!value || value.toLowerCase().startsWith(ABSENT_PHRASE)) {
            key_data.push({ field, label, status: "absent", value: null, citation: null });
        } else {
            const citation = cite(item.citation);
            key_data.push(
                citation
                    ? { field, label, status: "found", value, citation }
                    : { field, label, status: "unconfirmed", value: null, citation: null },
            );
        }
        if (field === "party") parties += 1;
        else seen.add(field);
        if (key_data.length >= MAX_KEY_DATA) break;
    }

    const points: SummaryPoint[] = [];
    for (const item of Array.isArray(parsed.points) ? parsed.points.slice(0, MAX_POINTS * 2) : []) {
        if (!isRecord(item)) continue;
        const title = oneLine(item.title, 120);
        const text = oneLine(item.text, 800);
        const citations = citationsOf(item.citations, cite);
        if (!text || !citations.length) continue;
        points.push({ section: oneLine(item.section, 120) || null, title, text, citations });
        if (points.length >= MAX_POINTS) break;
    }

    const anyFound = key_data.some((datum) => datum.status === "found");
    if (!about.length && !anyFound && !points.length) return null;
    const document_kind = parsed.document_kind === "escritura" ? "escritura" : "otro";
    return { document_kind, about, key_data, points };
}
