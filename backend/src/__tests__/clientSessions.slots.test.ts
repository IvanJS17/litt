import { describe, expect, it } from "vitest";
import { CLIENT_SIGNIN_CANDIDATES, slotsFor } from "../modules/client-library/client-library.sessions";

// A sign-in always does exactly CLIENT_SIGNIN_CANDIDATES (5) password-and-code checks, whatever number of accounts the email has, so
// the time it takes says nothing about how many exist (docs/client-accounts.md). The slots are the one place that says it.
describe("the slots of one sign-in", () => {
    it("are always 5, for 0 to 5 holders of credentials", () => {
        expect(CLIENT_SIGNIN_CANDIDATES).toBe(5);
        for (const holders of [0, 1, 2, 3, 4, 5]) expect(slotsFor(Array.from({ length: holders }, (_, n) => ({ n }))).length).toBe(5);
    });

    it("hold the real accounts first and a null for each place left", () => {
        expect(slotsFor(["a", "b"])).toEqual(["a", "b", null, null, null]);
        expect(slotsFor([])).toEqual([null, null, null, null, null]);
    });

    it("never hold more than 5, even for more holders", () => {
        expect(slotsFor(["a", "b", "c", "d", "e", "f", "g"])).toEqual(["a", "b", "c", "d", "e"]);
    });
});
