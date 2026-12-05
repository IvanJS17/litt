import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "../../__tests__/helpers/memoryDb";
import { getPromotion, snoozeLevelSuggestion } from "./trainingSupervision.promotion";

// N3: the mentor's view of a pupil's level per practice area and LiTT's
// suggestion to move from 1 to 2 (P11). Read through the eyes of the current
// mentor: attempts in matters they cannot open are only counted.
const matters = vi.hoisted(() => ({ open: new Set<string>() }));
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    checkProjectAccess: vi.fn(async (projectId: string, userId: string) => ({ ok: matters.open.has(`${projectId}:${userId}`) })),
    loadOpenableProjects: vi.fn(async (_db: unknown, userId: string, _email: unknown, projectIds: string[]) =>
        new Map(projectIds.filter((projectId) => matters.open.has(`${projectId}:${userId}`)).map((projectId) => [projectId, { orgId: null }])),
    ),
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(10);
const PUPIL = id(1);
const MENTOR = id(2);
const STRANGER = id(3);
const OPEN_MATTER = id(30);
const CLOSED_MATTER = id(31);
const OPEN_CHAT = id(50);
const CLOSED_CHAT = id(51);

const stage = (over: Row = {}): Row => ({
    id: id(90), org_id: ORG, trainee_user_id: PUPIL, practice: "corporativo", stage: "pasante", level: 1,
    updated_at: "2026-11-01T00:00:00Z", level_updated_at: null, level_suggestion_snoozed_at: null, ...over,
});
const note = (n: number, over: Row = {}): Row => ({
    id: id(1000 + n), org_id: ORG, trainee_user_id: PUPIL, chat_id: OPEN_CHAT, word_chat_id: null, tabular_chat_id: null,
    created_at: new Date(Date.UTC(2026, 10, 2 + n)).toISOString(), contrast_status: "ready", confidence: 3,
    verdict: "coincide", verdict_source: "contrast", foundation: "solid", topics: ["tema"], answer_unverified: false,
    mode: null, step: null, ...over,
});
const attempts = (count: number, over: Row = {}) => Array.from({ length: count }, (_, n) => note(n, over));

function world(rows: { stages?: Row[]; notes?: Row[] }) {
    return memoryDb(
        {
            training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR }],
            user_profiles: [{ user_id: MENTOR, email: "mentor@example.test" }],
            training_stages: rows.stages ?? [stage()],
            training_turn_notes: rows.notes ?? [],
            training_defenses: [],
            training_work_reviews: [],
            training_version_approvals: [],
            training_review_audits: [],
            training_readings: [],
            training_gym_attempts: [],
            projects: [{ id: OPEN_MATTER, practice: "corporativo" }, { id: CLOSED_MATTER, practice: "corporativo" }],
            chats: [
                { id: OPEN_CHAT, project_id: OPEN_MATTER, title: "abierto" },
                { id: CLOSED_CHAT, project_id: CLOSED_MATTER, title: "cerrado" },
            ],
        },
        { training_can_read_learning: (args: Record<string, unknown>) => args.p_actor === MENTOR },
    );
}
const actor = (actorId = MENTOR) => ({ actorId, actorEmail: "mentor@example.test", orgId: ORG, traineeId: PUPIL });
const levelsOf = async (db: ReturnType<typeof world>["db"]) => {
    const out = await getPromotion(db, actor());
    if (!out.ok) throw new Error(`expected ok, got ${out.kind}`);
    return out.data.levels;
};

beforeEach(() => {
    matters.open = new Set([`${OPEN_MATTER}:${MENTOR}`, `${OPEN_MATTER}:${PUPIL}`]);
});

