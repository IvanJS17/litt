import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { WorksTab } from "./WorksTab";
import { workNeedsMentor } from "./workQueue";

// R6, «La mentora»: the mentor's view of verification work in Trabajos.
vi.mock("@/app/lib/mikeApi", () => ({
    getPupilWorks: vi.fn(),
    getPupilWorkFindings: vi.fn(),
    setFindingVerdict: vi.fn(async () => ({})),
    setPupilVerificationAllowed: vi.fn(async () => ({ verification_allowed: false })),
    generateWorkReview: vi.fn(async () => ({})),
    markWorkReviewed: vi.fn(async () => null),
    approveTrainingVersion: vi.fn(async () => ({})),
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: vi.fn() }));

const HOUR = 3_600_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

const verification = (over: Partial<api.TrainingWorkVerification> = {}): api.TrainingWorkVerification => ({
    tasks: 1, findings: 5, decided: 5, correct: 2, dismissed: 2, other: 1, dismissed_pending: 2, mistakes: 0,
    quick_confirm: false, self_marked: false, reviewed_at: null, needs_mentor: true, ...over,
});
const work = (over: Partial<api.TrainingPupilWork> = {}): api.TrainingPupilWork => ({
    surface: "chat", chat_id: "chat-v", project_id: "proj-1", title: "Títulos vs. estatutos", notes: 0,
    last_note_at: iso(-HOUR), review: null, has_new_work: false, verification: verification(), ...over,
});
const generation: api.TrainingReviewGeneration = {
    available: true, model: "m", credential_options: [{ credential_ref: "user:k1", source: "personal" }], default_credential_ref: null,
};
const works = (list: api.TrainingPupilWork[], over: Partial<api.TrainingPupilWorks> = {}): api.TrainingPupilWorks => ({
    org_id: "org-1", trainee_user_id: "pupil-1", works: list, works_without_access: 0, generation, verification_allowed: true, ...over,
});

type Item = api.TrainingMentorFinding;
const finding = (ordinal: number, over: Partial<Item> = {}): Item => ({
    id: `f${ordinal}`, ordinal, where: `Título ${ordinal}`, finding: `Hallazgo ${ordinal}`, source: "Estatutos",
    decision: "correct", note: null, decided_at: iso(-HOUR), mentor_verdict: null, mentor_note: null, ...over,
});
const FINDINGS: Item[] = [
    finding(1),
    finding(2),
    finding(3, { decision: "not_error", note: "El artículo sexto prevé la Serie B" }),
    finding(4, { decision: "not_error" }),
    finding(5, { decision: "other", note: "Mismo valor" }),
];
const findings = (list: Item[] = FINDINGS): api.TrainingWorkFindings => ({
    tasks: [{ turn_kind_id: "k1", created_at: iso(-HOUR), self_marked: false, reviewed_at: null, findings: list }],
});

const open = async () => {
    render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
    fireEvent.click(await screen.findByRole("button", { name: /See all 5 findings/ }));
    return screen.findByText("Hallazgo 3");
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getPupilWorks).mockResolvedValue(works([work()]));
    vi.mocked(api.getPupilWorkFindings).mockResolvedValue(findings());
});

describe("a verification work in Trabajos", () => {
    it("is listed without notes, with its reasons, and offers no summary to generate", async () => {
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        expect(await screen.findByText("Títulos vs. estatutos")).toBeInTheDocument();
        const reasons = screen.getByRole("list", { name: "Reasons" });
        expect(within(reasons).getByText("Review task")).toBeInTheDocument();
        expect(within(reasons).getByText("Reviewed 5 of 5")).toBeInTheDocument();
        expect(within(reasons).getByText("Dismissed 2: was any an error?")).toBeInTheDocument();
        expect(screen.getByText(/1 review task/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Generate summary|Regenerate/ })).toBeNull();
        expect(screen.queryByText("No review yet.")).toBeNull();
        expect(api.getPupilWorkFindings).not.toHaveBeenCalled();
    });

    it.each([
        ["not reviewed", { decided: 3 }, "2 not reviewed"],
        ["a dismissal that was an error", { dismissed_pending: 0, mistakes: 1 }, "A dismissal was an error"],
        ["several errors", { dismissed_pending: 0, mistakes: 2 }, "2 dismissals were errors"],
        ["a quick confirmation", { quick_confirm: true }, "Confirmed everything in seconds"],
        ["a task the pupil marked", { self_marked: true }, "The pupil marked it; LiTT suggested a judgment question"],
    ])("says %s", async (_name, over, text) => {
        vi.mocked(api.getPupilWorks).mockResolvedValue(works([work({ verification: verification(over) })]));
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        expect(await within(await screen.findByRole("list", { name: "Reasons" })).findByText(text)).toBeInTheDocument();
    });

    it("lists the works as the server sent them (newest first), never reordered", async () => {
        vi.mocked(api.getPupilWorks).mockResolvedValue(
            works([
                work({ chat_id: "a", title: "Primero" }),
                work({ chat_id: "b", title: "Segundo", verification: verification({ needs_mentor: false, dismissed_pending: 0 }) }),
            ]),
        );
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        const titles = (await screen.findAllByRole("heading", { level: 3 })).map((h) => h.textContent);
        expect(titles).toEqual(["Primero", "Segundo"]);
    });
});

