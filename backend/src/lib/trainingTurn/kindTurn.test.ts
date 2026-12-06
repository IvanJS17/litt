import { describe, expect, it } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../training";
import { TRAINING_CONFIDENCE_REQUIRED_CODE } from "./confidence";
import { owesAttempt } from "./attempt";
import {
    beginTrainingTurn,
    recordTrainingNote,
    TRAINING_MODE_NOT_ALLOWED_CODE,
    TRAINING_VERIFICATION_NOT_ALLOWED_CODE,
    type TrainingSurface,
} from "./index";

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const USER = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const MESSAGE = "00000000-0000-4000-8000-0000000000e1";
const GOOD = "a".repeat(TRAINING_ATTEMPT_MIN_CHARS + 20);
const REVIEW_TEXT = "Revisa las faltas de ortografía en estos documentos";

function world(opts: { stage?: string | null; allowed?: boolean; pass?: boolean } = {}) {
    const stage = opts.stage === undefined ? "pasante" : opts.stage;
    const now = Date.now();
    return memoryDb({
        training_stages: stage ? [{ org_id: ORG, trainee_user_id: USER, practice: null, stage }] : [],
        training_pupils: stage ? [{ org_id: ORG, trainee_user_id: USER, verification_allowed: opts.allowed ?? true }] : [],
        organizations: [{ id: ORG, kind: "team", deleted_at: null }],
        projects: [{ id: PROJECT, practice: null }],
        matters: [],
        training_urgency_passes: opts.pass
            ? [
                  {
                      org_id: ORG,
                      trainee_user_id: USER,
                      project_id: PROJECT,
                      starts_at: new Date(now - 60_000).toISOString(),
                      expires_at: new Date(now + 3_600_000).toISOString(),
                      revoked_at: null,
                  },
              ]
            : [],
        training_turn_notes: [],
        training_turn_kinds: [],
    });
}

async function begin(
    db: ReturnType<typeof world>["db"],
    body: Record<string, unknown>,
    over: { surface?: TrainingSurface; text?: string; files?: number } = {},
) {
    return beginTrainingTurn(db, {
        surface: over.surface ?? "chat",
        userId: USER,
        scope: { orgId: ORG, projectId: PROJECT },
        body,
        message: { text: over.text ?? "", fileCount: over.files ?? 0 },
    });
}

describe("owesAttempt", () => {
    const base = { stage: "pasante", passActive: false, kind: "criterion", level: 1, chatHasCriterionAttempt: false } as const;
    it("is owed by a pasante's criterion turn at level 1", () => {
        expect(owesAttempt(base)).toBe(true);
        expect(owesAttempt({ ...base, chatHasCriterionAttempt: true })).toBe(true);
    });
    it("is not owed by a verification turn, a pass, or anybody but a pasante", () => {
        expect(owesAttempt({ ...base, kind: "verification" })).toBe(false);
        expect(owesAttempt({ ...base, passActive: true })).toBe(false);
        expect(owesAttempt({ ...base, stage: "junior" })).toBe(false);
        expect(owesAttempt({ ...base, stage: null })).toBe(false);
    });
    it("at level 2 is owed only before the chat has a criterion attempt", () => {
        expect(owesAttempt({ ...base, level: 2 })).toBe(true);
        expect(owesAttempt({ ...base, level: 2, chatHasCriterionAttempt: true })).toBe(false);
    });
});

