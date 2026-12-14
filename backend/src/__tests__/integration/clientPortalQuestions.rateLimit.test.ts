import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The limits of asking Donna through the portal (docs/client-accounts.md, C7-5; rule 6 of AGENTS.md): one question is one model call on
// the firm's key, so a lane per ACCOUNT (the session is known) and one per client ADDRESS (only the configured chain of trusted proxies
// says which). A refusal says nothing but «too many». Three per account and five per address here.
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_QUESTION_MAX = "3";
    process.env.RATE_LIMIT_CLIENT_QUESTION_ADDRESS_MAX = "5";
    process.env.RATE_LIMIT_CLIENT_QUESTION_WINDOW_MINUTES = "15";
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "1000000";
    process.env.RATE_LIMIT_GENERAL_MAX = "1000000";
    process.env.TRUST_PROXY_HOPS = "1";
    return { state: null as null | { db: unknown; tables: Record<string, Row[]> } };
});
vi.mock("../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => h.state!.db) }));

import { app } from "../../app";
import { setClientTermsVersionForTests } from "../../lib/clientTerms";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const MATTER = id(130);
const ORIGIN = "https://app.litt.example";
const TERMS = "2026-12-20";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const SESSIONS = { ana: "A".repeat(43), beto: "B".repeat(43), cleo: "C".repeat(43), dora: "D".repeat(43), eva: "E".repeat(43) };
const WHO = Object.keys(SESSIONS) as (keyof typeof SESSIONS)[];

// A question with no message id: the route refuses it (400) after the lane has counted it, so no model, no pieces, nothing else is needed.
const attempt = (who: keyof typeof SESSIONS, forwarded: string) =>
    request(app).post("/client/questions").set("Origin", ORIGIN).set("Cookie", `litt_client_session=${SESSIONS[who]}`).set("X-Forwarded-For", forwarded).send({ question: "¿Hola?" });

beforeEach(() => {
    vi.stubEnv("FRONTEND_URL", ORIGIN);
    setClientTermsVersionForTests(TERMS);
    const account = (n: number, person: number) => ({ id: id(600 + n), matter_id: MATTER, person_id: id(500 + person), email: `p${n}@cliente.example`, created_by: id(1), created_at: "2026-12-13T10:00:00Z" });
    h.state = memoryDb({
        workspaces: [{ id: id(110), organization_id: ORG }],
        matters: [{ id: MATTER, project_id: id(120), workspace_id: id(110), is_retainer: true, visibility: "private", status: "open" }],
        org_client_accounts_events: [{ organization_id: ORG, enabled: true, seq: 1 }],
        client_authorized_events: [1, 2, 3, 4, 5].map((n) => ({ seq: n, matter_id: MATTER, person_id: id(500 + n), action: "added", person_name: `P${n}`, role_title: null, phone_hashes: [], phone_last4: null, person_email: `p${n}@cliente.example`, actor_user_id: id(1), created_at: new Date().toISOString() })),
        client_accounts: [1, 2, 3, 4, 5].map((n) => account(n, n)),
        client_account_events: [],
        client_sessions: WHO.map((who, index) => ({
            id: id(701 + index), account_id: id(601 + index), token_hash: sha256(SESSIONS[who]),
            created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        })),
        client_session_revocations: [],
        client_terms_acceptances: [1, 2, 3, 4, 5].map((n) => ({ account_id: id(600 + n), version: TERMS })),
    });
});
afterEach(() => {
    setClientTermsVersionForTests(null);
    vi.unstubAllEnvs();
});

describe("the limits of asking Donna through the portal", () => {
    it("allows 3 questions per account, then 429 with a coded body that says nothing of the account; another account is not affected", async () => {
        for (let n = 0; n < 3; n += 1) expect((await attempt("ana", "1.1.1.1, 9.9.9.1")).status).toBe(400);
        const limited = await attempt("ana", "1.1.1.1, 9.9.9.2");
        expect(limited.status).toBe(429);
        expect(limited.body.code).toBe("rate_limited");
        expect(JSON.stringify(limited.body)).not.toMatch(/ana|cliente|account/i);
        // Another address does not give the same account a new budget: the lane is the account's.
        expect((await attempt("ana", "1.1.1.1, 9.9.9.3")).status).toBe(429);
        expect((await attempt("beto", "1.1.1.1, 9.9.9.4")).status).toBe(400);
    });

    it("also limits one client address (5), whoever asks from it, and the address is the one the trusted proxy saw, not the one the caller claims", async () => {
        for (let n = 0; n < 3; n += 1) expect((await attempt("cleo", "2.2.2.2, 8.8.8.8")).status).toBe(400);
        for (let n = 0; n < 2; n += 1) expect((await attempt("dora", "3.3.3.3, 8.8.8.8")).status).toBe(400);
        // Six requests from 8.8.8.8: the address lane answers before the account's lane would (Dora has asked only twice).
        const limited = await attempt("dora", "4.4.4.4, 8.8.8.8");
        expect(limited.status).toBe(429);
        expect(limited.body.code).toBe("rate_limited");
        // Another address of the trusted chain has its own budget, whatever the caller claims.
        expect((await attempt("eva", "8.8.8.8, 7.7.7.7")).status).toBe(400);
    });
});
