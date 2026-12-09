import { render, screen, waitFor } from "@testing-library/react";
import { userFacingApiError } from "@/app/lib/userFacingError";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { within } from "@testing-library/react";
import {
    MikeApiError,
    changeProjectCarrier,
    getProject,
    getProjectCarrierOptions,
    listOrgs,
    setMatterRetainer,
} from "@/app/lib/mikeApi";
import type { Project } from "@/app/components/shared/types";
import { ProjectDetailsModal } from "./ProjectDetailsModal";

vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    listOrgs: vi.fn(),
    getProject: vi.fn(),
    getProjectCarrierOptions: vi.fn(),
    changeProjectCarrier: vi.fn(),
    setMatterRetainer: vi.fn(),
    getRetainerTeamSetup: vi.fn().mockResolvedValue({
        mode: "create",
        matter_id: null,
        project_id: "project-1",
        project_owner_id: "user-1",
        team: [{ user_id: "user-1", role: "matter_owner", reason: "project_owner" }],
        members: [{ user_id: "user-1", display_name: "Ana Owner", email: "ana@example.test", org_role: "member" }],
    }),
    createRetainer: vi.fn().mockResolvedValue({ matter_id: "matter-1", project_id: "project-1", is_retainer: true }),
    getTrainingReviewMarks: vi.fn().mockResolvedValue({ project_ids: [], request_type_ids: [] }),
}));

vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
    MfaVerificationPopup: ({
        open,
        onVerified,
        onCancel,
    }: {
        open: boolean;
        onVerified: () => void;
        onCancel: () => void;
    }) =>
        open ? (
            <div role="alertdialog" aria-label="Second factor">
                <button type="button" onClick={onVerified}>Verify second factor</button>
                <button type="button" onClick={onCancel}>Decline second factor</button>
            </div>
        ) : null,
}));

vi.mock("./ProjectPracticeField", () => ({
    ProjectPracticeField: ({
        id,
        value,
        disabled,
    }: {
        id: string;
        value: string;
        disabled?: boolean;
    }) => (
        <button id={id} type="button" disabled={disabled}>
            {value || "None"}
        </button>
    ),
}));

const project = {
    id: "project-1",
    user_id: "user-1",
    org_id: "org-1",
    name: "Matter",
    cm_number: "CM-123",
    practice: "Litigation",
    memory_enabled: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
} satisfies Project;

