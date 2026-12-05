import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { MentorInbox, type InboxEntry } from "./MentorInbox";
import { PromotionTab } from "./PromotionTab";

// N3 + M1: the mentor's «Por revisar» and the level suggestion card.
vi.mock("@/app/lib/mikeApi", () => ({
    getPupilPromotion: vi.fn(),
    acceptPromotion: vi.fn(async () => ({})),
    setPupilLevel: vi.fn(async () => ({ practice: "corporativo", level: 2 })),
    snoozeLevelSuggestion: vi.fn(async () => ({})),
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: vi.fn() }));

const entry = (over: Partial<api.TrainingLevelEntry> = {}): api.TrainingLevelEntry => ({
    practice: "corporativo", level: 1, attempts: 11, snoozed: false,
    suggestion: { to: 2, attempts: 11, window: 10, solid_coincided: 8, evidence: [{ id: "t1", at: "2026-12-02T10:00:00Z" }] },
    ...over,
});
const work = (over: Partial<api.TrainingPupilWork> = {}): api.TrainingPupilWork => ({
    surface: "chat", chat_id: "c1", project_id: null, title: "Contrato de arrendamiento", notes: 2,
    last_note_at: "2026-12-01T10:00:00Z", review: null, has_new_work: false, verification: null, ...over,
});
const pupil = (over: Partial<InboxEntry> = {}): InboxEntry => ({ userId: "p1", name: "Luis Pasante", works: [], hidden: 0, levels: [], ...over });

const renderInbox = (pupils: InboxEntry[], over: Partial<Parameters<typeof MentorInbox>[0]> = {}) => {
    const onOpen = vi.fn();
    const onChanged = vi.fn();
    render(<MentorInbox orgId="org-1" pupils={pupils} onOpen={onOpen} onChanged={onChanged} {...over} />);
    return { onOpen, onChanged };
};

beforeEach(() => vi.clearAllMocks());