describe("message kind of a pasante's turn", () => {
    it("without message_kind the turn is a criterion turn, as before", async () => {
        const { db } = world();
        const none = await begin(db, {}, { text: REVIEW_TEXT, files: 4 });
        expect(none).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const noMark = await begin(db, { attempt: GOOD }, { text: REVIEW_TEXT, files: 4 });
        expect(noMark).toMatchObject({ ok: false, code: TRAINING_CONFIDENCE_REQUIRED_CODE });
        const ok = await begin(db, { attempt: GOOD, confidence: 2 }, { text: REVIEW_TEXT, files: 4 });
        expect(ok.ok && ok.plan).toMatchObject({ kind: "criterion", attempt: GOOD, confidence: 2, attemptOwed: true });
    });

    it("a verification turn owes no approach and no mark, and ignores any it carries", async () => {
        const { db } = world();
        const bare = await begin(db, { message_kind: "verification" }, { text: REVIEW_TEXT, files: 4 });
        expect(bare.ok && bare.plan).toMatchObject({ kind: "verification", attempt: null, confidence: null, attemptOwed: false, stage: "pasante" });
        const carried = await begin(db, { message_kind: "verification", attempt: GOOD, confidence: 3 }, { text: REVIEW_TEXT, files: 4 });
        expect(carried.ok && carried.plan).toMatchObject({ kind: "verification", attempt: null, confidence: null });
    });

    it("the pasante may always choose criterion, even where the server proposes verification", async () => {
        const { db } = world();
        const turn = await begin(db, { message_kind: "criterion", attempt: GOOD, confidence: 3 }, { text: REVIEW_TEXT, files: 4 });
        expect(turn.ok && turn.plan).toMatchObject({
            kind: "criterion",
            attempt: GOOD,
            kindProposal: { kind: "verification", by: "rules" },
        });
    });

    it("refuses verification when the mentor removed the option, with its own code", async () => {
        const { db } = world({ allowed: false });
        const turn = await begin(db, { message_kind: "verification" }, { text: REVIEW_TEXT, files: 4 });
        expect(turn).toMatchObject({ ok: false, status: 400, code: TRAINING_VERIFICATION_NOT_ALLOWED_CODE });
        // The server stops proposing it too; criterion still works.
        const criterion = await begin(db, { message_kind: "criterion", attempt: GOOD, confidence: 3 }, { text: REVIEW_TEXT, files: 4 });
        expect(criterion.ok && criterion.plan).toMatchObject({ kind: "criterion", kindProposal: { kind: "criterion", by: "rules" } });
    });

    it("an unknown message_kind is no choice at all", async () => {
        const { db } = world();
        const turn = await begin(db, { message_kind: "review", attempt: GOOD, confidence: 3 }, { text: REVIEW_TEXT, files: 4 });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion" });
    });

    it("refuses every mode in a verification turn", async () => {
        const { db } = world();
        for (const mode of ["hint", "counterpart", "counterpart_close"]) {
            const turn = await begin(db, { message_kind: "verification", training_mode: mode }, { text: REVIEW_TEXT, files: 4 });
            expect(turn).toMatchObject({ ok: false, status: 400, code: TRAINING_MODE_NOT_ALLOWED_CODE });
        }
    });

    it("an urgency pass keeps lifting the requirement, with either kind", async () => {
        const { db } = world({ pass: true });
        const criterion = await begin(db, {}, { text: "¿Procede la rescisión?" });
        expect(criterion.ok && criterion.plan).toMatchObject({ kind: "criterion", attempt: null, passActive: true, attemptOwed: false });
        const verification = await begin(db, { message_kind: "verification" }, { text: REVIEW_TEXT, files: 4 });
        expect(verification.ok && verification.plan).toMatchObject({ kind: "verification", attempt: null, passActive: true });
    });

    it("a junior is not changed: verification is a pasante's kind", async () => {
        const { db } = world({ stage: "junior" });
        const turn = await begin(db, { message_kind: "verification" }, { text: REVIEW_TEXT, files: 4 });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion", stage: "junior", attempt: null });
    });

    it("works the same on every surface but the tabular review's chat (kindTabular.test.ts), Word included", async () => {
        for (const surface of ["chat", "project_chat", "word"] as const) {
            const { db } = world();
            const turn = await begin(db, { message_kind: "verification" }, { surface, text: REVIEW_TEXT, files: 4 });
            expect(turn.ok && turn.plan, surface).toMatchObject({ kind: "verification", attempt: null });
        }
    });

    it("records what the rules proposed, with list words and counts only", async () => {
        const { db } = world();
        const turn = await begin(db, { message_kind: "verification" }, { text: "Revisa la ortografía de Juan Pérez SA", files: 3 });
        expect(turn.ok && turn.plan.kindProposal).toEqual({
            kind: "verification",
            by: "rules",
            scopeId: null,
            signals: { files: 3, verbs: ["revisa"], objects: ["ortografia"], judgment: [] },
        });
    });
});

