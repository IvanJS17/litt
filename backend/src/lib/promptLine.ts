// A value written by a person that goes on ONE line of a prompt: every character a reader can take
// for a line break, and every other control character, becomes a single space, and the result is cut
// to `max` code points (never in the middle of a surrogate pair). A value without them, within the
// maximum, comes back unchanged. The cost depends on `max`, not on the length of the value: the value
// is first cut to the most UTF-16 units that `max` code points can take (two each).

const BREAKS_AND_CONTROLS = /[\p{Cc}\u2028\u2029]/gu;

/** The most a single line of a prompt keeps when the field has no maximum of its own. */
export const PROMPT_LINE_MAX = 8_000;

export function promptLine(value: string, max: number): string {
    if (!Number.isSafeInteger(max) || max < 1) throw new RangeError("promptLine: max must be a positive safe integer");
    return [...value.slice(0, 2 * max).replace(BREAKS_AND_CONTROLS, " ")].slice(0, max).join("");
}
