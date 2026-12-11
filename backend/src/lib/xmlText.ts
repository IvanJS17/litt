// One rule for every piece of text that goes into a Word file's XML: XML 1.0
// has no way to write U+0000–U+0008, U+000B, U+000C, U+000E–U+001F, U+FFFE,
// U+FFFF or a surrogate that is not half of a pair. A file that carries one is
// not well-formed: Word calls it corrupt and the editor cannot open it, and
// escaping does not help (`&#1;` is just as invalid).
//
// The text comes from a model or a person, so it is checked ONCE here, for
// every kind of edit (substitutions, paragraph inserts, comments, formatting
// values), at the boundary where the request is validated (docxEditInput.ts)
// and again before the op touches the file (docxEdit.ts). A new kind of edit
// that writes text gets the same check by passing its text through
// `xmlTextProblem`, never by writing its own pattern. Linear scan, no regex.
//
// Pure data: no engine, safe for the API process.

export interface InvalidXmlChar {
    /** UTF-16 index in the text. */
    index: number;
    codePoint: number;
}

function invalidAt(text: string, index: number): { invalid: boolean; width: number; codePoint: number } {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
        const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
        if (next >= 0xdc00 && next <= 0xdfff) return { invalid: false, width: 2, codePoint: 0x10000 + ((unit - 0xd800) << 10) + (next - 0xdc00) };
        return { invalid: true, width: 1, codePoint: unit };
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return { invalid: true, width: 1, codePoint: unit };
    const invalid =
        (unit <= 0x08) || unit === 0x0b || unit === 0x0c || (unit >= 0x0e && unit <= 0x1f) || unit === 0xfffe || unit === 0xffff;
    return { invalid, width: 1, codePoint: unit };
}

/** The first character XML 1.0 cannot carry, or null. */
export function findInvalidXmlChar(text: string): InvalidXmlChar | null {
    for (let index = 0; index < text.length; ) {
        const at = invalidAt(text, index);
        if (at.invalid) return { index, codePoint: at.codePoint };
        index += at.width;
    }
    return null;
}

/** The text without the characters XML 1.0 cannot carry (for names that are not model output). */
export function stripInvalidXmlChars(text: string): string {
    let out = "";
    for (let index = 0; index < text.length; ) {
        const at = invalidAt(text, index);
        if (!at.invalid) out += text.slice(index, index + at.width);
        index += at.width;
    }
    return out;
}

/**
 * Why `text` cannot go into a Word file, in words the model can act on, or null
 * when it can. `what` names the field («text», «font_family», «replace»).
 */
export function xmlTextProblem(text: string, what: string): string | null {
    const found = findInvalidXmlChar(text);
    if (!found) return null;
    const hex = found.codePoint.toString(16).toUpperCase().padStart(4, "0");
    return `${what} has a character a Word file cannot hold (U+${hex} at position ${found.index}): remove it and send the text again.`;
}
