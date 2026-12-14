import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// A client's person turns an invitation into access (docs/client-accounts.md, C7-4), over HTTP against an in-memory database
// and the REAL access checks: the second factor's secret, completing the invitation (password, code, client terms), signing in
// with ONE generic failure, the session cookie, the account being judged on every request (removal, the firm's switch), the
// client terms moving, re-invitation replacing the credentials, and the Origin check. What the database does itself
// (constraints, the triggers, privileges) is clientAccess.postgres.test.ts; the memory database stands in for its triggers below.
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_INVITE_MAX = "1000";
    process.env.RATE_LIMIT_CLIENT_SIGNIN_ACCOUNT_MAX = "1000";
    process.env.RATE_LIMIT_CLIENT_SIGNIN_GLOBAL_MAX = "1000";
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "1000";
    process.env.RATE_LIMIT_CLIENT_COMPLETE_MAX = "1000";
    return {
        caller: { id: "" },
        state: null as null | { db: unknown; tables: Record<string, Row[]>; failNext: (table: string, op: string, error: unknown) => void },
    };
});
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
import { registerClientInvitationTransport, type ClientInvitationMessage } from "../../lib/clientInvitationMail";
import { totpCodeForStep, totpStepAt, verifyClientPassword } from "../../lib/clientCredentials";
import { setClientTermsVersionForTests } from "../../lib/clientTerms";
import { decryptString } from "../../lib/mcp/client";
import { clientCookieOptions } from "../../middleware/clientSession";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const MATTER = id(130);
const OWNER = id(1);
const EDITOR = id(2);
const FIRM = "Despacho Aurora";
const ORIGIN = "https://app.litt.example";
const TERMS = "2026-12-20";
const PASSWORD = "una contraseña larga y buena";
const ANA = { name: "Ana Pérez", whatsapp_number: "+52 1 55 1234 5678", email: "  Ana.Perez@Cliente.Example " };
const ANA_EMAIL = "ana.perez@cliente.example";

const tables = () => h.state!.tables;
const people = `/projects/${PROJECT}/client-library/people`;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const switchTo = (enabled: boolean) =>
    tables().org_client_accounts_events.push({ organization_id: ORG, enabled, actor_user_id: OWNER, seq: tables().org_client_accounts_events.length + 1, created_at: new Date().toISOString() });

let outbox: (ClientInvitationMessage & { to: string })[] = [];
const tokenOf = (message: ClientInvitationMessage) => message.text.match(/\/client\/invitation\/([A-Za-z0-9_-]{43})/)![1];
const post = (path: string) => request(app).post(path).set("Origin", ORIGIN);
const codeNow = (secret: string, offset = 0) => totpCodeForStep(secret, totpStepAt(Date.now()) + offset);
const cookieOf = (res: { headers: Record<string, unknown> }): string | null => {
    const header = ([] as string[]).concat((res.headers["set-cookie"] as string[] | string | undefined) ?? []).find((c) => c.startsWith("litt_client_session="));
    return header ?? null;
};
const tokenFromCookie = (res: { headers: Record<string, unknown> }) => cookieOf(res)!.split(";")[0].split("=")[1];

/** The person added and invited by the lawyer: the token of the invitation just mailed and the account. */
async function invited(body: object = ANA) {
    h.caller.id = EDITOR;
    const added = await request(app).post(people).send(body);
    expect(added.status).toBe(200);
    const sent = await request(app).post(`${people}/${added.body.person_id}/invite`);
    expect(sent.status).toBe(200);
    return { personId: added.body.person_id as string, token: tokenOf(outbox.at(-1)!) };
}
const totp = (token: string) => post(`/client/invitations/${token}/totp`).send({});
const complete = (token: string, body: Record<string, unknown>) => post(`/client/invitations/${token}/complete`).send(body);
/** The whole set-up: invitation, secret, completion. */
async function setUp(password = PASSWORD) {
    const { personId, token } = await invited();
    const setup = await totp(token);
    expect(setup.status).toBe(200);
    const secret = setup.body.secret as string;
    // The step before now's: the first sign-in uses now's, which a code that was used once cannot be (it works once).
    const done = await complete(token, { password, totp_code: codeNow(secret, -1), accepted_terms_version: TERMS });
    expect(done.status).toBe(200);
    return { personId, token, secret, done, session: tokenFromCookie(done) };
}
const signIn = (body: Record<string, unknown>) => post("/client/session").send(body);
const me = (session: string) => request(app).get("/client/me").set("Cookie", `litt_client_session=${session}`);
const account = () => tables().client_accounts[0];
/** The secret of the second factor the person set up (what their authenticator holds). */
const secretOf = () => {
    const row = tables().client_account_totp_setups.at(-1)!;
    return decryptString(row.secret_encrypted as string, row.secret_iv as string, row.secret_tag as string)!;
};
/** A new invitation for the same person. */
async function reinvite(personId: string) {
    h.caller.id = EDITOR;
    expect((await request(app).post(`${people}/${personId}/invite`)).status).toBe(200);
    return { token: tokenOf(outbox.at(-1)!) };
}

