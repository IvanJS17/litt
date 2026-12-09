import { describeError } from "@mike/client";
import { describe, expect, it } from "vitest";

// The title of a failure toast is "No fue posible {action}" / "Couldn't {action}". An action that is already
// a failure sentence ("No se pudo guardar el giro…") is the title as it stands: it used to read
// "No fue posible No se pudo…".
describe("the title of a failure", () => {
    const refusal = Object.assign(new Error("People in training cannot make this change."), { status: 403, code: "retainer_trainee" });

    it.each([
        ["No se pudo guardar el giro y las materias."],
        ["Couldn't save the line of business."],
        ["Could not save the line of business"],
    ])("does not wrap an action that already says it failed: %s", (action) => {
        const described = describeError(refusal, { action });
        expect(described.title).toBe(action.replace(/\.$/, ""));
    });

    it("still wraps an action that names what was being done", () => {
        const described = describeError(refusal, { action: "save the line of business" });
        expect(described.title).not.toBe("save the line of business");
        expect(described.title).toMatch(/save the line of business$/);
    });

    it("the refusal of a person in training does not talk about creating an iguala", () => {
        const described = describeError(refusal, { action: "save the line of business" });
        expect(described.message).not.toMatch(/iguala|retainer/i);
    });
});