describe("GET …/promotion → levels", () => {
    it("lists the level of each pasante stage, with no suggestion for a new level 1", async () => {
        const levels = await levelsOf(world({ stages: [stage(), stage({ id: id(91), practice: "laboral", level: 2 })] }).db);
        expect(levels).toEqual([
            { practice: "corporativo", level: 1, attempts: 0, suggestion: null, snoozed: false },
            { practice: "laboral", level: 2, attempts: 0, suggestion: null, snoozed: false },
        ]);
    });

    it("suggests level 2 with 8 solid coincidences in the last 10 and not with 7", async () => {
        const eight = attempts(10).map((row, n) => (n >= 8 ? { ...row, foundation: "weak" } : row));
        const seven = attempts(10).map((row, n) => (n >= 7 ? { ...row, verdict: "parcial" } : row));
        expect((await levelsOf(world({ notes: eight }).db))[0]!.suggestion).toMatchObject({ to: 2, solid_coincided: 8, attempts: 10 });
        expect((await levelsOf(world({ notes: seven }).db))[0]!.suggestion).toBeNull();
    });

    it("an attempt with an unverified citation does not count, a hint round and a mode round do not either", async () => {
        const notes = [...attempts(9), note(9, { answer_unverified: true }), note(10, { mode: "hint" }), note(11, { mode: "counterpart" })];
        expect((await levelsOf(world({ notes }).db))[0]!.suggestion).toBeNull();
    });

    it("the mentor's verdict wins over the AI's: a mentor-corrected no_coincide does not count", async () => {
        const notes = attempts(10).map((row, n) => (n < 3 ? { ...row, verdict: "no_coincide", verdict_source: "mentor" } : row));
        expect((await levelsOf(world({ notes }).db))[0]!.suggestion).toBeNull();
        const rescued = attempts(10).map((row, n) => (n < 3 ? { ...row, verdict: "coincide", verdict_source: "mentor", foundation: "solid" } : row));
        expect((await levelsOf(world({ notes: rescued }).db))[0]!.suggestion).not.toBeNull();
    });

    it("attempts in matters the mentor cannot open are only counted in without_access, never weighed", async () => {
        const hidden = attempts(10, { chat_id: CLOSED_CHAT });
        const db = world({ notes: hidden }).db;
        expect((await levelsOf(db))[0]!.suggestion).toBeNull();
        const out = await getPromotion(db, actor());
        if (!out.ok) throw new Error("expected ok");
        expect(out.data.without_access.turns).toBe(10);
    });

    it("a level change does not move the stage date, and attempts before it do not count", async () => {
        const notes = attempts(10);
        const changed = stage({ level_updated_at: "2026-11-08T00:00:00Z" });
        expect((await levelsOf(world({ stages: [changed], notes }).db))[0]!.suggestion).toBeNull();
    });

    it("only the current mentor reads it: a stranger and the pupil get the uniform 404", async () => {
        const db = world({}).db;
        for (const who of [STRANGER, PUPIL]) {
            const out = await getPromotion(db, actor(who));
            expect(out).toMatchObject({ ok: false, kind: "not_found" });
        }
    });
});

describe("POST …/promotion/level-snooze: «Ahora no»", () => {
    const ready = () => world({ notes: attempts(10) });

    it("stores the snooze date, hides the suggestion and does not touch the stage date or the level", async () => {
        const w = ready();
        const out = await snoozeLevelSuggestion(w.db, { ...actor(), body: { practice: "corporativo" } });
        expect(out).toMatchObject({ ok: true });
        const row = w.tables.training_stages![0]!;
        expect(row.level_suggestion_snoozed_at).toEqual(expect.any(String));
        expect(row.updated_at).toBe("2026-11-01T00:00:00Z");
        expect(row.level).toBe(1);
        expect(row.level_updated_at).toBeNull();
        expect((await levelsOf(w.db))[0]).toMatchObject({ suggestion: null, snoozed: true });
        expect(w.tables.audit_events?.map((entry) => entry.action) ?? []).toContain("training.level_suggestion_snoozed");
    });

    it("comes back after 5 new attempts", async () => {
        const w = ready();
        await snoozeLevelSuggestion(w.db, { ...actor(), body: { practice: "corporativo" } });
        const after = Array.from({ length: 5 }, (_, n) => note(100 + n, { created_at: new Date(Date.now() + (n + 1) * 60_000).toISOString() }));
        w.tables.training_turn_notes!.push(...after);
        expect((await levelsOf(w.db))[0]).toMatchObject({ snoozed: false, suggestion: { to: 2 } });
    });

    it("refuses anybody but the current mentor with the uniform 404 and writes nothing", async () => {
        const w = ready();
        for (const who of [STRANGER, PUPIL]) {
            const out = await snoozeLevelSuggestion(w.db, { ...actor(who), body: { practice: "corporativo" } });
            expect(out).toMatchObject({ ok: false, kind: "not_found" });
        }
        expect(w.tables.training_stages![0]!.level_suggestion_snoozed_at).toBeNull();
    });

    it("404 for a stage that does not exist and 400 for a bad practice", async () => {
        const w = ready();
        expect(await snoozeLevelSuggestion(w.db, { ...actor(), body: { practice: "laboral" } })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await snoozeLevelSuggestion(w.db, { ...actor(), body: { practice: 7 } })).toMatchObject({ ok: false, kind: "validation" });
    });
});