beforeEach(() => {
    // The second factor is a function of the 30 s step, and these tests compute codes and expected steps from `Date.now()` at
    // different instants: with the real clock a run that crossed a step boundary mid-test failed by one step (it stopped
    // a deploy). Pin the clock (Date only) to the middle of a step so no test can cross one; tests that move time do it
    // explicitly with `vi.setSystemTime`.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Math.floor(Date.now() / 30000) * 30000 + 15000);
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "test-secret-for-the-client-totp");
    vi.stubEnv("FRONTEND_URL", ORIGIN);
    setClientTermsVersionForTests(TERMS);
    outbox = [];
    registerClientInvitationTransport(async (message) => void outbox.push(message));
    const team = (members: [string, string][]) => members.map(([user_id, role]) => ({ matter_id: MATTER, project_id: PROJECT, user_id, role, status: "active" }));
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, name: FIRM, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR].map((user_id) => ({ org_id: ORG, user_id, role: "member" })),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [{ id: PROJECT, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null }],
            matters: [{ id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Iguala Secreta del Cliente", is_retainer: true, visibility: "private", status: "open" }],
            matter_memberships: team([[OWNER, "matter_owner"], [EDITOR, "editor"]]),
            user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
            training_stages: [],
            org_client_accounts_events: [{ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 1 }],
            client_authorized_events: [],
            client_accounts: [],
            client_account_events: [],
            client_account_invitations: [],
            client_account_invitation_events: [],
            client_account_totp_setups: [],
            client_account_credentials: [],
            client_terms_acceptances: [],
            client_sessions: [],
            client_session_revocations: [],
            client_account_totp_uses: [],
        },
        { private_matter_denied_project_ids: () => [] },
        {
            maxRows: 1000,
            identity: { client_authorized_events: "seq", client_account_invitation_events: "seq", client_account_credentials: "seq", client_session_revocations: "seq", client_terms_acceptances: "seq", client_account_totp_uses: "seq" },
            unique: {
                client_accounts: ["person_id"],
                client_account_totp_setups: ["invitation_id"],
                client_account_credentials: ["invitation_id"],
                client_session_revocations: ["session_id"],
                client_terms_acceptances: ["account_id", "version"],
                client_account_totp_uses: ["account_id", "step"],
            },
            defaults: Object.fromEntries(
                ["client_authorized_events", "client_accounts", "client_account_invitations", "client_account_invitation_events", "client_account_events", "client_account_totp_setups", "client_account_credentials", "client_terms_acceptances", "client_session_revocations"].map(
                    (table) => [table, () => ({ created_at: new Date().toISOString() })],
                ),
            ),
            // What the database does in the same statement as the credentials (20261213_08): the invitation must be open, its «used»
            // event is written (one end per invitation), and the account's open sessions are revoked.
            triggers: {
                client_account_credentials: (row, all) => {
                    const invitation = all.client_account_invitations.find((i) => i.id === row.invitation_id && i.account_id === row.account_id);
                    if (!invitation || new Date(invitation.expires_at as string).getTime() <= Date.now()) return { code: "23514", message: "the invitation is past its expiry" };
                    if (all.client_account_invitation_events.some((e) => e.invitation_id === row.invitation_id && ["revoked", "expired", "used"].includes(e.action as string)))
                        return { code: "23505", message: "duplicate key value violates unique constraint ended_once" };
                    all.client_account_invitation_events.push({ id: crypto.randomUUID(), seq: all.client_account_invitation_events.length + 1, invitation_id: row.invitation_id, account_id: row.account_id, action: "used", reason: null, actor_user_id: null, created_at: new Date().toISOString() });
                    for (const session of all.client_sessions.filter((s) => s.account_id === row.account_id))
                        if (!all.client_session_revocations.some((r) => r.session_id === session.id))
                            all.client_session_revocations.push({ id: crypto.randomUUID(), seq: all.client_session_revocations.length + 1, session_id: session.id, account_id: row.account_id, reason: "credentials_reset", created_at: new Date().toISOString() });
                },
            },
        },
    );
});
afterEach(() => {
    registerClientInvitationTransport(null);
    setClientTermsVersionForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

describe("the secret of the second factor", () => {
    it("is made for the invitation, shown as a secret, an otpauth URI naming the firm and a QR code, and is the same on every reload", async () => {
        const { token } = await invited();
        const first = await totp(token);
        expect(first.status).toBe(200);
        expect(first.body).toMatchObject({ terms_version: TERMS, firm_name: FIRM });
        expect(first.body.secret).toMatch(/^[A-Z2-7]{32}$/);
        expect(first.body.otpauth_uri).toBe(`otpauth://totp/LiTT%20(${encodeURIComponent(FIRM)})?secret=${first.body.secret}&issuer=LiTT&algorithm=SHA1&digits=6&period=30`);
        expect(first.body.otpauth_uri).not.toContain("cliente.example");
        expect(first.body.qr_code).toMatch(/^data:image\/svg\+xml;base64,/);
        expect((await totp(token)).body).toEqual(first.body);
        expect(tables().client_account_totp_setups).toHaveLength(1);
    });

    it("is stored encrypted and bound to the invitation, never in the clear", async () => {
        const { token } = await invited();
        const { body } = await totp(token);
        const row = tables().client_account_totp_setups[0];
        expect(row.invitation_id).toBe(tables().client_account_invitations[0].id);
        expect(JSON.stringify(row)).not.toContain(body.secret);
        expect(decryptString(row.secret_encrypted as string, row.secret_iv as string, row.secret_tag as string)).toBe(body.secret);
    });

    it("answers as a route that does not exist for a token that names nothing and for a firm with the switch off, and writes nothing", async () => {
        const { token } = await invited();
        expect((await totp("A".repeat(43))).status).toBe(404);
        switchTo(false);
        expect((await totp(token)).status).toBe(404);
        expect(tables().client_account_totp_setups).toHaveLength(0);
    });

    it("is refused while the client terms are pending (409), writing nothing", async () => {
        const { token } = await invited();
        setClientTermsVersionForTests(null);
        const res = await totp(token);
        expect([res.status, res.body.code]).toEqual([409, "client_terms_pending"]);
        expect(tables().client_account_totp_setups).toHaveLength(0);
    });

    it("is not given for an invitation that was replaced, used or expired", async () => {
        const { personId, token } = await invited();
        h.caller.id = EDITOR;
        await request(app).post(`${people}/${personId}/invite`);
        const res = await totp(token);
        expect([res.status, res.body.code]).toEqual([409, "client_invitation_not_open"]);
    });
});

describe("completing an invitation", () => {
    it("sets the credentials, uses the invitation up, records the terms, starts a session and answers with no secret", async () => {
        const { done, secret, token } = await setUp();
        expect(done.body).toEqual({ signed_in: true });
        expect(JSON.stringify(done.body)).not.toContain(secret);
        // The password is a scrypt hash; the secret of the second factor is the one shown, encrypted.
        const credentials = tables().client_account_credentials;
        expect(credentials).toHaveLength(1);
        expect(String(credentials[0].password_hash)).toMatch(/^scrypt\$32768\$8\$1\$/);
        expect(JSON.stringify(credentials[0])).not.toContain(PASSWORD);
        expect(JSON.stringify(credentials[0])).not.toContain(secret);
        expect(await verifyClientPassword(PASSWORD, credentials[0].password_hash as string)).toBe(true);
        // The invitation is used: its «used» event, and its page says so.
        expect(tables().client_account_invitation_events.filter((e) => e.action === "used")).toHaveLength(1);
        expect((await request(app).get(`/client/invitations/${token}`)).body).toEqual({ state: "used", firm_name: FIRM });
        // The acceptance of the client terms, with the version.
        expect(tables().client_terms_acceptances.map((r) => [r.account_id, r.version])).toEqual([[account().id, TERMS]]);
        // Only the hash of the session's token is stored.
        const session = tables().client_sessions[0];
        expect(session.token_hash).toBe(sha256(tokenFromCookie(done)));
        expect(JSON.stringify(tables().client_sessions)).not.toContain(tokenFromCookie(done));
    });

    it("sets a cookie that is HttpOnly, SameSite=Strict, scoped to what the browser sees (/api/client) and lasts 7 days at most", async () => {
        const { done } = await setUp();
        const cookie = cookieOf(done)!;
        expect(cookie).toMatch(/^litt_client_session=[A-Za-z0-9_-]{43};/);
        expect(cookie).toContain("Path=/api/client");
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain("SameSite=Strict");
        // Secure outside tests and development: tested on the options below.
        const expires = new Date(/Expires=([^;]+)/.exec(cookie)![1]).getTime();
        expect(expires - Date.now()).toBeGreaterThan(6.99 * 24 * 3600 * 1000);
        expect(expires - Date.now()).toBeLessThanOrEqual(7 * 24 * 3600 * 1000 + 1000);
        expect(Date.parse(tables().client_sessions[0].expires_at as string) - Date.parse(tables().client_sessions[0].created_at as string)).toBe(7 * 24 * 3600 * 1000);
    });

    it("sets Secure in production", async () => {
        vi.stubEnv("NODE_ENV", "production");
        expect(clientCookieOptions()).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", path: "/api/client" });
        vi.stubEnv("NODE_ENV", "test");
        expect(clientCookieOptions().secure).toBe(false);
    });

    it("refuses a password that breaks the policy (12 to 128 characters, not the email), writing nothing", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        for (const [password, reason] of [["corta", "too_short"], ["x".repeat(129), "too_long"], [ANA_EMAIL, "same_as_email"], [undefined, "not_text"]] as const) {
            const res = await complete(token, { password, totp_code: codeNow(secret), accepted_terms_version: TERMS });
            expect([res.status, res.body.code, res.body.params]).toEqual([400, "client_password_invalid", { reason }]);
        }
        expect(tables().client_account_credentials).toHaveLength(0);
        expect(tables().client_account_invitation_events.some((e) => e.action === "used")).toBe(false);
    });

    it("refuses a wrong or missing code of the second factor, and the invitation stays open", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        const right = codeNow(secret);
        for (const totp_code of [right === "000000" ? "000001" : "000000", "12345", undefined, codeNow(secret, 3)]) {
            const res = await complete(token, { password: PASSWORD, totp_code, accepted_terms_version: TERMS });
            expect([res.status, res.body.code]).toEqual([400, "client_totp_code_invalid"]);
        }
        expect(tables().client_account_credentials).toHaveLength(0);
        expect((await request(app).get(`/client/invitations/${token}`)).body.state).toBe("valid");
        expect((await complete(token, { password: PASSWORD, totp_code: right, accepted_terms_version: TERMS })).status).toBe(200);
    });

    it("accepts the code one step either side of now (the clock of a phone is never exact)", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        expect((await complete(token, { password: PASSWORD, totp_code: codeNow(secret, -1), accepted_terms_version: TERMS })).status).toBe(200);
    });

    it("needs the secret to have been asked for, and the CURRENT client terms version", async () => {
        const { token } = await invited();
        const early = await complete(token, { password: PASSWORD, totp_code: "123456", accepted_terms_version: TERMS });
        expect([early.status, early.body.code]).toEqual([409, "client_totp_not_started"]);
        const secret = (await totp(token)).body.secret as string;
        for (const accepted_terms_version of ["2020-01-01", "pending", undefined, ""]) {
            const res = await complete(token, { password: PASSWORD, totp_code: codeNow(secret), accepted_terms_version });
            expect([res.status, res.body.code]).toEqual([400, "client_terms_version_mismatch"]);
        }
        expect(tables().client_terms_acceptances).toHaveLength(0);
        expect(tables().client_account_credentials).toHaveLength(0);
    });

    it("is refused while the client terms are pending, even when the version sent is «pending»", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        setClientTermsVersionForTests(null);
        const res = await complete(token, { password: PASSWORD, totp_code: codeNow(secret), accepted_terms_version: "pending" });
        expect([res.status, res.body.code]).toEqual([409, "client_terms_pending"]);
        expect(tables().client_account_credentials).toHaveLength(0);
        expect(tables().client_terms_acceptances).toHaveLength(0);
    });

    it("is single use: the same invitation completed again is refused, and nothing more is written", async () => {
        const { token, secret } = await setUp();
        const again = await complete(token, { password: "otra contraseña larga y buena", totp_code: codeNow(secret), accepted_terms_version: TERMS });
        expect([again.status, again.body.code]).toEqual([409, "client_invitation_not_open"]);
        expect(cookieOf(again)).toBeNull();
        expect(tables().client_account_credentials).toHaveLength(1);
        expect(tables().client_sessions).toHaveLength(1);
        expect(tables().client_account_invitation_events.filter((e) => e.action === "used")).toHaveLength(1);
        expect((await totp(token)).status).toBe(409);
    });

    it("is refused past the expiry (72 hours), for a replaced invitation and for a firm with the switch off, writing nothing", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        const body = { password: PASSWORD, totp_code: codeNow(secret), accepted_terms_version: TERMS };
        switchTo(false);
        expect((await complete(token, body)).status).toBe(404);
        switchTo(true);
        vi.setSystemTime(Date.now() + 72 * 3600 * 1000);
        const late = await complete(token, { ...body, totp_code: codeNow(secret) });
        expect([late.status, late.body.code]).toEqual([409, "client_invitation_not_open"]);
        expect(tables().client_account_credentials).toHaveLength(0);
        expect(tables().client_sessions).toHaveLength(0);
    });

    it("does not leave a half-done set-up when the database refuses the credentials (used at the same moment)", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        // Another request used the invitation between the read and the write: the database refuses the second «used» (unique index).
        h.state!.failNext("client_account_credentials", "insert", { code: "23505", message: "duplicate key value" });
        const res = await complete(token, { password: PASSWORD, totp_code: codeNow(secret), accepted_terms_version: TERMS });
        expect([res.status, res.body.code]).toEqual([409, "client_invitation_not_open"]);
        expect(tables().client_account_credentials).toHaveLength(0);
        expect(tables().client_terms_acceptances).toHaveLength(0);
        expect(tables().client_sessions).toHaveLength(0);
    });
});

