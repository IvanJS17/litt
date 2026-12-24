import { describe, expect, it } from "vitest";
import { expandDocumentQuoteEntry, formatCitationPage, panelDocumentFromCitation, type DocumentCitation } from "./types";

import { sourceTranslator } from "@mike/client";
import type { AppTranslate } from "@/i18n/Translate";

const t = sourceTranslator as unknown as AppTranslate;

describe("panelDocumentFromCitation", () => {
    it("preserves quote verification for legacy document citations", () => {
        const citation: DocumentCitation = {
            type: "citation_data",
            kind: "document",
            ref: 1,
            doc_id: "document-1",
            document_id: "document-1",
            filename: "agreement.pdf",
            page: 3,
            quote: "Unmatched quote",
            quotes: [
                {
                    page: 3,
                    quote: "Unmatched quote",
                    verification: { verified: false },
                },
            ],
        };

        expect(panelDocumentFromCitation(citation, true, t).quotes[0]).toMatchObject({
            quote: "Unmatched quote",
            verification: { verified: false },
            target: { page: 3 },
        });
    });

    it("reconciles verified top-level quotes into an older normalized document", () => {
        const citation: DocumentCitation = {
            type: "citation_data",
            kind: "document",
            ref: 1,
            doc_id: "document-1",
            document_id: "document-1",
            filename: "agreement.pdf",
            page: 3,
            quote: "Corrected source quote",
            quotes: [
                {
                    page: 3,
                    quote: "Corrected source quote",
                    verification: { verified: true },
                },
            ],
            document: {
                document_id: "document-1",
                title: "agreement.pdf",
                type: "pdf",
                metadata: [],
                quotes: [
                    {
                        quote: "Drifted model quote",
                        target: { page: 3 },
                    },
                ],
            },
        };

        expect(panelDocumentFromCitation(citation, true, t).quotes[0]).toMatchObject({
            quote: "Corrected source quote",
            verification: { verified: true },
            target: { page: 3 },
        });
    });
});

describe("the page of a citation", () => {
    const cited = (filename: string): DocumentCitation => ({
        type: "citation_data",
        kind: "document",
        ref: 1,
        doc_id: "doc-0",
        document_id: "document-1",
        filename,
        page: 1,
        quote: "q",
        quotes: [{ page: 1, quote: "q" }],
        document: { document_id: "document-1", title: filename, type: "docx", metadata: [], quotes: [{ quote: "q", target: { page: 1 } }] },
    });

    it.each(["lease.docx", "notes.md", "deck.pptx", "Artículo 10, Ley General"])("%s has none, also when the stored citation says 1", (filename) => {
        expect(formatCitationPage(cited(filename), t)).toBe("");
        const [quote] = panelDocumentFromCitation(cited(filename), true, t).quotes;
        expect(quote.target.page).toBeUndefined();
        // The viewer still gets the words to find.
        expect(expandDocumentQuoteEntry({ page: quote.target.page, quote: quote.quote })).toEqual([{ quote: "q" }]);
    });

    it.each(["scan.pdf", "old.doc", "old.ppt"])("%s keeps its own", (filename) => {
        expect(formatCitationPage(cited(filename), t)).toBe("Page 1");
        expect(panelDocumentFromCitation(cited(filename), true, t).quotes[0].target.page).toBe(1);
    });
});
