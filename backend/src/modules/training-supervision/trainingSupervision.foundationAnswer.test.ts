import { describe, expect, it } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { computeWorkLines, loadTraineeNotes, type NoteRow } from "./trainingSupervision.signals";

const ORG = "org-1";
const PUPIL = "pupil-1";

const note = (over: Partial<NoteRow>): NoteRow => ({
    id: "n1", org_id: ORG, trainee_user_id: PUPIL, chat_id: "c1", word_chat_id: null, tabular_chat_id: null,
    message_id: "m1", attempt: "Mi planteamiento de la rescisión", contrast: null, contrast_status: "ready",
    created_at: "2026-12-05T10:00:00Z", ...over,
});

const lines = (notes: NoteRow[]) => computeWorkLines({ notes, citations: [], heldVersions: [] });

describe("the two-minute review and the answer to the basis question", () => {
    it("adds a «Contestó» line with the question and the answer, after the attempts", () => {
        const { proposed } = lines([
            note({ foundation_question: "¿En qué precepto te apoyas?", foundation_answer: "En el artículo 47, porque exige aviso." }),
        ]);
        expect(proposed.map((item) => item.source)).toEqual(["attempt", "foundation_answer"]);
        expect(proposed[1]).toMatchObject({ ref: "n1" });
        expect(proposed[1].text).toBe("Contestó: En el artículo 47, porque exige aviso. (a la pregunta «¿En qué precepto te apoyas?»)");
    });

    it("adds nothing for a note whose question was not answered", () => {
        const { proposed } = lines([note({ foundation_question: "¿En qué precepto te apoyas?", foundation_answer: null })]);
        expect(proposed.map((item) => item.source)).toEqual(["attempt"]);
    });

    it("clips a long answer like an attempt, and never calls a model", () => {
        const { proposed } = lines([note({ foundation_question: "¿Por qué?", foundation_answer: "a".repeat(2000) })]);
        expect(proposed[1].text.length).toBeLessThan(700);
    });

    it("reads the question and the answer from the pupil's notes", async () => {
        const { db } = memoryDb({
            training_turn_notes: [{
                ...note({}), foundation_question: "¿Por qué?", foundation_answer: "Porque sí, con razones.",
            }],
        });
        const result = await loadTraineeNotes(db, { orgId: ORG, traineeId: PUPIL });
        expect(result.ok && result.data[0]).toMatchObject({
            foundation_question: "¿Por qué?", foundation_answer: "Porque sí, con razones.",
        });
    });
});
