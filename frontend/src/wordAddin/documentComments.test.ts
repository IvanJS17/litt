/**
 * The comments the Word add-in sends after the body (word-addin/src/taskpane/lib/documentComments.ts),
 * exercised from the frontend runner: the add-in has none of its own.
 *
 * Fail-without-fix: the server keeps the first 200,000 characters of the whole text, so a
 * body near that size pushed the appended comments past the cut; and a comment read that
 * threw (or a malformed comment) was not guaranteed to leave the body alone.
 */
import { describe, expect, it } from "vitest";
import {
    appendComments,
    COMMENTS_HEADING,
    DOCUMENT_CONTEXT_MAX_CHARS,
    withComments,
    type WordCommentInfo,
} from "../../../word-addin/src/taskpane/lib/documentComments";

const comment = (n: number, content = `Comentario ${n}`): WordCommentInfo => ({
    author: "Ana",
    date: "2026-03-04T10:00:00Z",
    resolved: false,
    anchor: `texto ${n}`,
    content,
    replies: [],
});

describe("withComments", () => {
    it("appends the section after a small body, body bytes unchanged", () => {
        const out = withComments("Cuerpo.", [comment(1)]);
        expect(out.startsWith("Cuerpo.\n\n" + COMMENTS_HEADING)).toBe(true);
        expect(out).toContain("Comentario: Comentario 1");
    });

    it("sends a document without comments unchanged", () => {
        expect(withComments("Cuerpo.", [])).toBe("Cuerpo.");
    });

    it("keeps the comments whole when the body fills the whole allowance, cutting the body instead", () => {
        const body = "x".repeat(DOCUMENT_CONTEXT_MAX_CHARS + 50_000);
        const out = withComments(body, [comment(1), comment(2, "último comentario")]);
        expect(out.length).toBeLessThanOrEqual(DOCUMENT_CONTEXT_MAX_CHARS);
        // What the server keeps (its first 200,000 characters) still holds every comment.
        const kept = out.slice(0, DOCUMENT_CONTEXT_MAX_CHARS);
        expect(kept).toContain(COMMENTS_HEADING);
        expect(kept).toContain("Comentario: último comentario");
    });

    it("bounds the comments by their own share, so a huge thread cannot take the body", () => {
        const many = Array.from({ length: 500 }, (_, i) => comment(i, "c".repeat(5_000)));
        const out = withComments("y".repeat(150_000), many);
        expect(out.length).toBeLessThanOrEqual(DOCUMENT_CONTEXT_MAX_CHARS);
        expect(out.startsWith("y".repeat(100_000))).toBe(true);
        expect(out).toContain("se omiten más comentarios");
    });
});

describe("appendComments", () => {
    it("is the body alone when reading the comments throws", async () => {
        const out = await appendComments("Cuerpo.", async () => {
            throw new Error("GeneralException");
        });
        expect(out).toBe("Cuerpo.");
    });

    it("is the body alone when a comment is malformed, instead of a partial section", async () => {
        const broken = { ...comment(1), content: undefined, replies: undefined } as unknown as WordCommentInfo;
        const out = await appendComments("Cuerpo.", async () => [comment(2), broken]);
        expect(out).toBe("Cuerpo.");
    });

    it("adds the comments when they read", async () => {
        const out = await appendComments("Cuerpo.", async () => [comment(1)]);
        expect(out).toContain(COMMENTS_HEADING);
    });
});
