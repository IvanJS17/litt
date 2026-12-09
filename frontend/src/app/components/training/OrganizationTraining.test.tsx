import type { ReactElement } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/app/lib/mikeApi";
import { isAbortError } from "@mike/client";
import { notifyError } from "@/app/lib/userFacingError";
import { OrganizationTraining } from "./OrganizationTraining";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";

// These screens are written in Spanish (LiTT's own), so they render in es-MX.
const wrapEs = (ui: ReactElement) => (
    <IntlClientProvider locale="es-MX" messages={esMX}>
        {ui}
    </IntlClientProvider>
);
const renderEs = (ui: ReactElement) => {
    const result = render(wrapEs(ui));
    return { ...result, rerender: (next: ReactElement) => result.rerender(wrapEs(next)) };
};

const settings = vi.hoisted(() => ({ role: "owner" as "owner" | "admin" | "member" }));
vi.mock("@/app/components/organizations/OrganizationSettingsShell", () => ({
    useOrganizationSettings: () => ({
        orgId: "org-1",
        org: { id: "org-1", name: "Despacho Ruiz", role: settings.role },
    }),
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
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    listOrgMembers: vi.fn(),
    getOrgTraining: vi.fn(),
    designateTrainingMentor: vi.fn(async () => undefined),
    removeTrainingMentor: vi.fn(async () => undefined),
    assignTrainingPupil: vi.fn(async () => undefined),
    releaseTrainingPupil: vi.fn(async () => undefined),
    // The firm's criteria, below the mentors.
    listFirmCriteria: vi.fn(),
    createFirmCriterion: vi.fn(),
    updateFirmCriterion: vi.fn(),
    deleteFirmCriterion: vi.fn(),
    listPlaybooks: vi.fn(async () => []),
}));
vi.mock("@/app/lib/userFacingError", () => ({
    errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
    notifyError: vi.fn(),
    userFacingApiError: () => "No se pudo cargar la formación.",
}));
// The dropdown is Radix; a native select keeps these tests about the page.
vi.mock("@/app/components/modals/ModalSelect", () => ({
    ModalSelect: (props: {
        "aria-label"?: string;
        value: string;
        disabled?: boolean;
        options: { value: string; label: string }[];
        onChange: (value: string) => void;
    }) => (
        <select
            aria-label={props["aria-label"]}
            value={props.value}
            disabled={props.disabled}
            onChange={(event) => props.onChange(event.target.value)}
        >
            {props.options.map((option) => (
                <option key={option.value} value={option.value}>
                    {option.label}
                </option>
            ))}
        </select>
    ),
}));

beforeEach(() => {
    vi.clearAllMocks();
    settings.role = "owner";
    vi.mocked(api.listOrgMembers).mockResolvedValue([
        { user_id: "boss", display_name: "Dora Dueña", email: "dora@despacho.example.mx", role: "owner" },
        { user_id: "mentor-1", display_name: "Ana Mentora", email: "ana@despacho.example.mx", role: "member" },
        { user_id: "pupil-1", display_name: "Luis Pasante", email: "luis@despacho.example.mx", role: "member" },
        { user_id: "free-1", display_name: "Eva Libre", email: "eva@despacho.example.mx", role: "member" },
    ] as unknown as api.OrgMember[]);
    vi.mocked(api.getOrgTraining).mockResolvedValue({ in_training: [],
        mentors: ["mentor-1"],
        pupils: [{ trainee_user_id: "pupil-1", mentor_user_id: "mentor-1" }],
    });
    vi.mocked(api.listFirmCriteria).mockResolvedValue({
        criteria: [],
        can_write: true,
        can_manage: true,
        max_per_organization: 500,
    });
});

