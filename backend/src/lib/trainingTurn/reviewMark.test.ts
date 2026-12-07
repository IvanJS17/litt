// D3-C (docs/training.md, "Review marks"): a matter, or a type of request, marked
// «revisión» makes a pasante's turn there a review task by default, on every
// surface that goes through beginTrainingTurn (assistant, matter chat, tabular
// chat; the MCP chat tools call the same routes, Word has no matter).
import { describe, expect, it } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../training";
import { beginTrainingTurn, TRAINING_VERIFICATION_NOT_ALLOWED_CODE, type TrainingSurface } from "./index";

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const OTHER_PROJECT = "00000000-0000-4000-8000-000000000021";
const MATTER = "00000000-0000-4000-8000-000000000030";
const USER = "00000000-0000-4000-8000-000000000001";
const MARK = "00000000-0000-4000-8000-0000000000a1";
const TYPE_MARKED = "00000000-0000-4000-8000-0000000000b1";
const TYPE_PLAIN = "00000000-0000-4000-8000-0000000000b2";
const GOOD = "a".repeat(TRAINING_ATTEMPT_MIN_CHARS + 20);
// A judgment question: criterion in every chat when nothing is marked.
const JUDGMENT = "¿Conviene demandar o mejor negociar? Dime el riesgo.";

type Mark = { id: string; org_id: string; scope: string; project_id: string | null; request_type_id: string | null; removed_at: string | null };
const projectMark = (over: Partial<Mark> = {}): Mark => ({ id: MARK, org_id: ORG, scope: "project", project_id: PROJECT, request_type_id: null, removed_at: null, ...over });
const typeMark = (typeId: string, id = MARK): Mark => ({ id, org_id: ORG, scope: "request_type", project_id: null, request_type_id: typeId, removed_at: null });
const request = (typeId: string, over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), matter_id: MATTER, type_id: typeId, assignee_user_id: USER, closed_on: null, ...over });

function world(opts: { marks?: Mark[]; requests?: Record<string, unknown>[]; allowed?: boolean; stage?: string } = {}) {
    return memoryDb({
        training_stages: [{ org_id: ORG, trainee_user_id: USER, practice: null, stage: opts.stage ?? "pasante" }],
        training_pupils: [{ org_id: ORG, trainee_user_id: USER, verification_allowed: opts.allowed ?? true }],
        organizations: [{ id: ORG, kind: "team", deleted_at: null }],
        projects: [{ id: PROJECT, practice: null }, { id: OTHER_PROJECT, practice: null }],
        matters: [{ id: MATTER, project_id: PROJECT }],
        training_urgency_passes: [],
        training_turn_notes: [],
        training_turn_kinds: [],
        training_review_marks: opts.marks ?? [],
        matter_requests: opts.requests ?? [],
    }).db;
}

function begin(db: ReturnType<typeof world>, body: Record<string, unknown>, over: { surface?: TrainingSurface; text?: string; projectId?: string | null } = {}) {
    return beginTrainingTurn(db, {
        surface: over.surface ?? "project_chat",
        userId: USER,
        scope: { orgId: ORG, projectId: over.projectId === undefined ? PROJECT : over.projectId },
        body,
        message: { text: over.text ?? JUDGMENT, fileCount: 0 },
    });
}

describe("a matter marked «revisión»", () => {
    it.each(["chat", "project_chat"] as const)("makes a pasante's turn in the %s a review task by default, with no position owed", async (surface) => {
        const db = world({ marks: [projectMark()] });
        const turn = await begin(db, {}, { surface });
        expect(turn.ok && turn.plan).toMatchObject({
            kind: "verification",
            attempt: null,
            attemptOwed: false,
            kindProposal: { kind: "verification", by: "scope", scopeId: MARK },
        });
    });

    it("makes a tabular chat's judgment question a consultation by default (the review's kind there)", async () => {
        const db = world({ marks: [projectMark()] });
        const turn = await begin(db, {}, { surface: "tabular" });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "consultation", attemptOwed: false, kindProposal: { kind: "consultation", by: "scope", scopeId: MARK } });
    });

    it("leaves the same message in an unmarked matter as it was", async () => {
        const db = world({ marks: [projectMark({ project_id: OTHER_PROJECT })] });
        for (const surface of ["chat", "project_chat", "tabular"] as const) {
            expect(await begin(db, {}, { surface })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        }
        const ok = await begin(db, { attempt: GOOD, confidence: 2 });
        expect(ok.ok && ok.plan).toMatchObject({ kind: "criterion", kindProposal: { by: "rules" } });
    });

    it("stops counting once the mark is removed", async () => {
        const db = world({ marks: [projectMark({ removed_at: "2026-12-07T10:00:00Z" })] });
        expect(await begin(db, {})).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("lets the pasante switch to a judgment question with one click, and then owes the position", async () => {
        const db = world({ marks: [projectMark()] });
        expect(await begin(db, { message_kind: "criterion" })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const turn = await begin(db, { message_kind: "criterion", attempt: GOOD, confidence: 3 });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion", attempt: GOOD, kindProposal: { kind: "verification", by: "scope" } });
    });

    it("is not applied to a pupil whose mentor removed the option, and that stays refused when they ask for it", async () => {
        const db = world({ marks: [projectMark()], allowed: false });
        expect(await begin(db, {})).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await begin(db, { message_kind: "verification" })).toMatchObject({ ok: false, status: 400, code: TRAINING_VERIFICATION_NOT_ALLOWED_CODE });
    });

    it("does not touch anybody who is not a pasante", async () => {
        const db = world({ marks: [projectMark()], stage: "junior" });
        const turn = await begin(db, {});
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion", stage: "junior" });
    });

    it("has no effect in Word, which has no matter", async () => {
        const db = world({ marks: [projectMark()] });
        expect(await begin(db, {}, { surface: "word", projectId: null })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("does not follow a matter-less turn of the same organization", async () => {
        const db = world({ marks: [projectMark()] });
        expect(await begin(db, {}, { surface: "chat", projectId: null })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });
});

describe("a request type marked «revisión»", () => {
    it("makes the turn a review task when every open request the pupil holds in the matter is of a marked type", async () => {
        const db = world({ marks: [typeMark(TYPE_MARKED)], requests: [request(TYPE_MARKED)] });
        const turn = await begin(db, {});
        expect(turn.ok && turn.plan).toMatchObject({ kind: "verification", kindProposal: { by: "scope", scopeId: MARK } });
    });

    it.each([
        ["a request of an unmarked type is open as well", [request(TYPE_MARKED), request(TYPE_PLAIN)]],
        ["the request is closed", [request(TYPE_MARKED, { closed_on: "2026-12-01" })]],
        ["the request is somebody else's", [request(TYPE_MARKED, { assignee_user_id: "00000000-0000-4000-8000-0000000000ff" })]],
        ["the pupil holds no request", []],
    ])("leaves the turn as it was when %s", async (_why, requests) => {
        const db = world({ marks: [typeMark(TYPE_MARKED)], requests });
        expect(await begin(db, {})).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("is applied in the matter chat and the tabular chat alike", async () => {
        const db = world({ marks: [typeMark(TYPE_MARKED)], requests: [request(TYPE_MARKED)] });
        const tabular = await begin(db, {}, { surface: "tabular" });
        expect(tabular.ok && tabular.plan).toMatchObject({ kind: "consultation" });
    });
});
