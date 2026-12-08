import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MfaStepUpHost } from "@/app/components/popups/MfaStepUpHost";
import { ProjectTrashView } from "./ProjectTrashView";

// «Eliminar definitivamente» through the REAL api layer: the server asks for the
// second factor (403 mfa_verification_required), the web shows the code prompt,
// and the delete completes after the code, with no error on screen.
const h = vi.hoisted(() => ({
    deletes: 0,
    enrolled: true,
    popup: null as null | { open: boolean; onCancel: () => void; onVerified: () => void },
}));
vi.mock("./ProjectWorkspace", () => ({
    useProjectWorkspace: () => ({ search: "" }),
    ProjectSectionToolbar: () => null,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
    MfaVerificationPopup: (props: { open: boolean; onCancel: () => void; onVerified: () => void }) => {
        h.popup = props;
        return props.open ? <div role="alertdialog" aria-label="Código de verificación" /> : null;
    },
}));
const toasts = vi.hoisted(() => ({ shown: [] as unknown[] }));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => {
    const real = await importOriginal<typeof import("@/app/lib/userFacingError")>();
    // The real notifier; what it would put on screen is counted.
    return {
        ...real,
        notifyError: vi.fn((error: unknown, options?: Parameters<typeof real.notifyError>[1]) => {
            const described = real.notifyError(error, options);
            if (described) toasts.shown.push(described);
            return described;
        }),
    };
});
vi.mock("@/app/lib/authEvents", () => ({
    authenticatedFetch: vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "GET")
            return Response.json({
                undo_days: 30,
                entries: [
                    {
                        document_id: "d1", filename: "Convenio sintetico.docx", file_type: "docx", size_bytes: 1200,
                        trashed_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), trashed_via: "web", trashed_by_you: true,
                        restorable_until: new Date(Date.now() + 27 * 86_400_000).toISOString(), within_undo_window: true,
                        from_folder_id: null, from_folder_name: null, can_restore: true, can_delete: true,
                    },
                ],
            });
        if (method === "DELETE" && h.enrolled && h.deletes++ === 0)
            return Response.json({ code: "mfa_verification_required", detail: "MFA verification required" }, { status: 403 });
        if (method === "DELETE") return new Response(null, { status: 204 });
        throw new Error(`unexpected ${method} ${input}`);
    }),
}));

function mount() {
    render(
        <>
            <ProjectTrashView projectId="p1" />
            <MfaStepUpHost />
        </>,
    );
}
async function confirmDelete() {
    fireEvent.click(await screen.findByRole("button", { name: /Delete Convenio.*for good/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
}

describe("deleting for good from the Papelera when the person has two-step verification", () => {
    beforeEach(() => {
        h.deletes = 0;
        h.enrolled = true;
        h.popup = null;
        toasts.shown.length = 0;
    });

    it("shows the code prompt instead of an error, and completes the delete after the code", async () => {
        mount();
        await confirmDelete();
        expect(await screen.findByRole("alertdialog", { name: "Código de verificación" })).toBeVisible();
        expect(toasts.shown).toEqual([]);
        // The confirmation steps aside, so it never covers the code field.
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(screen.getAllByText("Convenio sintetico.docx", { exact: false }).length).toBeGreaterThan(0);
        act(() => h.popup!.onVerified());
        expect(await screen.findByText("The Trash is empty")).toBeVisible();
        expect(h.deletes).toBe(2);
        expect(toasts.shown).toEqual([]);
    });

    it("says in the confirmation that deleting frees the space and that the code may be asked", async () => {
        mount();
        fireEvent.click(await screen.findByRole("button", { name: /Delete Convenio.*for good/ }));
        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText(/the space it uses is freed/)).toBeVisible();
        expect(within(dialog).getByText(/two-step verification on, LiTT asks for your code/)).toBeVisible();
    });

    it("proceeds with no prompt when the person has no second factor", async () => {
        h.enrolled = false;
        mount();
        await confirmDelete();
        expect(await screen.findByText("The Trash is empty")).toBeVisible();
        expect(h.popup?.open).toBeFalsy();
        expect(toasts.shown).toEqual([]);
    });

    it("ends in silence when the prompt is cancelled: the confirmation comes back, no error", async () => {
        mount();
        await confirmDelete();
        await screen.findByRole("alertdialog");
        act(() => h.popup!.onCancel());
        // The person's choice, not a failure: no toast, no error, back where they were.
        await waitFor(() => expect(screen.getByRole("dialog")).toBeVisible());
        expect(toasts.shown).toEqual([]);
        expect(screen.queryByText("The Trash is empty")).toBeNull();
        // The confirmation is back: its own button is the retry.
        expect(await screen.findByRole("dialog")).toBeVisible();
    });

    it("while the code is asked for the delete, «Restore» of the row stays «Restore»: only the running action loads", async () => {
        mount();
        await confirmDelete();
        await screen.findByRole("alertdialog");
        const restore = screen.getByRole("button", { name: /Restore Convenio/ });
        expect(restore).toHaveTextContent("Restore");
        expect(restore).not.toHaveTextContent("Restoring");
        expect(restore).not.toHaveAttribute("aria-busy", "true");
        // Nothing else can be started meanwhile.
        expect(restore).toBeDisabled();
    });
});
