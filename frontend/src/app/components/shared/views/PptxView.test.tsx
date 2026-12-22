import { useEffect } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/app/lib/authEvents";
import type { PptxRendererProps } from "./EigenpalPptxRenderer";
import { PptxView, PPTX_MAX_VIEW_BYTES } from "./PptxView";

vi.mock("@/app/lib/authEvents", () => ({ authenticatedFetch: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
    getDocumentFileUrl: (id: string, versionId?: string | null) =>
        `/api/document/${id}${versionId ? `?version=${versionId}` : ""}`,
}));
vi.mock("./PdfView", () => ({
    PdfView: ({ doc }: { doc: { document_id: string } }) => <div data-testid="pdf-rendition">PDF of {doc.document_id}</div>,
}));
vi.mock("./EigenpalPptxRenderer", () => ({
    default: (props: PptxRendererProps) => <MockRenderer {...props} />,
}));

const OPENS = 1;
const REFUSED = 2;

/** The first byte says how the deck behaves: it opens, or the editor refuses it. */
function MockRenderer({ bytes, onReady, onRefused }: PptxRendererProps) {
    const kind = new Uint8Array(bytes)[0];
    useEffect(() => {
        if (kind === OPENS) onReady();
        if (kind === REFUSED) onRefused();
    }, [kind, onReady, onRefused]);
    return <div data-testid="pptx-renderer">Deck {kind}</div>;
}

let nextId = 0;
// The bytes cache is module-wide, so each test reads its own document.
const freshId = () => `deck-${++nextId}`;

beforeEach(() => vi.mocked(authenticatedFetch).mockReset());
afterEach(cleanup);

describe("PptxView", () => {
    it("draws the deck from the bytes of the document's own file route, with no PDF", async () => {
        vi.mocked(authenticatedFetch).mockImplementation(async () => new Response(new Uint8Array([OPENS])));
        const id = freshId();
        render(<PptxView documentId={id} versionId="v2" />);

        expect(await screen.findByTestId("pptx-renderer")).toHaveTextContent(`Deck ${OPENS}`);
        expect(vi.mocked(authenticatedFetch).mock.calls.map(([url]) => url)).toEqual([`/api/document/${id}?version=v2`]);
        expect(screen.queryByTestId("pdf-rendition")).toBeNull();
    });

    it("shows the PDF rendition when the editor refuses the deck", async () => {
        vi.mocked(authenticatedFetch).mockImplementation(async () => new Response(new Uint8Array([REFUSED])));
        const id = freshId();
        render(<PptxView documentId={id} />);

        expect(await screen.findByTestId("pdf-rendition")).toHaveTextContent(`PDF of ${id}`);
    });

    it("shows the PDF rendition, without parsing, a deck larger than the page opens", async () => {
        vi.mocked(authenticatedFetch).mockImplementation(async () => new Response(new Uint8Array(PPTX_MAX_VIEW_BYTES + 1)));
        const id = freshId();
        render(<PptxView documentId={id} />);

        expect(await screen.findByTestId("pdf-rendition")).toBeInTheDocument();
        expect(screen.queryByTestId("pptx-renderer")).toBeNull();
    });
    it("does not download a deck its length says is too large", async () => {
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({ pull: () => { throw new Error("body was read"); }, cancel });
        const response = new Response(body, { headers: { "content-length": String(PPTX_MAX_VIEW_BYTES + 1) } });
        const arrayBuffer = vi.spyOn(response, "arrayBuffer");
        vi.mocked(authenticatedFetch).mockImplementation(async () => response);
        const id = freshId();
        render(<PptxView documentId={id} />);

        expect(await screen.findByTestId("pdf-rendition")).toBeInTheDocument();
        expect(arrayBuffer).not.toHaveBeenCalled();
        expect(cancel).toHaveBeenCalled();
    });
});