describe("signing in", () => {
    it("starts a session for the right email, password and code, and the landing says the firm and the person, nothing of the matter", async () => {
        const { secret } = await setUp();
        const res = await signIn({ email: "  ANA.PEREZ@cliente.example ", password: PASSWORD, totp_code: codeNow(secret) });
        expect([res.status, res.body]).toEqual([200, { signed_in: true }]);
        expect(cookieOf(res)).toContain("Path=/api/client");
        expect(tables().client_sessions).toHaveLength(2);
        const landing = await me(tokenFromCookie(res));
        expect([landing.status, landing.body]).toEqual([200, { firm_name: FIRM, name: "Ana Pérez" }]);
        expect(landing.headers["cache-control"]).toContain("no-store");
        expect(JSON.stringify(landing.body)).not.toContain("Iguala");
    });

    it("gives ONE answer for any wrong field: a wrong email, an unknown email, a wrong password, a wrong code, a missing field, an account with no credentials", async () => {
        const { secret } = await setUp();
        const good = { email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret) };
        const wrongCode = codeNow(secret) === "000000" ? "000001" : "000000";
        const attempts: Record<string, unknown>[] = [
            { ...good, email: "otra@cliente.example" },
            { ...good, email: "not an email" },
            { ...good, password: "una contraseña larga y mala" },
            { ...good, totp_code: wrongCode },
            { ...good, password: undefined },
            { ...good, totp_code: undefined },
            { ...good, email: undefined },
            {},
        ];
        const answers = [];
        for (const body of attempts) {
            const res = await signIn(body);
            answers.push([res.status, res.body]);
            expect(cookieOf(res)).toBeNull();
        }
        expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
        expect(answers[0][0]).toBe(401);
        expect(JSON.stringify(answers[0])).not.toMatch(/exists|unknown|no account/i);
        expect(tables().client_sessions).toHaveLength(1);
    });

    it("answers the same for an account that has no credentials yet (invited, not completed)", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        const res = await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret) });
        const unknown = await signIn({ email: "nadie@cliente.example", password: PASSWORD, totp_code: codeNow(secret) });
        expect([res.status, res.body]).toEqual([unknown.status, unknown.body]);
        expect(res.status).toBe(401);
    });

    it("answers the same, with the right credentials, when the person was removed or the firm's switch is off", async () => {
        const { secret, personId } = await setUp();
        const good = () => ({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret) });
        const wrong = await signIn({ ...good(), password: "una contraseña larga y mala" });
        switchTo(false);
        const off = await signIn(good());
        expect([off.status, off.body]).toEqual([wrong.status, wrong.body]);
        switchTo(true);
        expect((await signIn(good())).status).toBe(200);
        h.caller.id = EDITOR;
        expect((await request(app).delete(`${people}/${personId}`)).status).toBe(200);
        const removed = await signIn(good());
        expect([removed.status, removed.body]).toEqual([wrong.status, wrong.body]);
        expect(cookieOf(removed)).toBeNull();
    });

    it("reports nothing it was given: no password, code, email or token in a failure's body", async () => {
        await setUp();
        const res = await signIn({ email: ANA_EMAIL, password: "secreto-que-no-debe-salir", totp_code: "654321" });
        expect(JSON.stringify(res.body)).not.toMatch(/secreto-que-no-debe-salir|654321|cliente\.example/);
    });
});

