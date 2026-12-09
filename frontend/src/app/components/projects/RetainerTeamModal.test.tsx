import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    MikeApiError,
    createRetainer,
    getRetainerTeamSetup,
    setMatterTeam,
    type RetainerTeamSetup,
} from "@/app/lib/mikeApi";
import { RetainerTeamModal } from "./RetainerTeamModal";

const mocks = vi.hoisted(() => ({ notifyError: vi.fn() }));

vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getRetainerTeamSetup: vi.fn(),
    createRetainer: vi.fn(),
    setMatterTeam: vi.fn(),
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: mocks.notifyError,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
    MfaVerificationPopup: ({ open, onVerified, onCancel }: { open: boolean; onVerified: () => void; onCancel: () => void }) =>
        open ? (
            <div role="alertdialog" aria-label="Second factor">
                <button type="button" onClick={onVerified}>Verify second factor</button>
                <button type="button" onClick={onCancel}>Decline second factor</button>
            </div>
        ) : null,
}));

const ANA = "00000000-0000-4000-8000-000000000001";
const BETO = "00000000-0000-4000-8000-000000000002";
const CARLA = "00000000-0000-4000-8000-000000000003";

const members = [
    { user_id: ANA, display_name: "Ana Owner", email: "ana@example.test", org_role: "member" },
    { user_id: BETO, display_name: "Beto Admin", email: "beto@example.test", org_role: "admin" },
    { user_id: CARLA, display_name: "Carla Member", email: "carla@example.test", org_role: "member" },
];
const createSetup: RetainerTeamSetup = {
    mode: "create",
    matter_id: null,
    project_id: "project-1",
    project_owner_id: ANA,
    team: [
        { user_id: ANA, role: "matter_owner", reason: "project_owner" },
        { user_id: BETO, role: "editor", reason: "you" },
    ],
    members,
};

function renderStep(props: Partial<React.ComponentProps<typeof RetainerTeamModal>> = {}) {
    const onDone = vi.fn();
    const onClose = vi.fn();
    render(
        <RetainerTeamModal
            open
            projectId="project-1"
            projectName="Contrato Acme"
            mode="create"
            onClose={onClose}
            onDone={onDone}
            {...props}
        />,
    );
    return { onDone, onClose };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getRetainerTeamSetup).mockResolvedValue(createSetup);
    vi.mocked(createRetainer).mockResolvedValue({ matter_id: "matter-1", project_id: "project-1", is_retainer: true });
    vi.mocked(setMatterTeam).mockResolvedValue({ matter_id: "matter-1" });
});

