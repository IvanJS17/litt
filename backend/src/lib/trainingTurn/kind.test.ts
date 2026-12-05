import { describe, expect, it } from "vitest";
import sharedCases from "../../../../packages/training-kind/cases.json";
import { TRAINING_KIND_LISTS, proposeMessageKind } from "./kind";

// Shared with packages/client/src/trainingKind.test.ts: both walk the same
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