describe("the findings and the verdict", () => {
    it("shows each finding with what the pupil decided, and a verdict only on the dismissed", async () => {
        await open();
        expect(api.getPupilWorkFindings).toHaveBeenCalledWith("org-1", "pupil-1", { surface: "chat", chatId: "chat-v" });
        const rows = screen.getAllByRole("listitem").filter((li) => li.getAttribute("data-finding"));
        expect(rows).toHaveLength(5);
        expect(within(rows[0]).getByText("Correct")).toBeInTheDocument();
        expect(within(rows[0]).getByText("Nothing to do")).toBeInTheDocument();
        expect(within(rows[2]).getByText("Not an error")).toBeInTheDocument();
        expect(within(rows[2]).getByText(/El artículo sexto prevé la Serie B/)).toBeInTheDocument();
        expect(within(rows[2]).getByRole("button", { name: "Rightly dismissed" })).toBeInTheDocument();
        expect(within(rows[2]).getByRole("button", { name: "It was an error" })).toBeInTheDocument();
        expect(within(rows[4]).queryByRole("button", { name: "It was an error" })).toBeNull();
    });

    it("«Rightly dismissed» sends the verdict and reads the work again", async () => {
        await open();
        const row = document.querySelector('[data-finding="3"]') as HTMLElement;
        fireEvent.click(within(row).getByRole("button", { name: "Rightly dismissed" }));
        await waitFor(() => expect(api.setFindingVerdict).toHaveBeenCalledWith("org-1", "pupil-1", "f3", { verdict: "agree" }));
        await waitFor(() => expect(vi.mocked(api.getPupilWorks).mock.calls.length).toBeGreaterThan(1));
    });

    it("«It was an error» sends the verdict and offers a note for the pupil, saved with it", async () => {
        await open();
        const row = document.querySelector('[data-finding="4"]') as HTMLElement;
        fireEvent.click(within(row).getByRole("button", { name: "It was an error" }));
        await waitFor(() => expect(api.setFindingVerdict).toHaveBeenCalledWith("org-1", "pupil-1", "f4", { verdict: "disagree" }));
        fireEvent.change(await within(row).findByLabelText("Note for the pupil"), { target: { value: "Pide la fecha correcta" } });
        fireEvent.click(within(row).getByRole("button", { name: "Save note" }));
        await waitFor(() =>
            expect(api.setFindingVerdict).toHaveBeenLastCalledWith("org-1", "pupil-1", "f4", { verdict: "disagree", note: "Pide la fecha correcta" }),
        );
    });

    it("shows a verdict already given as pressed, with its note and the line about «Por revisar»", async () => {
        vi.mocked(api.getPupilWorkFindings).mockResolvedValue(
            findings([
                finding(1, { decision: "not_error", mentor_verdict: "disagree", mentor_note: "Pide la fecha correcta" }),
                finding(2, { decision: "not_error", mentor_verdict: "agree" }),
            ]),
        );
        vi.mocked(api.getPupilWorks).mockResolvedValue(
            works([work({ verification: verification({ findings: 2, dismissed_pending: 0, mistakes: 1 }) })]),
        );
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        fireEvent.click(await screen.findByRole("button", { name: /See all 2 findings/ }));
        await screen.findByText("Hallazgo 1");
        const first = document.querySelector('[data-finding="1"]') as HTMLElement;
        expect(within(first).getByRole("button", { name: "It was an error" })).toHaveAttribute("aria-pressed", "true");
        expect(within(first).getByRole("button", { name: "Rightly dismissed" })).toHaveAttribute("aria-pressed", "false");
        expect(within(first).getByDisplayValue("Pide la fecha correcta")).toBeInTheDocument();
        expect(within(first).getByText(/stays in “To review” until you mark the work/)).toBeInTheDocument();
        const second = document.querySelector('[data-finding="2"]') as HTMLElement;
        expect(within(second).getByRole("button", { name: "Rightly dismissed" })).toHaveAttribute("aria-pressed", "true");
    });

    it("reports a refused verdict through the error notice", async () => {
        vi.mocked(api.setFindingVerdict).mockRejectedValueOnce(new Error("nope"));
        await open();
        const row = document.querySelector('[data-finding="3"]') as HTMLElement;
        fireEvent.click(within(row).getByRole("button", { name: "Rightly dismissed" }));
        await waitFor(() => expect(notifyError).toHaveBeenCalled());
    });

    it("says when the findings cannot be loaded", async () => {
        vi.mocked(api.getPupilWorkFindings).mockRejectedValue(new Error("down"));
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        fireEvent.click(await screen.findByRole("button", { name: /See all 5 findings/ }));
        expect(await screen.findByText("The findings could not be loaded.")).toBeInTheDocument();
    });
});

