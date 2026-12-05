import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "../../__tests__/helpers/memoryDb";
import { getMySupervision } from "./trainingSupervision.service";

// N4: what the pupil reads of their own progress toward junior and of their
// level. Counts of their OWN evidence, through the eyes of their current
// mentor (what the mentor cannot open does not count), with no blocked_by and
// no suggestion: those are the mentor's.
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
const VERIF_CHAT = id(52);

const stage = (over: Row = {}): Row => ({
    id: id(90), org_id: ORG, trainee_user_id: PUPIL, practice: "corporativo", stage: "pasante", level: 1,
    updated_at: "2026-11-01T00:00:00Z", level_updated_at: null, level_suggestion_snoozed_at: null, ...over,
});
const review = (n: number, chat: string): Row => ({
    id: id(n), org_id: ORG, trainee_user_id: PUPIL, chat_id: chat, word_chat_id: null, tabular_chat_id: null,
    status: "ready", covered_through: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T10:00:00Z", reviewed_at: "2026-11-12T10:00:00Z",
    proposed: [], ai_corrected: null, doubts: null, unverified: null, signals: {},
});
const defense = (n: number, outcome: "approved" | "not_approved"): Row => ({
    id: id(n), org_id: ORG, trainee_user_id: PUPIL, practice: "corporativo", work_review_id: null, questions: [], questions_status: "ready",
    outcome, outcome_reason: null, outcome_note: null, held_at: `2026-11-1${n % 10}T10:00:00Z`, created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T10:00:00Z",
});
const note = (n: number, over: Row = {}): Row => ({
    id: id(1000 + n), org_id: ORG, trainee_user_id: PUPIL, chat_id: OPEN_CHAT, word_chat_id: null, tabular_chat_id: null,
    created_at: new Date(Date.UTC(2026, 10, 2 + n)).toISOString(), contrast_status: "ready", confidence: 2,
    verdict: "coincide", verdict_source: "contrast", foundation: "solid", topics: ["tema"], answer_unverified: false, mode: null, step: null, ...over,
});

function world(extra: Record<string, Row[]> = {}, mentor: string | null = MENTOR) {
    return memoryDb(
        {
            training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: mentor }],
            user_profiles: [{ user_id: MENTOR, email: "mentor@example.test" }],
            training_stages: [stage()],
            training_work_reviews: [], training_defenses: [], training_urgency_passes: [], training_turn_notes: [],
            training_turn_kinds: [], training_verification_findings: [], training_version_approvals: [],
            training_review_audits: [], training_readings: [], training_gym_attempts: [],
            projects: [{ id: OPEN_MATTER, practice: "corporativo" }, { id: CLOSED_MATTER, practice: "corporativo" }],
            chats: [
                { id: OPEN_CHAT, project_id: OPEN_MATTER, title: "abierto" },
                { id: CLOSED_CHAT, project_id: CLOSED_MATTER, title: "cerrado" },
                { id: VERIF_CHAT, project_id: OPEN_MATTER, title: "revisión" },
            ],
            ...extra,
        },
        { training_can_read_learning: (args: Record<string, unknown>) => args.p_actor === PUPIL || args.p_actor === MENTOR },
    );
}
const read = async (w: ReturnType<typeof world>, userId = PUPIL) => {
    const out = await getMySupervision(w.db, { userId, userEmail: "pupil@example.test", orgId: ORG } as never);
    if (!out.ok) throw new Error(`expected ok, got ${out.kind}`);
    return out.data;
};

beforeEach(() => {
    matters.open = new Set([`${OPEN_MATTER}:${PUPIL}`, `${OPEN_MATTER}:${MENTOR}`, `${CLOSED_MATTER}:${MENTOR}`]);
});