describe("a code of the second factor works once", () => {
    const credentials = (secret: string, offset: number) => ({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret, offset) });

    it("signing in twice with the same code, inside its window, is refused the second time with the one generic answer, and no session starts", async () => {
        const { secret } = await setUp();
        const first = await signIn(credentials(secret, 0));
        expect(first.status).toBe(200);
        const second = await signIn(credentials(secret, 0));
        const wrong = await signIn({ ...credentials(secret, 0), password: "otra contraseña larga y buena" });
        expect([second.status, second.body]).toEqual([wrong.status, wrong.body]);
        expect(second.status).toBe(401);
        expect(cookieOf(second)).toBeNull();
        expect(tables().client_sessions).toHaveLength(2);
        expect(tables().client_account_totp_uses.map((u) => u.step)).toEqual([totpStepAt(Date.now()) - 1, totpStepAt(Date.now())]);
    });

    // The race is decided by the database, not by this test's in-memory stand-in: the unique index of `client_account_totp_uses`
    // (account, step) lets only ONE of two concurrent inserts of the same step through, which is proved against PostgreSQL in
    // clientAccess.postgres.test.ts («client_account_totp_uses_step_unique»). Here, the memory database stands in for that index
    // (`unique` above) to show what the code does with the loser: the one generic 401, no second session and no second use.
    it("two sign-ins sent at the same moment with the same code: exactly one starts a session, the other gets the one generic answer", async () => {
        const { secret } = await setUp();
        const usesBefore = tables().client_account_totp_uses.length;
        const sessionsBefore = tables().client_sessions.length;
        const answers = await Promise.all([signIn(credentials(secret, 0)), signIn(credentials(secret, 0))]);
        expect(answers.map((a) => a.status).sort()).toEqual([200, 401]);
        expect(tables().client_account_totp_uses.length - usesBefore).toBe(1);
        expect(tables().client_sessions.length - sessionsBefore).toBe(1);
    });

    it("an older code that is still inside the window is refused after a newer one was used; the next code is accepted", async () => {
        const { secret } = await setUp();
        expect((await signIn(credentials(secret, 1))).status).toBe(200);
        expect((await signIn(credentials(secret, 0))).status).toBe(401);
        expect((await signIn(credentials(secret, 1))).status).toBe(401);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + 30_000);
        expect((await signIn(credentials(secret, 1))).status).toBe(200);
    });

    it("a wrong password does not burn the code: the right one signs in right after", async () => {
        const { secret } = await setUp();
        expect((await signIn({ ...credentials(secret, 0), password: "otra contraseña larga y buena" })).status).toBe(401);
        expect(tables().client_account_totp_uses).toHaveLength(1);
        expect((await signIn(credentials(secret, 0))).status).toBe(200);
    });

    it("completing an invitation uses its code up: the code that set the account up cannot sign in, nor complete a second time", async () => {
        const { token, secret } = await invited().then(async (i) => ({ token: i.token, secret: (await totp(i.token)).body.secret as string }));
        const code = codeNow(secret);
        expect((await complete(token, { password: PASSWORD, totp_code: code, accepted_terms_version: TERMS })).status).toBe(200);
        expect(tables().client_account_totp_uses.map((u) => u.step)).toEqual([totpStepAt(Date.now())]);
        expect((await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: code })).status).toBe(401);
        expect((await signIn(credentials(secret, 1))).status).toBe(200);
    });

    it("a code that was used at a sign-in cannot complete a later invitation of the same account (same refusal as a wrong code)", async () => {
        const first = await setUp();
        expect((await signIn(credentials(first.secret, 0))).status).toBe(200);
        const fresh = await reinvite(first.personId);
        const secret = (await totp(fresh.token)).body.secret as string;
        const refused = await complete(fresh.token, { password: PASSWORD, totp_code: codeNow(secret, 0), accepted_terms_version: TERMS });
        const wrong = await complete(fresh.token, { password: PASSWORD, totp_code: "000000", accepted_terms_version: TERMS });
        expect([refused.status, refused.body.code]).toEqual([wrong.status, wrong.body.code]);
        expect(tables().client_account_credentials).toHaveLength(1);
        expect((await complete(fresh.token, { password: PASSWORD, totp_code: codeNow(secret, 1), accepted_terms_version: TERMS })).status).toBe(200);
    });
});

