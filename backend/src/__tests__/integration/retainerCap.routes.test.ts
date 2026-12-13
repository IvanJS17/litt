import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The optional cap of a retainer over HTTP, against an in-memory database: only
// the matter owner sets it (1 to 500, or clears it), every change is one
// insert-only event, the panel shows used / included to the owner and editors,
// and the report the client receives never carries it. Constraints, privileges
// and RLS of the events table are in retainerCap.postgres.test.ts.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]>; failNext: (table: string, op: string, error: unknown) => void },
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
// The project gate answers from the matter's roster (covered by its own suites).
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

import { app } from "../../app";
import { escalateClientQuestion } from "../../modules/client-library/client-library.service";
import { docxToMarkdown } from "../../lib/docxMarkdown";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const ORG_ADMIN = id(4);
const PASANTE = id(5);
const OUTSIDER = id(6);
const TYPE_A = id(401);
const MATTER = id(131);
const PROJECT = id(121);
const PLAIN_MATTER = id(132);
const PLAIN_PROJECT = id(122);

const base = `/projects/${PROJECT}/matters/${MATTER}/report`;
const cap = `${base}/cap`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const events = () => tables().matter_retainer_cap_events;
const put = (value: unknown, path = cap) => request(app).put(path).send({ included_requests: value });
let counter = 0;
const many = (count: number, received_on: string) => {
    for (let n = 0; n < count; n++) {
        counter += 1;
        tables().matter_requests.push({
            id: id(2000 + counter), matter_id: MATTER, type_id: TYPE_A, title: `Titulo privado ${counter}`, complexity: "routine",
            status: "received", assignee_user_id: null, assignee_level: null, received_on, closed_on: null, version: 1,
            created_at: `${received_on}T12:00:00Z`, updated_at: `${received_on}T12:00:00Z`,
        });
    }
};

beforeEach(() => {
    counter = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-17T18:00:00Z")); // the last full quarter is the third of 2026
    const member = (matter: string, user_id: string, role: string) => ({ matter_id: matter, user_id, role, status: "active" });
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, kind: "team" }],
            org_members: [OWNER, EDITOR, VIEWER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" })).concat([{ org_id: ORG, user_id: ORG_ADMIN, role: "admin" }]),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private" },
                { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private" },
            ],
            matter_memberships: [
                member(MATTER, OWNER, "matter_owner"),
                member(MATTER, EDITOR, "editor"),
                member(MATTER, VIEWER, "viewer"),
                member(MATTER, PASANTE, "editor"),
                member(PLAIN_MATTER, OWNER, "matter_owner"),
            ],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            matter_request_types: [{ id: TYPE_A, organization_id: ORG, seed_key: "contracts_clients", name: null, sort_order: 10, archived_at: null }],
            matter_requests: [],
            matter_request_events: [],
            matter_request_rounds: [],
            matter_retainer_cap_events: [],
            matter_profile_facts: [],
            matter_profile_fact_events: [],
            matter_radar_item_events: [],
            matter_report_sent_events: [],
            documents: [],
            document_versions: [],
            audit_events: [],
        },
        {},
        {
            maxRows: 1000,
            identity: { matter_retainer_cap_events: "seq" },
            uniqueWhenSet: { matter_requests: ["matter_id", "intake_key"] },
            defaults: {
                matter_requests: () => ({ created_at: new Date().toISOString(), updated_at: new Date().toISOString(), closed_on: null, assignee_user_id: null, assignee_level: null }),
            },
        },
    );
    many(6, "2026-08-10"); // 2026-Q3: 6 received
});

afterEach(() => {
    vi.useRealTimers();
});

