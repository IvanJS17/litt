import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configureClientLocale } from "@mike/client";
import { SOURCE_LOCALE, SOURCE_MESSAGES, loadMessages } from "@litt/i18n";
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

describe("describeDecisionFailure in es-MX: never the server's English", () => {
    beforeEach(async () => configureClientLocale("es-MX", await loadMessages("es-MX")));
    afterEach(() => configureClientLocale(SOURCE_LOCALE, SOURCE_MESSAGES));

    it("a 403 without a code says its own sentence", () => {
        const error = new MikeApiError({ message: "You do not have permission to edit content in this project.", status: 403, code: null });
        expect(describeDecisionFailure(error)).toEqual({ message: "No tienes permiso para decidir cambios en este asunto.", tone: "gray" });
    });

    it("a 409 without a code and any other 4xx are Spanish too, gray only for refusal and conflict", () => {
        for (const [status, tone] of [[409, "gray"], [404, "amber"], [400, "amber"]] as const) {
            const out = describeDecisionFailure(new MikeApiError({ message: "Edit not found or already resolved", status, code: null }));
            expect(out.message).not.toMatch(/Edit|already|resolved/);
            expect(out.tone).toBe(tone);
        }
    });
});
