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
const pupil = (over: Partial<InboxEntry> = {}): InboxEntry => ({ userId: "p1", name: "Luis Pasante", works: [], hidden: 0, levels: [], audits: [], ...over });
const audit = (over: Partial<api.TrainingPupilReviewAudits["audits"][number]> = {}): api.TrainingPupilReviewAudits["audits"][number] => ({
    id: "au1", tabular_review_id: "r1", status: "complete", columns: [], lint: [], cells: [], withheld: 0,
    created_at: "2026-12-01T09:00:00Z", completed_at: "2026-12-04T10:00:00Z", evaluation: null, review_title: "Contratos de arrendamiento",
    tally: [
        { column_index: 0, column_name: "Plazo", marked: 3, incorrect: 1, incomplete: 1 },
        { column_index: 1, column_name: "Renta", marked: 2, incorrect: 0, incomplete: 1 },
    ],
    ...over,
});

const renderInbox = (pupils: InboxEntry[], over: Partial<Parameters<typeof MentorInbox>[0]> = {}) => {
    const onOpen = vi.fn();
    const onChanged = vi.fn();
    render(<MentorInbox orgId="org-1" pupils={pupils} onOpen={onOpen} onChanged={onChanged} {...over} />);
    return { onOpen, onChanged };
};

beforeEach(() => vi.clearAllMocks());

// Audit F6: every work of a chat carried the chat's title, so the list read as
// the same card over and over. The first line of the question tells them apart.
describe("«Por revisar» works that share a title", () => {
    it("shows the first line of each work's question under the shared title", () => {
        renderInbox([
            pupil({
                works: [
                    work({ chat_id: "a", title: "Arrendamiento Bodega Norte", first_question: "¿Procede la rescisión?", last_note_at: "2026-12-03T10:00:00Z" }),
                    work({ chat_id: "b", title: "Arrendamiento Bodega Norte", first_question: "Revisa el RFC del arrendador", last_note_at: "2026-12-02T10:00:00Z" }),
                    work({ chat_id: "c", title: "Arrendamiento Bodega Norte", first_question: null, last_note_at: "2026-12-01T10:00:00Z" }),
                ],
            }),
        ]);
        const lines = Array.from(document.querySelectorAll("[data-slot=inbox-work-question]")).map((el) => el.textContent);
        expect(lines).toEqual(["Started with: “¿Procede la rescisión?”", "Started with: “Revisa el RFC del arrendador”"]);
    });

    it("names the workflow a chat started with, never its internal instruction", () => {
        renderInbox([pupil({ works: [work({ title: "Carta", first_question: null, first_workflow: "Carta de rescisión por falta de pago" })] })]);
        const lines = Array.from(document.querySelectorAll("[data-slot=inbox-work-question]")).map((el) => el.textContent);
        expect(lines).toEqual(["Started with the workflow “Carta de rescisión por falta de pago”"]);
        expect(document.body.textContent).not.toMatch(/implement workflow/i);
    });
});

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

describe("a finished sample review in «Por revisar»", () => {
    it("is listed with its reason, and «Review» opens the Criterio tab where it is evaluated", () => {
        const { onOpen } = renderInbox([pupil({ audits: [audit()] })]);
        const list = screen.getByRole("list", { name: "Work to review" });
        expect(within(list).getByRole("heading", { level: 3, name: "Contratos de arrendamiento" })).toBeInTheDocument();
        expect(screen.getByText("Sample review finished: waiting for your evaluation")).toBeInTheDocument();
        expect(screen.getByText("3 cells marked incorrect or incomplete")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /Evaluate Luis Pasante's sample review: Contratos de arrendamiento/ }));
        expect(onOpen).toHaveBeenLastCalledWith("p1", "criterion");
    });

    it("is not listed while open, expired or already evaluated", () => {
        renderInbox([
            pupil({
                audits: [
                    audit({ id: "a-open", status: "open", completed_at: null }),
                    audit({ id: "a-stale", status: "stale" }),
                    audit({ id: "a-done", evaluation: { outcome: "adequate", note: null, evaluated_at: "2026-12-05T00:00:00Z" } }),
                ],
            }),
        ]);
        expect(screen.getByText("Nothing to review right now.")).toBeInTheDocument();
    });

    it("names no marks-count reason when everything was marked correct", () => {
        renderInbox([pupil({ audits: [audit({ tally: [{ column_index: 0, column_name: "Plazo", marked: 5, incorrect: 0, incomplete: 0 }] })] })]);
        expect(screen.queryByText(/marked incorrect or incomplete/)).toBeNull();
        expect(screen.getByText("Sample review finished: waiting for your evaluation")).toBeInTheDocument();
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

    it("while «Not now» runs only that button is working: «Move to level 2» does not claim to be", async () => {
        let finish: () => void = () => {};
        vi.mocked(api.snoozeLevelSuggestion).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({} as never); }));
        renderInbox([pupil({ levels: [entry()] })]);
        fireEvent.click(screen.getByRole("button", { name: "Not now" }));
        const move = await screen.findByRole("button", { name: "Move to level 2" });
        expect(move).not.toHaveAttribute("aria-busy", "true");
        expect(screen.getByRole("button", { name: "Not now" })).toHaveAttribute("aria-busy", "true");
        finish();
        await waitFor(() => expect(screen.getByRole("button", { name: "Not now" })).not.toHaveAttribute("aria-busy", "true"));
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