describe("recordTrainingNote and the kind of the turn", () => {
    async function turn(db: ReturnType<typeof world>["db"], body: Record<string, unknown>, over?: { text?: string; files?: number }) {
        const begun = await begin(db, body, over ?? { text: REVIEW_TEXT, files: 4 });
        if (!begun.ok) throw new Error(begun.code);
        return begun.plan;
    }

    it("a verification turn leaves a kind row and no note", async () => {
        const { db, tables } = world();
        const plan = await turn(db, { message_kind: "verification" });
        const recorded = await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        expect(recorded).toEqual({ ok: true, note: null });
        expect(tables.training_turn_notes).toHaveLength(0);
        expect(tables.training_turn_kinds).toEqual([
            expect.objectContaining({
                message_id: MESSAGE,
                org_id: ORG,
                trainee_user_id: USER,
                chat_id: CHAT,
                kind: "verification",
                proposed_kind: "verification",
                proposed_via: "rules",
                scope_id: null,
                level: 1,
                attempt_owed: false,
                attempt_given: false,
                findings_status: "pending",
                signals: { files: 4, verbs: ["revisa"], objects: ["ortografia", "faltas"], judgment: [] },
            }),
        ]);
    });

    it("a criterion turn leaves its note and a kind row that says the attempt was owed and given", async () => {
        const { db, tables } = world();
        const plan = await turn(db, { attempt: GOOD, confidence: 2 }, { text: "¿Procede la rescisión?" });
        const recorded = await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        expect(recorded.ok && recorded.note).toBeTruthy();
        expect(tables.training_turn_notes).toHaveLength(1);
        expect(tables.training_turn_kinds).toEqual([
            expect.objectContaining({ kind: "criterion", proposed_kind: "criterion", attempt_owed: true, attempt_given: true }),
        ]);
    });

    it("a Word chat and a tabular chat use their own column", async () => {
        for (const [surface, column] of [["word", "word_chat_id"], ["tabular", "tabular_chat_id"]] as const) {
            const { db, tables } = world();
            const begun = await begin(db, { message_kind: surface === "tabular" ? "consultation" : "verification" }, { surface, text: REVIEW_TEXT, files: 4 });
            if (!begun.ok) throw new Error("refused");
            await recordTrainingNote(db, { plan: begun.plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
            expect(tables.training_turn_kinds[0]).toMatchObject({ [column]: CHAT });
            expect(tables.training_turn_kinds[0]!.chat_id ?? null).toBeNull();
        }
    });

    it("a pasante with a pass still leaves a row, owing nothing", async () => {
        const { db, tables } = world({ pass: true });
        const plan = await turn(db, {}, { text: "¿Procede la rescisión?" });
        await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        expect(tables.training_turn_kinds).toEqual([expect.objectContaining({ kind: "criterion", attempt_owed: false, attempt_given: false })]);
    });

    it("a junior or a turn with nothing saved leaves nothing", async () => {
        const { db, tables } = world({ stage: "junior" });
        const plan = await turn(db, {});
        await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        expect(tables.training_turn_kinds).toHaveLength(0);
        const other = world();
        const pasante = await turn(other.db, { message_kind: "verification" });
        expect(await recordTrainingNote(other.db, { plan: pasante, userId: USER, chatId: CHAT, messageId: null })).toEqual({ ok: true, note: null });
        expect(other.tables.training_turn_kinds).toHaveLength(0);
    });

    it("a kind row that cannot be written fails the turn instead of hiding it", async () => {
        const { db, failNext } = world();
        const plan = await turn(db, { message_kind: "verification" });
        failNext("training_turn_kinds", "insert", { message: "down" });
        const recorded = await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        expect(recorded.ok).toBe(false);
    });
});
