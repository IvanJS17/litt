import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/app/lib/mikeApi";
import { TrainingSettings } from "./TrainingSettings";
import { notifyError } from "@/app/lib/userFacingError";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";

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
    getMyTraining: vi.fn(),
    getMyPupils: vi.fn(),
    listOrgMembers: vi.fn(),
    getOrgFirmProfile: vi.fn(async () => ({ profile: null, can_manage: false })),
    assignTrainingPupil: vi.fn(async () => undefined),
    releaseTrainingPupil: vi.fn(async () => undefined),
    setTrainingStage: vi.fn(async () => undefined),
    removeTrainingStage: vi.fn(async () => undefined),
    getMySupervision: vi.fn(async () => ({ org_id: "org-1", work_reviews: [], defenses: [], urgency_passes: [] })),
    listProjects: vi.fn(async () => []),
    // Layer 3, full reading: a junior's notice in Mi formación.
    getMyReadings: vi.fn(async () => ({
        org_id: "org-1",
        eligibility: { is_junior: true, due: false, open_reading_id: null, last_submitted_at: null, next_due_at: null },
        generation: { available: false, code: "training_review_key_required" },
        readings: [],
    })),
    startReading: vi.fn(),
    // Layer 3, own map: «Mi criterio» in Mi formación.
    listMyGymAttempts: vi.fn(async () => []),
    getMyCriterion: vi.fn(async () => ({
        org_id: "org-1",
        trainee_user_id: "me",
        map: { topics: [], min_events: 3, window: 4, retake_after_days: 14 },
        calibration: { min_per_level: 3, marked_turns: 0, levels: [] },
        hints: { requested: 0, max_level: 0 },
        retakes: [],
        open_retake_id: null,
        generation: { available: false, code: "training_review_key_required" },
    })),
    startRetake: vi.fn(),
    answerRetake: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/contexts/WorkspaceContext", () => ({
    useWorkspace: () => ({ organizations: [{ id: "org-1", name: "Despacho Ruiz" }] }),
}));
vi.mock("@/app/lib/userFacingError", () => ({
    errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
    notifyError: vi.fn(),
    userFacingApiError: () => "No se pudo cargar tu formación.",
}));

const members = [
    { user_id: "mentor-1", display_name: "Ana Mentora", email: "ana.mentora.con.un.correo.muy.largo@despacho-ruiz.example.mx", role: "member" },
    { user_id: "pupil-1", display_name: "Luis Pasante", email: "luis@despacho-ruiz.example.mx", role: "member" },
    { user_id: "free-1", display_name: "Eva Libre", email: "eva@despacho-ruiz.example.mx", role: "member" },
] as unknown as api.OrgMember[];

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listOrgMembers).mockResolvedValue(members);
});

