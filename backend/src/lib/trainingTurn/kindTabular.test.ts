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

    it("consultation means nothing in Word: it reads as no choice", async () => {
        for (const surface of ["word"] as const) {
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

// The assistant (general and matter chat): criterion by default; a pure look-up
// question is proposed as a consultation (docs/training.md, "Look-up questions
// in the assistant"). The server recomputes the proposal and validates a
// consultation exactly as it does for the tabular chat.
describe("a pasante's turn in the assistant: look-up questions", () => {
    const PURE = "¿Cuál es la renta mensual?";
    const EN_PURE = "When does the lease expire?";

    for (const surface of ["chat", "project_chat"] as const) {
        it(`${surface}: a pure look-up question is proposed as a consultation and sent as one with no option needed`, async () => {
            const { db } = world({ allowed: false });
            const turn = await begin(db, { message_kind: "consultation" }, { surface, text: PURE, files: 1 });
            expect(turn.ok && turn.plan).toMatchObject({
                kind: "consultation",
                attempt: null,
                confidence: null,
                attemptOwed: false,
                kindProposal: { kind: "consultation", by: "rules", signals: { files: 1, verbs: [], objects: [], judgment: [] } },
            });
            const english = await begin(db, { message_kind: "consultation" }, { surface, text: EN_PURE, files: 1 });
            expect(english.ok && english.plan).toMatchObject({ kind: "consultation", kindProposal: { kind: "consultation" } });
        });

        it(`${surface}: a look-up question the client does not mark is still a criterion turn (the pupil's click decides)`, async () => {
            const { db } = world();
            expect(await begin(db, {}, { surface, text: PURE })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
            const flipped = await begin(db, { message_kind: "criterion", attempt: GOOD, confidence: 2 }, { surface, text: PURE });
            expect(flipped.ok && flipped.plan).toMatchObject({ kind: "criterion", attemptOwed: true, kindProposal: { kind: "consultation" } });
        });

        it(`${surface}: a consultation with a judgment signal needs the mentor's option, exactly as in the tabular chat`, async () => {
            const judgment = "¿Cuándo puedo rescindir el contrato?";
            const blocked = world({ allowed: false });
            expect(await begin(blocked.db, { message_kind: "consultation" }, { surface, text: judgment })).toMatchObject({
                ok: false,
                status: 400,
                code: TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
            });
            const open = world();
            const turn = await begin(open.db, { message_kind: "consultation" }, { surface, text: judgment });
            expect(turn.ok && turn.plan).toMatchObject({
                kind: "consultation",
                attempt: null,
                kindProposal: { kind: "criterion", signals: { judgment: ["puedo"] } },
            });
        });

        it(`${surface}: a message with no look-up word is a criterion proposal, so a consultation of it needs the option`, async () => {
            const blocked = world({ allowed: false });
            expect(await begin(blocked.db, { message_kind: "consultation" }, { surface, text: "Redacta una cláusula de confidencialidad" })).toMatchObject({
                ok: false,
                code: TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
            });
        });

        it(`${surface}: a review task is still a review task, and a consultation of it needs the option`, async () => {
            const open = world();
            const review = await begin(open.db, { message_kind: "verification" }, { surface, text: REVIEW_TEXT, files: 4 });
            expect(review.ok && review.plan).toMatchObject({ kind: "verification", kindProposal: { kind: "verification" } });
            const blocked = world({ allowed: false });
            expect(await begin(blocked.db, { message_kind: "consultation" }, { surface, text: REVIEW_TEXT, files: 4 })).toMatchObject({
                ok: false,
                code: TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
            });
        });

        it(`${surface}: a consultation refuses every mode`, async () => {
            const { db } = world();
            for (const mode of ["hint", "counterpart", "counterpart_close"]) {
                const turn = await begin(db, { message_kind: "consultation", training_mode: mode }, { surface, text: PURE });
                expect(turn).toMatchObject({ ok: false, status: 400, code: TRAINING_MODE_NOT_ALLOWED_CODE });
            }
        });
    }

    it("records the proposal of a look-up question with list words and counts only", async () => {
        const { db, tables } = world();
        const begun = await begin(db, { message_kind: "consultation" }, { surface: "chat", text: "¿Cuál es la renta de Juan Pérez SA?", files: 2 });
        if (!begun.ok) throw new Error("refused");
        await recordTrainingNote(db, { plan: begun.plan, userId: USER, chatId: CHAT, messageId: MESSAGE });
        const [row] = tables.training_turn_kinds as Array<Record<string, unknown>>;
        expect(row).toMatchObject({ kind: "consultation", proposed_kind: "consultation", attempt_owed: false, findings_status: "none" });
        expect(JSON.stringify(row?.signals)).not.toContain("Pérez");
    });

    it("a junior is not changed", async () => {
        const { db } = world({ stage: "junior" });
        const turn = await begin(db, { message_kind: "consultation" }, { surface: "chat", text: PURE });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "criterion", stage: "junior", attempt: null });
    });
});
