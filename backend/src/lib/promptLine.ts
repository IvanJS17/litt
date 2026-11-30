// A value written by a person that goes on ONE line of a prompt: every character a reader can take
// for a line break, and every other control character, becomes a single space, and the result is cut
// to `max` code points (never in the middle of a surrogate pair). A value without them, within the
// maximum, comes back unchanged.

const BREAKS_AND_CONTROLS = /[\p{Cc}\u2028\u2029]/gu;

export function promptLine(value: string, max: number): string {
    return [...value.replace(BREAKS_AND_CONTROLS, " ")].slice(0, max).join("");
}
