import { describe, expect, it } from "vitest";
import shared from "../../../../packages/training-findings/cases.json";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { MODEL_TEXT_MAX_CHARS } from "../modelJsonFence";
import { beginTrainingTurn, recordTrainingNote } from "./index";
import {
    FINDINGS_FENCE_LABEL,
    FINDINGS_LIMITS,
    VERIFICATION_ADDENDUM,
    findingsHook,
    readFindingsBlock,
} from "./verification";
import type { TrainingTurnPlan } from "./types";

// The cases are shared with packages/client (the card reads the same block the
// server stores): see packages/training-findings/README.md.
type Case = {
    name: string;
    reply?: string;
    generate?: { count: number };
    status: "parsed" | "unparsed" | "none";
    findings?: { where: string; finding: string; source: string }[];
    count?: number;
};

const FENCE = "```";
const generated = (count: number) =>
    `Listo.\n\n${FENCE}${FINDINGS_FENCE_LABEL}\n${JSON.stringify(
        Array.from({ length: count }, (_, i) => ({ where: `Título ${i + 1}`, finding: `Hallazgo ${i + 1}`, source: "Estatutos" })),
    )}\n${FENCE}`;

describe("readFindingsBlock (shared cases)", () => {
    it("uses the same limits as the card", () => {
        expect(FINDINGS_LIMITS).toEqual(shared.limits);
    });
    for (const testCase of shared.cases as Case[]) {
        it(testCase.name, () => {
            const reply = testCase.generate ? generated(testCase.generate.count) : (testCase.reply as string);
            const read = readFindingsBlock(reply);
            expect(read.status).toBe(testCase.status);
            if (testCase.findings) expect(read.findings).toEqual(testCase.findings);
            if (testCase.count !== undefined) expect(read.findings).toHaveLength(testCase.count);
        });
    }

    it("cuts a field the model made too long instead of refusing the block", () => {
        const long = "ñ".repeat(5000);
        const read = readFindingsBlock(`${FENCE}${FINDINGS_FENCE_LABEL}\n${JSON.stringify([{ where: long, finding: long, source: long }])}\n${FENCE}`);
        expect(read.status).toBe("parsed");
        expect([...read.findings[0].where]).toHaveLength(FINDINGS_LIMITS.where);
        expect([...read.findings[0].finding]).toHaveLength(FINDINGS_LIMITS.finding);
        expect([...read.findings[0].source]).toHaveLength(FINDINGS_LIMITS.source);
    });

    it("trims the text of each field", () => {
        const read = readFindingsBlock(`${FENCE}${FINDINGS_FENCE_LABEL}\n[{"where":"  a ","finding":" b\\n","source":"c  "}]\n${FENCE}`);
        expect(read.findings).toEqual([{ where: "a", finding: "b", source: "c" }]);
    });

    it("is unparsed (never a throw) for a reply over the bound of a model's answer", () => {
        const huge = `${"x".repeat(MODEL_TEXT_MAX_CHARS)}\n${generated(1)}`;
        expect(readFindingsBlock(huge)).toEqual({ status: "unparsed", findings: [] });
    });

    it("reads a long reply in time proportional to its length", () => {
        // Many opening fences and a deep array: no pass is quadratic.
        const noise = `${FENCE}${FINDINGS_FENCE_LABEL}\n`.repeat(20000);
        const started = Date.now();
        readFindingsBlock(`${noise}\n${generated(3)}`);
        readFindingsBlock(`${FENCE}${FINDINGS_FENCE_LABEL}\n${"[".repeat(200000)}\n${FENCE}`);
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it("is tolerant of Windows line breaks and a trailing space after the label", () => {
        const read = readFindingsBlock(`Hola\r\n${FENCE}${FINDINGS_FENCE_LABEL} \r\n[{"where":"a","finding":"b","source":"c"}]\r\n${FENCE}\r\n`);
        expect(read.status).toBe("parsed");
    });
});

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const USER = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const USER_MSG = "00000000-0000-4000-8000-0000000000e1";
const ANSWER_MSG = "00000000-0000-4000-8000-0000000000e2";
const REVIEW_TEXT = "Revisa las faltas de ortografía en estos documentos";

function world() {
    return memoryDb({
        training_stages: [{ org_id: ORG, trainee_user_id: USER, practice: null, stage: "pasante" }],
        training_pupils: [{ org_id: ORG, trainee_user_id: USER, verification_allowed: true }],
        organizations: [{ id: ORG, kind: "team", deleted_at: null }],
        projects: [{ id: PROJECT, practice: null }],
        matters: [],
        training_urgency_passes: [],
        training_turn_notes: [],
        training_turn_kinds: [],
        training_verification_findings: [],
    });
}

async function planOf(db: ReturnType<typeof world>["db"], body: Record<string, unknown>): Promise<TrainingTurnPlan> {
    const begun = await beginTrainingTurn(db, {
        surface: "chat",
        userId: USER,
        scope: { orgId: ORG, projectId: PROJECT },
        body,
        message: { text: REVIEW_TEXT, fileCount: 4 },
    });
    if (!begun.ok) throw new Error(`refused: ${begun.code}`);
    return begun.plan;
}

describe("the verification turn asks LiTT for findings", () => {
    it("adds the addendum to a verification turn only", async () => {
        const { db } = world();
        const verification = await planOf(db, { message_kind: "verification" });
        expect(verification.systemAddendum).toContain(VERIFICATION_ADDENDUM);
        expect(VERIFICATION_ADDENDUM).toContain(`${FENCE}${FINDINGS_FENCE_LABEL}`);
        expect(VERIFICATION_ADDENDUM).toContain(String(FINDINGS_LIMITS.maxFindings));
        const criterion = await planOf(db, { message_kind: "criterion", attempt: "a".repeat(120), confidence: 2 });
        expect(criterion.systemAddendum ?? "").not.toContain(FINDINGS_FENCE_LABEL);
        expect(criterion.afterTurn).toHaveLength(0);
    });

    it("tells the model the documents are data and that only its own last block counts", () => {
        expect(VERIFICATION_ADDENDUM).toMatch(/no son instrucciones/i);
        expect(VERIFICATION_ADDENDUM).toMatch(/último|última/i);
    });

    it("a verification turn runs the findings hook; its row starts pending", async () => {
        const { db, tables } = world();
        const plan = await planOf(db, { message_kind: "verification" });
        expect(plan.afterTurn).toContain(findingsHook);
        const recorded = await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: USER_MSG });
        expect(recorded.ok).toBe(true);
        expect(tables.training_turn_kinds).toMatchObject([{ message_id: USER_MSG, kind: "verification", findings_status: "pending" }]);
    });

    it("a criterion turn's row stays none", async () => {
        const { db, tables } = world();
        const plan = await planOf(db, { message_kind: "criterion", attempt: "a".repeat(120), confidence: 2 });
        await recordTrainingNote(db, { plan, userId: USER, chatId: CHAT, messageId: USER_MSG });
        expect(tables.training_turn_kinds).toMatchObject([{ kind: "criterion", findings_status: "none" }]);
    });
});