describe("ProjectDetailsModal", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(listOrgs).mockResolvedValue([
            { id: "org-1", name: "Elite Law LLP" } as never,
        ]);
        // List rows do not carry Donna's switch; the detail does.
        vi.mocked(getProject).mockResolvedValue({ ...project, donna_enabled: true } as never);
    });

    it("does not offer organisation-wide access on a private matter", async () => {
        render(
            <ProjectDetailsModal
                open
                project={{ ...project, visibility: "private", private_matter: true }}
                canEdit
                onClose={vi.fn()}
                onSave={vi.fn()}
            />,
        );
        expect(
            await screen.findByText(/Private matter\. Only the people on this matter's team can open it\./),
        ).toBeInTheDocument();
        expect(screen.queryByText("Public")).toBeNull();
    });

    it("shows the current organisation in project details", async () => {
        render(
            <ProjectDetailsModal
                open
                project={project}
                canEdit
                onClose={vi.fn()}
                onSave={vi.fn()}
            />,
        );

        const organisation = await screen.findByLabelText("Organisation");
        expect(organisation).toBeDisabled();
        expect(organisation).toHaveTextContent("Elite Law LLP");
    });

    it("names the organisation from the row when the org list fails", async () => {
        // The select falls back to its raw value when no option matches, so a
        // failed listOrgs used to show the organization's UUID.
        vi.mocked(listOrgs).mockRejectedValue(new Error("network"));
        render(
            <ProjectDetailsModal
                open
                project={{
                    ...project,
                    organization_name: "Elite Law LLP",
                }}
                canEdit
                onClose={vi.fn()}
                onSave={vi.fn()}
            />,
        );

        const organisation = await screen.findByLabelText("Organisation");
        expect(organisation).toHaveTextContent("Elite Law LLP");
        expect(organisation).not.toHaveTextContent("org-1");
    });

    it("reports what an intentional refusal said instead of a generic line", async () => {
        const user = userEvent.setup();
        render(
            <ProjectDetailsModal
                open
                project={project}
                canEdit
                onClose={vi.fn()}
                onSave={vi
                    .fn()
                    .mockRejectedValue(
                        new MikeApiError({
                            status: 409,
                            message: "A project with that CM number exists.",
                        }),
                    )}
            />,
        );

        await user.clear(screen.getByLabelText("Project name"));
        await user.type(screen.getByLabelText("Project name"), "Renamed");
        await user.click(screen.getByRole("button", { name: "Update" }));

        expect(
            await screen.findByText("A project with that CM number exists."),
        ).toBeInTheDocument();
    });

    // Whether a project is public or private is one of its details. Public
    // opens it to the whole organisation; private keeps it to the people it
    // is shared with.
    describe("Public setting", () => {
        const orgProject = (overrides: Partial<Project> = {}) =>
            ({
                ...project,
                organization_name: "Elite Law LLP",
                visibility: "private",
                ...overrides,
            }) as Project;

        it("shows the project's current setting and saves a change with the other details", async () => {
            const user = userEvent.setup();
            const onSave = vi.fn().mockResolvedValue(undefined);
            render(
                <ProjectDetailsModal
                    open
                    project={orgProject()}
                    canEdit
                    onClose={vi.fn()}
                    onSave={onSave}
                />,
            );

            const toggle = screen.getByRole("button", { name: "Public" });
            expect(toggle).toHaveAttribute("aria-pressed", "false");
            expect(
                screen.getByRole("button", { name: "Private" }),
            ).toHaveAttribute("aria-pressed", "true");
            // Nothing changed yet, so nothing to save.
            expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();

            await user.click(toggle);
            expect(
                screen.getByText(
                    "Everyone in Elite Law LLP can open and edit this project.",
                ),
            ).toBeInTheDocument();
            await user.click(screen.getByRole("button", { name: "Update" }));

            expect(onSave).toHaveBeenCalledWith({
                name: "Matter",
                cmNumber: "CM-123",
                practice: "Litigation",
                visibility: "organization",
            });
        });

        describe("when the server asks for the second factor", () => {
            const needsSecondFactor = () =>
                new MikeApiError({
                    status: 403,
                    message: "MFA verification required",
                    code: "mfa_verification_required",
                });
            const makePublic = async (
                user: ReturnType<typeof userEvent.setup>,
                onSave: () => Promise<void>,
            ) => {
                render(
                    <ProjectDetailsModal
                        open
                        project={orgProject()}
                        canEdit
                        onClose={vi.fn()}
                        onSave={onSave}
                    />,
                );
                await user.click(screen.getByRole("button", { name: "Public" }));
                await user.click(screen.getByRole("button", { name: "Update" }));
            };
            const answer = async (
                user: ReturnType<typeof userEvent.setup>,
                name: string,
            ) =>
                user.click(
                    await within(
                        await screen.findByRole("alertdialog"),
                    ).findByRole("button", { name }),
                );

            it("repeats the save once the code is accepted", async () => {
                const user = userEvent.setup();
                const onSave = vi
                    .fn()
                    .mockRejectedValueOnce(needsSecondFactor())
                    .mockResolvedValueOnce(undefined);
                await makePublic(user, onSave);
                expect(onSave).toHaveBeenCalledTimes(1);

                await answer(user, "Verify second factor");

                await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
                expect(onSave).toHaveBeenLastCalledWith(
                    expect.objectContaining({ visibility: "organization" }),
                );
                expect(
                    screen.queryByText("MFA verification required"),
                ).not.toBeInTheDocument();
                expect(await screen.findByText("Updated")).toBeInTheDocument();
            });

            it("says nothing, and keeps the form as it was, when the code is declined", async () => {
                const user = userEvent.setup();
                const onSave = vi.fn().mockRejectedValue(needsSecondFactor());
                await makePublic(user, onSave);

                await answer(user, "Decline second factor");

                await waitFor(() =>
                    expect(
                        screen.queryByRole("alertdialog"),
                    ).not.toBeInTheDocument(),
                );
                expect(onSave).toHaveBeenCalledTimes(1);
                expect(
                    screen.queryByText(userFacingApiError(needsSecondFactor(), "unused")),
                ).not.toBeInTheDocument();
                expect(screen.queryByRole("alert")).not.toBeInTheDocument();
            });
        });

        it("makes a public project private again", async () => {
            const user = userEvent.setup();
            const onSave = vi.fn().mockResolvedValue(undefined);
            render(
                <ProjectDetailsModal
                    open
                    project={orgProject({ visibility: "organization" })}
                    canEdit
                    onClose={vi.fn()}
                    onSave={onSave}
                />,
            );

            expect(
                screen.getByRole("button", { name: "Public" }),
            ).toHaveAttribute("aria-pressed", "true");
            await user.click(screen.getByRole("button", { name: "Private" }));
            await user.click(screen.getByRole("button", { name: "Update" }));

            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({ visibility: "private" }),
            );
        });

        it("leaves the setting out when only other details changed", async () => {
            const user = userEvent.setup();
            const onSave = vi.fn().mockResolvedValue(undefined);
            render(
                <ProjectDetailsModal
                    open
                    project={orgProject()}
                    canEdit
                    onClose={vi.fn()}
                    onSave={onSave}
                />,
            );

            const name = screen.getByLabelText("Project name");
            await user.clear(name);
            await user.type(name, "Renamed");
            await user.click(screen.getByRole("button", { name: "Update" }));

            expect(onSave).toHaveBeenCalledTimes(1);
            expect(onSave.mock.calls[0][0]).not.toHaveProperty("visibility");
        });

        it("shows the setting, unchangeable, to somebody who cannot edit the project", () => {
            render(
                <ProjectDetailsModal
                    open
                    project={orgProject({ visibility: "organization" })}
                    canEdit={false}
                    onClose={vi.fn()}
                    onSave={vi.fn()}
                />,
            );
            const toggle = screen.getByRole("button", { name: "Public" });
            expect(toggle).toHaveAttribute("aria-pressed", "true");
            expect(toggle).toBeDisabled();
            expect(screen.getByRole("button", { name: "Private" })).toBeDisabled();
        });

        it("is not offered for a personal project", () => {
            render(
                <ProjectDetailsModal
                    open
                    project={{ ...project, org_id: null }}
                    canEdit
                    onClose={vi.fn()}
                    onSave={vi.fn()}
                />,
            );
            expect(
                screen.queryByRole("group", { name: "Organisational Access" }),
            ).not.toBeInTheDocument();
        });
    });
});