describe("the session", () => {
    it("is needed: no cookie, a made-up token and a token of the right shape that names nothing are all 401", async () => {
        await setUp();
        expect((await request(app).get("/client/me")).status).toBe(401);
        expect((await me("short")).status).toBe(401);
        const res = await me("A".repeat(43));
        expect([res.status, res.body.code]).toEqual([401, "client_session_required"]);
    });

    it("never accepts a firm user's credentials: an Authorization header or a firm cookie is not a client session", async () => {
        await setUp();
        const res = await request(app).get("/client/me").set("Authorization", `Bearer ${"A".repeat(43)}`).set("Cookie", "mike-session=abc; __Host-mike-session=abc");
        expect(res.status).toBe(401);
        expect(res.body.code).toBe("client_session_required");
    });

    it("ends at the very next request when the person is removed, and does not come back when they are added again", async () => {
        const { session, personId } = await setUp();
        expect((await me(session)).status).toBe(200);
        h.caller.id = EDITOR;
        expect((await request(app).delete(`${people}/${personId}`)).status).toBe(200);
        const after = await me(session);
        expect([after.status, after.body.code]).toEqual([401, "client_session_required"]);
        expect(after.headers["set-cookie"]?.[0]).toContain("litt_client_session=;");
        expect(tables().client_session_revocations.map((r) => r.reason)).toEqual(["account_unusable"]);
    });

    it("ends at the next request when the firm's switch is turned off, and stays ended when it is turned on again", async () => {
        const { session } = await setUp();
        switchTo(false);
        expect((await me(session)).status).toBe(401);
        switchTo(true);
        expect((await me(session)).status).toBe(401);
        expect(tables().client_session_revocations.map((r) => r.reason)).toEqual(["account_unusable"]);
    });

    it("ends when the matter is archived, and signing in is refused too", async () => {
        const { session, secret } = await setUp();
        tables().matters[0].status = "archived";
        expect((await me(session)).status).toBe(401);
        expect((await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret) })).status).toBe(401);
    });

    it("ends when the person's 12 months of authorization are over", async () => {
        const { session } = await setUp();
        // The authorization was confirmed more than 12 months ago.
        for (const event of tables().client_authorized_events) event.created_at = new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString();
        expect((await me(session)).status).toBe(401);
        expect(tables().client_session_revocations.map((r) => r.reason)).toEqual(["account_unusable"]);
    });

    it("ends after 12 hours idle, and after 7 days absolute even when it keeps being used", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { session, secret } = await setUp();
        vi.setSystemTime(Date.now() + 11 * 3600 * 1000);
        expect((await me(session)).status).toBe(200);
        vi.setSystemTime(Date.now() + 11 * 3600 * 1000);
        expect((await me(session)).status).toBe(200);
        vi.setSystemTime(Date.now() + 12 * 3600 * 1000);
        expect((await me(session)).status).toBe(401);

        const second = await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret) });
        expect(second.status).toBe(200);
        const token = tokenFromCookie(second);
        // Used every 11 hours: never idle, but at 7 days (168 h) it is over: 15 steps are 165 h, the 16th is 176 h.
        for (let step = 1; step <= 15; step += 1) {
            vi.setSystemTime(Date.now() + 11 * 3600 * 1000);
            expect((await me(token)).status, `step ${step}`).toBe(200);
        }
        vi.setSystemTime(Date.now() + 11 * 3600 * 1000);
        expect((await me(token)).status).toBe(401);
    });

    it("writes last_seen_at at most once a minute, and no other column of the session ever changes", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { session } = await setUp();
        const before = { ...tables().client_sessions[0] };
        vi.setSystemTime(Date.now() + 10_000);
        await me(session);
        expect(tables().client_sessions[0].last_seen_at).toBe(before.last_seen_at);
        vi.setSystemTime(Date.now() + 60_000);
        await me(session);
        expect(tables().client_sessions[0].last_seen_at).not.toBe(before.last_seen_at);
        expect({ ...tables().client_sessions[0], last_seen_at: null }).toEqual({ ...before, last_seen_at: null });
    });

    it("signs out: one revocation, the cookie cleared, and the token is dead; signing out again is a plain 401", async () => {
        const { session } = await setUp();
        const out = await request(app).delete("/client/session").set("Origin", ORIGIN).set("Cookie", `litt_client_session=${session}`);
        expect([out.status, out.body]).toEqual([200, { signed_out: true }]);
        expect(out.headers["set-cookie"][0]).toMatch(/^litt_client_session=;/);
        expect(out.headers["set-cookie"][0]).toContain("Path=/api/client");
        expect(tables().client_session_revocations.map((r) => r.reason)).toEqual(["signed_out"]);
        expect((await me(session)).status).toBe(401);
        expect((await request(app).delete("/client/session").set("Origin", ORIGIN).set("Cookie", `litt_client_session=${session}`)).status).toBe(401);
    });
});

