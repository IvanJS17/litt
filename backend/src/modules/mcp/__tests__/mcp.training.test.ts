import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { STRIP_LINES, stripLine, trainingSuggestion } from "../mcp.training";

// The words of the result a connected app returns are the web's own strip.
describe("mcp training: suggestions and the strip's words", () => {
    it("tells the model to ask the person for their position, for each refusal of the server's rules", () => {
        for (const code of ["training_attempt_required", "training_verification_not_allowed", "training_consultation_not_allowed"]) {
            const text = trainingSuggestion(code);
            expect(text, code).toContain("Ask the person for their own position");
            expect(text, code).toContain("do not write it for them");
        }
        expect(trainingSuggestion("turn_in_progress")).toBeUndefined();
        expect(trainingSuggestion("training_attempt_required")).toContain("message_kind 'verification'");
    });

    it("keeps the strip's lines equal to the es-MX catalog the web draws", () => {
        const catalog = JSON.parse(readFileSync(resolve(__dirname, "../../../../../packages/i18n/messages/es-MX.json"), "utf8"));
        const strip = catalog.training.criterion.turn.strip;
        expect(STRIP_LINES).toEqual({
            pending: strip.pending,
            failed: strip.failed,
            ready: strip.ready,
            coincide: strip.lineCoincide,
            coincideSolid: strip.lineCoincideSolid,
            coincideWeak: strip.lineCoincideWeak,
            coincideWrong: strip.lineCoincideWrong,
            parcial: strip.lineParcial,
            parcialBasis: strip.lineParcialBasis,
            noCoincide: strip.lineNoCoincide,
        });
    });

    it("reads the verdict the way the web does: right for the wrong reason is partial, a mentor's word stands", () => {
        const line = (verdict: "coincide" | "parcial" | "no_coincide" | null, foundation: "solid" | "weak" | "wrong" | null, source: "contrast" | "mentor" = "contrast") =>
            stripLine({ verdict, foundation, verdict_source: source }, "ready");
        expect(line("coincide", "wrong")).toBe(STRIP_LINES.parcialBasis);
        expect(line("coincide", "wrong", "mentor")).toBe(STRIP_LINES.coincideWrong);
        expect(line("parcial", null)).toBe(STRIP_LINES.parcial);
        expect(line("no_coincide", "weak")).toBe(STRIP_LINES.noCoincide);
        expect(line(null, null)).toBe(STRIP_LINES.ready);
    });
});
