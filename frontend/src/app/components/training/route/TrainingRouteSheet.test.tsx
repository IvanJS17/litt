import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TrainingMyProgress } from "@mike/contracts";
import { TrainingRouteSheet } from "./TrainingRouteSheet";

// N4, «Tu ruta»: what is expected now, why, how far to junior, who decides, the
// next step. Counts of the pupil's own evidence; nothing of the mentor's.
const stage = (over: Partial<TrainingMyProgress["stages"][number]> = {}): TrainingMyProgress["stages"][number] => ({
    practice: null, stage: "pasante", to: "junior", reviewed_works: 2, approved_defenses: 0,
    required: { reviewed_works: 3, approved_defenses: 2 },
    also_seen: { solid_last: { count: 8, of: 10 }, sure: { coincided: 3, marked: 4 }, findings_reviewed: 5, discards_marked_error: 1 },
    ...over,
});
const progress = (over: Partial<TrainingMyProgress> = {}): TrainingMyProgress => ({
    has_mentor: true, levels: [{ practice: "corporativo", level: 1 }, { practice: "laboral", level: 2 }], stages: [stage()], ...over,
});
const open = (props: Partial<Parameters<typeof TrainingRouteSheet>[0]> = {}) => {
    const onClose = vi.fn();
    render(<TrainingRouteSheet open onClose={onClose} level={1} progress={progress()} state="ready" onRetry={vi.fn()} {...props} />);
    return { onClose };
};

describe("TrainingRouteSheet", () => {
    it("says what is expected now at level 1, and why the rest of the work is sealed", () => {
        open();
        const dialog = screen.getByRole("dialog", { name: "Your path" });
        expect(within(dialog).getByText("On every judgment question, state your position in one or two lines before you see the answer.")).toBeInTheDocument();
        expect(within(dialog).getByText("Review tasks need no position: confirm or dismiss each of LiTT's findings.")).toBeInTheDocument();
        expect(within(dialog).getByText("Anything you draft stays sealed until your mentor approves it.")).toBeInTheDocument();
    });

    it("links assigned gym practice as «Assigned practice», and shows no link when there is none", () => {
        open({ gymHref: "/settings/training#my-gym-org-1" });
        expect(screen.getByRole("link", { name: "Assigned practice" })).toHaveAttribute("href", "/settings/training#my-gym-org-1");
        cleanup();
        open();
        expect(screen.queryByRole("link", { name: "Assigned practice" })).not.toBeInTheDocument();
    });

    it("at level 2 the expectation is the first question of each chat", () => {
        open({ level: 2 });
        expect(screen.getByText("State your position on the first judgment question of each chat. After that, only if you want to.")).toBeInTheDocument();
        expect(screen.queryByText(/state your position in one or two lines/)).not.toBeInTheDocument();
    });

    it("lists the level of each practice area and what changes at each level", () => {
        open();
        expect(screen.getByText("Your level by practice area")).toBeInTheDocument();
        expect(screen.getByText(/corporativo/)).toBeInTheDocument();
        expect(screen.getByText("Level 1", { selector: "span" })).toBeInTheDocument();
        expect(screen.getByText("Level 2", { selector: "span" })).toBeInTheDocument();
        const table = screen.getByRole("table", { name: "What changes at each level" });
        expect(within(table).getByText("On the first one in each chat")).toBeInTheDocument();
    });

    it("shows the required counts toward junior, as counts and not as a percentage or a rank", () => {
        open();
        expect(screen.getByText("Your progress toward junior")).toBeInTheDocument();
        expect(screen.getByText("2 of 3")).toBeInTheDocument();
        expect(screen.getByText("0 of 2")).toBeInTheDocument();
        expect(screen.getByRole("progressbar", { name: "Work your mentor reviewed" })).toHaveAttribute("aria-valuenow", "2");
        expect(screen.getByRole("progressbar", { name: "Oral defenses passed" })).toHaveAttribute("aria-valuemax", "2");
        expect(document.body.textContent).not.toMatch(/%/);
    });

    it("shows what the mentor also sees, with no minimum", () => {
        open();
        expect(screen.getByText("Your mentor also sees this, with no minimum:")).toBeInTheDocument();
        expect(screen.getByText("8 of the last 10")).toBeInTheDocument();
        expect(screen.getByText("3 of 4")).toBeInTheDocument();
        expect(screen.getByText("LiTT findings you reviewed")).toBeInTheDocument();
        expect(screen.getByText("Dismissals your mentor marked as errors")).toBeInTheDocument();
    });

    it("says who decides, also when the level changes, and that only the pupil and the mentor see this", () => {
        open();
        expect(screen.getByText("Your mentor decides. Also when you change level.")).toBeInTheDocument();
        expect(screen.getByText("Only you and your mentor see this. The firm doesn't.")).toBeInTheDocument();
    });

    it("never offers a decision or a suggestion: no buttons but «Close»", () => {
        open();
        const dialog = screen.getByRole("dialog", { name: "Your path" });
        expect(within(dialog).getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(expect.arrayContaining(["Close"]));
        expect(dialog.textContent).not.toMatch(/blocked|suggest|propos|could move|promote/i);
    });

    it("the next step is the first thing still missing, in plain words", () => {
        open();
        expect(screen.getByText("Next")).toBeInTheDocument();
        expect(screen.getByText("Each piece of work your mentor reviews counts: 1 more to go.")).toBeInTheDocument();
        open({ progress: progress({ stages: [stage({ reviewed_works: 3 })] }) });
        expect(screen.getByText("An oral defense your mentor passes counts: 2 more to go.")).toBeInTheDocument();
        open({ progress: progress({ stages: [stage({ reviewed_works: 3, approved_defenses: 2 })] }) });
        expect(screen.getByText("You have what is asked. Your mentor decides when you move to junior.")).toBeInTheDocument();
    });

    it("without a mentor it says so and counts only what is the pupil's own", () => {
        open({ progress: progress({ has_mentor: false, stages: [stage({ reviewed_works: 0 })] }) });
        expect(screen.getByText("You have no mentor assigned yet. Once you do, your progress toward junior shows here.")).toBeInTheDocument();
        expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    });

    it("with several practice areas, each stage keeps its own counts under its own name", () => {
        open({ progress: progress({ stages: [stage(), stage({ practice: "corporativo", reviewed_works: 1 })] }) });
        expect(screen.getAllByRole("progressbar", { name: "Work your mentor reviewed" })).toHaveLength(2);
        expect(screen.getAllByText("All practice areas").length).toBeGreaterThan(0);
    });

    it("loads, fails with a retry, and closes", () => {
        const onRetry = vi.fn();
        const { onClose } = open({ state: "failed", progress: null, onRetry });
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        expect(onRetry).toHaveBeenCalled();
        fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
        expect(onClose).toHaveBeenCalled();
    });
});