describe("re-invitation", () => {
    it("replaces the password and the second factor when completed, and ends the sessions of the account; the old ones stop working", async () => {
        const first = await setUp();
        const fresh = await reinvite(first.personId);
        // The invitation of the same person: the same account, a new invitation, a new secret.
        expect(tables().client_accounts).toHaveLength(1);
        const secret = (await totp(fresh.token)).body.secret as string;
        expect(secret).not.toBe(first.secret);
        const done = await complete(fresh.token, { password: "la contraseña nueva, larga y buena", totp_code: codeNow(secret), accepted_terms_version: TERMS });
        expect(done.status).toBe(200);
        expect(tables().client_account_credentials).toHaveLength(2);
        // The old session was revoked by the new credentials; the new one lives.
        expect((await me(first.session)).status).toBe(401);
        expect((await me(tokenFromCookie(done))).status).toBe(200);
        expect(tables().client_session_revocations.map((r) => r.reason)).toEqual(["credentials_reset"]);
        // The old password and the old second factor no longer sign in; the new ones do.
        expect((await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(first.secret) })).status).toBe(401);
        expect((await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secret) })).status).toBe(401);
        expect((await signIn({ email: ANA_EMAIL, password: "la contraseña nueva, larga y buena", totp_code: codeNow(first.secret) })).status).toBe(401);
        expect((await signIn({ email: ANA_EMAIL, password: "la contraseña nueva, larga y buena", totp_code: codeNow(secret, 1) })).status).toBe(200);
        // The terms already accepted are not asked again: one acceptance of that version.
        expect(tables().client_terms_acceptances).toHaveLength(1);
    });

    it("does not touch the credentials until the new invitation is completed (a new invitation that nobody opens changes nothing)", async () => {
        const first = await setUp();
        await reinvite(first.personId);
        expect((await me(first.session)).status).toBe(200);
        expect((await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(first.secret) })).status).toBe(200);
    });
});

