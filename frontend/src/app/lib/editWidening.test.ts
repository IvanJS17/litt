import { describe, expect, it } from "vitest";
import { shownChange } from "./editWidening";

describe("shownChange: the card shows what the server sent, never a guess", () => {
    it("shows the widened pair the server sent", () => {
        expect(
            shownChange({ deleted_text: "2,5", inserted_text: "3,0", display_deleted: "$12,500.00", display_inserted: "$13,000.00" }),
        ).toEqual({ before: "$12,500.00", after: "$13,000.00" });
    });

    it("a change without them (an older answer, an insertion, a deletion) is the plain minimal diff", () => {
        expect(shownChange({ deleted_text: "2,5", inserted_text: "3,0" })).toEqual({ before: "2,5", after: "3,0" });
        expect(shownChange({ deleted_text: "", inserted_text: "INTERESES MORATORIOS." })).toEqual({
            before: "",
            after: "INTERESES MORATORIOS.",
        });
        expect(shownChange({ deleted_text: "mensual", inserted_text: "" })).toEqual({ before: "mensual", after: "" });
    });

    it("never widens from the agent's context, which is not the diff's neighbourhood", () => {
        const edit = { deleted_text: "2,5", inserted_text: "3,0", context_before: "renta mensual de $", context_after: " (doce" };
        expect(shownChange(edit)).toEqual({ before: "2,5", after: "3,0" });
    });
});
