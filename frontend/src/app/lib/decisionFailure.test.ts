import { describe, expect, it } from "vitest";
import { MikeApiError } from "@/app/lib/mikeApi";
import { describeDecisionFailure } from "./decisionFailure";

const refusal = (status: number, code: string | null = null) => new MikeApiError({ message: "You cannot change this document", status, code });

describe("describeDecisionFailure: what a failed accept/reject says, never red, never raw", () => {
    it("a refusal (403) and a conflict (409) are gray and spoken through describeError", () => {
        for (const status of [403, 409]) {
            const out = describeDecisionFailure(refusal(status));
            expect(out.tone).toBe("gray");
            expect(out.message.length).toBeGreaterThan(10);
            expect(out.message).not.toMatch(/MikeApiError|\bx\b|undefined/);
        }
    });

    it("anything else (server, network, unknown) is amber and still a sentence", () => {
        for (const error of [refusal(500), refusal(503), new TypeError("Failed to fetch"), "boom"]) {
            const out = describeDecisionFailure(error);
            expect(out.tone).toBe("amber");
            expect(out.message.length).toBeGreaterThan(10);
            expect(out.message).not.toContain("boom");
        }
    });
});