describe("the client terms", () => {
    it("when the version moves, every route but signing out and accepting answers 403 with the version; accepting lets the account continue", async () => {
        const { session } = await setUp();
        setClientTermsVersionForTests("2027-01-15");
        const blocked = await me(session);
        expect([blocked.status, blocked.body]).toMatchObject([403, { code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } }]);
        // Signing in still works so the person can accept.
        const again = await signIn({ email: ANA_EMAIL, password: PASSWORD, totp_code: codeNow(secretOf()) });
        expect(again.status).toBe(200);
        const wrong = await post("/client/terms-acceptance").set("Cookie", `litt_client_session=${session}`).send({ version: TERMS });
        expect([wrong.status, wrong.body.code]).toEqual([400, "client_terms_version_mismatch"]);
        const accepted = await post("/client/terms-acceptance").set("Cookie", `litt_client_session=${session}`).send({ version: "2027-01-15" });
        expect([accepted.status, accepted.body]).toEqual([200, { accepted: true, version: "2027-01-15" }]);
        expect((await me(session)).status).toBe(200);
        expect(tables().client_terms_acceptances.map((r) => r.version)).toEqual([TERMS, "2027-01-15"]);
    });

    it("lets a client sign out while the terms are outstanding", async () => {
        const { session } = await setUp();
        setClientTermsVersionForTests("2027-01-15");
        const out = await request(app).delete("/client/session").set("Origin", ORIGIN).set("Cookie", `litt_client_session=${session}`);
        expect(out.status).toBe(200);
    });

    it("never records an acceptance of «pending»", async () => {
        const { session } = await setUp();
        setClientTermsVersionForTests(null);
        const res = await post("/client/terms-acceptance").set("Cookie", `litt_client_session=${session}`).send({ version: "pending" });
        expect([res.status, res.body.code]).toEqual([409, "client_terms_pending"]);
        expect(tables().client_terms_acceptances.map((r) => r.version)).toEqual([TERMS]);
    });
});

