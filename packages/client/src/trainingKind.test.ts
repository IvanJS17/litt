import { describe, expect, it } from "vitest";
import sharedCases from "../../training-kind/cases.json";
import { originalSignalWords, TRAINING_KIND_LISTS, proposeAssistantKind, proposeMessageKind, proposeTabularKind } from "./trainingKind";

// Shared with backend/src/lib/trainingTurn/kind.test.ts: both walk the same
// file so the two copies of the rule cannot drift. See
// packages/training-kind/README.md.
type Case = {
    text: string;
    files: number;
    locale: string;
    kind: "criterion" | "verification";
    why: string;
    signals?: { files: number; verbs: string[]; objects: string[]; judgment: string[] };
};

describe("originalSignalWords with a pronoun", () => {
    it("shows «revísalo» as written for the verb «revisa»", () => {
        expect(originalSignalWords("Revísalo: que los nombres coincidan", ["revisa", "nombres"])).toEqual(["revísalo", "nombres"]);
    });
});

describe("proposeMessageKind (shared cases)", () => {
    it("uses the same word lists as the server copy", () => {
        expect(TRAINING_KIND_LISTS).toEqual(sharedCases.lists);
    });

    for (const testCase of sharedCases.cases as Case[]) {
        it(`${testCase.locale}: ${JSON.stringify(testCase.text)} + ${testCase.files} files -> ${testCase.kind} (${testCase.why})`, () => {
            const proposal = proposeMessageKind({
                text: testCase.text,
                fileCount: testCase.files,
                locale: testCase.locale,
            });
            expect(proposal.kind).toBe(testCase.kind);
            if (testCase.signals) expect(proposal.signals).toEqual(testCase.signals);
        });
    }

    it("keeps no free text of the message in the signals", () => {
        const text = "Revisa la ortografía de Juan Pérez SA de CV, folio 998877";
        const { signals } = proposeMessageKind({ text, fileCount: 1, locale: "es-MX" });
        const flat = JSON.stringify(signals);
        expect(flat).not.toContain("Pérez");
        expect(flat).not.toContain("998877");
        expect(signals).toEqual({ files: 1, verbs: ["revisa"], objects: ["ortografia", "folio"], judgment: [] });
    });

    it("does not match a list word inside another word", () => {
        expect(proposeMessageKind({ text: "Revisaremos los formatos", fileCount: 3, locale: "es-MX" }).kind).toBe("criterion");
        expect(proposeMessageKind({ text: "Revisa las datesheets", fileCount: 0, locale: "en-US" }).kind).toBe("criterion");
    });

    it("treats a negative or fractional document count as none", () => {
        expect(proposeMessageKind({ text: "Revisa estos escritos", fileCount: -3, locale: "es-MX" }).signals.files).toBe(0);
        expect(proposeMessageKind({ text: "Revisa estos escritos", fileCount: 2.7, locale: "es-MX" }).signals.files).toBe(2);
    });

    it("defaults to the es-MX lists for an unknown locale and uses en-US lists for en-GB", () => {
        expect(proposeMessageKind({ text: "Revisa las fechas", fileCount: 0, locale: "fr-FR" }).kind).toBe("verification");
        expect(proposeMessageKind({ text: "Check the dates", fileCount: 0, locale: "en-GB" }).kind).toBe("verification");
    });
});

type TabularCase = { text: string; files: number; locale: string; kind: "consultation" | "criterion"; why: string };