describe("«Por revisar»", () => {
    it("lists works with their reasons, the most recent first, across pupils", () => {
        renderInbox([
            pupil({ works: [work({ chat_id: "old", title: "Título viejo", last_note_at: "2026-11-01T10:00:00Z" })] }),
            pupil({ userId: "p2", name: "Eva Pasante", works: [work({ chat_id: "new", title: "Título nuevo", last_note_at: "2026-12-03T10:00:00Z", has_new_work: true, review: { reviewed_at: "2026-12-02T00:00:00Z", signals: { held_versions: 1 } } as never })] }),
        ]);
        const list = screen.getByRole("list", { name: "Work to review" });
        const titles = within(list).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
        expect(titles).toEqual(["Título nuevo", "Título viejo"]);
        expect(screen.getByText("New work since your last review")).toBeInTheDocument();
        expect(screen.getByText("1 sealed draft awaits your approval")).toBeInTheDocument();
        expect(screen.getByText("No reviewed summary yet")).toBeInTheDocument();
        expect(screen.getByText(/Nothing compares or ranks your pupils/)).toBeInTheDocument();
    });

    it("shows the reasons of a verification task (R6) and says nothing when there is nothing to review", () => {
        const verification = { tasks: 1, findings: 5, decided: 5, correct: 2, dismissed: 2, other: 1, dismissed_pending: 2, mistakes: 0, quick_confirm: false, self_marked: false, reviewed_at: null, needs_mentor: true };
        renderInbox([pupil({ works: [work({ notes: 0, verification })] })]);
        expect(screen.getByText("Review task")).toBeInTheDocument();
        expect(screen.getByText("Dismissed 2: was any an error?")).toBeInTheDocument();
    });

    it("says there is nothing to review, and counts what is in matters the mentor cannot open", () => {
        renderInbox([pupil({ works: [work({ notes: 2, review: { reviewed_at: "2026-12-02T00:00:00Z" } as never })], hidden: 2 })]);
        expect(screen.getByText("Nothing to review right now.")).toBeInTheDocument();
        expect(screen.getByText(/2 pieces of work in matters you can't open/)).toBeInTheDocument();
    });

    it("«Review» opens that pupil's works; «See their path» opens the promotion tab", () => {
        const { onOpen } = renderInbox([pupil({ works: [work()], levels: [entry()] })]);
        fireEvent.click(screen.getByRole("button", { name: /Review Luis Pasante's work/ }));
        expect(onOpen).toHaveBeenLastCalledWith("p1", "works");
        fireEvent.click(screen.getByRole("button", { name: "See their path" }));
        expect(onOpen).toHaveBeenLastCalledWith("p1", "promotion");
    });
});

describe("the level suggestion card", () => {
    it("says who, where, why, and offers the three buttons", () => {
        renderInbox([pupil({ levels: [entry()] })]);
        const card = screen.getByRole("article", { name: "Level suggestion" });
        expect(within(card).getByText(/Luis Pasante could move to level 2 in/)).toBeInTheDocument();
        expect(within(card).getByText(/Matched on 8 of their last 10 positions with solid support/)).toBeInTheDocument();
        expect(within(card).getByRole("button", { name: "Move to level 2" })).toBeInTheDocument();
        expect(within(card).getByRole("button", { name: "Not now" })).toBeInTheDocument();
    });

    it("«Move to level 2» uses the existing level route, then reloads and tells the mentor", async () => {
        const { onChanged } = renderInbox([pupil({ levels: [entry()] })]);
        fireEvent.click(screen.getByRole("button", { name: "Move to level 2" }));
        await waitFor(() => expect(api.setPupilLevel).toHaveBeenCalledWith("org-1", "p1", "corporativo", 2));
        await waitFor(() => expect(onChanged).toHaveBeenCalled());
        expect(await screen.findByRole("status")).toHaveTextContent(/Luis Pasante is now at level 2 in/);
    });

    it("«Not now» snoozes that practice area and reloads", async () => {
        const { onChanged } = renderInbox([pupil({ levels: [entry()] })]);
        fireEvent.click(screen.getByRole("button", { name: "Not now" }));
        await waitFor(() => expect(api.snoozeLevelSuggestion).toHaveBeenCalledWith("org-1", "p1", "corporativo"));
        await waitFor(() => expect(onChanged).toHaveBeenCalled());
        expect(api.setPupilLevel).not.toHaveBeenCalled();
    });

    it("a failed change reaches the error toast and still reloads, with no success message", async () => {
        vi.mocked(api.setPupilLevel).mockRejectedValueOnce(new Error("boom"));
        const { onChanged } = renderInbox([pupil({ levels: [entry()] })]);
        fireEvent.click(screen.getByRole("button", { name: "Move to level 2" }));
        await waitFor(() => expect(notifyError).toHaveBeenCalled());
        await waitFor(() => expect(onChanged).toHaveBeenCalled());
        expect(screen.queryByText(/is now at level/)).not.toBeInTheDocument();
    });
});

describe("the pupil's route for the mentor: level by practice area", () => {
    const promotion = (levels: api.TrainingLevelEntry[]): api.TrainingPromotion => ({
        proposals: [], without_access: { turns: 0, audits: 0, readings: 0 }, levels,
    });

    it("shows each level and changes it either way, by practice area", async () => {
        vi.mocked(api.getPupilPromotion).mockResolvedValue(
            promotion([entry({ suggestion: null, attempts: 3 }), entry({ practice: "laboral", level: 2, suggestion: null, attempts: 0 })]),
        );
        render(<PromotionTab orgId="org-1" pupilId="p1" pupilName="Luis Pasante" />);
        expect((await screen.findAllByText(/: level [12]$/)).length).toBe(2);
        fireEvent.click(screen.getByRole("button", { name: /Move to level 2 in/ }));
        await waitFor(() => expect(api.setPupilLevel).toHaveBeenCalledWith("org-1", "p1", "corporativo", 2));
        fireEvent.click(screen.getByRole("button", { name: /Back to level 1 in/ }));
        await waitFor(() => expect(api.setPupilLevel).toHaveBeenCalledWith("org-1", "p1", "laboral", 1));
        expect(screen.getByText("Changing the level doesn't reset the evidence for junior.")).toBeInTheDocument();
    });

    it("has no suggestion card at level 2, and a pasante's route without suggestion shows no card", async () => {
        vi.mocked(api.getPupilPromotion).mockResolvedValue(promotion([entry({ level: 2, suggestion: null })]));
        render(<PromotionTab orgId="org-1" pupilId="p1" pupilName="Luis Pasante" />);
        await screen.findByRole("heading", { name: /level by practice area/i });
        expect(screen.queryByRole("article", { name: "Level suggestion" })).not.toBeInTheDocument();
    });
});
