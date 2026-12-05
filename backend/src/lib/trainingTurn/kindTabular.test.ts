import { describe, expect, it } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../training";
import { owesAttempt } from "./attempt";
import {
    beginTrainingTurn,
    recordTrainingNote,
    TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
    TRAINING_MODE_NOT_ALLOWED_CODE,
    type TrainingSurface,
} from "./index";

// The tabular review's chat (docs/training.md, "Tabular review"): a question
// about the table is a consultation that owes no position and asks LiTT for no
// findings; a question that asks for judgment is a criterion turn.

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const USER = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const MESSAGE = "00000000-0000-4000-8000-0000000000e1";
const GOOD = "a".repeat(TRAINING_ATTEMPT_MIN_CHARS + 20);
const LOOKUP = "¿Qué plazo de entrega dice cada contrato?";
const JUDGMENT = "¿Es riesgoso el plazo de pago de estos contratos?";
const REVIEW_TEXT = "Revisa las faltas de ortografía en estos documentos";

function world(opts: { stage?: string | null; allowed?: boolean } = {}) {
    const stage = opts.stage === undefined ? "pasante" : opts.stage;
    return memoryDb({
        training_stages: stage ? [{ org_id: ORG, trainee_user_id: USER, practice: null, stage }] : [],
        training_pupils: stage ? [{ org_id: ORG, trainee_user_id: USER, verification_allowed: opts.allowed ?? true }] : [],
        organizations: [{ id: ORG, kind: "team", deleted_at: null }],
        projects: [{ id: PROJECT, practice: null }],
        matters: [],
        training_urgency_passes: [],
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
        surface: over.surface ?? "tabular",
        userId: USER,
        scope: { orgId: ORG, projectId: PROJECT },
        body,
        message: { text: over.text ?? LOOKUP, fileCount: over.files ?? 3 },
    });
}

describe("owesAttempt and consultation", () => {
    it("a consultation owes nothing", () => {
        expect(
            owesAttempt({ stage: "pasante", passActive: false, kind: "consultation", level: 1, chatHasCriterionAttempt: false }),
        ).toBe(false);
    });
});

describe("a pasante's turn in the tabular chat", () => {
    it("a consultation owes no approach and no mark, and ignores any it carries", async () => {
        const { db } = world();
        const bare = await begin(db, { message_kind: "consultation" });
        expect(bare.ok && bare.plan).toMatchObject({ kind: "consultation", attempt: null, confidence: null, attemptOwed: false });
        const carried = await begin(db, { message_kind: "consultation", attempt: GOOD, confidence: 3 });
        expect(carried.ok && carried.plan).toMatchObject({ kind: "consultation", attempt: null, confidence: null });
    });

    it("a consultation asks the model for no findings and reads none", async () => {
        const { db } = world();
        const turn = await begin(db, { message_kind: "consultation" });
        if (!turn.ok) throw new Error("refused");
        expect(turn.plan.systemAddendum ?? "").not.toContain("litt-findings");
        expect(turn.plan.afterTurn).toHaveLength(0);
    });

    it("a consultation stays allowed when the mentor removed the option to skip", async () => {
        const { db } = world({ allowed: false });
        const turn = await begin(db, { message_kind: "consultation" });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "consultation", attempt: null, kindProposal: { kind: "consultation" } });
    });

    it("a judgment question marked as a consultation is refused when the mentor removed the option", async () => {
        const { db } = world({ allowed: false });
        const turn = await begin(db, { message_kind: "consultation" }, { text: JUDGMENT });
        expect(turn).toMatchObject({ ok: false, status: 400, code: TRAINING_CONSULTATION_NOT_ALLOWED_CODE });
    });

    it("the pasante may flip a judgment question to a consultation when the mentor left the option", async () => {
        const { db } = world();
        const turn = await begin(db, { message_kind: "consultation" }, { text: JUDGMENT });
        expect(turn.ok && turn.plan).toMatchObject({
            kind: "consultation",
            attempt: null,
            kindProposal: { kind: "criterion", by: "rules", signals: { judgment: ["riesgoso"] } },
        });
    });

    it("a judgment question owes the approach, and the mark", async () => {
        const { db } = world();
        const none = await begin(db, { message_kind: "criterion" }, { text: JUDGMENT });
        expect(none).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const ok = await begin(db, { message_kind: "criterion", attempt: GOOD, confidence: 2 }, { text: JUDGMENT });
        expect(ok.ok && ok.plan).toMatchObject({ kind: "criterion", attemptOwed: true, attempt: GOOD });
    });

    it("the pasante may always choose criterion, even on a consultation", async () => {
        const { db } = world({ allowed: false });
        const turn = await begin(db, { message_kind: "criterion", attempt: GOOD, confidence: 2 });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion", kindProposal: { kind: "consultation" } });
    });

    it("a client that names no kind behaves as before: criterion", async () => {
        const { db } = world();
        const turn = await begin(db, {});
        expect(turn).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("a verification from an older client is a consultation here, with no findings", async () => {
        const { db } = world();
        const turn = await begin(db, { message_kind: "verification" }, { text: REVIEW_TEXT });
        if (!turn.ok) throw new Error("refused");
        expect(turn.plan.kind).toBe("consultation");
        expect(turn.plan.systemAddendum ?? "").not.toContain("litt-findings");
    });

    it("refuses every mode in a consultation", async () => {
        const { db } = world();
        for (const mode of ["hint", "counterpart", "counterpart_close"]) {
            const turn = await begin(db, { message_kind: "consultation", training_mode: mode });
            expect(turn).toMatchObject({ ok: false, status: 400, code: TRAINING_MODE_NOT_ALLOWED_CODE });
        }
    });

    it("a junior is not changed", async () => {
        const { db } = world({ stage: "junior" });
        const turn = await begin(db, { message_kind: "consultation" });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion", stage: "junior", attempt: null });
    });

    it("consultation is only a tabular kind: the other surfaces read it as no choice", async () => {
        for (const surface of ["chat", "project_chat", "word"] as const) {
            const { db } = world();
            const turn = await begin(db, { message_kind: "consultation" }, { surface });
            expect(turn, surface).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        }
    });

    it("records the kind with list words and counts only, and no findings", async () => {
        const { db, tables } = world();
        const begun = await begin(db, { message_kind: "consultation" }, { text: "¿Es riesgoso el plazo de Juan Pérez SA?", files: 2 });
        if (!begun.ok) throw new Error("refused");
        const recorded = await recordTrainingNote(db, { plan: begun.plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        expect(recorded).toEqual({ ok: true, note: null });
        expect(tables.training_turn_notes).toHaveLength(0);
        expect(tables.training_turn_kinds).toEqual([
            expect.objectContaining({
                tabular_chat_id: CHAT,
                kind: "consultation",
                proposed_kind: "criterion",
                attempt_owed: false,
                attempt_given: false,
                findings_status: "none",
                signals: { files: 2, verbs: [], objects: [], judgment: ["riesgoso"] },
            }),
        ]);
    });
});
