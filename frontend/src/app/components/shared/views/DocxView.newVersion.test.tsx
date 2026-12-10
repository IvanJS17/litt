import { useEffect, useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/app/lib/authEvents";
import type { DocxRendererProps } from "./DocxRenderer.types";
import { DocxView } from "./DocxView";

// A new version arrives (the assistant saved one) while the person has edits
// that are not saved: they are saved first, or the person is asked. They are
// never dropped silently.

const saveVersion = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob: vi.fn() }));
vi.mock("@/app/lib/authEvents", () => ({ authenticatedFetch: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
    getDocumentFileUrl: (id: string) => "/api/document/" + id,
    saveDocxVersion: saveVersion,
    listDocumentVersions: vi.fn().mockResolvedValue({ current_version_id: "v1", versions: [] }),
    MikeApiError: class extends Error {},
}));
vi.mock("./EigenpalDocxRenderer", () => ({
    default: (props: DocxRendererProps) => <MockRenderer {...props} />,
}));

function MockRenderer({ onChange, onReady }: DocxRendererProps) {
    const scroll = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (scroll.current && content.current) onReady({ scroll: scroll.current, content: content.current, exportDocx: async () => new Uint8Array([2]).buffer });
    }, [onReady]);
    return (
        <div ref={scroll} data-testid="renderer">
            <div ref={content}>Agreement</div>
            <button type="button" onClick={onChange}>type</button>
        </div>
    );
}

const shownVersion = (container: HTMLElement) => container.querySelector("[data-version-id]")?.getAttribute("data-version-id");
const NEW_TITLE = "There is a new version of this document";

beforeEach(() => {
    saveVersion.mockReset();
    saveVersion.mockResolvedValue({ id: "v2", version_number: 2, source: "user_edit", created_at: "", filename: "a.docx" });
    vi.mocked(authenticatedFetch).mockReset();
    vi.mocked(authenticatedFetch).mockResolvedValue(new Response(new Uint8Array([1])));
});
afterEach(cleanup);

it("loads the new version at once when there is nothing unsaved", async () => {
    const { container, rerender } = render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    await screen.findByTestId("renderer");
    rerender(<DocxView documentId="doc-1" versionId="v3" canEdit defaultMode="edit" />);
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    expect(screen.queryByText(NEW_TITLE)).toBeNull();
    expect(saveVersion).not.toHaveBeenCalled();
});

it("saves the person's edits before it loads the new version", async () => {
    const { container, rerender } = render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    fireEvent.click(await screen.findByText("type"));
    rerender(<DocxView documentId="doc-1" versionId="v3" canEdit defaultMode="edit" />);
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    expect(saveVersion).toHaveBeenCalledOnce();
    expect(screen.queryByText(NEW_TITLE)).toBeNull();
});

it("warns, and keeps the person's edits on screen, when they cannot be saved; loading the new version is the person's choice", async () => {
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { container, rerender } = render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    fireEvent.click(await screen.findByText("type"));
    rerender(<DocxView documentId="doc-1" versionId="v3" canEdit defaultMode="edit" />);
    expect(await screen.findByText(NEW_TITLE)).toBeVisible();
    expect(shownVersion(container)).toBe("v1");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the new version" })); });
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
});

it("keeps the person's version when they choose to keep their changes", async () => {
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { container, rerender } = render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    fireEvent.click(await screen.findByText("type"));
    rerender(<DocxView documentId="doc-1" versionId="v3" canEdit defaultMode="edit" />);
    await screen.findByText(NEW_TITLE);
    const popup = screen.getByText(NEW_TITLE).closest("[role='alert']") as HTMLElement;
    fireEvent.click(within(popup).getByRole("button", { name: /dismiss|close/i }));
    await waitFor(() => expect(screen.queryByText(NEW_TITLE)).toBeNull());
    expect(shownVersion(container)).toBe("v1");
});

it("opens a different document at once, whatever its tab had", async () => {
    const { container, rerender } = render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    fireEvent.click(await screen.findByText("type"));
    rerender(<DocxView documentId="doc-2" versionId="w1" canEdit defaultMode="edit" />);
    await waitFor(() => expect(shownVersion(container)).toBe("w1"));
});
