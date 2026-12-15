// The server holds a profile to 20 practice areas, listed and typed together
// (the profile form stops at the same number: MAX_PRACTICE_AREAS in
// frontend/src/app/onboarding/options.ts). A longer list is refused whole.

import { describe, expect, it } from "vitest";

import { validateProfilePayload } from "../user.profile.validation";

const areas = (count: number) =>
    Array.from({ length: count }, (_, index) => `Area ${index + 1}`);

describe("practice areas in a profile", () => {
    it("accepts exactly 20", () => {
        const result = validateProfilePayload({ practiceAreas: areas(20) });
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.update.practice_areas).toHaveLength(20);
    });

    it("refuses 21, whole", () => {
        const result = validateProfilePayload({ practiceAreas: areas(21) });
        expect(result).toEqual({
            ok: false,
            detail: "Select no more than 20 valid practice areas",
        });
    });

    it("counts an area once however many times it is sent", () => {
        const result = validateProfilePayload({
            practiceAreas: [...areas(20), " Area 1 ", "Area 2"],
        });
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.update.practice_areas).toHaveLength(20);
    });
});
