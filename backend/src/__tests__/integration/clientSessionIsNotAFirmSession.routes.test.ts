import { describe, expect, it, vi } from "vitest";
import request from "supertest";

// A client account is NOT a firm user (docs/client-accounts.md). With the REAL `requireAuth` (the identity service answers «no
// such user» for anything it is shown), a client's session cookie, and the token inside it sent as a bearer, open no firm route.
vi.hoisted(() => {
    process.env.SUPABASE_URL = "http://127.0.0.1:9";
    process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
});
const lookups = vi.hoisted(() => ({ tokens: [] as string[] }));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => ({
        auth: {
            getUser: async (token: string) => {
                lookups.tokens.push(token);
                return { data: { user: null }, error: { name: "AuthApiError", message: "invalid JWT", status: 401, code: "bad_jwt" } };
            },
        },
        from: () => {
            throw new Error("no table is read for a request that is not signed in");
        },
    })),
}));

import { app } from "../../app";

const TOKEN = "Zk3-client-session-token-0123456789abcdefghijkl";

describe("a client session never passes requireAuth", () => {
    it.each([
        ["GET", "/user/profile"],
        ["GET", "/projects"],
        ["GET", "/orgs"],
        ["GET", "/auth/session"],
    ])("%s %s is 401 with the client's cookie", async (method, path) => {
        const res = await request(app)[method.toLowerCase() as "get"](path).set("Cookie", `litt_client_session=${TOKEN}`);
        expect(res.status).toBe(401);
    });

    it("is 401 with the client's token sent as a bearer too, and the identity service is only asked about it, never believed", async () => {
        const res = await request(app).get("/user/profile").set("Authorization", `Bearer ${TOKEN}`).set("Cookie", `litt_client_session=${TOKEN}`);
        expect(res.status).toBe(401);
        expect(lookups.tokens).toContain(TOKEN);
    });
});
