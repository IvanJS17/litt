import type { DocumentSummaryState, SummaryContent } from "@/app/lib/mikeApi";

// A synthetic summary of a synthetic deed, for the summary tab's tests.
export const CONTENT: SummaryContent = {
    about: [{ text: "Sale deed of a house.", citations: [{ page: 1, quote: "Escritura pública número 4,872" }] }],
    key_data: [
        { field: "amount", label: null, status: "found", value: "$1,800,000.00", citation: { page: 2, quote: "El precio pactado" } },
        { field: "notary", label: null, status: "absent", value: null, citation: null },
        { field: "date", label: null, status: "unconfirmed", value: null, citation: null },
    ],
    points: [{ section: null, title: "Price", text: "A price was agreed.", citations: [{ page: 2, quote: "El precio pactado" }] }],
    truncated: null,
};

export const state = (patch: Partial<DocumentSummaryState> = {}): DocumentSummaryState => ({
    version_id: "v1", version_number: 2, status: "ready", blocked: null, can_generate: true, error_kind: null,
    summary: { content: CONTENT, model: "claude-sonnet-5-5", key_source: "org", generated_at: "2026-12-22T18:12:00Z", version_id: "v1", version_number: 2 },
    previous: null, scan_progress: null, page_count: 17, ...patch,
});
