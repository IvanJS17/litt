// What is left to fill in or to look at in the stored text of one document:
// brackets, runs of underscores and dates (docs/mcp-server.md, «check_documents»,
// gives each definition). Pure functions. The text comes from outside: the
// caller bounds it, and every search here costs in proportion to its length.

import { normalizeDate } from "../../lib/documentDates";
import { countCharacters } from "../../lib/documentTextSlices";
import { normalizeWs } from "../../lib/matchText";

/** The most characters inside an unfilled marker (signs only), and inside any other bracket pair counted. */
export const PLACEHOLDER_MAX_CHARS = 40;
export const BRACKET_MAX_CHARS = 200;
/** The text given on each side of an occurrence, from its own line. */
export const CONTEXT_CHARS = 40;
/** What one document lists at most; what is past it is counted. */
export const FINDING_LIMITS = {
    placeholders: 30,
    occurrencesPerPlaceholder: 10,
    occurrences: 60,
    bracketedTexts: 40,
    dates: 40,
    dateForms: 10,
} as const;

export type Bracket = { start: number; end: number; text: string; kind: "placeholder" | "text" | "number" };

/** What a pair holding `inner` is; null when it is none of the three. */
function kindOf(inner: string): Bracket["kind"] | null {
    const length = countCharacters(inner);
    if (length === 0 || length > BRACKET_MAX_CHARS) return null;
    if (/\p{L}/u.test(inner)) return "text";
    if (/\p{N}/u.test(inner)) return "number";
    return length <= PLACEHOLDER_MAX_CHARS ? "placeholder" : null;
}

/**
 * The bracket pairs of one line. A pair is a `[` and the next `]` with no other
 * bracket between them, so of nested brackets only the innermost ones count.
 */
export function bracketsIn(line: string): Bracket[] {
    const found: Bracket[] = [];
    let open = -1;
    for (let i = 0; i < line.length; i++) {
        const character = line[i];
        if (character === "[") open = i;
        else if (character === "]" && open >= 0) {
            // A character takes at most two units: longer than that is over the bound without being read.
            const kind = i - open - 1 > 2 * BRACKET_MAX_CHARS ? null : kindOf(line.slice(open + 1, i));
            if (kind) found.push({ start: open, end: i + 1, text: line.slice(open, i + 1), kind });
            open = -1;
        }
    }
    return found;
}

/** The line without the bracket pairs that were counted: what the other searches read. */
function outsideBrackets(line: string, brackets: readonly Bracket[]): string {
    const parts: string[] = [];
    let from = 0;
    for (const { start, end } of brackets) {
        parts.push(line.slice(from, start));
        from = end;
    }
    parts.push(line.slice(from));
    return parts.join("\u0000");
}

export const underscoreRunsIn = (text: string): number => text.match(/_{3,}/g)?.length ?? 0;

// Day, month and year: in words, day first in numbers, or ISO. Every repetition is bounded.
const DATE =
    /(?<![\p{L}\p{N}])(?:\d{1,2}(?:\s{0,4}[oº°])?\s{1,4}de\s{1,4}(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s{1,4}(?:de|del)\s{1,4}\d{4}|(?<!\p{N}[/.-])(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}-\d{1,2}-\d{4}|\d{4}-\d{2}-\d{2})(?![/-]\p{N}))(?![\p{L}\p{N}])/giu;

/** The complete dates of a text, each as written; `date` is null when it cannot be read with certainty. */
export const datesIn = (text: string): { text: string; date: string | null }[] =>
    Array.from(text.matchAll(DATE), (match) => ({ text: match[0], date: normalizeDate(match[0]) }));

export type Occurrence = {
    context_before: string;
    context_after: string;
    /** Which appearance, of how many, the edit engine finds with this text and context; absent when it is the only one. */
    occurrence?: number;
    of?: number;
    /** It is in a footnote or an endnote, which the edit engine does not reach. */
    in_note?: true;
};

type Counted = { text: string; count: number };

export type TextFindings = {
    placeholders: (Counted & { at: Occurrence[] })[];
    placeholder_occurrences: number;
    placeholders_distinct: number;
    bracketed_texts: Counted[];
    bracketed_text_occurrences: number;
    bracketed_texts_distinct: number;
    bracketed_numbers: number;
    underscore_runs: number;
    dates: { date: string; forms: Counted[]; forms_not_shown: number }[];
    dates_distinct: number;
    unread_dates: Counted[];
    unread_dates_distinct: number;
};

const add = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
const counted = (counts: Map<string, number>, limit: number): Counted[] =>
    Array.from(counts.keys())
        .slice(0, limit)
        .map((text) => ({ text, count: counts.get(text)! }));

const lastPoints = (text: string) => Array.from(text.slice(-2 * CONTEXT_CHARS)).slice(-CONTEXT_CHARS).join("");
const firstPoints = (text: string) => Array.from(text.slice(0, 2 * CONTEXT_CHARS)).slice(0, CONTEXT_CHARS).join("");

type Picked = { line: number; start: number; text: string; shown: Occurrence };

