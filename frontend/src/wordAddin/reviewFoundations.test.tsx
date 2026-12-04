/**
 * «Revisar fundamentos» in the Word task pane: offered only where the
 * workspace has legal sources on, the notice comes first, and the document is
 * neither read nor sent until the person confirms it.
 */
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@litt/i18n";
import type { ReviewFoundationsResult } from "@mike/contracts";

const { available, review, readDocumentMarkdown } = vi.hoisted(() => ({
    available: vi.fn(),
    review: vi.fn(),
    readDocumentMarkdown: vi.fn(),
}));
vi.mock("../../../word-addin/src/taskpane/api/mikeApi", () => ({
    getReviewFoundationsAvailability: available,
    reviewWordFoundations: review,
}));
vi.mock("../../../word-addin/src/taskpane/hooks/useWordDoc", () => ({
    useWordDoc: () => ({ readDocumentMarkdown }),
}));

import { LocaleProvider } from "../../../word-addin/src/taskpane/i18n/LocaleProvider";
import { loadLocale } from "../../../word-addin/src/taskpane/i18n/loadLocale";
import { ReviewFoundationsButton } from "../../../word-addin/src/taskpane/components/shell/ReviewFoundationsButton";

async function inPane(locale: Locale) {
    const initial = await loadLocale(locale);
    return render(
        <LocaleProvider initial={initial}>
            <ReviewFoundationsButton />
        </LocaleProvider>,
    );
}

const done: ReviewFoundationsResult = {
    status: "reviewed",
    characters: 12,
    needs_review: 1,
    partial: false,
    citations: [
        {
            id: 1,
            citation: "artículo 47 de la Ley Ejemplo",
            status: "not_found",
            law: null,
            article: "47",
            version: null,
            verdict: "not_checked",
            confidence: null,
            review: true,
            document_id: null,
        },
    ],
};

beforeEach(() => {
    available.mockReset().mockResolvedValue(true);
    review.mockReset().mockResolvedValue(done);
    readDocumentMarkdown.mockReset().mockResolvedValue("# Contrato\n\nArtículo 47 de la Ley Ejemplo.");
});

describe("«Revisar fundamentos» in Word", () => {
    it("is not offered when legal sources are off or the server cannot say", async () => {
        available.mockResolvedValueOnce(false);
        const { unmount } = await inPane("es-MX");
        await waitFor(() => expect(available).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole("button", { name: "Revisar fundamentos" })).toBeNull();
        unmount();

        available.mockRejectedValueOnce(new Error("down"));
        await inPane("es-MX");
        await waitFor(() => expect(available).toHaveBeenCalledTimes(2));
        expect(screen.queryByRole("button", { name: "Revisar fundamentos" })).toBeNull();
    });

    it("says in Spanish that the whole document goes to ContextLex MX, and reads and sends nothing before the person confirms", async () => {
        await inPane("es-MX");
        await userEvent.click(await screen.findByRole("button", { name: "Revisar fundamentos" }));
        expect(screen.getByText(/El texto completo de este documento se enviará a ContextLex MX/)).toBeVisible();
        expect(screen.getByText(/Cuenta contra la cuota de ContextLex MX de tu despacho/)).toBeVisible();
        await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
        expect(readDocumentMarkdown).not.toHaveBeenCalled();
        expect(review).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Revisar fundamentos" }));
        await userEvent.click(screen.getByRole("button", { name: "Enviar y revisar" }));
        await waitFor(() => expect(review).toHaveBeenCalledWith("# Contrato\n\nArtículo 47 de la Ley Ejemplo."));
        expect(await screen.findByText("Revisión humana")).toBeVisible();
        expect(screen.getByText(/Soporte para revisión, no asesoría legal/)).toBeVisible();
        // The pane has no panel to open an article in: no way to open it.
        expect(screen.queryByRole("button", { name: "Abrir el artículo" })).toBeNull();
    });
});
