import { describe, expect, it } from "vitest";
import type { TrainingLevelEntry, TrainingPupilWork } from "@/app/lib/mikeApi";
import { auditNeedsMentor, inboxItems, type InboxPupil } from "./workQueue";
import type { TrainingPupilReviewAudits } from "@/app/lib/mikeApi";

// M1, «Por revisar»: works (not messages), each with its reason, the most
// recent first; a level suggestion is one more item, dated by its last
// evidence. Order is by date, never by performance, and never by pupil.
const work = (over: Partial<TrainingPupilWork> = {}): TrainingPupilWork => ({
    surface: "chat", chat_id: "c1", project_id: null, title: "Trabajo", notes: 2, last_note_at: "2026-12-01T10:00:00Z",
    review: null, has_new_work: false, verification: null, ...over,
});
const entry = (at: string, over: Partial<TrainingLevelEntry> = {}): TrainingLevelEntry => ({
    practice: "corporativo", level: 1, attempts: 10, snoozed: false,
    suggestion: { to: 2, attempts: 10, window: 10, solid_coincided: 8, evidence: [{ id: "t1", at: "2026-11-20T00:00:00Z" }, { id: "t2", at }] },
    ...over,
});
const pupil = (userId: string, works: TrainingPupilWork[], levels: TrainingLevelEntry[] = []): InboxPupil => ({ userId, works, levels });

describe("inboxItems", () => {
    it("lists only the works that wait for the mentor, newest first, across pupils", () => {
        const items = inboxItems([
            pupil("ana", [work({ chat_id: "a-old", last_note_at: "2026-11-01T00:00:00Z" }), work({ chat_id: "a-done", review: { reviewed_at: "2026-12-02T00:00:00Z" } as never })]),
            pupil("beto", [work({ chat_id: "b-new", last_note_at: "2026-12-03T00:00:00Z" })]),
        ]);
        expect(items.map((item) => item.kind === "work" && item.work.chat_id)).toEqual(["b-new", "a-old"]);
    });

    it("puts a level suggestion in the same line of dates, by its last evidence", () => {
        const items = inboxItems([
            pupil("ana", [work({ chat_id: "a1", last_note_at: "2026-12-01T00:00:00Z" })], [entry("2026-12-02T00:00:00Z")]),
            pupil("beto", [work({ chat_id: "b1", last_note_at: "2026-11-25T00:00:00Z" })]),
        ]);
        expect(items.map((item) => (item.kind === "work" ? item.work.chat_id : item.kind))).toEqual(["level", "a1", "b1"]);
    });

    it("does not order by how well a pupil does: more solid coincidences never moves an item up", () => {
        const solid = (at: string, solidCoincided: number) =>
            entry(at, { suggestion: { to: 2, attempts: 10, window: 10, solid_coincided: solidCoincided, evidence: [{ id: at, at }] } });
        const strong = solid("2026-11-30T00:00:00Z", 9);
        const stronger = solid("2026-12-02T00:00:00Z", 10);
        const weaker = solid("2026-12-01T00:00:00Z", 8);
        const items = inboxItems([pupil("ana", [], [weaker]), pupil("beto", [], [stronger]), pupil("cleo", [], [strong])]);
        expect(items.map((item) => item.pupilId)).toEqual(["beto", "ana", "cleo"]);
    });

    it("skips an entry without suggestion and a snoozed one", () => {
        expect(inboxItems([pupil("ana", [], [entry("2026-12-02T00:00:00Z", { suggestion: null }), entry("2026-12-02T00:00:00Z", { snoozed: true, suggestion: null })])])).toEqual([]);
    });

    it("breaks a tie by pupil id, a stable and neutral order", () => {
        const a = work({ chat_id: "x", last_note_at: "2026-12-01T00:00:00Z" });
        const items = inboxItems([pupil("zoe", [a]), pupil("ana", [a])]);
        expect(items.map((item) => item.pupilId)).toEqual(["ana", "zoe"]);
    });

});

type ReviewAudit = TrainingPupilReviewAudits["audits"][number];
const audit = (over: Partial<ReviewAudit> = {}): ReviewAudit => ({
    id: "au1", tabular_review_id: "r1", status: "complete", columns: [], lint: [], cells: [], withheld: 0,
    created_at: "2026-12-01T09:00:00Z", completed_at: "2026-12-04T10:00:00Z", tally: [], evaluation: null,
    review_title: "Contratos", ...over,
});

describe("a finished cell audit waits for the mentor (a pasante's or a junior's)", () => {
    it("only a complete audit with no evaluation yet", () => {
        expect(auditNeedsMentor(audit())).toBe(true);
        expect(auditNeedsMentor(audit({ status: "open", completed_at: null }))).toBe(false);
        expect(auditNeedsMentor(audit({ status: "stale" }))).toBe(false);
        expect(auditNeedsMentor(audit({ evaluation: { outcome: "adequate", note: null, evaluated_at: "2026-12-05T00:00:00Z" } }))).toBe(false);
    });

    it("sits in the same line of dates, by when it was finished", () => {
        const items = inboxItems([
            { ...pupil("ana", [work({ chat_id: "a1", last_note_at: "2026-12-03T00:00:00Z" })]), audits: [audit({ completed_at: "2026-12-04T10:00:00Z" })] },
            { ...pupil("beto", [work({ chat_id: "b1", last_note_at: "2026-12-05T00:00:00Z" })]), audits: [audit({ id: "au2", status: "open", completed_at: null })] },
        ]);
        expect(items.map((item) => (item.kind === "audit" ? `audit:${item.audit.id}` : item.kind === "work" ? item.work.chat_id : "level"))).toEqual([
            "b1",
            "audit:au1",
            "a1",
        ]);
    });
});
