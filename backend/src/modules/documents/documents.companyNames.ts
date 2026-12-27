// Company names written in more than one way across documents
// (docs/mcp-server.md, «check_documents», gives the rule). Pure functions; the
// text comes from outside, and both cost in proportion to its length.

/** How far back a name is read from its corporate ending. */
const NAME_MAX_WORDS = 12;
const NAME_MAX_CHARS = 160;
const CONNECTORS = new Set(["de", "del", "la", "las", "los", "el", "y", "e", "&"]);

// The corporate endings, on a line whose runs of white space are one space. With «de C.V.» or «de R.L.» the dots and
// spaces between letters are optional; the short forms need their dots. Every repetition is bounded.
const ENDING =
    /(?<![\p{L}\p{N}])(?:S\.? ?A\.? ?(?:(?:P\.? ?I\.?|B\.?) ?)?de ?C\.? ?V\.?|S\.? ?de ?R\.? ?L\.?(?: ?de ?C\.? ?V\.?)?|S\.A\.P\.I\.|S\.A\.S\.|S\.A\.|S\.C\.|A\.C\.)(?![\p{L}\p{N}])/giu;

const AROUND_A_WORD = new Set(['"', "'", "«", "»", "“", "”", "‘", "’", ","]);
function bare(word: string): string {
    let from = 0;
    let to = word.length;
    while (from < to && AROUND_A_WORD.has(word[from])) from++;
    while (to > from && AROUND_A_WORD.has(word[to - 1])) to--;
    return word.slice(from, to);
}

/** Where the name before an ending that starts at `at` begins; null when there is none. */
function nameStart(line: string, at: number): number | null {
    let end = at;
    while (end > 0 && (line[end - 1] === " " || line[end - 1] === ",")) end--;
    const floor = Math.max(0, end - NAME_MAX_CHARS);
    const words: { start: number; connector: boolean }[] = [];
    while (end > floor && words.length < NAME_MAX_WORDS) {
        let start = end;
        while (start > floor && line[start - 1] !== " ") start--;
        // A word cut by the bound is not part of the name.
        if (start > 0 && line[start - 1] !== " ") break;
        const word = line.slice(start, end);
        const core = bare(word);
        const connector = CONNECTORS.has(core.toLowerCase());
        if (!core || /[();:]/.test(word) || !(connector || /^[\p{Lu}\p{N}]/u.test(core))) break;
        words.push({ start, connector });
        end = start - 1;
    }
    // A name does not start with a connector.
    while (words.length && words[words.length - 1].connector) words.pop();
    return words.length ? words[words.length - 1].start : null;
}

/** The company names of one line, ending included, as written (without the double quotes around them). */
export function companyNamesIn(text: string): string[] {
    const line = text.replace(/\s+/g, " ");
    return Array.from(line.matchAll(ENDING)).flatMap((match) => {
        const start = nameStart(line, match.index);
        return start === null ? [] : [line.slice(start, match.index + match[0].length).replace(/["«»“”]/g, "").trim()];
    });
}

/** What two written forms of one name may differ in, each removed by its own step. */
const FOLDS = {
    // The tilde of ñ is a letter of its own, not an accent.
    accents: (s: string) => s.normalize("NFD").replace(/(?!\u0303)\p{M}|(?<![nN])\u0303/gu, "").normalize("NFC"),
    capitals: (s: string) => s.toLowerCase(),
    punctuation: (s: string) => s.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ""),
    spaces: (s: string) => s.replace(/\s/g, ""),
};
export type NameDifference = keyof typeof FOLDS;
const DIFFERENCES = Object.keys(FOLDS) as NameDifference[];

const fold = (written: string, leaveOut?: NameDifference): string =>
    DIFFERENCES.reduce((value, kind) => (kind === leaveOut ? value : FOLDS[kind](value)), written.normalize("NFC"));

export type NameForm = { written: string; documents: { document_id: string; count: number }[] };
export type NameVariants = { differs: NameDifference[]; forms: NameForm[]; forms_not_shown: number };

/**
 * The names with two or more written forms among these documents, each with
 * what its forms differ in; those that differ in more than capitals come first.
 */
export function companyNameVariants(
    documents: readonly { document_id: string; names: ReadonlyMap<string, number> }[],
    limits: { groups: number; forms: number } = { groups: 30, forms: 6 },
): { total: number; groups: NameVariants[] } {
    const names = new Map<string, Map<string, NameForm>>();
    for (const { document_id, names: written } of documents)
        for (const [text, count] of written) {
            const key = fold(text);
            const forms = names.get(key) ?? new Map<string, NameForm>();
            names.set(key, forms);
            const form = forms.get(text) ?? { written: text, documents: [] };
            forms.set(text, form);
            form.documents.push({ document_id, count });
        }
    const found = Array.from(names.values())
        .filter((forms) => forms.size > 1)
        .map((forms) => {
            const all = Array.from(forms.values());
            const differs = DIFFERENCES.filter((kind) => new Set(all.map((form) => fold(form.written, kind))).size > 1);
            return { differs, all };
        });
    const onlyCapitals = (differs: NameDifference[]) => Number(differs.length === 1 && differs[0] === "capitals");
    found.sort((a, b) => onlyCapitals(a.differs) - onlyCapitals(b.differs));
    return {
        total: found.length,
        groups: found.slice(0, limits.groups).map(({ differs, all }) => ({
            differs,
            forms: all.slice(0, limits.forms),
            forms_not_shown: Math.max(0, all.length - limits.forms),
        })),
    };
}