describe("GET /training/me/supervision → progress", () => {
    it("counts the required evidence toward junior, and what the mentor sees without a minimum", async () => {
        const kinds: Row[] = [{ id: id(200), org_id: ORG, trainee_user_id: PUPIL, chat_id: VERIF_CHAT, word_chat_id: null, tabular_chat_id: null, kind: "verification", proposed_kind: "verification", created_at: "2026-11-20T10:00:00Z", mentor_reviewed_at: null }];
        const findings: Row[] = [
            { id: id(300), turn_kind_id: id(200), decision: "correct", decided_at: "2026-11-20T10:01:00Z", mentor_verdict: null },
            { id: id(301), turn_kind_id: id(200), decision: "not_error", decided_at: "2026-11-20T10:05:00Z", mentor_verdict: "disagree" },
            { id: id(302), turn_kind_id: id(200), decision: null, decided_at: null, mentor_verdict: null },
        ];
        const notes = Array.from({ length: 12 }, (_, n) => note(n, n < 3 ? { foundation: "weak" } : n === 11 ? { verdict: "parcial" } : {}));
        // the last 10 are notes 2..11: one weak (2), one partial (11): 8 solid coincidences
        const w = world({
            training_work_reviews: [review(40, OPEN_CHAT), review(41, VERIF_CHAT)],
            training_defenses: [defense(60, "approved")],
            training_turn_notes: notes, training_turn_kinds: kinds, training_verification_findings: findings,
        });
        const data = await read(w);
        expect(data.progress.has_mentor).toBe(true);
        expect(data.progress.stages).toEqual([
            expect.objectContaining({
                practice: "corporativo", stage: "pasante", to: "junior",
                reviewed_works: 2, approved_defenses: 1, required: { reviewed_works: 3, approved_defenses: 2 },
                also_seen: {
                    solid_last: { count: 8, of: 10 },
                    sure: { coincided: 0, marked: 0 },
                    findings_reviewed: 2,
                    discards_marked_error: 1,
                },
            }),
        ]);
    });

    it("the level per practice area is there; it is the pupil's own and carries no suggestion", async () => {
        const w = world({ training_stages: [stage(), stage({ id: id(91), practice: "laboral", level: 2 })] });
        const data = await read(w);
        expect(data.progress.levels).toEqual([
            { practice: "corporativo", level: 1 },
            { practice: "laboral", level: 2 },
        ]);
    });

    it("has no blocked_by, no suggestion and no proposal anywhere in what the pupil reads", async () => {
        const notes = Array.from({ length: 12 }, (_, n) => note(n));
        const w = world({ training_turn_notes: notes, training_defenses: [defense(60, "approved"), defense(61, "approved")], training_work_reviews: [review(40, OPEN_CHAT), review(41, OPEN_CHAT), review(42, OPEN_CHAT)] });
        const text = JSON.stringify((await read(w)).progress);
        for (const forbidden of ["blocked_by", "suggestion", "proposed", "snoozed", "overconfident", "levels_suggestion"]) expect(text).not.toContain(forbidden);
    });

    it("works in matters the mentor cannot open do not count; the mentor's reach is the test", async () => {
        matters.open = new Set([`${OPEN_MATTER}:${PUPIL}`, `${OPEN_MATTER}:${MENTOR}`, `${CLOSED_MATTER}:${PUPIL}`]);
        const w = world({ training_work_reviews: [review(40, CLOSED_CHAT), review(41, OPEN_CHAT)], training_turn_notes: Array.from({ length: 10 }, (_, n) => note(n, { chat_id: CLOSED_CHAT })) });
        const [row] = (await read(w)).progress.stages;
        expect(row!.reviewed_works).toBe(1);
        expect(row!.also_seen.solid_last).toEqual({ count: 0, of: 0 });
    });

    it("without a mentor nothing of the mentor's is counted; the pupil's own attempts still are", async () => {
        const w = world(
            { training_work_reviews: [review(40, OPEN_CHAT)], training_defenses: [defense(60, "approved")], training_turn_notes: Array.from({ length: 4 }, (_, n) => note(n)) },
            null,
        );
        const progress = (await read(w)).progress;
        expect(progress.has_mentor).toBe(false);
        expect(progress.stages[0]).toMatchObject({ reviewed_works: 0, approved_defenses: 0, also_seen: { solid_last: { count: 4, of: 4 }, findings_reviewed: 0, discards_marked_error: 0 } });
    });

    it("a junior or no stage has no progress toward junior", async () => {
        expect((await read(world({ training_stages: [stage({ stage: "junior" })] }))).progress.stages).toEqual([]);
        expect((await read(world({ training_stages: [] }))).progress).toEqual({ has_mentor: true, levels: [], stages: [] });
    });

    it("the general stage counts attempts of any practice area, a practice stage only its own", async () => {
        const general = world({ training_stages: [stage({ practice: null })], training_turn_notes: Array.from({ length: 3 }, (_, n) => note(n)) });
        expect((await read(general)).progress.stages[0]!.also_seen.solid_last).toEqual({ count: 3, of: 3 });
    });

    it("a stranger gets the uniform 404 and the pupil's existing fields are unchanged", async () => {
        const w = world();
        const out = await getMySupervision(w.db, { userId: STRANGER, userEmail: null, orgId: ORG } as never);
        expect(out).toMatchObject({ ok: false, kind: "not_found" });
        const data = await read(w);
        expect(Object.keys(data).sort()).toEqual(["defenses", "org_id", "progress", "urgency_passes", "work_reviews"]);
    });
});
