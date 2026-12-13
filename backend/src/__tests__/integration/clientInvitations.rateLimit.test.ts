import { describe, expect, it, vi } from "vitest";
import request from "supertest";

// The public page of a client's invitation is limited per visitor address (docs/client-accounts.md; rule 6 of AGENTS.md):
// the address comes only from the configured chain of trusted proxies, so a header a client sets cannot start a new count,
// and a refusal says nothing about the token. The page's own behaviour is in clientInvitations.routes.test.ts.
vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "3";
    process.env.RATE_LIMIT_CLIENT_INVITATION_WINDOW_MINUTES = "15";
    process.env.TRUST_PROXY_HOPS = "1";
});
vi.mock("../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({ from: () => { throw new Error("no database in this test"); } })) }));

import { app } from "../../app";

const TOKEN = "A".repeat(43);
const page = (forwarded: string) => request(app).get(`/client/invitations/${TOKEN}`).set("X-Forwarded-For", forwarded);

describe("the invitation page's limiter", () => {
    it("counts per address of the trusted chain: three answers, then 429; a header the client sets starts no new count; another address is not affected", async () => {
        // The rightmost address is the one the proxy saw; everything left of it is the client's own claim.
        for (const claimed of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) expect((await page(`${claimed}, 9.9.9.9`)).status).toBe(404);
        const limited = await page("4.4.4.4, 9.9.9.9");
        expect(limited.status).toBe(429);
        expect(limited.body.code).toBeDefined();
        expect(JSON.stringify(limited.body)).not.toContain(TOKEN);
        expect((await page("4.4.4.4, 8.8.8.8")).status).toBe(404);
    });
});