describe("Ajustes del despacho → Formación, for an owner or admin", () => {
    it("shows who is a mentor and of whom, and designates a mentor", async () => {
        renderEs(<OrganizationTraining />);
        await screen.findByRole("switch", { name: "Mentor: Luis Pasante" });
        expect(screen.getByRole("heading", { name: "Mentores y aprendices" })).toBeInTheDocument();
        expect(screen.getByText("Mentor de:").parentElement).toHaveTextContent("Mentor de: Luis Pasante");
        expect(screen.getByRole("combobox", { name: "Elegir mentor para Luis Pasante" })).toHaveValue("mentor-1");
        expect(screen.getByRole("switch", { name: "Mentor: Ana Mentora" })).toBeChecked();
        fireEvent.click(screen.getByRole("switch", { name: "Mentor: Luis Pasante" }));
        await waitFor(() => expect(api.designateTrainingMentor).toHaveBeenCalledWith("org-1", "pupil-1"));
    });

    describe("when the server asks for the second factor", () => {
        const needsSecondFactor = () =>
            new api.MikeApiError({
                status: 403,
                message: "MFA verification required",
                code: "mfa_verification_required",
            });
        const answer = async (name: string) =>
            fireEvent.click(
                await within(await screen.findByRole("alertdialog")).findByRole("button", { name }),
            );

        it("repeats designating a mentor once the code is accepted", async () => {
            vi.mocked(api.designateTrainingMentor)
                .mockRejectedValueOnce(needsSecondFactor())
                .mockResolvedValueOnce(undefined);
            renderEs(<OrganizationTraining />);
            fireEvent.click(await screen.findByRole("switch", { name: "Mentor: Luis Pasante" }));
            await answer("Verify second factor");
            await waitFor(() => expect(api.designateTrainingMentor).toHaveBeenCalledTimes(2));
            expect(api.designateTrainingMentor).toHaveBeenLastCalledWith("org-1", "pupil-1");
            expect(notifyError).not.toHaveBeenCalled();
        });

        it("repeats assigning a pupil once the code is accepted", async () => {
            vi.mocked(api.assignTrainingPupil)
                .mockRejectedValueOnce(needsSecondFactor())
                .mockResolvedValueOnce(undefined);
            renderEs(<OrganizationTraining />);
            const free = await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" });
            fireEvent.change(free, { target: { value: "mentor-1" } });
            await answer("Verify second factor");
            await waitFor(() => expect(api.assignTrainingPupil).toHaveBeenCalledTimes(2));
            expect(notifyError).not.toHaveBeenCalled();
        });

        it("ends as a cancellation, not as a failure, when the code is declined", async () => {
            const refusal = needsSecondFactor();
            vi.mocked(api.removeTrainingMentor).mockRejectedValue(refusal);
            renderEs(<OrganizationTraining />);
            fireEvent.click(await screen.findByRole("switch", { name: "Mentor: Ana Mentora" }));
            await answer("Decline second factor");
            await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
            expect(api.removeTrainingMentor).toHaveBeenCalledTimes(1);
            expect(isAbortError(vi.mocked(notifyError).mock.calls[0][0])).toBe(true);
        });

        it("reports any other refusal as before, with no prompt", async () => {
            const refusal = new api.MikeApiError({ status: 409, message: "Busy", code: "training_mentor_has_pupils" });
            vi.mocked(api.removeTrainingMentor).mockRejectedValue(refusal);
            renderEs(<OrganizationTraining />);
            fireEvent.click(await screen.findByRole("switch", { name: "Mentor: Ana Mentora" }));
            await waitFor(() => expect(notifyError).toHaveBeenCalledWith(refusal, expect.anything()));
            expect(screen.queryByRole("alertdialog")).toBeNull();
        });
    });

    it("assigns a member without a mentor to the one it chooses, moves them and frees them", async () => {
        renderEs(<OrganizationTraining />);
        const free = await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" });
        expect(free).toHaveValue("");
        expect(within(free).getByRole("option", { name: "Sin mentor" })).toBeInTheDocument();
        // A member is never offered as their own mentor.
        expect(within(free).queryByRole("option", { name: "Eva Libre" })).toBeNull();
        fireEvent.change(free, { target: { value: "mentor-1" } });
        await waitFor(() => expect(api.assignTrainingPupil).toHaveBeenCalledWith("org-1", "free-1", "mentor-1"));

        fireEvent.change(screen.getByRole("combobox", { name: "Elegir mentor para Luis Pasante" }), {
            target: { value: "" },
        });
        await waitFor(() => expect(api.releaseTrainingPupil).toHaveBeenCalledWith("org-1", "pupil-1"));
    });

    it("never offers an owner or admin a mentor to choose, and says why", async () => {
        renderEs(<OrganizationTraining />);
        await screen.findByRole("switch", { name: "Mentor: Dora Dueña" });
        expect(screen.queryByRole("combobox", { name: "Elegir mentor para Dora Dueña" })).toBeNull();
        // The role is a tag on the row, not a sentence under it; the rule is under «Más información».
        expect(screen.getByText("Propietario")).toBeVisible();
        // «Not verified» is a notice: in view, never folded.
        expect(screen.getByText("No son derecho vigente y LiTT no las verifica.").closest("details")).toBeNull();
        expect(screen.getByText(/nunca aprendices/).closest("details")).not.toBeNull();
        // They can be mentors.
        expect(screen.getByRole("switch", { name: "Mentor: Dora Dueña" })).not.toBeChecked();
    });

    it("offers no Mentor switch to a person in training, and says why in one gray line", async () => {
        vi.mocked(api.getOrgTraining).mockResolvedValue({ in_training: ["pupil-1"], mentors: ["mentor-1"], pupils: [{ trainee_user_id: "pupil-1", mentor_user_id: "mentor-1" }] });
        renderEs(<OrganizationTraining />);
        const line = await screen.findByText("Una persona en formación no puede ser mentora.");
        expect(line.className).not.toMatch(/red/);
        expect(screen.queryByRole("switch", { name: "Mentor: Luis Pasante" })).toBeNull();
        expect(screen.getByRole("switch", { name: "Mentor: Ana Mentora" })).toBeInTheDocument();
    });

    it("says in one plain line to assign a mentor's pupils elsewhere first, with no error popup", async () => {
        vi.mocked(api.assignTrainingPupil).mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "trainee_is_mentor" }));
        renderEs(<OrganizationTraining />);
        fireEvent.change(await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" }), { target: { value: "mentor-1" } });
        expect(await screen.findByText("Primero asigna a sus pasantes otro mentor.")).toBeInTheDocument();
        expect(notifyError).not.toHaveBeenCalled();
    });

    it("asks to name a mentor first when there is none, and offers the firm's criteria below", async () => {
        vi.mocked(api.getOrgTraining).mockResolvedValue({ in_training: [], mentors: [], pupils: [] });
        renderEs(<OrganizationTraining />);
        expect(await screen.findByText(/Todavía no hay mentores/)).toBeInTheDocument();
        expect(await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" })).toBeDisabled();
        expect(screen.getByRole("heading", { name: "Criterios del despacho" })).toBeInTheDocument();
        expect(await screen.findByRole("button", { name: "Escribir un criterio" })).toBeEnabled();
        expect(api.listFirmCriteria).toHaveBeenCalledWith("org-1");
    });

    it("names what failed in Spanish: no English fragment reaches the title of a failed change", async () => {
        const failure = new Error("boom");
        const actions = () => vi.mocked(notifyError).mock.calls.map(([, options]) => (options as { action: string }).action);
        vi.mocked(api.designateTrainingMentor).mockRejectedValueOnce(failure);
        vi.mocked(api.removeTrainingMentor).mockRejectedValueOnce(failure);
        vi.mocked(api.assignTrainingPupil).mockRejectedValueOnce(failure);
        vi.mocked(api.releaseTrainingPupil).mockRejectedValueOnce(failure);
        renderEs(<OrganizationTraining />);
        fireEvent.click(await screen.findByRole("switch", { name: "Mentor: Luis Pasante" }));
        await waitFor(() => expect(actions()).toHaveLength(1));
        fireEvent.click(screen.getByRole("switch", { name: "Mentor: Ana Mentora" }));
        await waitFor(() => expect(actions()).toHaveLength(2));
        fireEvent.change(screen.getByRole("combobox", { name: "Elegir mentor para Eva Libre" }), { target: { value: "mentor-1" } });
        await waitFor(() => expect(actions()).toHaveLength(3));
        fireEvent.change(screen.getByRole("combobox", { name: "Elegir mentor para Luis Pasante" }), { target: { value: "" } });
        await waitFor(() => expect(actions()).toHaveLength(4));
        expect(actions()).toEqual([
            esMX.errors.action.designateMentor,
            esMX.errors.action.removeMentor,
            esMX.errors.action.assignPupil,
            esMX.errors.action.releasePupil,
        ]);
        for (const action of actions()) expect(action, action).not.toMatch(/\b(the|designate|remove|assign|release|pupil)\b/i);
    });

    it("says in one plain line, with no error popup, to hand over the asuntos of someone who carries one", async () => {
        const carries = Object.assign(new Error("conflict"), { code: "trainee_carries_asunto" });
        vi.mocked(api.assignTrainingPupil).mockRejectedValueOnce(carries);
        renderEs(<OrganizationTraining />);
        fireEvent.change(await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" }), { target: { value: "mentor-1" } });
        const line = await screen.findByText("Primero pasa sus asuntos a otra persona (Editar detalles › Quién lleva el asunto).");
        expect(line.className).not.toMatch(/red/);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(notifyError).not.toHaveBeenCalled();
        // Not automatic: nothing else was called, and the next change clears the line.
        expect(api.releaseTrainingPupil).not.toHaveBeenCalled();
        fireEvent.change(screen.getByRole("combobox", { name: "Elegir mentor para Eva Libre" }), { target: { value: "mentor-1" } });
        await waitFor(() => expect(screen.queryByText(/Primero pasa sus asuntos/)).toBeNull());
    });

    it("for the Responsable of an iguala's team, names the iguala and points to Editar equipo, in gray", async () => {
        const team = new api.MikeApiError({ status: 409, message: "x", code: "trainee_owns_iguala_team", params: { iguala: "Iguala Aurora" } });
        vi.mocked(api.assignTrainingPupil).mockRejectedValueOnce(team);
        renderEs(<OrganizationTraining />);
        fireEvent.change(await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" }), { target: { value: "mentor-1" } });
        const line = await screen.findByText("Primero cambia el Responsable del equipo de la iguala Iguala Aurora (Editar detalles › Es iguala › Editar equipo).");
        expect(line.className).not.toMatch(/red/);
        expect(screen.queryByText(/Quién lleva el asunto/)).toBeNull();
        expect(notifyError).not.toHaveBeenCalled();
    });

    it("for the Responsable of an iguala's team the caller cannot open, says so without naming it", async () => {
        const team = new api.MikeApiError({ status: 409, message: "x", code: "trainee_owns_iguala_team" });
        vi.mocked(api.assignTrainingPupil).mockRejectedValueOnce(team);
        renderEs(<OrganizationTraining />);
        fireEvent.change(await screen.findByRole("combobox", { name: "Elegir mentor para Eva Libre" }), { target: { value: "mentor-1" } });
        const line = await screen.findByText("Primero cambia el Responsable del equipo de esa iguala (Editar detalles › Es iguala › Editar equipo).");
        expect(line.className).not.toMatch(/red/);
        expect(notifyError).not.toHaveBeenCalled();
    });

    it("explains why a mentor with aprendices cannot be retired", async () => {
        const conflict = Object.assign(new Error("conflict"), { code: "training_mentor_has_pupils" });
        vi.mocked(api.removeTrainingMentor).mockRejectedValueOnce(conflict);
        renderEs(<OrganizationTraining />);
        fireEvent.click(await screen.findByRole("switch", { name: "Mentor: Ana Mentora" }));
        await waitFor(() =>
            expect(notifyError).toHaveBeenCalledWith(
                conflict,
                expect.objectContaining({
                    codeMessages: expect.objectContaining({
                        training_mentor_has_pupils: expect.stringContaining("todavía tiene aprendices"),
                    }),
                }),
            ),
        );
    });

    it("works the same for an admin", async () => {
        settings.role = "admin";
        renderEs(<OrganizationTraining />);
        expect(await screen.findByRole("switch", { name: "Mentor: Ana Mentora" })).toBeInTheDocument();
    });
});

describe("Ajustes del despacho → Formación, for a member", () => {
    it("shows only the firm's criteria, reads nothing of mentors, and writes when the server lets them", async () => {
        settings.role = "member";
        renderEs(<OrganizationTraining />);
        expect(screen.getByText(/Aquí lees los criterios de tu despacho/)).toBeInTheDocument();
        expect(await screen.findByRole("button", { name: "Escribir un criterio" })).toBeEnabled();
        expect(screen.queryByRole("heading", { name: "Mentores y aprendices" })).toBeNull();
        expect(api.getOrgTraining).not.toHaveBeenCalled();
        expect(api.listOrgMembers).not.toHaveBeenCalled();
    });

    it("lets a member in training read the criteria but not write them", async () => {
        settings.role = "member";
        vi.mocked(api.listFirmCriteria).mockResolvedValue({
            criteria: [],
            can_write: false,
            can_manage: false,
            max_per_organization: 500,
        });
        renderEs(<OrganizationTraining />);
        expect(
            await screen.findByText("Mientras estás en formación lees los criterios de tu despacho, pero no los escribes."),
        ).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Escribir un criterio" })).toBeNull();
    });
});
