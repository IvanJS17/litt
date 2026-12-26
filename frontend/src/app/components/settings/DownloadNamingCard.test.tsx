import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { DownloadNaming, DownloadNamingSettings } from "@mike/contracts";
import { DownloadNamingCard } from "./DownloadNamingCard";

const mocks = vi.hoisted(() => ({ notify: vi.fn(), toast: vi.fn() }));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notify }));
vi.mock("@/app/components/ui/toast", () => ({ showToast: mocks.toast }));

const included: DownloadNaming = { elements: ["document", "version"], separator: "_", date: "DDMMYYYY" };
const load = vi.fn<() => Promise<DownloadNamingSettings>>();
const save = vi.fn<(naming: DownloadNaming | null) => Promise<DownloadNamingSettings>>();
const open = () => render(<DownloadNamingCard title="File names" intro="Intro text." load={load} save={save} />);

beforeEach(() => {
    vi.clearAllMocks();
    load.mockResolvedValue({ naming: included, custom: false });
    save.mockImplementation(async (naming) => ({ naming: naming ?? included, custom: naming !== null }));
});

it("marks the included option, and saving another one sends the convention itself", async () => {
    open();
    expect(await screen.findByRole("radio", { name: "Name and version" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "Name, version and date" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith({ elements: ["document", "version", "date"], separator: "_", date: "DDMMYYYY" });
});

it("changes the example as a custom convention gets an element and moves it", async () => {
    open();
    await userEvent.click(await screen.findByRole("radio", { name: "Custom" }));
    const example = screen.getByRole("status", { name: "Example" });
    expect(example).toHaveTextContent("Services agreement_V3.docx");
    const available = screen.getByRole("group", { name: "Elements you can add" });
    await userEvent.click(within(available).getByRole("button", { name: "Add Matter name" }));
    expect(example).toHaveTextContent("Services agreement_V3_Alpha.docx");
    await userEvent.click(screen.getByRole("button", { name: "Move Matter name up" }));
    expect(example).toHaveTextContent("Services agreement_Alpha_V3.docx");
    expect(screen.getByRole("button", { name: "Remove Document name" })).toBeDisabled();
});
