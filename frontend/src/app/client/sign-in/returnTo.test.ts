import { describe, expect, it } from "vitest";
import { signInReturn } from "./returnTo";

describe("where a client goes after signing in", () => {
    it("goes back to the consent page of their own AI app, and to the portal for anything else", () => {
        const consent = "/client/connect/authorize?request=abc_DEF-123";
        expect(signInReturn(`?next=${encodeURIComponent(consent)}`)).toBe(consent);
        expect(signInReturn("")).toBe("/client");
        for (const bad of [
            "https://evil.example/client/connect/authorize?request=abc",
            "//evil.example",
            "/client/connect/authorize?request=abc&x=1",
            "/client/connect/authorize?request=",
            "/client/connect/authorize?request=a b",
            "/projects",
            "javascript:alert(1)",
            `/client/connect/authorize?request=${"a".repeat(201)}`,
        ])
            expect(signInReturn(`?next=${encodeURIComponent(bad)}`), bad).toBe("/client");
    });
});
