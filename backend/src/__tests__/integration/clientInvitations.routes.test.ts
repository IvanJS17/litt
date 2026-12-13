import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The invitation of a client's person to their account (docs/client-accounts.md, C7-3), over HTTP, against an in-memory
// database and the REAL access checks: who invites, what an invitation needs, that only the hash of the token is kept, one open
// invitation per account, the public page of an invitation (valid, expired, used, closed; it uses nothing up, signs nobody in and
// is judged by the firm's switch through the guard), and that removing the person closes the account. Constraints, triggers (the
// «invited» event is written by the database) and privileges run against PostgreSQL in clientInvitations.postgres.test.ts; the
// second factor in clientLibraryStepUp.routes.test.ts; the limiter in clientInvitations.rateLimit.test.ts.
const h = vi.hoisted(() => {
    // The invite route has its own hourly limit (clientInvitations.inviteLimit.test.ts); this file sends dozens.
    process.env.RATE_LIMIT_CLIENT_INVITE_MAX = "1000";
    return {
        caller: { id: "" },
        state: null as null | { db: unknown; tables: Record<string, Row[]> },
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
import { CLIENT_INVITATION_TTL_HOURS } from "../../modules/client-library/client-library.service";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const PLAIN_PROJECT = id(121);
const MATTER = id(130);
const PLAIN_MATTER = id(131);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const STRANGER = id(5);
const ADMIN = id(6);
const PASANTE = id(8);
const FIRM = "Despacho Aurora";
const MATTER_NAME = "Iguala Secreta del Cliente";

const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const people = (project = PROJECT) => `/projects/${project}/client-library/people`;
const addPerson = (body: unknown, project = PROJECT) => request(app).post(people(project)).send(body as object);
const invite = (person: string, project = PROJECT) => request(app).post(`${people(project)}/${person}/invite`);
const remove = (person: string, project = PROJECT) => request(app).delete(`${people(project)}/${person}`);
const check = (token: string) => request(app).get(`/client/invitations/${token}`);
const switchTo = (enabled: boolean) =>
    tables().org_client_accounts_events.push({ organization_id: ORG, enabled, actor_user_id: OWNER, seq: tables().org_client_accounts_events.length + 1 });
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const ANA = { name: "Ana Pérez", whatsapp_number: "+52 1 55 1234 5678", email: "  Ana.Perez@Cliente.Example " };
const BETO = { name: "Beto", email: "beto@cliente.example" };
const CARLOS = { name: "Carlos", whatsapp_number: "55 9999 0000" };

let outbox: (ClientInvitationMessage & { to: string })[] = [];
const tokenOf = (message: ClientInvitationMessage) => message.text.match(/\/client\/invitation\/([A-Za-z0-9_-]{43})/)![1];
/** The person added by the lawyer, and the token of the invitation just mailed. */
async function authorize(body: object = ANA, who = EDITOR) {
    as(who);
    const added = await addPerson(body);
    expect(added.status).toBe(200);
    return added.body.person_id as string;
}
async function invited(body: object = ANA) {
    const personId = await authorize(body);
    const sent = await invite(personId);
    expect(sent.status).toBe(200);
    return { personId, sent, token: tokenOf(outbox.at(-1)!) };
}

beforeEach(() => {
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "test-secret-for-the-sender-hash");
    vi.stubEnv("FRONTEND_URL", "https://app.litt.example");
    outbox = [];
    registerClientInvitationTransport(async (message) => void outbox.push(message));
    const team = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, name: FIRM, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR, VIEWER, STRANGER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" }))
                .concat([{ org_id: ORG, user_id: ADMIN, role: "admin" }]),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, PLAIN_PROJECT].map((projectId) => ({ id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: MATTER_NAME, is_retainer: true, visibility: "private", status: "open" },
                { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private", status: "open" },
            ],
            matter_memberships: [
                ...team(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"], [VIEWER, "viewer"], [ADMIN, "editor"], [PASANTE, "editor"]]),
                ...team(PLAIN_MATTER, PLAIN_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
            ].map(({ matter_id, user_id, role, status }) => ({ matter_id, user_id, role, status })),
            user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            org_client_accounts_events: [{ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 1 }],
            client_authorized_events: [],
            client_accounts: [],
            client_account_events: [],
            client_account_invitations: [],
            client_account_invitation_events: [],
        },
        { private_matter_denied_project_ids: () => [] },
        {
            maxRows: 1000,
            identity: { client_authorized_events: "seq", client_account_invitation_events: "seq" },
            unique: { client_accounts: ["person_id"] },
            defaults: {
                client_authorized_events: () => ({ created_at: new Date().toISOString() }),
                client_accounts: () => ({ created_at: new Date().toISOString() }),
                client_account_invitations: () => ({ created_at: new Date().toISOString() }),
                client_account_invitation_events: () => ({ created_at: new Date().toISOString() }),
                client_account_events: () => ({ created_at: new Date().toISOString() }),
            },
        },
    );
});
afterEach(() => {
    registerClientInvitationTransport(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

describe("sending an invitation", () => {
    it("creates the account, stores only the hash of the token, mails a link on the app's origin and answers with no token", async () => {
        const { personId, sent, token } = await invited();
        expect(sent.body).toMatchObject({ person_id: personId, status: "sent" });
        expect(JSON.stringify(sent.body)).not.toContain(token);
        expect(new Date(sent.body.expires_at).getTime() - new Date(sent.body.sent_at).getTime()).toBe(CLIENT_INVITATION_TTL_HOURS * 3_600_000);
        expect(CLIENT_INVITATION_TTL_HOURS).toBe(72);

        expect(tables().client_accounts).toHaveLength(1);
        expect(tables().client_accounts[0]).toMatchObject({ matter_id: MATTER, person_id: personId, email: "ana.perez@cliente.example", created_by: EDITOR });
        expect(tables().client_account_invitations).toHaveLength(1);
        const [row] = tables().client_account_invitations;
        expect(row).toMatchObject({ token_hash: sha256(token), created_by: EDITOR, matter_id: MATTER });
        // The token is in no row of any table, in no answer, and the link is the only place it travels.
        expect(JSON.stringify(tables())).not.toContain(token);

        expect(outbox).toHaveLength(1);
        expect(outbox[0].to).toBe("ana.perez@cliente.example");
        expect(outbox[0].text).toContain(`https://app.litt.example/client/invitation/${token}`);
    });

    it("says only the firm's name in the email: no matter, no person, no document", async () => {
        await invited();
        const [mail] = outbox;
        expect(mail.subject).toContain(FIRM);
        expect(mail.text).toContain(FIRM);
        for (const secret of [MATTER_NAME, "Iguala", "Ana", "Pérez", "5678"]) expect(`${mail.subject}\n${mail.text}`).not.toContain(secret);
    });

    it("a person with an email only can be invited; the same person is not given a second account", async () => {
        const personId = await authorize(BETO);
        expect((await invite(personId)).status).toBe(200);
        expect((await invite(personId)).status).toBe(200);
        expect(tables().client_accounts).toHaveLength(1);
        expect(tables().client_account_invitations).toHaveLength(2);
    });

    it("a new invitation revokes the previous one: one open invitation per account, and the old link stops working", async () => {
        const { personId, token: first } = await invited();
        expect((await check(first)).body.state).toBe("valid");
        expect((await invite(personId)).status).toBe(200);
        const second = tokenOf(outbox.at(-1)!);
        expect(second).not.toBe(first);
        const [one, two] = tables().client_account_invitations;
        expect(tables().client_account_invitation_events).toEqual([expect.objectContaining({ invitation_id: one.id, action: "revoked", reason: "replaced", actor_user_id: EDITOR })]);
        expect((await check(first)).body).toEqual({ state: "closed", firm_name: FIRM });
        expect((await check(second)).body).toEqual({ state: "valid", firm_name: FIRM });
        expect(two.token_hash).toBe(sha256(second));
    });

    it("an invitation that had run out is recorded as expired when it is replaced, not as revoked", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { personId } = await invited();
        vi.setSystemTime(Date.now() + 80 * 3_600_000);
        expect((await invite(personId)).status).toBe(200);
        expect(tables().client_account_invitation_events.map((event) => event.action)).toEqual(["expired"]);
    });

    it("the owner of the matter and a firm administrator who is a lawyer of it invite too", async () => {
        const personId = await authorize(ANA, OWNER);
        expect((await invite(personId)).status).toBe(200);
        as(ADMIN);
        expect((await invite(personId)).status).toBe(200);
        expect(tables().client_account_invitations.map((row) => row.created_by)).toEqual([OWNER, ADMIN]);
    });

    it("is refused for a person in training, a viewer and a stranger, and writes and mails nothing", async () => {
        const personId = await authorize();
        as(PASANTE);
        const trainee = await invite(personId);
        expect([trainee.status, trainee.body.code]).toEqual([403, "client_library_trainee"]);
        as(VIEWER);
        const viewer = await invite(personId);
        expect([viewer.status, viewer.body.code]).toEqual([403, "matter_write_required"]);
        as(STRANGER);
        expect((await invite(personId)).status).toBe(404);
        expect(tables().client_accounts).toHaveLength(0);
        expect(tables().client_account_invitations).toHaveLength(0);
        expect(outbox).toHaveLength(0);
    });

    it("is refused while the firm's switch is off, and nothing is written or mailed", async () => {
        const personId = await authorize();
        switchTo(false);
        const refused = await invite(personId);
        expect([refused.status, refused.body.code]).toEqual([409, "client_accounts_off"]);
        expect(tables().client_accounts).toHaveLength(0);
        expect(tables().client_account_invitations).toHaveLength(0);
        expect(outbox).toHaveLength(0);
    });

    it("is refused for an archived matter and for a matter that is not a retainer", async () => {
        const personId = await authorize();
        tables().matters.find((matter) => matter.id === MATTER)!.status = "archived";
        const archived = await invite(personId);
        expect([archived.status, archived.body.code]).toEqual([409, "client_library_matter_archived"]);
        as(EDITOR);
        const plain = await invite(personId, PLAIN_PROJECT);
        expect([plain.status, plain.body.code]).toEqual([409, "client_library_not_retainer"]);
        expect(tables().client_accounts).toHaveLength(0);
        expect(outbox).toHaveLength(0);
    });

    it("is refused for a person with no email (a number only), who gets no account", async () => {
        const personId = await authorize(CARLOS);
        const refused = await invite(personId);
        expect([refused.status, refused.body.code]).toEqual([409, "client_person_no_email"]);
        expect(tables().client_accounts).toHaveLength(0);
        expect(outbox).toHaveLength(0);
    });

    it("is refused for a person who was removed, one whose authorization is over, and one that does not exist", async () => {
        const removed = await authorize(BETO);
        expect((await remove(removed)).status).toBe(200);
        const refusedRemoved = await invite(removed);
        expect([refusedRemoved.status, refusedRemoved.body.code]).toEqual([409, "client_account_person_removed"]);
        expect((await invite(id(999))).status).toBe(404);
        expect((await invite("not-a-uuid")).status).toBe(404);

        vi.useFakeTimers({ toFake: ["Date"] });
        const expiring = await authorize(ANA);
        vi.setSystemTime(Date.now() + 366 * 86_400_000);
        const refusedExpired = await invite(expiring);
        expect([refusedExpired.status, refusedExpired.body.code]).toEqual([409, "client_account_person_expired"]);
        expect(tables().client_accounts).toHaveLength(0);
        expect(outbox).toHaveLength(0);
    });

    it("is refused, creating nothing, when no way to send the email is configured", async () => {
        const personId = await authorize();
        registerClientInvitationTransport(null);
        const refused = await invite(personId);
        expect([refused.status, refused.body.code]).toEqual([409, "client_invitation_mail_unavailable"]);
        expect(tables().client_accounts).toHaveLength(0);
        expect(tables().client_account_invitations).toHaveLength(0);
    });

    it("revokes the invitation when the email is not accepted, so a link nobody received never stays open", async () => {
        const personId = await authorize();
        registerClientInvitationTransport(async () => {
            throw new Error("smtp down: secret@host");
        });
        const refused = await invite(personId);
        expect([refused.status, refused.body.code]).toEqual([409, "client_invitation_mail_failed"]);
        expect(JSON.stringify(refused.body)).not.toContain("smtp");
        expect(tables().client_account_invitations).toHaveLength(1);
        expect(tables().client_account_invitation_events).toEqual([expect.objectContaining({ action: "revoked", reason: "send_failed", actor_user_id: EDITOR })]);
        // The lawyer sends again once the email works.
        registerClientInvitationTransport(async (message) => void outbox.push(message));
        expect((await invite(personId)).status).toBe(200);
    });

    it("lists the state on the person's row: none, sent with its expiry, and what the switch and the mail allow", async () => {
        const personId = await authorize();
        as(EDITOR);
        const before = await request(app).get(people());
        expect(before.body.client_accounts).toEqual({ enabled: true, mail_available: true });
        expect(before.body.people[0]).toMatchObject({ person_id: personId, email: "ana.perez@cliente.example", phone_last4: "5678", invitation: { status: "none", sent_at: null, expires_at: null } });
        await invite(personId);
        const after = await request(app).get(people());
        expect(after.body.people[0].invitation).toMatchObject({ status: "sent" });
        expect(new Date(after.body.people[0].invitation.expires_at).getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
        expect(JSON.stringify(after.body)).not.toMatch(/token/i);
        switchTo(false);
        registerClientInvitationTransport(null);
        expect((await request(app).get(people())).body.client_accounts).toEqual({ enabled: false, mail_available: false });
    });
});

describe("the page of an invitation", () => {
    it("says valid with the firm's name, and reading it uses nothing up: the same answer every time, no new record, no session", async () => {
        const { token } = await invited();
        const eventsBefore = JSON.stringify(tables().client_account_invitation_events);
        for (let n = 0; n < 3; n += 1) {
            const res = await check(token);
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ state: "valid", firm_name: FIRM });
            expect(res.headers["set-cookie"]).toBeUndefined();
            expect(res.headers["cache-control"]).toBe("no-store");
            expect(res.headers["referrer-policy"]).toBe("no-referrer");
        }
        expect(JSON.stringify(tables().client_account_invitation_events)).toBe(eventsBefore);
        expect(tables().client_account_invitations).toHaveLength(1);
    });

    it("says nothing about the email: not in the answer, and a token that names nothing answers as a firm with the switch off", async () => {
        const { token } = await invited();
        const body = JSON.stringify((await check(token)).body);
        expect(body).not.toMatch(/cliente\.example|ana|@/i);
        const unknown = await check("A".repeat(43));
        const malformed = await check("short");
        expect([unknown.status, unknown.body]).toEqual([404, { detail: "Not found" }]);
        expect([malformed.status, malformed.body]).toEqual([404, { detail: "Not found" }]);
        switchTo(false);
        const off = await check(token);
        expect([off.status, off.body]).toEqual([404, { detail: "Not found" }]);
        expect(off.text).toBe(unknown.text);
    });

    it("the guard is what answers 404 with the switch off, and the page comes back when it is turned on again", async () => {
        const { token } = await invited();
        switchTo(false);
        expect((await check(token)).status).toBe(404);
        // Nothing was written by the refused read.
        expect(tables().client_account_invitation_events).toHaveLength(0);
        switchTo(true);
        expect((await check(token)).body.state).toBe("valid");
    });

    it("the guard, not the handler, answers with the switch off: an EXPIRED invitation gets 404 and no «expired» record, until the switch is back on", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { token } = await invited();
        vi.setSystemTime(Date.now() + (CLIENT_INVITATION_TTL_HOURS + 1) * 3600 * 1000);
        switchTo(false);
        const res = await check(token);
        expect([res.status, res.body]).toEqual([404, { detail: "Not found" }]);
        expect(tables().client_account_invitation_events.filter((e) => e.action === "expired")).toHaveLength(0);
        switchTo(true);
        expect((await check(token)).body.state).toBe("expired");
        expect(tables().client_account_invitation_events.filter((e) => e.action === "expired")).toHaveLength(1);
    });

    it("every answer of the namespace carries Cache-Control: no-store and Referrer-Policy: no-referrer: a 404 (no such token, switch off) and a route that does not exist included", async () => {
        const { token } = await invited();
        const responses = [await check("A".repeat(43)), await check(token), await request(app).get("/client/nope")];
        expect(responses.map((res) => res.status)).toEqual([404, 200, 404]);
        switchTo(false);
        responses.push(await check(token));
        expect(responses.map((res) => res.status)).toEqual([404, 200, 404, 404]);
        for (const res of responses) {
            expect(res.headers["cache-control"]).toBe("no-store");
            expect(res.headers["referrer-policy"]).toBe("no-referrer");
        }
    });

    it("says expired at the expiry instant, and writes the «expired» record once", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { token } = await invited();
        const start = Date.now();
        vi.setSystemTime(start + CLIENT_INVITATION_TTL_HOURS * 3_600_000 - 1);
        expect((await check(token)).body.state).toBe("valid");
        vi.setSystemTime(start + CLIENT_INVITATION_TTL_HOURS * 3_600_000);
        expect((await check(token)).body).toEqual({ state: "expired", firm_name: FIRM });
        expect((await check(token)).body.state).toBe("expired");
        expect(tables().client_account_invitation_events).toEqual([expect.objectContaining({ action: "expired", reason: null, actor_user_id: null })]);
    });

    it("says used when the invitation has its «used» record (written by a later slice), and closed over it once the person is removed", async () => {
        const { personId, token } = await invited();
        const [invitation] = tables().client_account_invitations;
        tables().client_account_invitation_events.push({ seq: 1, invitation_id: invitation.id, account_id: invitation.account_id, action: "used", reason: null, actor_user_id: null, created_at: new Date().toISOString() });
        expect((await check(token)).body.state).toBe("used");
        as(EDITOR);
        await remove(personId);
        expect((await check(token)).body.state).toBe("closed");
    });

    it("says closed when the person's authorization is over, the matter is archived, and when the account was closed", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const a = await invited(ANA);
        const start = Date.now();
        vi.setSystemTime(start + 366 * 86_400_000);
        expect((await check(a.token)).body).toEqual({ state: "closed", firm_name: FIRM });

        vi.setSystemTime(start);
        const b = await invited(BETO);
        tables().matters.find((matter) => matter.id === MATTER)!.status = "archived";
        expect((await check(b.token)).body.state).toBe("closed");
        tables().matters.find((matter) => matter.id === MATTER)!.status = "open";
        expect((await check(b.token)).body.state).toBe("valid");
        tables().client_account_events.push({ account_id: tables().client_accounts[1].id, matter_id: MATTER, action: "closed", reason: "system", actor_user_id: null });
        expect((await check(b.token)).body.state).toBe("closed");
    });
});

describe("removing the person", () => {
    it("closes the account explicitly (an insert-only record, who removed) and revokes the open invitation", async () => {
        const { personId, token } = await invited();
        const [account] = tables().client_accounts;
        const [invitation] = tables().client_account_invitations;
        as(EDITOR);
        const removed = await remove(personId);
        expect(removed.body).toEqual({ person_id: personId, removed: true, changed: true });
        expect(tables().client_account_events).toEqual([expect.objectContaining({ account_id: account.id, matter_id: MATTER, action: "closed", reason: "lawyer", actor_user_id: EDITOR })]);
        expect(tables().client_account_invitation_events).toEqual([expect.objectContaining({ invitation_id: invitation.id, action: "revoked", reason: "person_removed", actor_user_id: EDITOR })]);
        expect((await check(token)).body.state).toBe("closed");
    });

    it("removing again changes nothing in the list and writes no second close; a removal with no account writes none", async () => {
        const { personId } = await invited();
        as(EDITOR);
        await remove(personId);
        const again = await remove(personId);
        expect(again.body).toEqual({ person_id: personId, removed: true, changed: false });
        expect(tables().client_account_events).toHaveLength(1);

        const other = await authorize(CARLOS);
        await remove(other);
        expect(tables().client_account_events).toHaveLength(1);
    });

    it("finishes a close an earlier removal left undone: asking to remove the person again writes it", async () => {
        const { personId } = await invited();
        as(EDITOR);
        tables().client_authorized_events.push({ seq: 99, matter_id: MATTER, person_id: personId, action: "removed", actor_user_id: EDITOR, created_at: new Date().toISOString() });
        expect(tables().client_account_events).toHaveLength(0);
        expect((await remove(personId)).body.changed).toBe(false);
        expect(tables().client_account_events).toHaveLength(1);
    });

    it("the person, once removed, is added again as a new person with no account of their own", async () => {
        const { personId } = await invited();
        as(EDITOR);
        await remove(personId);
        const again = await authorize(ANA);
        expect(again).not.toBe(personId);
        expect((await request(app).get(people())).body.people[0].invitation.status).toBe("none");
    });

    it("the list shows an account closed by the removal as «closed» only for a person still listed", async () => {
        const { personId } = await invited();
        const [account] = tables().client_accounts;
        tables().client_account_events.push({ account_id: account.id, matter_id: MATTER, action: "closed", reason: "system", actor_user_id: null });
        as(EDITOR);
        const listed = await request(app).get(people());
        expect(listed.body.people.find((p: { person_id: string }) => p.person_id === personId).invitation.status).toBe("closed");
        expect((await invite(personId)).body.code).toBe("client_account_closed");
    });
});