describe("setting the cap of a retainer", () => {
    it("is done by the matter owner: one insert-only event with the new and the previous value", async () => {
        as(OWNER);
        const res = await put(40);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ included_requests: 40, previous_requests: null, changed: true });
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({ matter_id: MATTER, included_requests: 40, previous_requests: null, actor_user_id: OWNER });
        const again = await put(60);
        expect(again.body).toEqual({ included_requests: 60, previous_requests: 40, changed: true });
        expect(events().map((row) => [row.previous_requests, row.included_requests])).toEqual([[null, 40], [40, 60]]);
    });

    it("clears the cap with null, and says so in the event", async () => {
        as(OWNER);
        await put(40);
        const res = await put(null);
        expect(res.body).toEqual({ included_requests: null, previous_requests: 40, changed: true });
        expect(events()[1]).toMatchObject({ included_requests: null, previous_requests: 40 });
    });

    it("records nothing when the value in force is sent again", async () => {
        as(OWNER);
        await put(40);
        const res = await put(40);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ included_requests: 40, previous_requests: 40, changed: false });
        expect((await put(null, `${base}/cap`)).body.changed).toBe(true);
        expect((await put(null)).body.changed).toBe(false);
        expect(events()).toHaveLength(2);
    });

    it.each([[0], [501], [-3], [2.5], ["40"], [true], [undefined]])("refuses %j: a cap is a whole number from 1 to 500, or null", async (value) => {
        as(OWNER);
        const res = await put(value);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("invalid_report");
        expect(events()).toHaveLength(0);
    });

    it("accepts the two ends of the range", async () => {
        as(OWNER);
        expect((await put(1)).status).toBe(200);
        expect((await put(500)).status).toBe(200);
        expect((await request(app).put(cap).send([1])).status).toBe(400);
    });

    it("is refused to everybody but the matter owner, and writes nothing", async () => {
        for (const [user, status, code] of [
            [EDITOR, 403, "matter_owner_required"],
            [VIEWER, 403, "matter_write_required"],
            [PASANTE, 403, "report_trainee"],
            [ORG_ADMIN, 404, undefined],
            [OUTSIDER, 404, undefined],
        ] as const) {
            as(user);
            const res = await put(40);
            expect([user, res.status, res.body.code]).toEqual([user, status, code]);
        }
        expect(events()).toHaveLength(0);
    });

    it("answers 404 for a matter that is not a private retainer", async () => {
        as(OWNER);
        expect((await put(40, `/projects/${PLAIN_PROJECT}/matters/${PLAIN_MATTER}/report/cap`)).status).toBe(404);
        expect(events()).toHaveLength(0);
    });

    it("fails closed, with no raw error, when the event cannot be written", async () => {
        as(OWNER);
        h.state!.failNext("matter_retainer_cap_events", "insert", { code: "XX000", message: "boom" });
        const res = await put(40);
        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain("boom");
        expect(events()).toHaveLength(0);
        expect((await request(app).get(`${base}/panel`)).body.cap.included_requests).toBeNull();
    });

    it("records the change in the firm's audit log without the numbers of anything else", async () => {
        as(OWNER);
        await put(40);
        expect(tables().audit_events.map((row) => row.action)).toEqual(["matter.retainer_cap_changed"]);
    });
});

describe("the cap in the panel", () => {
    const panel = () => request(app).get(`${base}/panel`);

    it("shows used / included for the quarter shown to the owner, who can set it", async () => {
        as(OWNER);
        expect((await panel()).body.cap).toEqual({ included_requests: null, used_requests: 6, can_set: true });
        await put(40);
        const res = await panel();
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body.cap).toEqual({ included_requests: 40, used_requests: 6, can_set: true });
        expect((await request(app).get(`${base}/panel?quarter=current`)).body.cap).toEqual({ included_requests: 40, used_requests: 0, can_set: true });
    });

    it("shows the same to an editor, who cannot set it, and nothing to a viewer or a person in training", async () => {
        as(OWNER);
        await put(40);
        as(EDITOR);
        expect((await panel()).body.cap).toEqual({ included_requests: 40, used_requests: 6, can_set: false });
        as(VIEWER);
        expect((await panel()).status).toBe(403);
        as(PASANTE);
        expect((await panel()).body.code).toBe("report_trainee");
        as(ORG_ADMIN);
        expect((await panel()).status).toBe(404);
    });

    it("uses the newest event, so a cap that was cleared is gone", async () => {
        as(OWNER);
        await put(40);
        await put(null);
        expect((await panel()).body.cap.included_requests).toBeNull();
    });

    it("says no data, not zero, for a quarter before the retainer's first request", async () => {
        as(OWNER);
        await put(40);
        expect((await request(app).get(`${base}/panel?quarter=2025-Q4`)).body.cap).toEqual({ included_requests: 40, used_requests: null, can_set: true });
    });
});