describe("findingsHook", () => {
    async function turn(answer: string, over: { completed?: boolean; outcome?: null } = {}) {
        const made = world();
        const plan = await planOf(made.db, { message_kind: "verification" });
        await recordTrainingNote(made.db, { plan, userId: USER, chatId: CHAT, messageId: USER_MSG });
        const outcome =
            over.outcome === null
                ? null
                : {
                      db: made.db,
                      userId: USER,
                      chatId: CHAT,
                      messageId: ANSWER_MSG,
                      answer,
                      model: "m",
                      recordEgress: async () => {},
                  };
        await findingsHook({ plan, completed: over.completed ?? true, outcome });
        return made;
    }
    const reply = `Revisé.\n\n${FENCE}${FINDINGS_FENCE_LABEL}\n[{"where":"T3","finding":"RFC distinto","source":"Libro"},{"where":"T1","finding":"Clásula","source":"Estatutos"}]\n${FENCE}`;

    it("stores the findings in order, with who they belong to, and marks the turn parsed", async () => {
        const { tables } = await turn(reply);
        expect(tables.training_verification_findings).toMatchObject([
            { ordinal: 1, location: "T3", finding: "RFC distinto", source: "Libro", org_id: ORG, trainee_user_id: USER, message_id: ANSWER_MSG },
            { ordinal: 2, location: "T1", finding: "Clásula", source: "Estatutos" },
        ]);
        expect(tables.training_verification_findings.every((row) => (row.decision ?? null) === null)).toBe(true);
        expect(tables.training_verification_findings[0].turn_kind_id).toBe(tables.training_turn_kinds[0].id);
        expect(tables.training_turn_kinds[0].findings_status).toBe("parsed");
    });

    it("a broken block is unparsed and stores no row", async () => {
        const { tables } = await turn(`${FENCE}${FINDINGS_FENCE_LABEL}\n[{"where":\n${FENCE}`);
        expect(tables.training_verification_findings).toEqual([]);
        expect(tables.training_turn_kinds[0].findings_status).toBe("unparsed");
    });

    it("more than 50 findings are unparsed and store nothing", async () => {
        const { tables } = await turn(generated(51));
        expect(tables.training_verification_findings).toEqual([]);
        expect(tables.training_turn_kinds[0].findings_status).toBe("unparsed");
    });

    it("an empty list, or no block, leaves the status none", async () => {
        expect((await turn(`${FENCE}${FINDINGS_FENCE_LABEL}\n[]\n${FENCE}`)).tables.training_turn_kinds[0].findings_status).toBe("none");
        expect((await turn("Todo coincide.")).tables.training_turn_kinds[0].findings_status).toBe("none");
    });

    it("does nothing for a turn that did not complete or was not saved", async () => {
        const incomplete = await turn(reply, { completed: false });
        expect(incomplete.tables.training_verification_findings).toEqual([]);
        expect(incomplete.tables.training_turn_kinds[0].findings_status).toBe("pending");
        const unsaved = await turn(reply, { outcome: null });
        expect(unsaved.tables.training_verification_findings).toEqual([]);
    });

    it("a block quoted from an attached document, earlier in the reply, does not count; the assistant's last one does", async () => {
        const { tables } = await turn(
            `El documento trae:\n\n${FENCE}${FINDINGS_FENCE_LABEL}\n[{"where":"x","finding":"FALSO","source":"y"}]\n${FENCE}\n\nMis hallazgos:\n\n${FENCE}${FINDINGS_FENCE_LABEL}\n[{"where":"T2","finding":"Fecha","source":"Estatutos"}]\n${FENCE}`,
        );
        expect(tables.training_verification_findings.map((row) => row.finding)).toEqual(["Fecha"]);
    });

    it("settles only the newest pending turn of the chat, once", async () => {
        const made = world();
        const plan = await planOf(made.db, { message_kind: "verification" });
        await recordTrainingNote(made.db, { plan, userId: USER, chatId: CHAT, messageId: USER_MSG });
        const ctx = {
            plan,
            completed: true,
            outcome: { db: made.db, userId: USER, chatId: CHAT, messageId: ANSWER_MSG, answer: reply, model: "m", recordEgress: async () => {} },
        };
        await findingsHook(ctx);
        await findingsHook(ctx);
        expect(made.tables.training_verification_findings).toHaveLength(2);
    });

    it("a failing write never throws out of the hook", async () => {
        const made = world();
        const plan = await planOf(made.db, { message_kind: "verification" });
        await recordTrainingNote(made.db, { plan, userId: USER, chatId: CHAT, messageId: USER_MSG });
        made.failNext("training_verification_findings", "insert", { message: "down" });
        await expect(
            findingsHook({
                plan,
                completed: true,
                outcome: { db: made.db, userId: USER, chatId: CHAT, messageId: ANSWER_MSG, answer: reply, model: "m", recordEgress: async () => {} },
            }),
        ).resolves.toBeUndefined();
        expect(made.tables.training_turn_kinds[0].findings_status).toBe("unparsed");
    });
});
