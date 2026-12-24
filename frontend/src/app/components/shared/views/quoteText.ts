/** A stretch of one of the texts a quote was looked for in, in UTF-16 offsets. */
export type QuotePiece = { part: number; start: number; end: number };

const fold = (char: string) => char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The characters of `parts` that `keep` accepts, folded, each with the place it came from. */
function reduce(parts: readonly string[], keep: RegExp) {
    const units: string[] = [];
    const places: QuotePiece[] = [];
    parts.forEach((text, part) => {
        let start = 0;
        for (const char of text) {
            const end = start + char.length;
            if (keep.test(char)) for (const unit of fold(char).split("")) {
                units.push(unit);
                places.push({ part, start, end });
            }
            start = end;
        }
    });
    return { text: units.join(""), places };
}

const WRITTEN = /\S/u;
const WORDS = /[\p{L}\p{N}]/u;
/** Below this, letters and digits alone could match something else ("1.5" and "15"). */
const MIN_WORDS_LENGTH = 12;

/**
 * Where `quote` is in `parts` (the paragraphs of a document, in order), as one
 * piece per part it covers. Spaces, case and accents never count. Punctuation
 * counts first; when nothing matches with it, letters and digits are enough: the
 * model may drop a bracket or a Markdown mark that the document does show.
 */
export function findQuote(parts: readonly string[], quote: string): QuotePiece[] | null {
    for (const keep of [WRITTEN, WORDS]) {
        const needle = reduce([quote], keep).text;
        if (!needle || (keep === WORDS && needle.length < MIN_WORDS_LENGTH)) continue;
        const source = reduce(parts, keep);
        const at = source.text.indexOf(needle);
        if (at === -1) continue;
        const first = source.places[at];
        const last = source.places[at + needle.length - 1];
        // Everything between the first and the last character, with what was left out to compare.
        return parts.slice(first.part, last.part + 1).map((text, index) => {
            const part = first.part + index;
            return { part, start: part === first.part ? first.start : 0, end: part === last.part ? last.end : text.length };
        });
    }
    return null;
}
