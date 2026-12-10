import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { DocumentConversionResult } from "@mike/contracts";
import { useCleanCopyDocument } from "./useCleanCopyDocument";

const mocks = vi.hoisted(() => ({ clean: vi.fn(), toast: vi.fn(), notify: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({ cleanCopyDocument: mocks.clean }));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notify }));
vi.mock("@/app/components/ui/toast", () => ({ showToast: mocks.toast }));

const CREATED = { document_id: "new", version_id: "v", filename: "Contrato (copia limpia).docx", file_type: "docx", size_bytes: 3, project_id: "p", folder_id: null };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.clean.mockResolvedValue(CREATED);
});

function Harness({ onCreated }: { onCreated: (result: DocumentConversionResult) => void }) {
    const { start } = useCleanCopyDocument({ onCreated });
    return <button type="button" onClick={() => start({ id: "doc-1" }, "remove")}>Start</button>;
}

it("asks the server for the chosen comments option, announces the new document and hands it on", async () => {
    const onCreated = vi.fn();
    render(<Harness onCreated={onCreated} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED));
    expect(mocks.clean).toHaveBeenCalledWith("doc-1", "remove");
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ tone: "success" }));
});

it("says why it failed and creates nothing more", async () => {
    mocks.clean.mockRejectedValue(new Error("clean_copy_too_large"));
    const onCreated = vi.fn();
    render(<Harness onCreated={onCreated} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce());
    expect(onCreated).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
});
