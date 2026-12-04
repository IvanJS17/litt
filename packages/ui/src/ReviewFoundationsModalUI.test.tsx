import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReviewFoundationsResult, ReviewedFoundation } from "@mike/contracts";
import { ReviewFoundationsModalUI } from "./ReviewFoundationsModalUI";

const item = (over: Partial<ReviewedFoundation> = {}): ReviewedFoundation => ({
    id: 1,
    citation: "artículo 47 de la Ley Ejemplo",
    status: "verified",
    law: "Ley Ejemplo",
    article: "47",
    version: { effective_from: "2024-01-01", differs_from_current: false },
    verdict: "yes",
    confidence: 0.93,
    review: false,
    document_id: "mcp:c:5:/e/x:6:art_47",
    ...over,
});
const reviewed = (citations: ReviewedFoundation[], over: Partial<Extract<ReviewFoundationsResult, { status: "reviewed" }>> = {}): ReviewFoundationsResult => ({
    status: "reviewed",
    characters: 100,
    needs_review: citations.filter((c) => c.review).length,
    partial: false,
    citations,
    ...over,
});

function open(onReview: () => Promise<ReviewFoundationsResult>, extra: { onOpenProvision?: (item: ReviewedFoundation) => void } = {}) {
    const onClose = vi.fn();
    render(<ReviewFoundationsModalUI open onClose={onClose} onReview={onReview} {...extra} />);
    return { onClose };
}

describe("ReviewFoundationsModalUI", () => {
    it("says the whole text goes to ContextLex MX and sends nothing until the person confirms", async () => {
        const onReview = vi.fn().mockResolvedValue(reviewed([]));
        const { onClose } = open(onReview);
        expect(screen.getByText(/whole text of this document will be sent to ContextLex MX/i)).toBeVisible();
        expect(screen.getByText(/counts against your firm's ContextLex MX quota/i)).toBeVisible();
        expect(onReview).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(onClose).toHaveBeenCalled();
        expect(onReview).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        expect(onReview).toHaveBeenCalledTimes(1);
    });

    it("lists each citation with its status, law and article, verdict, a human-review mark and the disclaimer", async () => {
        const opened = vi.fn();
        open(
            () =>
                Promise.resolve(
                    reviewed([
                        item(),
                        item({ id: 2, citation: "artículo 99 de la Ley Otra", status: "misattributed", law: "Ley Otra", article: "99", verdict: "no", confidence: 0.8, review: true }),
                        item({ id: 3, citation: "la ley de la materia", status: "not_found", law: null, article: null, version: null, verdict: "not_checked", confidence: null, review: true, document_id: null }),
                    ]),
                ),
            { onOpenProvision: opened },
        );
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));

        expect(await screen.findByText(/Support for review, not legal advice/)).toBeVisible();
        expect(screen.getByRole("status")).toHaveTextContent("3 citations · 2 for human review");
        const rows = screen.getAllByRole("listitem");
        expect(rows).toHaveLength(3);
        expect(rows[0]).toHaveTextContent("Verified");
        expect(rows[0]).toHaveTextContent("Article 47 · Ley Ejemplo");
        expect(rows[0]).toHaveTextContent("The article supports the clause · Confidence 93%");
        expect(rows[0]).toHaveTextContent("In force since 2024-01-01");
        expect(rows[0]).not.toHaveTextContent("Human review");
        expect(rows[1]).toHaveTextContent("Misattributed");
        expect(rows[1]).toHaveTextContent("The article does not support the clause");
        expect(rows[1]).toHaveTextContent("Human review");
        expect(rows[2]).toHaveTextContent("No verdict");
        expect(rows[2]).toHaveTextContent("Human review");

        // The article opens in the host's panel only where there is one to open.
        expect(screen.getAllByRole("button", { name: "Open the article" })).toHaveLength(2);
        await userEvent.click(screen.getAllByRole("button", { name: "Open the article" })[0]);
        expect(opened).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    });

    it("offers no way to open an article when the host has no panel, and no pills", async () => {
        open(() => Promise.resolve(reviewed([item()])));
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        await screen.findByRole("listitem");
        expect(screen.queryByRole("button", { name: "Open the article" })).toBeNull();
        expect(screen.getByRole("listitem").innerHTML).not.toMatch(/rounded-full|\bbg-/);
    });

    it("says so when the document has no citations, and when ContextLex MX judged only some", async () => {
        open(() => Promise.resolve(reviewed([])));
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        expect(await screen.findByText("No legal citations were found in this document.")).toBeVisible();
    });

    it("tells the server's failure in the server's words, never a review that looks done", async () => {
        const failures: [ReviewFoundationsResult, RegExp][] = [
            [{ status: "unavailable", failure: "failed" }, /not verified: ContextLex MX failed/],
            [{ status: "unavailable", failure: "not_connected" }, /Connect ContextLex MX in Settings/],
            [{ status: "unavailable", failure: "quota" }, /query limit of your ContextLex MX account/],
        ];
        for (const [result, words] of failures) {
            const { unmount } = render(<ReviewFoundationsModalUI open onClose={() => {}} onReview={() => Promise.resolve(result)} />);
            await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
            expect(await screen.findByRole("alert")).toHaveTextContent(words);
            expect(screen.queryByText(/Support for review/)).toBeNull();
            unmount();
        }
    });

    it("explains a refusal with a sentence, keeps the notice, and sends again only after confirming again", async () => {
        const onReview = vi
            .fn()
            .mockRejectedValueOnce(Object.assign(new Error("raw backend text 500"), { code: "review_text_too_large" }))
            .mockRejectedValueOnce(new Error("raw backend text 500"))
            .mockResolvedValueOnce(reviewed([]));
        open(onReview);
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("longer than the 250000 characters");
        expect(onReview).toHaveBeenCalledTimes(1);
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The document could not be reviewed."));
        expect(screen.getByRole("alert")).not.toHaveTextContent("raw backend");
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        expect(await screen.findByText("No legal citations were found in this document.")).toBeVisible();
    });
});