// The tabular review's chat: a consultation unless the question asks for
// judgment (docs/training.md, "Tabular review"). Same fixed rules, no model.
describe("proposeTabularKind (shared cases)", () => {
    for (const testCase of (sharedCases as unknown as { tabularCases: TabularCase[] }).tabularCases) {
        it(`${testCase.locale}: ${JSON.stringify(testCase.text)} -> ${testCase.kind} (${testCase.why})`, () => {
            const proposal = proposeTabularKind({ text: testCase.text, fileCount: testCase.files, locale: testCase.locale });
            expect(proposal.kind).toBe(testCase.kind);
        });
    }

    it("lists only judgment words as signals, never free text", () => {
        const { signals } = proposeTabularKind({ text: "¿Es riesgoso el plazo de Juan Pérez SA de CV?", fileCount: 2, locale: "es-MX" });
        expect(signals).toEqual({ files: 2, verbs: [], objects: [], judgment: ["riesgoso"] });
    });

    it("a consultation carries no signals but the document count", () => {
        const { signals } = proposeTabularKind({ text: "¿Qué plazo dice cada contrato?", fileCount: 3, locale: "es-MX" });
        expect(signals).toEqual({ files: 3, verbs: [], objects: [], judgment: [] });
    });

    it("does not match a judgment word inside another word", () => {
        expect(proposeTabularKind({ text: "Lista los riesgosamente", fileCount: 0, locale: "es-MX" }).kind).toBe("consultation");
    });
});

type AssistantCase = {
    text: string;
    files: number;
    locale: string;
    kind: "consultation" | "criterion" | "verification";
    why: string;
    signals?: { files: number; verbs: string[]; objects: string[]; judgment: string[] };
};

// The assistant (general and matter chat): criterion by default, a consultation
// only for a pure look-up question (docs/training.md, "Look-up questions in the
// assistant"). Same fixed rules, no model; the tabular chat's rules are unchanged.
describe("proposeAssistantKind (shared cases)", () => {
    for (const testCase of (sharedCases as unknown as { assistantCases: AssistantCase[] }).assistantCases) {
        it(`${testCase.locale}: ${JSON.stringify(testCase.text)} + ${testCase.files} files -> ${testCase.kind} (${testCase.why})`, () => {
            const proposal = proposeAssistantKind({ text: testCase.text, fileCount: testCase.files, locale: testCase.locale });
            expect(proposal.kind).toBe(testCase.kind);
            if (testCase.signals) expect(proposal.signals).toEqual(testCase.signals);
        });
    }

    it("never proposes a consultation for a message with a review verb, even with a look-up word", () => {
        expect(proposeAssistantKind({ text: "Compara cuándo vence cada contrato", fileCount: 2, locale: "es-MX" }).kind).toBe("verification");
        expect(proposeAssistantKind({ text: "Compara cuándo vence el contrato", fileCount: 1, locale: "es-MX" }).kind).toBe("criterion");
    });

    it("reads the judgment words of both lists (the assistant's and the tabular chat's)", () => {
        expect(proposeAssistantKind({ text: "¿Cuál es la mejor opción?", fileCount: 0, locale: "es-MX" }).kind).toBe("criterion");
        expect(proposeAssistantKind({ text: "¿Cuándo debo notificar?", fileCount: 0, locale: "es-MX" }).kind).toBe("criterion");
        expect(proposeAssistantKind({ text: "Who should we notify?", fileCount: 0, locale: "en-US" }).kind).toBe("criterion");
    });

    it("a consultation carries no signals but the document count, never free text", () => {
        const { signals } = proposeAssistantKind({ text: "¿Cuál es la renta de Juan Pérez SA de CV?", fileCount: 2, locale: "es-MX" });
        expect(signals).toEqual({ files: 2, verbs: [], objects: [], judgment: [] });
    });

    it("does not match a look-up word inside another word", () => {
        expect(proposeAssistantKind({ text: "Explica la listadora", fileCount: 0, locale: "es-MX" }).kind).toBe("criterion");
    });

    it("leaves the tabular chat's rule alone: a question with no look-up word is still a consultation there", () => {
        expect(proposeTabularKind({ text: "Resume la penalización", fileCount: 0, locale: "es-MX" }).kind).toBe("consultation");
        expect(proposeAssistantKind({ text: "Resume la penalización", fileCount: 0, locale: "es-MX" }).kind).toBe("criterion");
    });
});
