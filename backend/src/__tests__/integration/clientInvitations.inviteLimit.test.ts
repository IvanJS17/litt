import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Each invitation that goes out is an email from the firm's sender, so «Invitar al portal» is limited per person asking and per
// matter (20 an hour by default). Only invitations that were sent count: a refusal sends nothing and costs nothing.
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_INVITE_MAX = "2";
    process.env.RATE_LIMIT_CLIENT_INVITE_WINDOW_HOURS = "1";
    return { caller: { id: "" }, state: null as null | { db: unknown; tables: Record<string, Row[]> } };
});
vi.mock("../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => h.state!.db) }));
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
import { registerClientInvitationTransport } from "../../lib/clientInvitationMail";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const OWNER = id(1);
// The lanes live in memory for the whole file, so each test has its own matters and its own lawyers.
const PROJECTS = [1, 2, 3, 4].map((n) => id(120 + n));
const MATTERS = [1, 2, 3, 4].map((n) => id(130 + n));
const LAWYERS = [11, 12, 13, 14, 15, 16].map(id);
const peopleOf = (project: string) => `/projects/${project}/client-library/people`;
let sent = 0;

async function person(project: string, who: string, n: number, body: object = { email: `p${n}@cliente.example` }) {
    h.caller.id = who;
    const added = await request(app).post(peopleOf(project)).send({ name: `Persona ${n}`, ...body });
    expect(added.status).toBe(200);
    return added.body.person_id as string;
}
const invite = (project: string, personId: string, who: string) => {
    h.caller.id = who;
    return request(app).post(`${peopleOf(project)}/${personId}/invite`);
};

beforeEach(() => {
    sent = 0;
    vi.stubEnv("FRONTEND_URL", "https://app.litt.example");
    registerClientInvitationTransport(async () => void (sent += 1));
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, name: "Despacho Aurora", kind: "team", deleted_at: null }],
            org_members: [OWNER, ...LAWYERS].map((user_id) => ({ org_id: ORG, user_id, role: "member" })),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: PROJECTS.map((projectId) => ({ id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null })),
            matters: PROJECTS.map((project_id, i) => ({ id: MATTERS[i], project_id, workspace_id: WORKSPACE, name: `M${i}`, is_retainer: true, visibility: "private", status: "open" })),
            matter_memberships: PROJECTS.flatMap((project_id, i) =>
                [[OWNER, "matter_owner"], ...LAWYERS.map((lawyer) => [lawyer, "editor"])].map(([user_id, role]) => ({ matter_id: MATTERS[i], project_id, user_id, role, status: "active" })),
            ),
            user_profiles: [],
            training_stages: [],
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
            defaults: Object.fromEntries(["client_authorized_events", "client_accounts", "client_account_invitations", "client_account_invitation_events", "client_account_events"].map((t) => [t, () => ({ created_at: new Date().toISOString() })])),
        },
    );
});

describe("the limit of «Invitar al portal»", () => {
    it("allows two invitations per person asking, then 429 (no more email), in any matter; another lawyer is not stopped by it", async () => {
        const [lawyer, other] = [LAWYERS[0], LAWYERS[1]];
        const people = [await person(PROJECTS[0], lawyer, 1), await person(PROJECTS[0], lawyer, 2), await person(PROJECTS[1], lawyer, 3)];
        expect((await invite(PROJECTS[0], people[0], lawyer)).status).toBe(200);
        expect((await invite(PROJECTS[0], people[1], lawyer)).status).toBe(200);
        const limited = await invite(PROJECTS[1], people[2], lawyer);
        expect([limited.status, limited.body.code]).toEqual([429, "rate_limited"]);
        expect(sent).toBe(2);
        expect((await invite(PROJECTS[1], people[2], other)).status).toBe(200);
        expect(sent).toBe(3);
    });

    it("also limits per matter: three lawyers together cannot send more than two for one matter", async () => {
        const [a, b, c] = [await person(PROJECTS[2], OWNER, 1), await person(PROJECTS[2], OWNER, 2), await person(PROJECTS[2], OWNER, 3)];
        expect((await invite(PROJECTS[2], a, LAWYERS[2])).status).toBe(200);
        expect((await invite(PROJECTS[2], b, LAWYERS[3])).status).toBe(200);
        expect((await invite(PROJECTS[2], c, LAWYERS[4])).status).toBe(429);
        expect(sent).toBe(2);
    });

    it("does not count a refusal: an invitation that was not sent costs nothing", async () => {
        const lawyer = LAWYERS[5];
        const noEmail = await person(PROJECTS[3], lawyer, 9, { email: undefined, whatsapp_number: "55 1234 5678" });
        for (let attempt = 0; attempt < 4; attempt += 1) expect((await invite(PROJECTS[3], noEmail, lawyer)).status).toBe(409);
        const [one, two, three] = [await person(PROJECTS[3], lawyer, 1), await person(PROJECTS[3], lawyer, 2), await person(PROJECTS[3], lawyer, 3)];
        expect((await invite(PROJECTS[3], one, lawyer)).status).toBe(200);
        expect((await invite(PROJECTS[3], two, lawyer)).status).toBe(200);
        expect((await invite(PROJECTS[3], three, lawyer)).status).toBe(429);
        expect(sent).toBe(2);
    });
});