describe("marking a verification work reviewed", () => {
    it("is held back while dismissals have no verdict, and says how many are left", async () => {
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        expect(await screen.findByText("2 dismissals left for you to review.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Mark as reviewed" })).toBeDisabled();
    });

    it("marks the work once every dismissal has an answer", async () => {
        vi.mocked(api.getPupilWorks).mockResolvedValue(
            works([work({ verification: verification({ dismissed_pending: 0, mistakes: 1 }) })]),
        );
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        const mark = await screen.findByRole("button", { name: "Mark as reviewed" });
        expect(mark).toBeEnabled();
        fireEvent.click(mark);
        await waitFor(() => expect(api.markWorkReviewed).toHaveBeenCalledWith("org-1", "pupil-1", { surface: "chat", chatId: "chat-v" }));
    });

    it("offers nothing to mark once the work is reviewed", async () => {
        vi.mocked(api.getPupilWorks).mockResolvedValue(
            works([work({ verification: verification({ dismissed_pending: 0, mistakes: 1, reviewed_at: iso(-1000), needs_mentor: false }) })]),
        );
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        await screen.findByText("Títulos vs. estatutos");
        expect(screen.queryByRole("button", { name: "Mark as reviewed" })).toBeNull();
    });
});

describe("«Puede marcar tareas de revisión y consultas»", () => {
    it("is a switch that says what each state means, and sends the change", async () => {
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        const toggle = await screen.findByRole("switch", { name: "Can mark review tasks and consultations" });
        expect(toggle).toBeChecked();
        expect(screen.getByText(/LiTT suggests them and the pupil can switch the type either way/)).toBeInTheDocument();
        fireEvent.click(toggle);
        await waitFor(() => expect(api.setPupilVerificationAllowed).toHaveBeenCalledWith("org-1", "pupil-1", false));
    });

    it("shows the off state with its meaning", async () => {
        vi.mocked(api.getPupilWorks).mockResolvedValue(works([work()], { verification_allowed: false }));
        render(<WorksTab orgId="org-1" pupilId="pupil-1" />);
        expect(await screen.findByRole("switch", { name: "Can mark review tasks and consultations" })).not.toBeChecked();
        expect(screen.getByText(/LiTT no longer suggests them/)).toBeInTheDocument();
    });
});

describe("«Por revisar»", () => {
    const notes = (over: Partial<api.TrainingPupilWork> = {}) => work({ notes: 2, verification: null, ...over });
    it("keeps the rule for works with notes", () => {
        expect(workNeedsMentor(notes())).toBe(true);
        expect(workNeedsMentor(notes({ review: { reviewed_at: iso(0) } as api.TrainingWorkReview }))).toBe(false);
        expect(workNeedsMentor(notes({ review: { reviewed_at: iso(0) } as api.TrainingWorkReview, has_new_work: true }))).toBe(true);
    });

    it("counts a verification work for what the server says needs the mentor, and only that", () => {
        expect(workNeedsMentor(work())).toBe(true);
        expect(workNeedsMentor(work({ verification: verification({ needs_mentor: false }) }))).toBe(false);
        expect(workNeedsMentor(work({ verification: null }))).toBe(false);
    });

    it("a work with notes and a verification turn needs the mentor for either", () => {
        const reviewed = { reviewed_at: iso(0) } as api.TrainingWorkReview;
        expect(workNeedsMentor(notes({ review: reviewed, verification: verification() }))).toBe(true);
        expect(workNeedsMentor(notes({ review: reviewed, verification: verification({ needs_mentor: false }) }))).toBe(false);
    });
});