/**
 * Says of each picked occurrence which one it is, of how many, as the edit
 * engine counts them: every place of the body, in order, where the marker
 * appears with that context, both compared the way the engine compares them.
 */
function numberOccurrences(lines: readonly string[], picked: readonly Picked[]): void {
    type Wanted = { pick: Picked; before: string; after: string; index: number; total: number };
    const byKey = new Map<string, Wanted[]>();
    for (const pick of picked) {
        const key = normalizeWs(pick.text).norm;
        const wanted = {
            pick,
            before: normalizeWs(pick.shown.context_before).norm,
            after: normalizeWs(pick.shown.context_after).norm,
            index: 0,
            total: 0,
        };
        const same = byKey.get(key);
        if (same) same.push(wanted);
        else byKey.set(key, [wanted]);
    }
    if (!byKey.size) return;
    lines.forEach((line, number) => {
        const places = bracketsIn(line).flatMap((bracket) => {
            if (bracket.kind !== "placeholder") return [];
            const key = normalizeWs(bracket.text).norm;
            return byKey.has(key) ? [{ start: bracket.start, key }] : [];
        });
        if (!places.length) return;
        const { norm, origIdx } = normalizeWs(line);
        let at = 0;
        for (const { start, key } of places) {
            while (origIdx[at] < start) at++;
            for (const wanted of byKey.get(key)!) {
                const from = at - wanted.before.length;
                if (from < 0 || !norm.startsWith(wanted.before, from) || !norm.startsWith(wanted.after, at + key.length)) continue;
                wanted.total++;
                if (wanted.pick.line === number && wanted.pick.start === start) wanted.index = wanted.total;
            }
        }
    });
    for (const wanted of byKey.values())
        for (const { pick, index, total } of wanted) if (total > 1) Object.assign(pick.shown, { occurrence: index, of: total });
}

/** The findings of a text: the lines of its body, and apart those of its notes. */
export function readTextFindings(body: readonly string[], notes: readonly string[] = []): TextFindings {
    const placeholders = new Map<string, { count: number; at: Occurrence[] }>();
    const texts = new Map<string, number>();
    const dates = new Map<string, Map<string, number>>();
    const unread = new Map<string, number>();
    const picked: Picked[] = [];
    let placeholderOccurrences = 0;
    let textOccurrences = 0;
    let numbers = 0;
    let underscores = 0;
    let contexts = 0;

    const read = (line: string, number: number, inNote: boolean) => {
        const brackets = bracketsIn(line);
        for (const { start, end, text, kind } of brackets) {
            if (kind === "number") numbers++;
            else if (kind === "text") {
                textOccurrences++;
                add(texts, text);
            } else {
                placeholderOccurrences++;
                const group = placeholders.get(text) ?? { count: 0, at: [] };
                placeholders.set(text, group);
                group.count++;
                const listed = placeholders.size <= FINDING_LIMITS.placeholders || group.at.length > 0;
                if (!listed || group.at.length >= FINDING_LIMITS.occurrencesPerPlaceholder || contexts >= FINDING_LIMITS.occurrences) continue;
                const shown: Occurrence = {
                    context_before: lastPoints(line.slice(Math.max(0, start - 2 * CONTEXT_CHARS), start)),
                    context_after: firstPoints(line.slice(end, end + 2 * CONTEXT_CHARS)),
                    ...(inNote ? { in_note: true as const } : {}),
                };
                group.at.push(shown);
                contexts++;
                if (!inNote) picked.push({ line: number, start, text, shown });
            }
        }
        const rest = outsideBrackets(line, brackets);
        underscores += underscoreRunsIn(rest);
        for (const { text, date } of datesIn(rest)) {
            if (date === null) add(unread, text);
            else {
                const forms = dates.get(date) ?? new Map<string, number>();
                dates.set(date, forms);
                add(forms, text);
            }
        }
    };
    body.forEach((line, number) => read(line, number, false));
    notes.forEach((line, number) => read(line, number, true));
    numberOccurrences(body, picked);

    return {
        placeholders: Array.from(placeholders.keys())
            .slice(0, FINDING_LIMITS.placeholders)
            .map((text) => ({ text, ...placeholders.get(text)! })),
        placeholder_occurrences: placeholderOccurrences,
        placeholders_distinct: placeholders.size,
        bracketed_texts: counted(texts, FINDING_LIMITS.bracketedTexts),
        bracketed_text_occurrences: textOccurrences,
        bracketed_texts_distinct: texts.size,
        bracketed_numbers: numbers,
        underscore_runs: underscores,
        dates: Array.from(dates.keys())
            .slice(0, FINDING_LIMITS.dates)
            .map((date) => ({
                date,
                forms: counted(dates.get(date)!, FINDING_LIMITS.dateForms),
                forms_not_shown: Math.max(0, dates.get(date)!.size - FINDING_LIMITS.dateForms),
            })),
        dates_distinct: dates.size,
        unread_dates: counted(unread, FINDING_LIMITS.dates),
        unread_dates_distinct: unread.size,
    };
}
