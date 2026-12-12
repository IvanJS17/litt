// What a lawyer decides on is the whole word or figure, not the digits the machine found
// different: the file marks «2,5» → «3,0» inside «$12,500.00», and the card must say
// «$12,500.00» → «$13,000.00». The rewriter knows the paragraph's real text around the
// minimal diff, so it widens here, once, and the card shows what it is given (it never guesses
// from the agent's own context, which surrounds what the agent searched, not the diff).
//
// Only a SUBSTITUTION is widened (both texts non-empty). An insertion or a deletion is
// shown as it is: gluing a neighbouring word to one side would paint it as a replacement.

/** A longer run is not a word or a figure (a URL, a line without spaces): leave the change as it is. */
export const MAX_DISPLAY_GLUE = 60;
const LEADING_MARKS = new Set([..."([{\"'«“‘¿¡"]);
const TRAILING_MARKS = new Set([..."\".,;:!?)]}'»”’…"]);
const SPACE = /\s/u;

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

export interface DisplayWidening {
  displayDeleted: string;
  displayInserted: string;
}

/**
 * @param before the paragraph's real text before the minimal diff
 * @param after  the paragraph's real text after the minimal diff
 * @returns the widened pair, or null when the change is shown as it is
 */
export function widenForDisplay(
  deleted: string,
  inserted: string,
  before: string,
  after: string,
): DisplayWidening | null {
  if (deleted === "" || inserted === "") return null;
  const left = /^\S/u.test(deleted) && /^\S/u.test(inserted) ? runBefore(before) : "";
  const right = /\S$/u.test(deleted) && /\S$/u.test(inserted) ? runAfter(after) : "";
  if (left === "" && right === "") return null;
  return { displayDeleted: left + deleted + right, displayInserted: left + inserted + right };
}