describe("Ajustes → Formación", () => {
    it("shows a pupil their mentor and stages, with the email whole", async () => {
        vi.mocked(api.getMyTraining).mockResolvedValue([
            {
                org_id: "org-1",
                is_mentor: false,
                mentor_user_id: "mentor-1",
                stages: [
                    { practice: null, stage: "junior" },
                    { practice: "employment", stage: "pasante" },
                ],
            },
        ]);
        render(<TrainingSettings />);
        expect(await screen.findByText("My training")).toBeInTheDocument();
        expect(await screen.findByText("Ana Mentora")).toBeInTheDocument();
        expect(
            screen.getByText("ana.mentora.con.un.correo.muy.largo@despacho-ruiz.example.mx"),
        ).toBeInTheDocument();
        expect(screen.getByText("All practice areas: Junior")).toBeInTheDocument();
        expect(screen.getByText("Employment: Intern")).toBeInTheDocument();
        // One line says what each stage changes.
        expect(screen.getByText("Tries first: states a position before the AI answers a judgment question.")).toBeInTheDocument();
        expect(screen.getByText("The AI answers with its methodology and in accountability mode.")).toBeInTheDocument();
        expect(screen.getByText(/Here you see only what is yours/)).toBeInTheDocument();
        expect(screen.queryByText("My pupils")).toBeNull();
        // Layer 2: what their mentor sees of them, in that organization.
        expect(await screen.findByText("What my mentor sees of me")).toBeInTheDocument();
        expect(api.getMySupervision).toHaveBeenCalledWith("org-1");
        // Layer 3: their own map, calibration and retakes.
        expect(await screen.findByRole("heading", { name: "My criterion" })).toBeInTheDocument();
        expect(api.getMyCriterion).toHaveBeenCalledWith("org-1");
        // Layer 3, criteria contrast: a junior reaches its page from here.
        expect(screen.getByRole("link", { name: "Criteria contrast" })).toHaveAttribute("href", "/settings/training/contrast");
    });

    it("shows the mentor's name from the server when the pupil cannot list the members", async () => {
        vi.mocked(api.listOrgMembers).mockRejectedValue(new Error("forbidden"));
        vi.mocked(api.getMyTraining).mockResolvedValue([
            {
                org_id: "org-1",
                is_mentor: false,
                mentor_user_id: "mentor-1",
                mentor_display_name: "Marta Mentora",
                stages: [{ practice: null, stage: "pasante" }],
            },
        ]);
        render(<TrainingSettings />);
        expect(await screen.findByText("Marta Mentora")).toBeInTheDocument();
        expect(screen.queryByText("Member")).toBeNull();
    });

    it("tells a lawyer they have no training", async () => {
        vi.mocked(api.getMyTraining).mockResolvedValue([]);
        render(<TrainingSettings />);
        expect(await screen.findByText(/You don't have a mentor in any organization/)).toBeInTheDocument();
    });

    it("lets a mentor take a pupil, set and remove a stage, and release them", async () => {
        vi.mocked(api.getMyTraining).mockResolvedValue([
            { org_id: "org-1", is_mentor: true, mentor_user_id: null, stages: [] },
        ]);
        vi.mocked(api.getMyPupils).mockResolvedValue({
            pupils: [{ user_id: "pupil-1", stages: [{ practice: "fiscal", stage: "pasante" }] }],
            candidates: ["free-1"],
        });
        render(<TrainingSettings />);
        expect(await screen.findByText("My pupils")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Open the mentor panel" })).toHaveAttribute(
            "href",
            "/settings/training/mentor",
        );
        expect(await screen.findByText("Luis Pasante")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Save stage" }));
        await waitFor(() =>
            expect(api.setTrainingStage).toHaveBeenCalledWith("org-1", "pupil-1", null, "pasante"),
        );

        const stage = screen.getByText("fiscal: Intern").closest("li")!;
        fireEvent.click(within(stage).getByRole("button", { name: "Remove" }));
        await waitFor(() =>
            expect(api.removeTrainingStage).toHaveBeenCalledWith("org-1", "pupil-1", "fiscal"),
        );

        fireEvent.click(screen.getByRole("button", { name: "Release" }));
        await waitFor(() => expect(api.releaseTrainingPupil).toHaveBeenCalledWith("org-1", "pupil-1"));
        expect(screen.getByRole("button", { name: "Add pupil" })).toBeDisabled();
    });

    it("asks for the second factor and repeats a release once the code is accepted", async () => {
        vi.mocked(api.getMyTraining).mockResolvedValue([
            { org_id: "org-1", is_mentor: true, mentor_user_id: null, stages: [] },
        ]);
        vi.mocked(api.getMyPupils).mockResolvedValue({
            pupils: [{ user_id: "pupil-1", stages: [] }],
            candidates: [],
        });
        vi.mocked(api.releaseTrainingPupil)
            .mockRejectedValueOnce(
                new api.MikeApiError({
                    status: 403,
                    message: "MFA verification required",
                    code: "mfa_verification_required",
                }),
            )
            .mockResolvedValueOnce(undefined);
        render(<TrainingSettings />);
        fireEvent.click(await screen.findByRole("button", { name: "Release" }));
        fireEvent.click(
            await within(await screen.findByRole("alertdialog")).findByRole("button", {
                name: "Verify second factor",
            }),
        );
        await waitFor(() => expect(api.releaseTrainingPupil).toHaveBeenCalledTimes(2));
        expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("says in one plain line, with no error popup, to hand over the asuntos of a pupil who carries one", async () => {
        vi.mocked(api.getMyTraining).mockResolvedValue([{ org_id: "org-1", is_mentor: true, mentor_user_id: null, stages: [] }]);
        vi.mocked(api.getMyPupils).mockResolvedValue({ pupils: [{ user_id: "pupil-1", stages: [] }], candidates: [] });
        vi.mocked(api.setTrainingStage).mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "trainee_carries_asunto" }));
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <TrainingSettings />
            </IntlClientProvider>,
        );
        fireEvent.click(await screen.findByRole("button", { name: "Guardar etapa" }));
        const line = await screen.findByText("Primero pasa sus asuntos a otra persona (Editar detalles › Quién lleva el asunto).");
        expect(line.className).not.toMatch(/red/);
        expect(notifyError).not.toHaveBeenCalled();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("names what failed in Spanish: no English fragment reaches the title of a failed change", async () => {
        const failure = new Error("boom");
        vi.mocked(api.getMyTraining).mockResolvedValue([{ org_id: "org-1", is_mentor: true, mentor_user_id: null, stages: [] }]);
        vi.mocked(api.getMyPupils).mockResolvedValue({
            pupils: [{ user_id: "pupil-1", stages: [{ practice: "fiscal", stage: "pasante" }] }],
            candidates: ["free-1"],
        });
        for (const call of [api.setTrainingStage, api.removeTrainingStage, api.releaseTrainingPupil]) vi.mocked(call).mockRejectedValueOnce(failure);
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <TrainingSettings />
            </IntlClientProvider>,
        );
        const actions = () => vi.mocked(notifyError).mock.calls.map(([, options]) => (options as { action: string }).action);
        const stage = (await screen.findByText(/fiscal:/)).closest("li")!;
        fireEvent.click(within(stage).getByRole("button", { name: "Quitar" }));
        await waitFor(() => expect(actions()).toHaveLength(1));
        fireEvent.click(screen.getByRole("button", { name: "Guardar etapa" }));
        await waitFor(() => expect(actions()).toHaveLength(2));
        fireEvent.click(screen.getByRole("button", { name: "Liberar" }));
        await waitFor(() => expect(actions()).toHaveLength(3));
        expect(actions()).toEqual([
            esMX.errors.action.removeStage,
            esMX.errors.action.setStage,
            esMX.errors.action.releasePupil,
        ]);
        expect(esMX.errors.action.addPupil).toBeTruthy();
        for (const action of [...actions(), esMX.errors.action.addPupil]) expect(action, action).not.toMatch(/\b(the|add|set|remove|release|pupil|stage)\b/i);
    });
});