describe("Donna's switch in the project details", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(listOrgs).mockResolvedValue([{ id: "org-1", name: "Elite Law LLP" } as never]);
        vi.mocked(getProject).mockResolvedValue({ ...project, donna_enabled: true } as never);
    });

    it("scrolls the body, not the card, so the training switch stays inside the fixed-height modal", async () => {
        render(<ProjectDetailsModal open project={project} canEdit onClose={vi.fn()} onSave={vi.fn()} />);
        const donna = await screen.findByRole("switch", { name: "Turn on Donna in this project" });
        await waitFor(() => expect(document.querySelector("[data-slot=review-mark]")).not.toBeNull());
        const body = donna.closest("[data-modal-scroll]") as HTMLElement | null;
        expect(body).not.toBeNull();
        expect(body).toHaveAttribute("data-modal-scroll", "vertical");
        expect(body).toHaveClass("overflow-y-auto");
        const mark = document.querySelector("[data-slot=review-mark]") as HTMLElement | null;
        expect(mark).not.toBeNull();
        expect(body).toContainElement(mark);
        // The footer action sits outside the scroller, so it stays visible.
        expect(body).not.toContainElement(screen.getByRole("button", { name: "Update" }));
    });

    it("reads the project's setting, and sends only the change when the owner turns it off", async () => {
        const user = userEvent.setup({ delay: null });
        const onSave = vi.fn().mockResolvedValue(undefined);
        render(<ProjectDetailsModal open project={project} canEdit onClose={vi.fn()} onSave={onSave} />);
        const donna = await screen.findByRole("switch", { name: "Turn on Donna in this project" });
        expect(donna).toBeChecked();
        expect(screen.getByText(/sent to TypeSafe/)).toBeInTheDocument();
        await user.click(donna);
        expect(donna).not.toBeChecked();
        await user.click(screen.getByRole("button", { name: "Update" }));
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ donnaEnabled: false }));
    });

    it("leaves the switch out of the save when only another detail changed", async () => {
        const user = userEvent.setup({ delay: null });
        const onSave = vi.fn().mockResolvedValue(undefined);
        render(<ProjectDetailsModal open project={project} canEdit onClose={vi.fn()} onSave={onSave} />);
        await screen.findByRole("switch", { name: "Turn on Donna in this project" });
        await user.clear(screen.getByLabelText("Project name"));
        await user.type(screen.getByLabelText("Project name"), "Renamed");
        await user.click(screen.getByRole("button", { name: "Update" }));
        expect(onSave.mock.calls[0][0]).not.toHaveProperty("donnaEnabled");
    });

    it("shows it, unchangeable, to somebody who is not the project owner or a firm admin", async () => {
        render(<ProjectDetailsModal open project={{ ...project, donna_enabled: false }} canEdit={false} onClose={vi.fn()} onSave={vi.fn()} />);
        const donna = await screen.findByRole("switch", { name: "Turn on Donna in this project" });
        expect(donna).toBeDisabled();
        expect(donna).not.toBeChecked();
        expect(screen.getByText(/Only the project owner or a firm admin changes this switch/)).toBeInTheDocument();
    });

    it("is not offered for a personal project", async () => {
        render(<ProjectDetailsModal open project={{ ...project, org_id: null }} canEdit onClose={vi.fn()} onSave={vi.fn()} />);
        await screen.findByLabelText("Organisation");
        expect(screen.queryByRole("switch", { name: "Turn on Donna in this project" })).toBeNull();
    });

    // «Es iguala»: one switch, one step to choose the team, nothing red after a click.
    describe("Retainer (iguala) switch", () => {
        const detail = (extra: Record<string, unknown>) =>
            vi.mocked(getProject).mockResolvedValue({ ...project, donna_enabled: true, ...extra } as never);
        const open = (props: Partial<Project> = {}, onRetainerChanged = vi.fn()) =>
            render(
                <ProjectDetailsModal
                    open
                    project={{ ...project, organization_name: "Elite Law LLP", visibility: "organization", ...props }}
                    canEdit
                    onClose={vi.fn()}
                    onSave={vi.fn()}
                    onRetainerChanged={onRetainerChanged}
                />,
            );

        it("is offered to the asunto's owner, and turning it on opens the team step instead of saving", async () => {
            detail({ can_mark_retainer: true });
            const user = userEvent.setup();
            open();
            const toggle = await screen.findByRole("switch", { name: "Is a retainer" });
            expect(toggle).toHaveAttribute("aria-checked", "false");
            await user.click(toggle);
            expect(await screen.findByText("Who forms this retainer's team")).toBeInTheDocument();
            expect(screen.getByText("A retainer is private: only its team opens the asunto, the client profile and the requests.")).toBeInTheDocument();
            // Nothing was made by the click itself, and the switch still says off.
            expect(setMatterRetainer).not.toHaveBeenCalled();
            expect(toggle).toHaveAttribute("aria-checked", "false");
        });

        it("explains, without red, why a person in training cannot make an iguala", async () => {
            detail({ can_mark_retainer: false, retainer_in_training: true });
            open();
            const toggle = await screen.findByRole("switch", { name: "Is a retainer" });
            expect(toggle).toBeDisabled();
            expect(screen.getByText("A person in training cannot create a retainer; ask your mentor or an administrator.")).toBeInTheDocument();
            expect(screen.queryByRole("alert")).toBeNull();
        });

        it("does not let a person in training with an owner seat change the iguala or its team", async () => {
            detail({ matter_id: "matter-1", matter_retainer: true, matter_role: "matter_owner", matter_has_requests: false, private_matter: true, retainer_in_training: true });
            open();
            const toggle = await screen.findByRole("switch", { name: "Is a retainer" });
            expect(toggle).toBeDisabled();
            expect(screen.queryByRole("button", { name: "Edit team" })).toBeNull();
        });

        it("is not offered to someone who may not mark the asunto", async () => {
            detail({ can_mark_retainer: false });
            open();
            await screen.findByLabelText("Organisation");
            await waitFor(() => expect(getProject).toHaveBeenCalled());
            expect(screen.queryByRole("switch", { name: "Is a retainer" })).toBeNull();
        });

        it("turns an iguala off when it has no requests, saying the asunto stays private with its team", async () => {
            detail({ matter_id: "matter-1", matter_retainer: true, matter_role: "matter_owner", matter_has_requests: false, private_matter: true });
            vi.mocked(setMatterRetainer).mockResolvedValue({ matter_id: "matter-1", is_retainer: false });
            const onRetainerChanged = vi.fn();
            const user = userEvent.setup();
            open({}, onRetainerChanged);
            const toggle = await screen.findByRole("switch", { name: "Is a retainer" });
            expect(toggle).toHaveAttribute("aria-checked", "true");
            detail({ matter_id: "matter-1", matter_retainer: false, matter_role: "matter_owner", matter_has_requests: false, private_matter: true });
            await user.click(toggle);
            expect(setMatterRetainer).toHaveBeenCalledWith("project-1", "matter-1", false);
            expect(await screen.findByText("It is no longer a retainer. The asunto stays private, with its team.")).toBeInTheDocument();
            expect(onRetainerChanged).toHaveBeenCalled();
        });

        it("disables the switch of an iguala with requests and says why, before any click", async () => {
            detail({ matter_id: "matter-1", matter_retainer: true, matter_role: "matter_owner", matter_has_requests: true, private_matter: true });
            open();
            const toggle = await screen.findByRole("switch", { name: "Is a retainer" });
            expect(toggle).toBeDisabled();
            expect(screen.getByText("This retainer already has requests, so it stays a retainer.")).toBeInTheDocument();
            expect(screen.queryByRole("alert")).toBeNull();
        });

        it("shows a member of the team who is not its owner the state, read only", async () => {
            detail({ matter_id: "matter-1", matter_retainer: true, matter_role: "editor", matter_has_requests: false, private_matter: true });
            open();
            const toggle = await screen.findByRole("switch", { name: "Is a retainer" });
            expect(toggle).toBeDisabled();
            expect(screen.getByText("Only the person who runs the asunto can change this.")).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Edit team" })).toBeNull();
        });

        it("offers the owner of the matter to edit the team", async () => {
            detail({ matter_id: "matter-1", matter_retainer: true, matter_role: "matter_owner", matter_has_requests: false, private_matter: true });
            const user = userEvent.setup();
            open();
            await user.click(await screen.findByRole("button", { name: "Edit team" }));
            expect(await screen.findByText("Who forms this retainer's team")).toBeInTheDocument();
        });

        it("marks again an existing private matter that is not a retainer without asking for a team", async () => {
            detail({ matter_id: "matter-1", matter_retainer: false, matter_role: "matter_owner", matter_has_requests: false, private_matter: true });
            vi.mocked(setMatterRetainer).mockResolvedValue({ matter_id: "matter-1", is_retainer: true });
            const user = userEvent.setup();
            open();
            await user.click(await screen.findByRole("switch", { name: "Is a retainer" }));
            expect(setMatterRetainer).toHaveBeenCalledWith("project-1", "matter-1", true);
            expect(screen.queryByText("Who forms this retainer's team")).toBeNull();
        });

        it("cancelling the second factor of the switch is silent", async () => {
            detail({ matter_id: "matter-1", matter_retainer: true, matter_role: "matter_owner", matter_has_requests: false, private_matter: true });
            vi.mocked(setMatterRetainer).mockRejectedValue(
                new MikeApiError({ status: 403, code: "mfa_verification_required", message: "second factor" }),
            );
            const user = userEvent.setup();
            open();
            await user.click(await screen.findByRole("switch", { name: "Is a retainer" }));
            await user.click(await screen.findByRole("button", { name: "Decline second factor" }));
            expect(screen.queryByRole("alert")).toBeNull();
            expect(screen.queryByText(/Could not change the retainer mark/)).toBeNull();
            expect(await screen.findByRole("switch", { name: "Is a retainer" })).toHaveAttribute("aria-checked", "true");
        });
    });
});

