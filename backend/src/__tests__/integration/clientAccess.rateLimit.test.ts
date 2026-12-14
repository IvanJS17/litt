import { describe, expect, it, vi } from "vitest";
import request from "supertest";

// The limits of the client's sign-in and set-up (docs/client-accounts.md; rule 6 of AGENTS.md): per ACCOUNT and client address,
// with a higher limit per account across addresses, the address coming only from the configured chain of trusted proxies; and
// the attempts at the second factor of one invitation, whatever the address. A refusal says nothing about the account.
vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_SIGNIN_ACCOUNT_MAX = "3";
    process.env.RATE_LIMIT_CLIENT_SIGNIN_GLOBAL_MAX = "6";
    process.env.RATE_LIMIT_CLIENT_SIGNIN_WINDOW_MINUTES = "15";
    process.env.RATE_LIMIT_CLIENT_COMPLETE_MAX = "2";
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "1000";
    process.env.TRUST_PROXY_HOPS = "1";
});
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => ({
        from: () => {
            const builder: Record<string, unknown> = {};
            for (const name of ["select", "eq", "order", "limit", "in"]) builder[name] = () => builder;
            builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
            return builder;
        },
    })),
}));

import { app } from "../../app";

const ORIGIN = "http://localhost:3000";
const attempt = (email: string, forwarded: string) =>
    request(app).post("/client/session").set("Origin", ORIGIN).set("X-Forwarded-For", forwarded).send({ email, password: "una contraseña larga y mala", totp_code: "123456" });

describe("the client sign-in's limits", () => {
    it("allows three wrong attempts per account and address, then 429 with no word about the account; another address still gets its three", async () => {
        for (const claimed of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) expect((await attempt("ana@cliente.example", `${claimed}, 9.9.9.9`)).status).toBe(401);
        const limited = await attempt("ana@cliente.example", "4.4.4.4, 9.9.9.9");
        expect(limited.status).toBe(429);
        expect(limited.body.code).toBe("rate_limited");
        expect(JSON.stringify(limited.body)).not.toMatch(/ana@|cliente/);
        // Another address of the trusted chain has its own budget...
        expect((await attempt("ana@cliente.example", "4.4.4.4, 8.8.8.8")).status).toBe(401);
        expect((await attempt("ana@cliente.example", "4.4.4.4, 8.8.8.8")).status).toBe(401);
        expect((await attempt("ana@cliente.example", "4.4.4.4, 8.8.8.8")).status).toBe(401);
        expect((await attempt("ana@cliente.example", "4.4.4.4, 8.8.8.8")).status).toBe(429);
    });

    it("also limits the account across addresses (a higher limit), and another account is not affected", async () => {
        for (const address of ["7.7.7.1", "7.7.7.2", "7.7.7.3", "7.7.7.4", "7.7.7.5", "7.7.7.6"]) expect((await attempt("beto@cliente.example", `1.1.1.1, ${address}`)).status).toBe(401);
        expect((await attempt("beto@cliente.example", "1.1.1.1, 7.7.7.7")).status).toBe(429);
        expect((await attempt("carla@cliente.example", "1.1.1.1, 7.7.7.7")).status).toBe(401);
    });

    it("does not let a case or spacing change start a new count for the same account", async () => {
        for (const email of ["dora@cliente.example", " DORA@cliente.example ", "Dora@Cliente.example"]) expect((await attempt(email, "1.1.1.1, 6.6.6.6")).status).toBe(401);
        expect((await attempt("dora@cliente.example", "1.1.1.1, 6.6.6.6")).status).toBe(429);
    });

    it("does not let another Unicode form of the same address start a new count: the key is normalized as the account lookup is", async () => {
        // Full-width letters and «＠» are the same address after NFKC, which is how the account is found (lib/clientEmail.ts).
        for (const email of ["elsa@cliente.example", "ｅｌｓａ＠cliente.example", "ＥＬＳＡ@ｃｌｉｅｎｔｅ.example"]) expect((await attempt(email, "1.1.1.1, 6.6.6.7")).status).toBe(401);
        expect((await attempt("ｅｌｓａ@cliente.example", "1.1.1.1, 6.6.6.7")).status).toBe(429);
        // ...and across addresses too.
        for (const address of ["6.6.7.1", "6.6.7.2", "6.6.7.3"]) expect((await attempt("ｆｅｌｉｐｅ＠cliente.example", `1.1.1.1, ${address}`)).status).toBe(401);
        for (const address of ["6.6.7.4", "6.6.7.5", "6.6.7.6"]) expect((await attempt("felipe@cliente.example", `1.1.1.1, ${address}`)).status).toBe(401);
        expect((await attempt("felipe@cliente.example", "1.1.1.1, 6.6.7.8")).status).toBe(429);
    });
});

describe("the second factor of an invitation", () => {
    it("counts refused attempts per invitation whatever the address: two, then 429", async () => {
        const token = "B".repeat(43);
        const complete = (forwarded: string) => request(app).post(`/client/invitations/${token}/complete`).set("Origin", ORIGIN).set("X-Forwarded-For", forwarded).send({ password: "x", totp_code: "123456" });
        expect((await complete("1.1.1.1, 5.5.5.1")).status).toBe(404);
        expect((await complete("1.1.1.1, 5.5.5.2")).status).toBe(404);
        const limited = await complete("1.1.1.1, 5.5.5.3");
        expect(limited.status).toBe(429);
        expect(JSON.stringify(limited.body)).not.toContain(token);
    });
});
