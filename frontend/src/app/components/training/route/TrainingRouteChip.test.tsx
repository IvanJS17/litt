import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMySupervision, listMyGymAttempts } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { TrainingRouteChip } from "./TrainingRouteChip";

// N4: the card «Pasante · Nivel N» in the chat header, one click from «Tu ruta».
const state = vi.hoisted(() => ({ stage: "pasante" as string | null, level: 1 as 1 | 2 | null, orgId: "org-1" as string | undefined }));
vi.mock("@/app/hooks/useTrainingStage", () => ({
    useTrainingStage: vi.fn(() => ({ stage: state.stage, level: state.level, attemptRequired: false, confidenceRequired: false, urgencyPassExpiresAt: null, modes: [], nextHintLevel: null, counterpartNextStep: null })),
}));
vi.mock("@/app/contexts/WorkspaceContext", () => ({ useWorkspaceOrgId: () => state.orgId }));
vi.mock("@/app/lib/mikeApi", () => ({ getMySupervision: vi.fn(), listMyGymAttempts: vi.fn() }));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: vi.fn() }));

const supervision = {
    org_id: "org-1", work_reviews: [], defenses: [], urgency_passes: [],
    progress: { has_mentor: true, levels: [{ practice: null, level: 1 }], stages: [{
        practice: null, stage: "pasante", to: "junior", reviewed_works: 2, approved_defenses: 1,
        required: { reviewed_works: 3, approved_defenses: 2 },
        also_seen: { solid_last: { count: 8, of: 10 }, sure: { coincided: 3, marked: 4 }, findings_reviewed: 0, discards_marked_error: 0 },
    }] },
};

beforeEach(() => {
    vi.clearAllMocks();
    state.stage = "pasante"; state.level = 1; state.orgId = "org-1";
    vi.mocked(getMySupervision).mockResolvedValue(supervision as never);
    vi.mocked(listMyGymAttempts).mockResolvedValue([]);
});

describe("TrainingRouteChip", () => {
    it("is «Pasante · Level N» for a pasante and opens «Tu ruta» in one click", async () => {
        render(<TrainingRouteChip projectId="p1" chatId="c1" />);
        fireEvent.click(screen.getByRole("button", { name: "Pasante · Level 1" }));
        expect(await screen.findByRole("dialog", { name: "Your path" })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByText("2 of 3")).toBeInTheDocument());
        expect(getMySupervision).toHaveBeenCalledWith("org-1");
    });

    it("links «Assigned practice» when the mentor assigned a gym case, and not otherwise", async () => {
        vi.mocked(listMyGymAttempts).mockResolvedValue([{ id: "a1", status: "assigned" }, { id: "a2", status: "submitted" }] as never);
        const { unmount } = render(<TrainingRouteChip projectId="p1" chatId="c1" />);
        fireEvent.click(screen.getByRole("button", { name: "Pasante · Level 1" }));
        expect(await screen.findByRole("link", { name: "Assigned practice" })).toHaveAttribute("href", "/settings/training#my-gym-org-1");
        unmount();
        vi.mocked(listMyGymAttempts).mockResolvedValue([{ id: "a2", status: "submitted" }] as never);
        render(<TrainingRouteChip projectId="p1" chatId="c1" />);
        fireEvent.click(screen.getByRole("button", { name: "Pasante · Level 1" }));
        await screen.findByText("2 of 3");
        expect(screen.queryByRole("link", { name: "Assigned practice" })).not.toBeInTheDocument();
    });

    it("shows the level of the chat's practice area", () => {
        state.level = 2;
        render(<TrainingRouteChip projectId="p1" chatId="c1" />);
        expect(screen.getByRole("button", { name: "Pasante · Level 2" })).toBeInTheDocument();
    });

    it("renders nothing for anybody who is not a pasante, and without an organization", () => {
        for (const [stage, orgId] of [["junior", "org-1"], [null, "org-1"], ["pasante", undefined]] as const) {
            state.stage = stage; state.orgId = orgId;
            const { container, unmount } = render(<TrainingRouteChip projectId="p1" chatId="c1" />);
            expect(container).toBeEmptyDOMElement();
            unmount();
        }
        expect(getMySupervision).not.toHaveBeenCalled();
    });

    it("reads nothing until the sheet opens, and again when it is opened again", async () => {
        render(<TrainingRouteChip projectId="p1" chatId="c1" />);
        expect(getMySupervision).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Pasante · Level 1" }));
        await screen.findByText("2 of 3");
        fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        fireEvent.click(screen.getByRole("button", { name: "Pasante · Level 1" }));
        await waitFor(() => expect(getMySupervision).toHaveBeenCalledTimes(2));
    });

    it("a failed read reaches the toast and offers a retry", async () => {
        const failure = new Error("boom");
        vi.mocked(getMySupervision).mockRejectedValueOnce(failure);
        render(<TrainingRouteChip projectId="p1" chatId="c1" />);
        fireEvent.click(screen.getByRole("button", { name: "Pasante · Level 1" }));
        fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
        expect(notifyError).toHaveBeenCalledWith(failure, { action: "load your path", operation: "training.read" });
        expect(await screen.findByText("2 of 3")).toBeInTheDocument();
    });
});