describe("the report the client receives", () => {
    const CAP = 387;
    // The cap is a number, and the bodies carry random UUIDs (the sent events get one each): "387" is inside a UUID's hex digits in
    // about 1 body in 120. The cap is looked for as a whole token, not as a substring of an id.
    const mentionsCap = (text: string) => new RegExp(`(?<![0-9A-Za-z])${CAP}(?![0-9A-Za-z])`).test(text);
    const keys = (value: unknown): string[] =>
        Array.isArray(value) ? value.flatMap(keys) : value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)]) : [];

    it("never carries the cap: not in the JSON, not in the Word file, in either language", async () => {
        as(OWNER);
        await put(CAP);
        for (const period of ["30d", "60d", "90d", "quarter", "current-quarter"]) {
            for (const locale of ["es-MX", "en-US"]) {
                const res = await request(app).get(`${base}/${period}?locale=${locale}`);
                expect(res.status).toBe(200);
                expect(mentionsCap(JSON.stringify(res.body))).toBe(false);
                expect(keys(res.body).filter((key) => /cap|included|tope|incluid/i.test(key))).toEqual([]);
                const docx = await request(app).post(`${base}/${period}/docx?locale=${locale}`).send({}).buffer(true).parse((r, done) => {
                    const chunks: Buffer[] = [];
                    r.on("data", (chunk: Buffer) => chunks.push(chunk));
                    r.on("end", () => done(null, Buffer.concat(chunks)));
                });
                expect(docx.status).toBe(200);
                const text = await docxToMarkdown(docx.body as Buffer);
                expect(mentionsCap(text)).toBe(false);
                expect(text).not.toMatch(/tope|incluid|included|cap of/i);
            }
        }
    });

    it("does not show the cap in the sent history either", async () => {
        as(OWNER);
        await put(CAP);
        await request(app).post(`${base}/quarter/sent`).send({});
        as(VIEWER);
        const sent = (await request(app).get(`${base}/sent`)).body;
        expect(mentionsCap(JSON.stringify(sent))).toBe(false);
        expect(keys(sent).filter((key) => /cap|included|tope|incluid/i.test(key))).toEqual([]);
    });
});

describe("a question the client's assistant handed to the lawyer", () => {
    const handOver = (messageId: string) =>
        escalateClientQuestion({
            db: h.state!.db as never, projectId: PROJECT, question: "¿Me pueden mandar el contrato firmado?", reason: "action", urgent: false,
            door: "whatsapp", messageId, sender: { userId: EDITOR, userEmail: `${EDITOR}@test.local` }, now: new Date(),
        });
    const used = async (quarter = "current") => (await request(app).get(`${base}/panel?quarter=${quarter}`)).body.cap.used_requests;

    it("counts toward the quarter's requests exactly as a request made any other way, and a retried message adds none", async () => {
        as(OWNER);
        expect(await used()).toBe(0);
        many(1, "2026-11-10"); // a request made by hand
        expect(await used()).toBe(1);
        const made = await handOver("wamid.1");
        expect(made.created).toBe(true);
        expect(await used()).toBe(2);
        expect((await handOver("wamid.1")).created).toBe(false);
        expect(await used()).toBe(2);
        expect(tables().matter_requests.filter((row) => row.origin === "client_donna")).toHaveLength(1);
    });
});