describe("ProjectDetailsModal: who leads the matter", () => {
    const pedrito = { user_id: "u-pedrito", display_name: "Pedrito", email: "pedrito@despacho.example" };
    const juanito = { user_id: "u-juanito", display_name: "Juanito", email: "juanito@despacho.example" };
    const options = (hasTeam = false) => ({ carrier: pedrito, has_team: hasTeam, candidates: [juanito] });
    const asRole = (role: string) =>
        vi.mocked(listOrgs).mockResolvedValue([{ id: "org-1", name: "Elite Law LLP", role } as never]);
    const open = (extra: Partial<React.ComponentProps<typeof ProjectDetailsModal>> = {}) =>
        render(
            <ProjectDetailsModal
                open
                project={project}
                canEdit
                onClose={vi.fn()}
                onSave={vi.fn()}
                {...extra}
            />,
        );
    const choose = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
        await user.click(await screen.findByRole("button", { name: "Who leads the matter" }));
        await user.click(await screen.findByRole("menuitem", { name: new RegExp(name) }));
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(changeProjectCarrier).mockReset();
        vi.mocked(getProjectCarrierOptions).mockReset();
        vi.mocked(getProject).mockResolvedValue({ ...project, donna_enabled: true } as never);
        vi.mocked(getProjectCarrierOptions).mockResolvedValue(options());
        vi.mocked(changeProjectCarrier).mockResolvedValue({ user_id: juanito.user_id, previous_user_id: pedrito.user_id, matter_id: null });
    });

    it.each(["owner", "admin"])("offers the choice to a firm %s, showing who leads it now", async (role) => {
        asRole(role);
        open();
        expect(await screen.findByText("Who leads the matter")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Who leads the matter" })).toHaveTextContent("Pedrito");
        expect(getProjectCarrierOptions).toHaveBeenCalledWith("project-1");
    });

    it("does not offer it, nor ask the server, to a lawyer", async () => {
        asRole("member");
        open();
        await screen.findByLabelText("Organisation");
        expect(screen.queryByText("Who leads the matter")).toBeNull();
        expect(getProjectCarrierOptions).not.toHaveBeenCalled();
    });

    it("leaves the field out when the server refuses (in training, or cannot open it)", async () => {
        asRole("admin");
        vi.mocked(getProjectCarrierOptions).mockRejectedValue(new MikeApiError({ status: 403, message: "x", code: "carrier_forbidden" }));
        open();
        await screen.findByLabelText("Organisation");
        expect(screen.queryByText("Who leads the matter")).toBeNull();
    });

    it("hands the asunto over in one step: says what happens to the previous carrier and makes no other change", async () => {
        asRole("admin");
        const user = userEvent.setup();
        const onSave = vi.fn();
        const onCarrierChanged = vi.fn();
        open({ onSave, onCarrierChanged });
        await choose(user, "Juanito");
        expect(screen.getByText("Pedrito keeps their access to the matter.")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Update" }));
        await waitFor(() => expect(changeProjectCarrier).toHaveBeenCalledWith("project-1", "u-juanito"));
        expect(onSave).not.toHaveBeenCalled();
        expect(onCarrierChanged).toHaveBeenCalledWith("u-juanito");
        expect(await screen.findByText("Updated")).toBeInTheDocument();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("on an iguala says the previous carrier stays on the team as editor", async () => {
        asRole("admin");
        vi.mocked(getProjectCarrierOptions).mockResolvedValue(options(true));
        const user = userEvent.setup();
        open({ project: { ...project, visibility: "private", private_matter: true } });
        await choose(user, "Juanito");
        expect(screen.getByText("Pedrito stays on the team as an editor.")).toBeInTheDocument();
    });

    it("does not offer to save until somebody else is chosen", async () => {
        asRole("admin");
        open();
        await screen.findByText("Who leads the matter");
        expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
    });

    it("says nothing when the second-factor code is declined, and asks again after it is accepted", async () => {
        asRole("admin");
        const needs = () => new MikeApiError({ status: 403, message: "MFA verification required", code: "mfa_verification_required" });
        vi.mocked(changeProjectCarrier).mockRejectedValueOnce(needs()).mockRejectedValueOnce(needs()).mockResolvedValueOnce({ user_id: "u-juanito", previous_user_id: "u-pedrito", matter_id: null });
        const user = userEvent.setup();
        open();
        await choose(user, "Juanito");
        await user.click(screen.getByRole("button", { name: "Update" }));
        const dialog = await screen.findByRole("alertdialog");
        await user.click(within(dialog).getByRole("button", { name: "Decline second factor" }));
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
        expect(changeProjectCarrier).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByText("MFA verification required")).toBeNull();

        await user.click(screen.getByRole("button", { name: "Update" }));
        await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Verify second factor" }));
        await waitFor(() => expect(changeProjectCarrier).toHaveBeenCalledTimes(3));
        expect(await screen.findByText("Updated")).toBeInTheDocument();
    });

    it("a person who entered training meanwhile: says so in gray and offers only who can still carry it", async () => {
        asRole("admin");
        vi.mocked(changeProjectCarrier).mockRejectedValue(new MikeApiError({ status: 400, message: "People in training cannot carry an asunto.", code: "carrier_target_trainee" }));
        const user = userEvent.setup();
        open();
        await choose(user, "Juanito");
        // The options reloaded after the refusal no longer list him.
        vi.mocked(getProjectCarrierOptions).mockResolvedValue({ carrier: pedrito, has_team: false, candidates: [] });
        await user.click(screen.getByRole("button", { name: "Update" }));
        const line = await screen.findByText("Juanito entered training; choose someone else.");
        expect(line).not.toHaveClass("text-red-600");
        expect(line).toHaveClass("text-gray-500");
        await waitFor(() => expect(getProjectCarrierOptions).toHaveBeenCalledTimes(2));
        await user.click(await screen.findByRole("button", { name: "Who leads the matter" }));
        expect(screen.queryByRole("menuitem", { name: /Juanito/ })).toBeNull();
    });

    it("another refusal (a 4xx) is said in gray; a fault stays red", async () => {
        asRole("admin");
        vi.mocked(changeProjectCarrier).mockRejectedValueOnce(new MikeApiError({ status: 409, message: "This person already leads this asunto.", code: "carrier_unchanged" }));
        const user = userEvent.setup();
        open();
        await choose(user, "Juanito");
        await user.click(screen.getByRole("button", { name: "Update" }));
        expect(await screen.findByText(/already leads/i)).toHaveClass("text-gray-500");

        vi.mocked(changeProjectCarrier).mockRejectedValueOnce(new MikeApiError({ status: 500, message: "boom" }));
        await user.click(screen.getByRole("button", { name: "Update" }));
        const fault = await screen.findByText(/could not|couldn't|Something went wrong/i);
        expect(fault).toHaveClass("text-red-600");
    });
});
