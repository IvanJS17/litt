// The assistant's comments in the user's open document (client tool `add_word_comments`).
// Written with Office.js `Range.insertComment`, which needs WordApi 1.4: a Word without it
// gets «unsupported» for every comment and nothing is touched. One outcome per comment, in
// request order; a comment that cannot be placed (anchor not found, or found in more than one
// place) is reported, never guessed at: the model fixes the anchor or tells the person.
// The text is the model's plain text: Word stores a comment's content as text.

export interface WordCommentRequest {
  anchor: string;
  text: string;
}

export interface WordCommentOutcome {
  index: number;
  status: "added" | "not-found" | "ambiguous" | "unsupported" | "error";
  matches?: number;
  error?: string;
}

/** WordApi 1.4 adds `insertComment` (and the comments collection the reader already uses). */
export function supportsCommentWriting(): boolean {
  try {
    return Office.context?.requirements?.isSetSupported?.("WordApi", "1.4") ?? false;
  } catch {
    return false;
  }
}

/** Read one comment row of the tool input; null when it is not {anchor, text} text. */
export function parseToolComment(raw: unknown): WordCommentRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.anchor !== "string" || !row.anchor || typeof row.text !== "string" || !row.text.trim()) return null;
  return { anchor: row.anchor, text: row.text };
}

export async function addWordComments(requests: WordCommentRequest[]): Promise<WordCommentOutcome[]> {
  if (!supportsCommentWriting()) return requests.map((_, index) => ({ index, status: "unsupported" as const }));
  try {
    return await Word.run(async (context) => {
      const found = requests.map((request) => {
        const hits = context.document.body.search(request.anchor, { matchCase: true });
        hits.load("items");
        return hits;
      });
      await context.sync();
      const outcomes: WordCommentOutcome[] = [];
      for (const [index, request] of requests.entries()) {
        const items = found[index]?.items ?? [];
        if (items.length === 0) {
          outcomes.push({ index, status: "not-found", matches: 0 });
        } else if (items.length > 1) {
          outcomes.push({ index, status: "ambiguous", matches: items.length });
        } else {
          try {
            items[0]?.insertComment(request.text);
            // One sync per comment: one that Word refuses must not take the others with it.
            await context.sync();
            outcomes.push({ index, status: "added", matches: 1 });
          } catch (error) {
            outcomes.push({ index, status: "error", error: error instanceof Error ? error.message : "Word could not add the comment." });
          }
        }
      }
      return outcomes;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Word could not add the comments.";
    return requests.map((_, index) => ({ index, status: "error" as const, error: message }));
  }
}
