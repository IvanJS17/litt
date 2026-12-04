import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewFoundationsResult } from "@mike/contracts";

const api = vi.hoisted(() => ({ available: vi.fn(), review: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
    getReviewFoundationsAvailability: api.available,
    reviewDocumentFoundations: api.review,
}));
vi.mock("../assistant/useResolvedPanelDocument", () => ({
    useResolvedPanelDocument: (document: unknown) => ({ document, isLoading: false, error: null, retry: () => {} }),
}));
vi.mock("../assistant/CaseView", () => ({
    CaseView: ({ document }: { document: { document_id: string; provider?: string; type: string } }) => (
        <div data-testid="article">{`${document.document_id}|${document.provider}|${document.type}`}</div>
    ),
}));

import { ReviewFoundationsButton } from "./ReviewFoundationsButton";

const result: ReviewFoundationsResult = {
    status: "reviewed",
    characters: 40,
    needs_review: 1,
    partial: false,
    citations: [
        {
            id: 1,
            citation: "artículo 47 de la Ley Ejemplo",
            status: "misattributed",
            law: "Ley Ejemplo",
            article: "47",
            version: null,
            verdict: "no",
            confidence: 0.7,
            review: true,
            document_id: "mcp:c:5:/e/x:6:art_47",
        },
    ],
};

beforeEach(() => {
    api.available.mockReset().mockResolvedValue(true);
    api.review.mockReset().mockResolvedValue(result);
});

describe("ReviewFoundationsButton", () => {
    it("is not offered where legal sources are off, or when the server cannot say", async () => {
        api.available.mockResolvedValue(false);
        const { rerender } = render(<ReviewFoundationsButton documentId="doc-1" compact={false} />);
        await waitFor(() => expect(api.available).toHaveBeenCalledWith("doc-1"));
        expect(screen.queryByRole("button", { name: "Review foundations" })).toBeNull();

        api.available.mockRejectedValue(new Error("down"));
        rerender(<ReviewFoundationsButton documentId="doc-2" compact={false} />);
        await waitFor(() => expect(api.available).toHaveBeenCalledWith("doc-2"));
        expect(screen.queryByRole("button", { name: "Review foundations" })).toBeNull();
    });

    it("shows the notice first and sends nothing until the person confirms it", async () => {
        render(<ReviewFoundationsButton documentId="doc-1" compact={false} />);
        await userEvent.click(await screen.findByRole("button", { name: "Review foundations" }));
        expect(screen.getByText(/whole text of this document will be sent to ContextLex MX/)).toBeVisible();
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(api.review).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Review foundations" }));
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        expect(api.review).toHaveBeenCalledWith("doc-1");
        expect(await screen.findByText("Misattributed: the article is in another law or does not say this")).toBeVisible();
        expect(screen.getByText("Human review")).toBeVisible();
    });

    it("opens a cited article with the legal-source document mechanism, without keeping its text", async () => {
        render(<ReviewFoundationsButton documentId="doc-1" compact />);
        const button = await screen.findByRole("button", { name: "Review foundations" });
        // Compact: an icon with its name, no visible words.
        expect(button.querySelector(".sr-only")).not.toBeNull();
        await userEvent.click(button);
        await userEvent.click(screen.getByRole("button", { name: "Send and review" }));
        await userEvent.click(await screen.findByRole("button", { name: "Open the article" }));
        expect(screen.getByTestId("article")).toHaveTextContent("mcp:c:5:/e/x:6:art_47|contextlex_mx|legislation");
    });
});
