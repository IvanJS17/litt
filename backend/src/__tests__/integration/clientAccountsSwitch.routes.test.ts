import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The firm's switch «Cuentas de cliente» (docs/client-accounts.md, C7-1), over HTTP against an in-memory database:
// OFF by default, only the firm's owners and admins read and change it, every change is an insert-only record written
// before the answer, and asking for what is already in force records nothing. The second factor on the write is
// checked in membershipStepUp.test.ts and orgs.routes.stepUp.test.ts; the guard of the client routes in clientRouteGuard.test.ts.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]> },
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => h.state!.db),
}));
vi.mock("../../middleware/auth", async () => {
    const { authMock } = await import("../helpers/authMock.js");
    const mock = authMock();
    return {
        ...mock,
        requireAuth: (req: unknown, res: { locals: Record<string, unknown> }, next: () => void) =>
            mock.requireAuth(req, res, () => {
                res.locals.userId = h.caller.id;
                res.locals.userEmail = `${h.caller.id}@test.local`;
                next();
            }),
    };
});

import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";
import { isClientAccountsEnabled } from "../../lib/clientAccountsSwitch";
import { setClientTermsVersionForTests } from "../../lib/clientTerms";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const PERSONAL = id(101);
const OWNER = id(1);
const ADMIN = id(2);
const MEMBER = id(3);
const STRANGER = id(4);

const as = (userId: string) => {
    h.caller.id = userId;
};
const url = (org = ORG) => `/orgs/${org}/client-accounts`;
const events = () => h.state!.tables.org_client_accounts_events;

beforeEach(() => {
    // The published version is «pending» (legal has not delivered the text); these tests are about the switch itself.
    setClientTermsVersionForTests("2026-12-20");
    h.state = memoryDb(
        {
            organizations: [
                { id: ORG, kind: "team", personal_user_id: null, deleted_at: null },
                { id: PERSONAL, kind: "personal", personal_user_id: STRANGER, deleted_at: null },
            ],
            org_members: [
                { org_id: ORG, user_id: OWNER, role: "owner" },
                { org_id: ORG, user_id: ADMIN, role: "admin" },
                { org_id: ORG, user_id: MEMBER, role: "member" },
                { org_id: PERSONAL, user_id: STRANGER, role: "owner" },
            ],
            org_client_accounts_events: [],
        },
        {},
        { identity: { org_client_accounts_events: "seq" }, defaults: { org_client_accounts_events: () => ({ created_at: new Date().toISOString() }) } },
    );
});

describe("the firm's switch while the client terms are pending", () => {
    it("refuses to turn ON (409 client_terms_pending), records nothing, and still turns OFF what is on", async () => {
        as(OWNER);
        setClientTermsVersionForTests(null);
        const refused = await request(app).put(url()).send({ client_accounts: true });
        expect([refused.status, refused.body.code]).toEqual([409, "client_terms_pending"]);
        expect(events()).toHaveLength(0);
        expect((await request(app).get(url())).body).toEqual({ client_accounts: false });
        // Asking for OFF while OFF is fine, and a firm that had it ON can always turn it OFF.
        expect((await request(app).put(url()).send({ client_accounts: false })).status).toBe(200);
        setClientTermsVersionForTests("2026-12-20");
        await request(app).put(url()).send({ client_accounts: true });
        setClientTermsVersionForTests(null);
        const off = await request(app).put(url()).send({ client_accounts: false });
        expect([off.status, off.body]).toEqual([200, { client_accounts: false }]);
        expect(events().map((row) => row.enabled)).toEqual([true, false]);
    });
});

describe("the firm's switch «Cuentas de cliente»", () => {
    it("is OFF for a firm that never touched it", async () => {
        as(OWNER);
        const res = await request(app).get(url());
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ client_accounts: false });
        expect(await isClientAccountsEnabled(h.state!.db as never, ORG)).toBe(false);
        expect(events()).toHaveLength(0);
    });

    it.each([["the owner", OWNER], ["an administrator", ADMIN]])("%s turns it on and off, and each change is one record with who made it", async (_label, who) => {
        as(who);
        const on = await request(app).put(url()).send({ client_accounts: true });
        expect(on.status).toBe(200);
        expect(on.body).toEqual({ client_accounts: true });
        expect((await request(app).get(url())).body).toEqual({ client_accounts: true });
        const off = await request(app).put(url()).send({ client_accounts: false });
        expect(off.body).toEqual({ client_accounts: false });
        expect(events().map((row) => [row.organization_id, row.enabled, row.actor_user_id])).toEqual([[ORG, true, who], [ORG, false, who]]);
        expect(await isClientAccountsEnabled(h.state!.db as never, ORG)).toBe(false);
    });

    it("records nothing when it is asked for what is already in force", async () => {
        as(OWNER);
        await request(app).put(url()).send({ client_accounts: false });
        await request(app).put(url()).send({ client_accounts: true });
        await request(app).put(url()).send({ client_accounts: true });
        expect(events()).toHaveLength(1);
    });

    it("is neither read nor changed by an ordinary member", async () => {
        as(MEMBER);
        expect((await request(app).get(url())).status).toBe(403);
        expect((await request(app).put(url()).send({ client_accounts: true })).status).toBe(403);
        expect(events()).toHaveLength(0);
    });

    it("answers as if the firm did not exist to someone who is not in it, and for a personal organization", async () => {
        as(STRANGER);
        expect((await request(app).get(url())).status).toBe(404);
        expect((await request(app).put(url()).send({ client_accounts: true })).status).toBe(404);
        expect((await request(app).put(url(PERSONAL)).send({ client_accounts: true })).status).toBe(404);
        expect(events()).toHaveLength(0);
    });

    it("refuses a body that is not a plain true or false", async () => {
        as(OWNER);
        for (const body of [{}, { client_accounts: "true" }, { client_accounts: 1 }, { client_accounts: null }]) {
            expect((await request(app).put(url()).send(body)).status, JSON.stringify(body)).toBe(400);
        }
        expect(events()).toHaveLength(0);
    });

    it("the newest record is the one in force", async () => {
        events().push(
            { organization_id: ORG, enabled: true, seq: 1 },
            { organization_id: ORG, enabled: false, seq: 2 },
            { organization_id: id(999), enabled: true, seq: 3 },
        );
        expect(await isClientAccountsEnabled(h.state!.db as never, ORG)).toBe(false);
        events().push({ organization_id: ORG, enabled: true, seq: 4 });
        expect(await isClientAccountsEnabled(h.state!.db as never, ORG)).toBe(true);
    });
});
