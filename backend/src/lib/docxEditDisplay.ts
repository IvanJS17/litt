// What a lawyer decides on is the whole word or figure, not the digits the machine found
// different: «$12,500.00» → «$13,000.00», never «2,5» → «3,0». The rewriter widens the minimal
// diff here, once, against the paragraph's real text (never the agent's own context, which
// surrounds what the agent searched, not the diff), and the widened range is the change: the
// marks in the file, the stored texts and the card all say the same.
//
// Only a change with an edge INSIDE a word or figure is widened. Inserting or deleting whole
// words stays a pure insertion or deletion.

/** A longer run is not a word or a figure (a URL, a line without spaces): leave the change as it is. */
export const MAX_DISPLAY_GLUE = 60;
const LEADING_MARKS = new Set([..."([{\"'«“‘¿¡"]);
const TRAILING_MARKS = new Set([..."\".,;:!?)]}'»”’…"]);
const CURRENCY = /\p{Sc}/u;
/** Between two digits these belong to the figure: 12,500.00, 1'500,000. */
const FIGURE_MARKS = new Set([...".,'’"]);
const SPACE = /\s/u;
// Cs: either half of a character outside the basic plane; a change never parts the two.
const WORD = /[\p{L}\p{N}\p{M}\p{Cs}]/u;
const DIGIT = /\p{Nd}/u;

/** The character at an index; "" outside the text. */
type CharAt = (index: number) => string;

/** A letter or a digit, or a sign that is part of a figure: a separator, its currency, its «%». */
export function isWordChar(at: CharAt, index: number): boolean {
  const char = at(index);
  if (WORD.test(char)) return true;
  if (CURRENCY.test(char)) return DIGIT.test(at(index + 1));
  if (char === "%") return DIGIT.test(at(index - 1));
  return FIGURE_MARKS.has(char) && DIGIT.test(at(index - 1)) && DIGIT.test(at(index + 1));
}

const splitsWord = (at: CharAt, position: number) => isWordChar(at, position - 1) && isWordChar(at, position);

/**
 * Which edges of the change of [start, end) into `length` characters fall inside a word or
 * figure, in the text before the change or in the text after it. The new characters are read
 * by index, so a rotated insertion needs no copy.
 */
function brokenEdges(text: string, start: number, end: number, length: number, inserted: CharAt) {
  const before: CharAt = (i) => text[i] ?? "";
  const after: CharAt = (i) =>
    i < start ? before(i) : i < start + length ? inserted(i - start) : before(i - length + end - start);
  return {
    left: splitsWord(before, start) || splitsWord(after, start),
    right: splitsWord(before, end) || splitsWord(after, start + length),
  };
}

export interface TextChange {
  start: number;
  end: number;
  inserted: string;
}

/**
 * A pure insertion or deletion often has several equal positions («con s|in s|anción» is also
 * «con |sin |sanción»): the one between words, inside [lo, hi], when there is one.
 */
function slideBetweenWords(text: string, lo: number, hi: number, change: TextChange): TextChange {
  const { start, end, inserted } = change;
  const removed = end - start;
  if ((inserted === "") === (removed === 0)) return change;
  const length = inserted.length;
  const rotated = (shift: number): CharAt => (i) => inserted[(((i + shift) % length) + length) % length] ?? "";
  const between = (shift: number) => {
    const edges = brokenEdges(text, start + shift, end + shift, length, rotated(shift));
    return !edges.left && !edges.right;
  };
  // Whether the change, already moved `shift` places, can move one more with the same result.
  const canLeft = (shift: number) =>
    start + shift > lo && text[start + shift - 1] === (removed ? text[end + shift - 1] : rotated(shift)(length - 1));
  const canRight = (shift: number) =>
    end + shift < hi && text[start + shift] === (removed ? text[end + shift] : rotated(shift)(0));
  const moved = (shift: number): TextChange => ({
    start: start + shift,
    end: end + shift,
    inserted: Array.from({ length }, (_, i) => rotated(shift)(i)).join(""),
  });
  if (between(0)) return change;
  for (let shift = 0; canLeft(shift); shift--) if (between(shift - 1)) return moved(shift - 1);
  for (let shift = 0; canRight(shift); shift++) if (between(shift + 1)) return moved(shift + 1);
  return change;
}

/** `text` without the punctuation of the sentence around it, a character at a time (no backtracking). */
function withoutLeading(text: string): string {
  let start = 0;
  while (start < text.length && LEADING_MARKS.has(text[start]!)) start++;
  return text.slice(start);
}

function withoutTrailing(text: string): string {
  let end = text.length;
  while (end > 0 && TRAILING_MARKS.has(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** The run of non-space characters ending `text`, scanned from the end: linear, and capped. */
function runBefore(text: string): string {
  let start = text.length;
  while (start > 0 && !SPACE.test(text[start - 1]!) && text.length - start <= MAX_DISPLAY_GLUE) start--;
  const run = text.slice(start);
  return run.length > MAX_DISPLAY_GLUE ? "" : withoutLeading(run);
}

/** The run of non-space characters starting `text`, scanned from the start: linear, and capped. */
function runAfter(text: string): string {
  let end = 0;
  while (end < text.length && !SPACE.test(text[end]!) && end <= MAX_DISPLAY_GLUE) end++;
  const run = text.slice(0, end);
  return run.length > MAX_DISPLAY_GLUE ? "" : withoutTrailing(run);
}

/**
 * The minimal change widened so that it starts and ends between words.
 *
 * @param text   a stretch of the paragraph's real text with no tab, break or other object in it
 * @param lo     where the text the edit named starts in `text`
 * @param hi     where it ends
 * @param change the minimal diff
 * @returns the change to make, and whether it grew
 */
export function widenToWords(
  text: string,
  lo: number,
  hi: number,
  change: TextChange,
): TextChange & { widened: boolean } {
  if (change.inserted === "" && change.start === change.end) return { ...change, widened: false };
  const { start, end, inserted } = slideBetweenWords(text, lo, hi, change);
  const edges = brokenEdges(text, start, end, inserted.length, (i) => inserted[i] ?? "");
  const left = edges.left ? runBefore(text.slice(0, start)) : "";
  const right = edges.right ? runAfter(text.slice(end)) : "";
  return {
    start: start - left.length,
    end: end + right.length,
    inserted: left + inserted + right,
    widened: left !== "" || right !== "",
  };
}
