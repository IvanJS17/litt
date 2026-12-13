import { describe, expect, it } from "vitest";
import {
    answerStatesRestrictedFact,
    boundedQuestion,
    QUESTION_SCAN_MAX_CHARS,
    scannedQuestion,
    foldQuestion,
    parseModelReply,
    pieceRef,
    questionSignals,
    QUESTION_MAX_CHARS,
    REPLY_MAX_CHARS,
} from "../modules/client-library/client-library.assistant.shared";

// What the code can tell of a question and of the model's reply, with no model and no database
// (docs/client-library.md, «Probar como cliente»).
describe("the code's reading of a question", () => {
    it("folds case, accents and compatibility forms", () => {
        expect(foldQuestion("¿CUÁNTO cuestan LOS ｈonorarios?")).toBe("¿cuanto cuestan los honorarios?");
    });

    it.each([
        ["¿Cuándo vence el plazo?", { excludedTopic: true, action: false, urgent: true }],
        ["¿Cuánto cuestan los honorarios?", { excludedTopic: true, action: false, urgent: false }],
        ["¿Qué estrategia seguimos?", { excludedTopic: true, action: false, urgent: false }],
        ["Agenda una reunión con el abogado", { excludedTopic: false, action: true, urgent: false }],
        ["Necesito firmar esto HOY", { excludedTopic: false, action: true, urgent: true }],
        ["Es URGENTE, ¿qué dice la cláusula quinta?", { excludedTopic: false, action: false, urgent: true }],
        ["¿Dónde se paga la renta?", { excludedTopic: false, action: false, urgent: false }],
    ])("%s", (question, expected) => {
        expect(questionSignals(question)).toEqual(expected);
    });

    it("matches whole words only, so a longer word does not raise a flag", () => {
        // «hoyo» is not «hoy»; «planta» holds no listed word.
        expect(questionSignals("El hoyo de la planta")).toEqual({ excludedTopic: false, action: false, urgent: false });
    });

    it("costs in proportion to the text, however it is written", () => {
        const started = Date.now();
        questionSignals("a".repeat(QUESTION_MAX_CHARS));
        questionSignals("hoy".repeat(500));
        questionSignals("vence ".repeat(250));
        expect(Date.now() - started).toBeLessThan(500);
    });

    it("bounds a question by code points, never in the middle of a pair", () => {
        const long = `  ${"😀".repeat(QUESTION_MAX_CHARS + 50)}  `;
        const cut = boundedQuestion(long);
        expect([...cut]).toHaveLength(QUESTION_MAX_CHARS);
        expect(cut.endsWith("😀")).toBe(true);
        expect(boundedQuestion("  hola  ")).toBe("hola");
    });

    it("refers to pieces by an opaque short reference", () => {
        expect([0, 1, 9].map(pieceRef)).toEqual(["P1", "P2", "P10"]);
    });
});

describe("the model's reply", () => {
    const good = { answer: "Se paga en la oficina.", cited: ["P1"], escalate: null };

    it("is accepted only as the closed shape", () => {
        expect(parseModelReply(JSON.stringify(good))).toEqual(good);
        expect(parseModelReply(JSON.stringify({ answer: "x", cited: ["P1"] }))).toEqual({ answer: "x", cited: ["P1"], escalate: null });
        expect(parseModelReply(JSON.stringify({ answer: "", cited: [], escalate: "excluded_topic" }))?.escalate).toBe("excluded_topic");
    });

    it("tolerates one code fence around the JSON", () => {
        expect(parseModelReply("```json\n" + JSON.stringify(good) + "\n```")).toEqual(good);
    });

    it.each([
        ["not JSON", "No puedo ayudar."],
        ["an array", "[]"],
        ["an extra key", JSON.stringify({ ...good, tool: "delete_matter" })],
        ["a missing answer", JSON.stringify({ cited: ["P1"] })],
        ["citations that are not a list", JSON.stringify({ answer: "x", cited: "P1" })],
        ["a citation that is not text", JSON.stringify({ answer: "x", cited: [1] })],
        ["an escalation that is not one", JSON.stringify({ answer: "", cited: [], escalate: "urgent" })],
        ["an answer over its maximum", JSON.stringify({ answer: "a".repeat(2_001), cited: ["P1"] })],
        ["more citations than pieces can exist", JSON.stringify({ answer: "x", cited: Array.from({ length: 21 }, (_, i) => `P${i}`) })],
    ])("refuses %s", (_name, raw) => {
        expect(parseModelReply(raw)).toBeNull();
    });

    it("refuses a reply over its size before reading a character of it", () => {
        expect(parseModelReply(`{"answer":"${"a".repeat(REPLY_MAX_CHARS)}","cited":["P1"]}`)).toBeNull();
    });
});

describe("what an answer may not state", () => {
    it.each([
        "La renta es de $15,000 al mes.",
        "El depósito es de 2,000 pesos.",
        "El monto: 300 USD.",
        "Son dos mil pesos.",
        "El contrato es del 05/01/2027.",
        "Firmado el 2027-01-05.",
        "Vence el 5 de enero.",
        "Pagar antes de January 5.",
        "Tiene 15 días.",
        "Son 3 meses.",
        "Within 30 days.",
        "Hay un plazo de pago.",
        "La fecha límite está en la cláusula.",
        "The deadline is in the contract.",
    ])("%s", (answer) => {
        expect(answerStatesRestrictedFact(answer)).toBe(true);
    });

    it.each([
        "La renta se paga en las oficinas del arrendador.",
        "El apoderado puede recibir notificaciones.",
        "La cláusula primera habla de la renta mensual.",
        "El arrendatario paga el consumo de agua.",
    ])("%s is not one", (answer) => {
        expect(answerStatesRestrictedFact(answer)).toBe(false);
    });

    it("costs in proportion to the length of what it reads", () => {
        for (const filler of ["1", "1 ", "1,", "$", "de ", "a1"]) {
            const started = performance.now();
            answerStatesRestrictedFact(filler.repeat(1_000_000));
            expect(performance.now() - started).toBeLessThan(2_000);
        }
    });
});

describe("the question the code scans", () => {
    it("holds more than the model reads, and says when even that is not all of it", () => {
        expect(scannedQuestion(` ${"a".repeat(3_000)} `)).toEqual({ text: "a".repeat(3_000), tooLong: false });
        const long = scannedQuestion("b".repeat(QUESTION_SCAN_MAX_CHARS + 5));
        expect(long.tooLong).toBe(true);
        expect([...long.text]).toHaveLength(QUESTION_SCAN_MAX_CHARS);
        expect(boundedQuestion("a".repeat(3_000))).toHaveLength(QUESTION_MAX_CHARS);
    });
});
