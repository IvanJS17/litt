// The comments of the open Word document, as the section the assistant reads
// after the body. The server writes the same section for an uploaded .docx
// (backend/src/lib/docxNotes.ts): keep the heading and the entry shape equal.
//
// Additive only: the body text is never touched, so edit blocks and citations
// still quote it verbatim. A comment's text is not in the body, so a quote of
// it is not found by Word.search and is simply not highlighted.

export const COMMENTS_HEADING = "--- Comentarios del documento ---";

const MAX_COMMENTS = 500;
const MAX_ANCHOR_CHARS = 300;
const MAX_ENTRY_CHARS = 4_000;
/**
 * What the server keeps of the document context (contextBuilders.ts
 * MAX_DOCUMENT_CONTEXT_CHARS): its first characters, so a section appended to
 * a body near this size would be the part cut. The body gives way instead.
 */
export const DOCUMENT_CONTEXT_MAX_CHARS = 200_000;
/** The comments' own share: bounded apart, so they can neither be cut nor take the body. */
const MAX_SECTION_CHARS = 40_000;

export type WordCommentInfo = {
  author: string;
  /** ISO date or empty. */
  date: string;
  resolved: boolean;
  /** The text the comment is attached to. */
  anchor: string;
  content: string;
  replies: { author: string; date: string; content: string }[];
};

const clip = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};
const day = (date: string): string =>
  /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : clip(date, 40);

/** "" when there are no comments: a document without them is sent unchanged. */
export function renderCommentsSection(comments: WordCommentInfo[]): string {
  const entries = comments.slice(0, MAX_COMMENTS).map((c, i) => {
    const head = `[${i + 1}] ${clip(c.author, 120) || "Autor desconocido"}${
      c.date ? `, ${day(c.date)}` : ""
    }${c.resolved ? " (Resuelto)" : ""}`;
    const lines = [head];
    const anchor = clip(c.anchor, MAX_ANCHOR_CHARS);
    if (anchor) lines.push(`Texto comentado: «${anchor}»`);
    lines.push(`Comentario: ${clip(c.content, MAX_ENTRY_CHARS)}`);
    for (const r of c.replies) {
      lines.push(
        `  Respuesta de ${clip(r.author, 120) || "Autor desconocido"}${
          r.date ? ` (${day(r.date)})` : ""
        }: ${clip(r.content, MAX_ENTRY_CHARS)}`,
      );
    }
    return lines.join("\n");
  });
  if (entries.length === 0) return "";
  const section = `${COMMENTS_HEADING}\n${entries.join("\n\n")}`;
  return section.length > MAX_SECTION_CHARS
    ? `${section.slice(0, MAX_SECTION_CHARS)}\n[… se omiten más comentarios por tamaño]`
    : section;
}

/**
 * The body, then the comments section when there is one. When the two do not
 * fit what the server keeps, the BODY is cut (its tail, as the server would
 * have) and the comments stay whole within their own bound.
 */
export function withComments(body: string, comments: WordCommentInfo[]): string {
  const section = renderCommentsSection(comments);
  if (!section) return body;
  const room = DOCUMENT_CONTEXT_MAX_CHARS - section.length - 2;
  const kept = body.length > room ? body.slice(0, Math.max(room, 0)) : body;
  return kept ? `${kept}\n\n${section}` : section;
}

/**
 * The body with its comments, or the body alone: a comment read that throws,
 * or a comment that cannot be rendered, never leaves a partial section or
 * fails the read of the document.
 */
export async function appendComments(
  body: string,
  readComments: () => Promise<WordCommentInfo[]>,
): Promise<string> {
  try {
    return withComments(body, await readComments());
  } catch {
    return body;
  }
}