describe("the Origin check", () => {
    it("refuses every state-changing client request that does not carry the app's own origin, writing nothing", async () => {
        const { token } = await invited();
        const secret = (await totp(token)).body.secret as string;
        const setupsBefore = tables().client_account_totp_setups.length;
        const body = { password: PASSWORD, totp_code: codeNow(secret), accepted_terms_version: TERMS };
        for (const origin of [undefined, "https://evil.example", "http://app.litt.example", "null", "not a url", `${ORIGIN}.evil.example`]) {
            const set = (r: request.Test) => (origin === undefined ? r : r.set("Origin", origin));
            for (const req of [
                set(request(app).post(`/client/invitations/${token}/totp`)).send({}),
                set(request(app).post(`/client/invitations/${token}/complete`)).send(body),
                set(request(app).post("/client/session")).send({ email: ANA_EMAIL, password: PASSWORD, totp_code: "123456" }),
                set(request(app).delete("/client/session")),
                set(request(app).post("/client/terms-acceptance")).send({ version: TERMS }),
            ]) {
                const res = await req;
                expect([res.status, res.body.code], String(origin)).toEqual([403, "client_origin_refused"]);
            }
        }
        expect(tables().client_account_credentials).toHaveLength(0);
        expect(tables().client_account_totp_setups).toHaveLength(setupsBefore);
        expect(tables().client_sessions).toHaveLength(0);
    });

    it("lets a read through with no Origin (a link opened in the browser carries none)", async () => {
        const { token } = await invited();
        expect((await request(app).get(`/client/invitations/${token}`)).status).toBe(200);
    });

    it("compares the origin, not the text: an upper-case host is the same origin", async () => {
        const { token } = await invited();
        expect((await request(app).post(`/client/invitations/${token}/totp`).set("Origin", "https://APP.litt.example").send({})).status).toBe(200);
    });
});

describe("every client response", () => {
    it("carries Cache-Control: no-store and Referrer-Policy: no-referrer, a 404, a refusal and a route that does not exist included", async () => {
        const { token } = await invited();
        const responses = [
            await request(app).get(`/client/invitations/${"A".repeat(43)}`),
            await request(app).get(`/client/invitations/${token}`),
            await request(app).get("/client/me"),
            await request(app).get("/client/nope"),
            await post("/client/session").send({}),
            await request(app).post("/client/session").send({}),
        ];
        expect(responses.map((r) => r.status)).toEqual([404, 200, 401, 404, 401, 403]);
        for (const res of responses) {
            expect(res.headers["cache-control"]).toContain("no-store");
            expect(res.headers["referrer-policy"]).toBe("no-referrer");
        }
        switchTo(false);
        const off = await request(app).get(`/client/invitations/${token}`);
        expect([off.status, off.headers["cache-control"], off.headers["referrer-policy"]]).toEqual([404, "no-store", "no-referrer"]);
    });
});
