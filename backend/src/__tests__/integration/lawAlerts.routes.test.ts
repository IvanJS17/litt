import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// «Cambios de ley» over HTTP against an in-memory database: the screen's read
// (status, alerts, the filtered list, who may act), the switch (Responsable or
// owner/admin on the team, never a person in training), accept / dismiss (a
// reason of 1 to 500 characters, forward only, once), «Hoy», and the access
// matrix (team members only, 404 outside). The services have their own suites;
// no ContextLex MX or Jev call is made here.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]> },
    connected: true,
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
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    checkProjectAccess: vi.fn(async (projectId: string, userId: string) => {
        const matter = h.state!.tables.matters.find((row) => row.project_id === projectId);
        const member = h.state!.tables.matter_memberships.find(
            (row) => row.matter_id === matter?.id && row.user_id === userId && row.status === "active",
        );
        return member
            ? { ok: true, isCreator: false, orgRole: "member", projectRole: "editor", project: { id: projectId } }
            : { ok: false };
    }),
}));
// The status read has no access check of its own: the routes must authorize first.
vi.mock("../../modules/law-alerts/lawAlerts.status", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../modules/law-alerts/lawAlerts.status")>();
    return { ...original, lawAlertStatusFor: vi.fn(original.lawAlertStatusFor) };
});
// The caller's own ContextLex MX connection: the connectors have their own suites.
vi.mock("../../lib/mcpConnectors", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/mcpConnectors")>()),
    listUserMcpConnectors: vi.fn(async () =>
        h.connected ? [{ enabled: true, oauthConnected: true, serverUrl: "https://contextlex.test/mcp" }] : [],
    ),
}));

import { lawAlertStatusFor } from "../../modules/law-alerts/lawAlerts.status";
import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const WORKSPACE = id(110);
const OTHER_WORKSPACE = id(111);
const PROJECT = id(120);
const PLAIN_PROJECT = id(122);
const SECOND_PROJECT = id(124);
const FOREIGN_PROJECT = id(125);
const MATTER = id(130);
const PLAIN_MATTER = id(131);
const SECOND_MATTER = id(133);
const FOREIGN_MATTER = id(134);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const TRAINEE = id(4);
const STRANGER = id(5);
const ADMIN = id(6);
const OUTSIDER = id(7);

const NOTICE = (n: number) => id(400 + n);
const ALERT = (n: number) => id(500 + n);

const base = `/projects/${PROJECT}/matters/${MATTER}/law-alerts`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const alertRow = (id_: string) => tables().law_alerts.find((row) => row.id === id_)!;