describe("RetainerTeamModal", () => {
    it("asks one thing, says why, and starts with the proposed people only — not the whole firm", async () => {
        renderStep();
        expect(await screen.findByText("Who forms this retainer's team")).toBeInTheDocument();
        expect(screen.getByText("A retainer is private: only its team opens the asunto, the client profile and the requests.")).toBeInTheDocument();
        expect(screen.getByText("You can change the team later, in Edit details.")).toBeInTheDocument();
        const list = screen.getByRole("list", { name: "Retainer team" });
        expect(within(list).getByText("Ana Owner")).toBeInTheDocument();
        expect(within(list).getByText("Beto Admin")).toBeInTheDocument();
        expect(within(list).queryByText("Carla Member")).toBeNull();
        expect(screen.getByRole("button", { name: "Role of Ana Owner" })).toHaveTextContent("In charge");
        expect(screen.getByRole("button", { name: "Role of Beto Admin" })).toHaveTextContent("Edits");
        // Everyone else of the firm is one pick away, not on the team unasked.
        expect(screen.getByText("Add someone from the firm")).toBeInTheDocument();
    });

    it("makes the iguala with the proposed team in one step", async () => {
        const user = userEvent.setup();
        const { onDone } = renderStep();
        await user.click(await screen.findByRole("button", { name: "Create retainer" }));
        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(createRetainer).toHaveBeenCalledWith("project-1", [
            { user_id: ANA, role: "matter_owner" },
            { user_id: BETO, role: "editor" },
        ]);
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("lets the person remove someone, but never the asunto's owner", async () => {
        const user = userEvent.setup();
        renderStep();
        await screen.findByText("Beto Admin");
        expect(screen.queryByRole("button", { name: "Remove Ana Owner from the team" })).toBeNull();
        await user.click(screen.getByRole("button", { name: "Remove Beto Admin from the team" }));
        await user.click(screen.getByRole("button", { name: "Create retainer" }));
        await waitFor(() => expect(createRetainer).toHaveBeenCalled());
        expect(createRetainer).toHaveBeenCalledWith("project-1", [{ user_id: ANA, role: "matter_owner" }]);
    });

    it("adds a firm member as editor", async () => {
        const user = userEvent.setup();
        renderStep();
        await screen.findByText("Beto Admin");
        await user.click(screen.getByRole("button", { name: "Add someone from the firm" }));
        await user.click(await screen.findByText("Carla Member"));
        expect(await screen.findByRole("button", { name: "Role of Carla Member" })).toHaveTextContent("Edits");
        await user.click(screen.getByRole("button", { name: "Create retainer" }));
        await waitFor(() => expect(createRetainer).toHaveBeenCalled());
        expect(vi.mocked(createRetainer).mock.calls[0][1]).toContainEqual({ user_id: CARLA, role: "editor" });
    });

    it("does not let the iguala be made without a person in charge, and says so in plain text", async () => {
        const user = userEvent.setup();
        vi.mocked(getRetainerTeamSetup).mockResolvedValue({ ...createSetup, project_owner_id: null, team: [{ user_id: BETO, role: "editor" }] });
        renderStep();
        await screen.findByText("Beto Admin");
        expect(screen.getByRole("button", { name: "Create retainer" })).toBeDisabled();
        expect(screen.getByText("Choose at least one person in charge.")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Role of Beto Admin" }));
        await user.click(await screen.findByText("In charge"));
        expect(screen.getByRole("button", { name: "Create retainer" })).toBeEnabled();
    });

    it("declining the second factor is silent and keeps the step open", async () => {
        const user = userEvent.setup();
        vi.mocked(createRetainer).mockRejectedValue(
            new MikeApiError({ status: 403, code: "mfa_verification_required", message: "second factor" }),
        );
        const { onDone } = renderStep();
        await user.click(await screen.findByRole("button", { name: "Create retainer" }));
        await user.click(await screen.findByRole("button", { name: "Decline second factor" }));
        await waitFor(() => expect(screen.getByRole("button", { name: "Create retainer" })).toBeEnabled());
        expect(mocks.notifyError).not.toHaveBeenCalled();
        expect(onDone).not.toHaveBeenCalled();
        expect(screen.getByText("Who forms this retainer's team")).toBeInTheDocument();
    });

    it("verifying the second factor makes the iguala once", async () => {
        const user = userEvent.setup();
        vi.mocked(createRetainer)
            .mockRejectedValueOnce(new MikeApiError({ status: 403, code: "mfa_verification_required", message: "second factor" }))
            .mockResolvedValueOnce({ matter_id: "matter-1", project_id: "project-1", is_retainer: true });
        const { onDone } = renderStep();
        await user.click(await screen.findByRole("button", { name: "Create retainer" }));
        await user.click(await screen.findByRole("button", { name: "Verify second factor" }));
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(createRetainer).toHaveBeenCalledTimes(2);
    });

    it("says a refusal in a popup, never as red text under the button", async () => {
        const user = userEvent.setup();
        vi.mocked(createRetainer).mockRejectedValue(
            new MikeApiError({ status: 409, code: "matter_exists", message: "already" }),
        );
        const { onDone } = renderStep();
        await user.click(await screen.findByRole("button", { name: "Create retainer" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
        expect(mocks.notifyError.mock.calls[0][1]).toEqual({ action: "Could not create the retainer." });
        expect(onDone).not.toHaveBeenCalled();
        expect(document.querySelector(".text-red-600, .text-red-700")).toBeNull();
    });

    it("edits the team of an existing iguala through the same step", async () => {
        const user = userEvent.setup();
        vi.mocked(getRetainerTeamSetup).mockResolvedValue({
            ...createSetup,
            mode: "edit",
            matter_id: "matter-1",
            team: [
                { user_id: ANA, role: "matter_owner" },
                { user_id: CARLA, role: "viewer" },
            ],
        });
        const { onDone } = renderStep({ mode: "edit", matterId: "matter-1" });
        await screen.findByText("Carla Member");
        // In edit mode the owner can be handed over: nobody is pinned.
        expect(screen.getByRole("button", { name: "Remove Ana Owner from the team" })).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Remove Carla Member from the team" }));
        await user.click(screen.getByRole("button", { name: "Save team" }));
        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(setMatterTeam).toHaveBeenCalledWith("project-1", "matter-1", [{ user_id: ANA, role: "matter_owner" }]);
        expect(createRetainer).not.toHaveBeenCalled();
    });

    it("never offers Responsable to a person in training, and shows an old owner seat as editor", async () => {
        const user = userEvent.setup();
        vi.mocked(getRetainerTeamSetup).mockResolvedValue({
            ...createSetup,
            mode: "edit",
            matter_id: "matter-1",
            members: members.map((member) => (member.user_id === CARLA ? { ...member, in_training: true } : member)),
            team: [
                { user_id: ANA, role: "matter_owner" },
                { user_id: CARLA, role: "matter_owner" },
            ],
        });
        renderStep({ mode: "edit", matterId: "matter-1" });
        const role = await screen.findByRole("button", { name: "Role of Carla Member" });
        expect(role).toHaveTextContent("Edits");
        await user.click(role);
        expect(await screen.findByText("Read only")).toBeInTheDocument();
        expect(screen.getAllByText("In charge")).toHaveLength(1);
        await user.keyboard("{Escape}");
        await user.click(screen.getByRole("button", { name: "Save team" }));
        await waitFor(() => expect(setMatterTeam).toHaveBeenCalled());
        expect(setMatterTeam).toHaveBeenCalledWith("project-1", "matter-1", [
            { user_id: ANA, role: "matter_owner" },
            { user_id: CARLA, role: "editor" },
        ]);
    });

    it("says plainly when the team could not be prepared", async () => {
        vi.mocked(getRetainerTeamSetup).mockRejectedValue(new Error("network"));
        renderStep();
        expect(await screen.findByText(/Could not prepare this retainer's team/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Create retainer" })).toBeDisabled();
    });
});