function seedNotice(n: number, over: Row = {}) {
    tables().law_alert_notices.push({
        id: NOTICE(n),
        org_id: ORG,
        event_key: `k${n}`,
        title: `Decreto ${n}`,
        published_at: `2026-12-0${n}`,
        effective_from: null,
        effective_rule: null,
        work: null,
        official_title: null,
        notice_url: `https://www.dof.gob.mx/n${n}`,
        official: true,
        status: "detected",
        ...over,
    });
}
function seedAlert(n: number, matter: string, over: Row = {}) {
    tables().law_alerts.push({
        id: ALERT(n),
        org_id: ORG,
        notice_id: NOTICE(n),
        matter_id: matter,
        materia: "fiscal",
        outside_materias: false,
        classification: "probablemente",
        status: "pending",
        decision_reason: null,
        decided_by: null,
        decided_at: null,
        created_at: `2026-12-09T0${n}:00:00Z`,
        ...over,
    });
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T18:00:00Z"));
    vi.stubEnv("LITT_LEGAL_SOURCES", "contextlex-mx=https://contextlex.test/mcp");
    h.connected = true;
    h.state = memoryDb({
        organizations: [
            { id: ORG, kind: "team", legal_sources_enabled: true },
            { id: OTHER_ORG, kind: "team", legal_sources_enabled: true },
        ],
        org_members: [
            { org_id: ORG, user_id: OWNER, role: "owner" },
            { org_id: ORG, user_id: EDITOR, role: "member" },
            { org_id: ORG, user_id: VIEWER, role: "member" },
            { org_id: ORG, user_id: TRAINEE, role: "member" },
            { org_id: ORG, user_id: STRANGER, role: "member" },
            { org_id: ORG, user_id: ADMIN, role: "admin" },
            { org_id: OTHER_ORG, user_id: OUTSIDER, role: "owner" },
        ],
        workspaces: [
            { id: WORKSPACE, organization_id: ORG },
            { id: OTHER_WORKSPACE, organization_id: OTHER_ORG },
        ],
        matters: [
            { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala 2026", is_retainer: true, visibility: "private" },
            { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private" },
            { id: SECOND_MATTER, project_id: SECOND_PROJECT, workspace_id: WORKSPACE, name: "Mapache · Iguala", is_retainer: true, visibility: "private" },
            { id: FOREIGN_MATTER, project_id: FOREIGN_PROJECT, workspace_id: OTHER_WORKSPACE, name: "Otro despacho", is_retainer: true, visibility: "private" },
        ],
        matter_memberships: [
            { matter_id: MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: MATTER, user_id: EDITOR, status: "active", role: "editor" },
            { matter_id: MATTER, user_id: VIEWER, status: "active", role: "viewer" },
            { matter_id: MATTER, user_id: TRAINEE, status: "active", role: "editor" },
            { matter_id: MATTER, user_id: ADMIN, status: "active", role: "editor" },
            { matter_id: PLAIN_MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: SECOND_MATTER, user_id: EDITOR, status: "active", role: "matter_owner" },
            { matter_id: FOREIGN_MATTER, user_id: OUTSIDER, status: "active", role: "matter_owner" },
        ],
        training_stages: [{ org_id: ORG, trainee_user_id: TRAINEE, stage: "pasante", practice: null }],
        training_pupils: [],
        user_profiles: [{ user_id: OWNER, display_name: "Olga Responsable", email: "olga@example.test" }],
        matter_client_line_of_business: [
            { matter_id: MATTER, giro: "distribución de herramienta", materias: ["fiscal", "mercantil"] },
        ],
        matter_law_alert_settings: [],
        law_alert_sweeps: [],
        law_alert_notices: [],
        law_alerts: [],
        audit_events: [],
    }, {}, { maxRows: 1000 });
    for (const n of [1, 2, 3, 4, 5, 6]) seedNotice(n);
    seedNotice(7, { notice_url: "http://dof.example/n7", official: false });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

function turnOn(titular = OWNER) {
    tables().matter_law_alert_settings.push({
        matter_id: MATTER, org_id: ORG, enabled: true, titular_user_id: titular, enabled_at: "2026-12-09T14:00:00Z", since_date: "2026-12-09",
    });
}

describe("reading the screen", () => {
    it("is off with nothing in it by default", async () => {
        as(OWNER);
        const res = await request(app).get(base);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            retainer: true,
            status: { state: "off" },
            can_switch: true,
            can_write: true,
            profile_ready: true,
            connection: "connected",
            alerts: [],
            filtered: [],
            truncated: false,
        });
    });

    it("lists probablemente, tal vez, then sin clasificar; keeps the filtered ones apart; links only official notices", async () => {
        turnOn();
        seedAlert(1, MATTER, { classification: "unclassified" });
        seedAlert(2, MATTER, { classification: "tal_vez" });
        seedAlert(3, MATTER, { classification: "probablemente" });
        seedAlert(4, MATTER, { classification: "no" });
        seedAlert(5, MATTER, { classification: "probablemente", outside_materias: true, materia: "penal" });
        seedAlert(6, MATTER, { classification: "probablemente", status: "accepted", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" });
        seedAlert(7, MATTER, { classification: "tal_vez" });
        seedAlert(2 + 20, SECOND_MATTER); // another iguala's alert: never here
        as(EDITOR);
        const res = await request(app).get(base);
        expect(res.status).toBe(200);
        expect(res.body.alerts.map((a: { id: string }) => a.id)).toEqual([ALERT(3), ALERT(7), ALERT(2), ALERT(1), ALERT(6)].map(String));
        expect(res.body.filtered.map((a: { id: string }) => a.id).sort()).toEqual([ALERT(4), ALERT(5)].sort());
        const unofficial = res.body.alerts.find((a: { id: string }) => a.id === ALERT(7));
        expect(unofficial).toMatchObject({ official: false, notice_url: null });
        const official = res.body.alerts.find((a: { id: string }) => a.id === ALERT(3));
        expect(official).toMatchObject({ official: true, notice_url: "https://www.dof.gob.mx/n3", materia: "fiscal" });
        expect(res.body.status.state).toBe("waiting");
        expect(res.body.titular_name).toBe("Olga Responsable");
        // the editor may decide but not switch, and is not offered the turn-on explanation
        expect(res.body).toMatchObject({ can_write: true, can_switch: false, connection: null });
    });

    it("counts every alert of the iguala in one bucket, with the same access as the read", async () => {
        turnOn();
        seedAlert(1, MATTER, { classification: "unclassified" });
        seedAlert(2, MATTER, { classification: "tal_vez" });
        seedAlert(3, MATTER, { classification: "no" });
        seedAlert(4, MATTER, { outside_materias: true });
        seedAlert(5, MATTER, { status: "accepted", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" });
        seedAlert(6, MATTER, { status: "dismissed", classification: "no", decision_reason: "no aplica", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" });
        seedAlert(7, SECOND_MATTER); // another iguala's alert: never counted here
        const expected = { accepted: 1, dismissed: 1, pending: 1, filtered_out: 2, unclassified: 1 };
        for (const user of [OWNER, EDITOR, VIEWER, TRAINEE]) {
            as(user);
            const res = await request(app).get(base);
            expect(res.status).toBe(200);
            expect(res.body.stats).toEqual(expected);
        }
        for (const user of [STRANGER, OUTSIDER]) {
            as(user);
            const res = await request(app).get(base);
            expect(res.status).toBe(404);
            expect(JSON.stringify(res.body)).not.toContain("filtered_out");
        }
        as(OWNER);
        const plain = await request(app).get(`/projects/${PLAIN_PROJECT}/matters/${PLAIN_MATTER}/law-alerts`);
        expect(plain.body.stats).toEqual({ accepted: 0, dismissed: 0, pending: 0, filtered_out: 0, unclassified: 0 });
    });

    it("splits the lists by status first, then by filter, so the counts and the folders are the same partition", async () => {
        turnOn();
        seedAlert(1, MATTER, { classification: "no", status: "accepted", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" }); // set aside, then reviewed
        seedAlert(2, MATTER, { outside_materias: true, status: "dismissed", decision_reason: "no aplica", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" });
        seedAlert(3, MATTER, { classification: "no" });
        seedAlert(4, MATTER, { outside_materias: true });
        seedAlert(5, MATTER);
        as(EDITOR);
        const res = await request(app).get(base);
        const ids = (list: { id: string }[]) => list.map((a) => a.id).sort();
        expect(ids(res.body.alerts)).toEqual([ALERT(1), ALERT(2), ALERT(5)].sort());
        expect(ids(res.body.filtered)).toEqual([ALERT(3), ALERT(4)].sort());
        expect(res.body.filtered.length).toBe(res.body.stats.filtered_out);
        const decided = res.body.alerts.filter((a: { status: string }) => a.status !== "pending").length;
        expect(decided).toBe(res.body.stats.accepted + res.body.stats.dismissed);
        expect(res.body.alerts.find((a: { id: string }) => a.id === ALERT(2))).toMatchObject({ outside_materias: true, status: "dismissed" });
    });

    it("counts exactly when the alerts outnumber the gateway's max rows", async () => {
        turnOn();
        for (let n = 1; n <= 1200; n++) seedAlert(n, MATTER, n <= 100 ? { status: "accepted", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" } : n <= 300 ? { classification: "no" } : {});
        as(OWNER);
        const res = await request(app).get(base);
        expect(res.status).toBe(200);
        expect(res.body.stats).toEqual({ accepted: 100, dismissed: 0, pending: 900, filtered_out: 200, unclassified: 0 });
        expect(res.body.truncated).toBe(true);
    });

    it("says what the last review asked and never «sin cambios» when it failed", async () => {
        turnOn();
        tables().law_alert_sweeps.push({
            id: id(900), org_id: ORG, user_id: OWNER, sweep_day: "2026-12-09", started_at: "2026-12-09T14:00:00Z", finished_at: "2026-12-09T14:00:05Z",
            query_since: "2026-12-08", pages: 0, notices_count: 0, matters_count: 1, outcome: "failed", failure_code: "revoked",
        });
        as(OWNER);
        const res = await request(app).get(base);
        expect(res.body.status).toMatchObject({ state: "unreviewed", last_failure: { code: "revoked", label: "not_connected" } });
        expect(res.body.last_query).toEqual({ since: "2026-12-08", consulted_at: "2026-12-09T14:00:05Z" });
    });

    it("reports a person without a ContextLex MX connection, and the firm's switch", async () => {
        h.connected = false;
        as(OWNER);
        expect((await request(app).get(base)).body.connection).toBe("not_connected");
        tables().organizations[0].legal_sources_enabled = false;
        expect((await request(app).get(base)).body.connection).toBe("switch_off");
    });

    it("reads a person in training and a viewer without the right to act", async () => {
        for (const user of [TRAINEE, VIEWER]) {
            as(user);
            const res = await request(app).get(base);
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ can_write: false, can_switch: false, in_training: user === TRAINEE });
        }
    });

    it("is 404 outside the iguala's team, in another firm, and for a matter that is not a retainer's route", async () => {
        for (const user of [STRANGER, OUTSIDER]) {
            as(user);
            expect((await request(app).get(base)).status).toBe(404);
        }
        as(OWNER);
        const plain = await request(app).get(`/projects/${PLAIN_PROJECT}/matters/${PLAIN_MATTER}/law-alerts`);
        expect(plain.status).toBe(200);
        expect(plain.body).toMatchObject({ retainer: false, alerts: [], can_switch: false, can_write: false });
        expect((await request(app).get(`/projects/${FOREIGN_PROJECT}/matters/${FOREIGN_MATTER}/law-alerts`)).status).toBe(404);
        expect((await request(app).get("/projects/nope/matters/nope/law-alerts")).status).toBe(404);
    });
});

describe("the status is read only after the route authorized the caller", () => {
    it("never for someone outside the team, in another firm, or for a matter that is not an iguala", async () => {
        vi.mocked(lawAlertStatusFor).mockClear();
        for (const user of [STRANGER, OUTSIDER]) {
            as(user);
            expect((await request(app).get(base)).status).toBe(404);
        }
        as(OWNER);
        expect((await request(app).get(`/projects/${PLAIN_PROJECT}/matters/${PLAIN_MATTER}/law-alerts`)).status).toBe(200);
        expect(lawAlertStatusFor).not.toHaveBeenCalled();
        expect((await request(app).get(base)).status).toBe(200);
        expect(lawAlertStatusFor).toHaveBeenCalledTimes(1);
    });
});

describe("turning it on and off", () => {
    it("the Responsable turns it on and becomes the titular, from today", async () => {
        as(OWNER);
        const res = await request(app).post(`${base}/enable`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ enabled: true, titular_user_id: OWNER, since_date: "2026-12-09" });
        expect(tables().audit_events.map((row) => row.action)).toContain("law_alerts.enabled");
        const off = await request(app).post(`${base}/disable`);
        expect(off.status).toBe(200);
        expect(off.body.enabled).toBe(false);
    });

    it("a firm admin on the team may; an editor, a viewer and a person in training may not", async () => {
        as(ADMIN);
        expect((await request(app).post(`${base}/enable`)).status).toBe(200);
        for (const user of [EDITOR, VIEWER]) {
            as(user);
            const res = await request(app).post(`${base}/disable`);
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("law_alert_forbidden");
        }
        as(TRAINEE);
        const trainee = await request(app).post(`${base}/enable`);
        expect(trainee.status).toBe(403);
        expect(trainee.body.code).toBe("retainer_trainee");
        expect(tables().matter_law_alert_settings[0]).toMatchObject({ enabled: true, titular_user_id: ADMIN });
    });

    it("explains in codes, not network errors, what is missing: the switch and the giro and materias", async () => {
        as(OWNER);
        tables().matter_client_line_of_business.length = 0;
        expect((await request(app).get(base)).body.profile_ready).toBe(false);
        const noProfile = await request(app).post(`${base}/enable`);
        expect(noProfile.status).toBe(409);
        expect(noProfile.body.code).toBe("law_alert_profile_missing");
        tables().organizations[0].legal_sources_enabled = false;
        const noSwitch = await request(app).post(`${base}/enable`);
        expect(noSwitch.status).toBe(409);
        expect(noSwitch.body.code).toBe("law_alert_switch_off");
        expect(tables().matter_law_alert_settings).toHaveLength(0);
    });

    it("is 404 outside the team", async () => {
        for (const user of [STRANGER, OUTSIDER]) {
            as(user);
            expect((await request(app).post(`${base}/enable`)).status).toBe(404);
        }
    });
});

describe("accepting and dismissing", () => {
    beforeEach(() => {
        turnOn();
        seedAlert(1, MATTER);
        seedAlert(2, MATTER);
        seedAlert(3, MATTER, { classification: "no" });
        seedAlert(4, SECOND_MATTER);
    });
    const decide = (path: string, alert: string, body?: object, root = base) => request(app).post(`${root}/alerts/${alert}/${path}`).send(body);

    it("an editor accepts: it moves forward once and nothing else is created", async () => {
        as(EDITOR);
        const before = Object.fromEntries(Object.entries(tables()).map(([name, rows]) => [name, rows.length]));
        const res = await decide("accept", ALERT(1));
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id: ALERT(1), status: "accepted", decided_by: EDITOR, decision_reason: null });
        const after = Object.fromEntries(Object.entries(tables()).map(([name, rows]) => [name, rows.length]));
        expect(after).toEqual({ ...before, audit_events: before.audit_events + 1 });
    });

    it("dismissing needs a reason of 1 to 500 characters", async () => {
        as(EDITOR);
        for (const body of [undefined, {}, { reason: "" }, { reason: "   " }, { reason: 7 }, { reason: "x".repeat(501) }]) {
            const res = await decide("dismiss", ALERT(1), body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.body.code).toBe("law_alert_reason_required");
        }
        expect(alertRow(ALERT(1)).status).toBe("pending");
        const ok = await decide("dismiss", ALERT(1), { reason: "x".repeat(500) });
        expect(ok.status).toBe(200);
        expect(ok.body).toMatchObject({ status: "dismissed" });
        expect(alertRow(ALERT(2)).status).toBe("pending");
    });

    it("states only move forward: a decided alert is not decided again", async () => {
        as(EDITOR);
        expect((await decide("accept", ALERT(2))).status).toBe(200);
        for (const [path, body] of [["accept", {}], ["dismiss", { reason: "ya" }]] as const) {
            const again = await decide(path, ALERT(2), body);
            expect(again.status).toBe(409);
            expect(again.body.code).toBe("law_alert_not_pending");
        }
        expect(alertRow(ALERT(2)).status).toBe("accepted");
    });

    it("a filtered alert can be reviewed too, so an omission can be caught", async () => {
        as(OWNER);
        expect((await decide("accept", ALERT(3))).status).toBe(200);
    });

    it("a viewer and a person in training cannot decide", async () => {
        as(VIEWER);
        expect((await decide("accept", ALERT(1))).status).toBe(403);
        as(TRAINEE);
        const res = await decide("dismiss", ALERT(1), { reason: "no" });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("retainer_trainee");
        expect(alertRow(ALERT(1)).status).toBe("pending");
    });

    it("404 for outsiders, for another iguala's alert and for an id that is not one", async () => {
        for (const user of [STRANGER, OUTSIDER]) {
            as(user);
            expect((await decide("accept", ALERT(1))).status).toBe(404);
        }
        as(OWNER);
        expect((await decide("accept", ALERT(4))).status).toBe(404);
        expect((await decide("accept", "not-an-id")).status).toBe(404);
        expect(alertRow(ALERT(4)).status).toBe("pending");
    });
});

describe("«Hoy»", () => {
    const today = (org = ORG) => request(app).get(`/orgs/${org}/law-alerts/today`);
    beforeEach(() => {
        turnOn();
        seedAlert(1, MATTER, { classification: "tal_vez" });
        seedAlert(2, MATTER, { classification: "probablemente" });
        seedAlert(3, MATTER, { classification: "unclassified" });
        seedAlert(4, MATTER, { classification: "no" });
        seedAlert(5, MATTER, { classification: "probablemente", outside_materias: true });
        seedAlert(6, MATTER, { classification: "probablemente", status: "dismissed", decision_reason: "ya", decided_by: OWNER, decided_at: "2026-12-09T15:00:00Z" });
        seedAlert(7, SECOND_MATTER, { classification: "tal_vez" });
    });

    it("lists the pending probablemente and tal vez of the caller's igualas only, probablemente first", async () => {
        as(OWNER);
        const res = await today();
        expect(res.status).toBe(200);
        expect(res.body.items.map((item: { id: string }) => item.id)).toEqual([ALERT(2), ALERT(1)]);
        expect(res.body.items[0]).toMatchObject({ project_id: PROJECT, matter_id: MATTER, matter_name: "Patito · Iguala 2026", title: "Decreto 2" });
        expect(res.body.truncated).toBe(false);
        as(EDITOR);
        expect((await today()).body.items.map((item: { id: string }) => item.id)).toEqual([ALERT(2), ALERT(7), ALERT(1)]);
    });

    it("shows a person in training what is theirs to read; nothing to a firm member without an iguala", async () => {
        as(TRAINEE);
        expect((await today()).body.items).toHaveLength(2);
        as(STRANGER);
        expect((await today()).body).toEqual({ items: [], truncated: false });
    });

    it("is 404 for a person who is not in that firm", async () => {
        as(OUTSIDER);
        expect((await today()).status).toBe(404);
        as(OWNER);
        expect((await today(OTHER_ORG)).status).toBe(404);
        expect((await today("nope")).status).toBe(404);
    });
});
