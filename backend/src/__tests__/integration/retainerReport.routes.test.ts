import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createHash } from "node:crypto";
import type { Row } from "../helpers/memoryDb";

// The retainer report over HTTP, against an in-memory database: the content
// (only confirmed data, calendar days, no hours), who may generate it and who
// may only read the sent history, the Word file, and the insert-only "sent"
// record. Constraints, privileges and RLS of the sent table are covered against
// PostgreSQL in retainerReport.postgres.test.ts.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    texts: {} as Record<string, string | null>,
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
vi.mock("../../lib/documentTextCache", () => ({
    loadVersionTextState: vi.fn(async (_db: unknown, _documentId: string, versionId: string) => {
        const version = h.state!.tables.document_versions.find((row) => row.id === versionId);
        if (!version || version.deleted_at) return null;
        return { revision: "r", text: h.texts[versionId] ?? null, textlessPageCount: 0 };
    }),
}));

import { app } from "../../app";
import { docxToMarkdown } from "../../lib/docxMarkdown";
import { validateDocxPackage } from "../../lib/docxpackagevalidation";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const WORKSPACE = id(110);
const OTHER_WORKSPACE = id(111);
const PROJECT = id(120);
const PLAIN_PROJECT = id(122);
const PUBLIC_PROJECT = id(123);
const SECOND_PROJECT = id(124);
const FOREIGN_PROJECT = id(125);
const MATTER = id(130);
const PLAIN_MATTER = id(131);
const PUBLIC_MATTER = id(132);
const SECOND_MATTER = id(133);
const FOREIGN_MATTER = id(134);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const TECH = id(4);
const STRANGER = id(5);
const ORG_ADMIN = id(6);
const OUTSIDER = id(7);
const REMOVED = id(9);
const PASANTE = id(8);
const DOC = id(200);
const DOC_2 = id(201);
const VERSION = id(210);
const VERSION_2 = id(211);
const GONE_VERSION = id(213);
const SECOND_VERSION = id(216);
const TYPE_A = id(401);
const TYPE_B = id(402);

const TEXT = "CLÁUSULA SEGUNDA. La vigencia vence el 31 de diciembre de 2026, con treinta días de aviso.";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

const base = `/projects/${PROJECT}/matters/${MATTER}/report`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const FACTS = {
    expiry: id(301), // expiry 2026-12-31, 30 calendar days of notice
    overdue: id(302), // renewal notice on 2026-11-10
    business: id(303), // 10 business days: to review
    pending: id(304),
    rejected: id(305),
    changed: id(306), // confirmed, but the text it cites changed
    poa: id(307), // power of attorney expiring 2028-02-29
    gone: id(308), // confirmed, version deleted
    second: id(309), // second matter: renewal on 2026-11-20
    noData: id(310), // period but no date
};
let ticks = 0;
const stamp = () => new Date(Date.UTC(2026, 10, 1, 0, 0, ticks++)).toISOString();
function seedFact(factId: string, matter: string, version: string, kind: string, data: Record<string, unknown>, opts: { actions?: string[]; sha?: string; label?: string } = {}) {
    tables().matter_profile_facts.push({
        id: factId,
        matter_id: matter,
        kind,
        label: opts.label ?? `Dato ${factId.slice(-3)}`,
        data,
        document_id: matter === SECOND_MATTER ? DOC_2 : DOC,
        version_id: version,
        start_char: 0,
        end_char: 10,
        quote: "CLÁUSULA",
        text_sha256: opts.sha ?? sha(TEXT),
        created_by: EDITOR,
        created_at: stamp(),
    });
    for (const action of ["created", ...(opts.actions ?? [])])
        tables().matter_profile_fact_events.push({
            id: id(9000 + tables().matter_profile_fact_events.length),
            fact_id: factId,
            matter_id: matter,
            actor_user_id: EDITOR,
            action,
            text_sha256: action === "confirmed" ? (opts.sha ?? sha(TEXT)) : null,
            reason: null,
            created_at: stamp(),
        });
}
const keyOf = (factId: string, type: string) => `${factId}:${type}`;

beforeEach(() => {
    ticks = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-17T18:00:00Z")); // 12:00 in Mexico City
    h.texts = { [VERSION]: TEXT, [VERSION_2]: TEXT, [GONE_VERSION]: TEXT, [SECOND_VERSION]: TEXT };
    h.state = memoryDb({
        organizations: [
            { id: ORG, kind: "team" },
            { id: OTHER_ORG, kind: "team" },
        ],
        org_members: [
            { org_id: ORG, user_id: OWNER, role: "owner" },
            { org_id: ORG, user_id: EDITOR, role: "member" },
            { org_id: ORG, user_id: VIEWER, role: "member" },
            { org_id: ORG, user_id: TECH, role: "member" },
            { org_id: ORG, user_id: STRANGER, role: "member" },
            { org_id: ORG, user_id: ORG_ADMIN, role: "admin" },
            { org_id: ORG, user_id: REMOVED, role: "member" },
            { org_id: ORG, user_id: PASANTE, role: "member" },
            { org_id: OTHER_ORG, user_id: OUTSIDER, role: "owner" },
            { org_id: OTHER_ORG, user_id: OWNER, role: "member" },
        ],
        workspaces: [
            { id: WORKSPACE, organization_id: ORG },
            { id: OTHER_WORKSPACE, organization_id: OTHER_ORG },
        ],
        matters: [
            { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala 2026", is_retainer: true, visibility: "private" },
            { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private" },
            { id: PUBLIC_MATTER, project_id: PUBLIC_PROJECT, workspace_id: WORKSPACE, name: "Pública", is_retainer: true, visibility: "public" },
            { id: SECOND_MATTER, project_id: SECOND_PROJECT, workspace_id: WORKSPACE, name: "Mapache · Iguala", is_retainer: true, visibility: "private" },
            { id: FOREIGN_MATTER, project_id: FOREIGN_PROJECT, workspace_id: OTHER_WORKSPACE, name: "Otro despacho", is_retainer: true, visibility: "private" },
        ],
        matter_memberships: [
            ...[OWNER, EDITOR, VIEWER, TECH].map((user_id) => ({
                matter_id: MATTER,
                user_id,
                status: "active",
                role: { [OWNER]: "matter_owner", [VIEWER]: "viewer", [TECH]: "technical_operator" }[user_id] ?? "editor",
            })),
            { matter_id: MATTER, user_id: REMOVED, status: "revoked", role: "editor" },
            { matter_id: MATTER, user_id: PASANTE, status: "active", role: "editor" },
            { matter_id: PLAIN_MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: PUBLIC_MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: SECOND_MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: FOREIGN_MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: FOREIGN_MATTER, user_id: OUTSIDER, status: "active", role: "matter_owner" },
        ],
        documents: [
            { id: DOC, project_id: PROJECT, archived_at: null },
            { id: DOC_2, project_id: SECOND_PROJECT, archived_at: null },
        ],
        document_versions: [
            { id: VERSION, document_id: DOC, version_number: 1, filename: "contrato.docx", deleted_at: null },
            { id: VERSION_2, document_id: DOC, version_number: 2, filename: "contrato-2.docx", deleted_at: null },
            { id: GONE_VERSION, document_id: DOC, version_number: 3, filename: "borrado.docx", deleted_at: "2026-11-01T00:00:00Z" },
            { id: SECOND_VERSION, document_id: DOC_2, version_number: 1, filename: "otro.docx", deleted_at: null },
        ],
        user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
        training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
        matter_request_types: [
            { id: TYPE_A, organization_id: ORG, seed_key: "contracts_clients", name: null, sort_order: 10, archived_at: null },
            { id: TYPE_B, organization_id: ORG, seed_key: null, name: "Poderes", sort_order: 20, archived_at: null },
        ],
        matter_requests: [],
        matter_request_rounds: [],
        matter_report_sent_events: [],
        matter_profile_facts: [],
        matter_profile_fact_events: [],
        matter_radar_item_events: [],
    }, {}, { maxRows: 1000 });
    const confirmed = ["confirmed"];
    seedFact(FACTS.expiry, MATTER, VERSION, "date", { date_kind: "expiry", date_on: "2026-12-31", notice_days: 30, notice_day_type: "calendar" }, { actions: confirmed, label: "Vigencia del arrendamiento" });
    seedFact(FACTS.overdue, MATTER, VERSION, "date", { date_kind: "renewal_notice", date_on: "2026-11-10" }, { actions: confirmed });
    seedFact(FACTS.business, MATTER, VERSION, "date", { date_kind: "renewal_notice", date_on: "2027-06-30", notice_days: 10, notice_day_type: "business" }, { actions: confirmed });
    seedFact(FACTS.pending, MATTER, VERSION, "date", { date_kind: "expiry", date_on: "2026-11-20" });
    seedFact(FACTS.rejected, MATTER, VERSION, "date", { date_kind: "expiry", date_on: "2026-11-21" }, { actions: ["rejected"] });
    seedFact(FACTS.changed, MATTER, VERSION, "date", { date_kind: "expiry", date_on: "2026-11-22" }, { actions: confirmed, sha: sha("otro texto") });
    seedFact(FACTS.poa, MATTER, VERSION_2, "power_of_attorney", { grantee: "Ana", scope: "Actos", expires_on: "2028-02-29" }, { actions: confirmed });
    seedFact(FACTS.gone, MATTER, GONE_VERSION, "date", { date_kind: "expiry", date_on: "2026-11-23" }, { actions: confirmed });
    seedFact(FACTS.noData, MATTER, VERSION, "date", { date_kind: "renewal_notice", notice_days: 30 }, { actions: confirmed });
    seedFact(FACTS.second, SECOND_MATTER, SECOND_VERSION, "date", { date_kind: "renewal_notice", date_on: "2026-11-20" }, { actions: confirmed, label: "Renovación Mapache" });
    const req = (n: number, matter: string, fields: Record<string, unknown>) =>
        tables().matter_requests.push({
            id: id(500 + n), matter_id: matter, type_id: TYPE_A, title: `Solicitud ${n}`, complexity: "routine",
            status: "received", assignee_user_id: null, assignee_level: null, received_on: "2026-10-01", closed_on: null,
            version: 1, created_at: stamp(), updated_at: stamp(), ...fields,
        });
    req(1, MATTER, { status: "closed", closed_on: "2026-10-11", complexity: "complex", assignee_user_id: EDITOR, assignee_level: "senior", title: "Contrato **con** [Patito](x) | uno" });
    req(2, MATTER, { status: "in_review", received_on: "2026-11-10", type_id: TYPE_B });
    req(3, MATTER, { status: "closed", received_on: "2026-05-01", closed_on: "2026-06-01" });
    req(4, SECOND_MATTER, { received_on: "2026-11-01" });
    tables().matter_request_rounds.push(
        { id: id(600), request_id: id(501), matter_id: MATTER, round_number: 1 },
        { id: id(601), request_id: id(501), matter_id: MATTER, round_number: 2 },
    );
});


afterEach(() => {
    vi.useRealTimers();
});

const HOURS = /\bhoras?\b|\bhours?\b|\bhrs?\b|\bminutos?\b|\bminutes?\b|\btarifa\b|\bhourly\b/i;
const keysOf = (value: unknown): string[] =>
    Array.isArray(value)
        ? value.flatMap(keysOf)
        : value && typeof value === "object"
          ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
          : [];
const binary = (res: request.Response, done: (error: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.on("end", () => done(null, Buffer.concat(chunks)));
};
const download = (path: string) => request(app).get(path).buffer(true).parse(binary as never);
const ES_DISCLAIMER = "Ayuda de planeación. La fecha no es un término legal y LiTT no calcula términos procesales.";
const ES_SCOPE = "Solo incluye los datos que el despacho confirmó en los documentos revisados; puede haber vencimientos que no aparezcan.";
const EN_DISCLAIMER = "Planning aid. The date is not a legal deadline and LiTT does not calculate procedural deadlines.";
const EN_SCOPE = "It only includes the facts the firm confirmed in the documents it reviewed; some deadlines may not appear.";

describe("the report content", () => {
    it("summarizes requests, the confirmed profile and the upcoming radar of the last 90 days", async () => {
        as(OWNER);
        const res = await request(app).get(`${base}/90d`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            locale: "es-MX",
            matter_name: "Patito · Iguala 2026",
            period: { days: 90, start: "2026-08-20", end: "2026-11-17", time_zone: "America/Mexico_City" },
            horizon: { start: "2026-11-17", end: "2027-02-15" },
            disclaimer: ES_DISCLAIMER,
            scope_note: ES_SCOPE,
        });
        const { requests } = res.body;
        expect(requests.total).toBe(2);
        expect(requests.by_type.map((t: { type_id: string; count: number }) => [t.type_id, t.count])).toEqual([[TYPE_A, 1], [TYPE_B, 1]]);
        expect(requests.closed).toHaveLength(1);
        expect(requests.closed[0]).toMatchObject({ calendar_days: 10, closed_on: "2026-10-11" });
        expect(JSON.stringify(res.body)).not.toMatch(/level|complexity|rounds|assignee|senior/i);
        expect(requests.closed_average_calendar_days).toBe(10);
        expect(requests.open.map((r: { calendar_days: number }) => r.calendar_days)).toEqual([7]);
        // Only the confirmed, not stale facts: expiry, overdue, business, poa and noData.
        expect(res.body.profile.confirmed_total).toBe(5);
        expect(res.body.profile.confirmed_in_period).toHaveLength(5);
        expect(res.body.radar.upcoming.map((i: { key: string; days_left: number }) => [i.key, i.days_left])).toEqual([
            [keyOf(FACTS.expiry, "notice"), 14],
            [keyOf(FACTS.expiry, "expiry"), 44],
        ]);
    });

    it("does not count the client assistant's answers as requests: the same report with a month of answers on the matter (C6-6)", async () => {
        as(OWNER);
        const before = (await request(app).get(`${base}/90d`)).body;
        const events = (h.state!.tables.client_assistant_events ??= []);
        for (let i = 0; i < 12; i += 1)
            events.push({ id: crypto.randomUUID(), seq: i + 1, matter_id: MATTER, door: i % 2 ? "whatsapp" : "prueba", result: "answered", reason: null, created_at: "2026-11-10T18:00:00Z" });
        (h.state!.tables.client_assistant_cap_events ??= []).push({ id: crypto.randomUUID(), seq: 1, matter_id: MATTER, monthly_cap: 3, actor_user_id: OWNER, created_at: "2026-11-10T18:00:00Z" });
        const after = (await request(app).get(`${base}/90d`)).body;
        expect(after.requests.total).toBe(2);
        expect(after).toEqual(before);
        expect(after.requests.total).toBe(before.requests.total);
    });

    it("never names hours, time worked or an estimate", async () => {
        as(OWNER);
        for (const locale of ["es-MX", "en-US"]) {
            const res = await request(app).get(`${base}/90d?locale=${locale}`);
            for (const key of keysOf(res.body)) expect(key).not.toMatch(HOURS);
            expect(JSON.stringify(res.body)).not.toMatch(HOURS);
        }
    });

    it("answers in English on request, and a shorter period on 30d", async () => {
        as(OWNER);
        const en = await request(app).get(`${base}/90d?locale=en-US`);
        expect(en.body).toMatchObject({ locale: "en-US", disclaimer: EN_DISCLAIMER, scope_note: EN_SCOPE });
        const short = await request(app).get(`${base}/30d`);
        expect(short.body.period).toMatchObject({ days: 30, start: "2026-10-19" });
        expect(short.body.requests.closed).toHaveLength(0);
        // The look-ahead is as long as the period: the expiry 44 days away is out of a 30 day report.
        expect(short.body.radar.upcoming.map((i: { days_left: number }) => i.days_left)).toEqual([14]);
    });

    it("follows the day in Mexico City", async () => {
        as(OWNER);
        vi.setSystemTime(new Date("2026-11-18T05:59:00Z"));
        expect((await request(app).get(`${base}/90d`)).body.period.end).toBe("2026-11-17");
        vi.setSystemTime(new Date("2026-11-18T06:00:00Z"));
        expect((await request(app).get(`${base}/90d`)).body.period.end).toBe("2026-11-18");
    });

    it("leaves a pending fact out until a lawyer confirms it", async () => {
        as(EDITOR);
        expect((await request(app).get(`${base}/90d`)).body.profile.confirmed_total).toBe(5);
        await request(app).post(`/projects/${PROJECT}/matters/${MATTER}/profile/facts/${FACTS.pending}/confirm`).send({});
        const after = await request(app).get(`${base}/90d`);
        expect(after.body.profile.confirmed_total).toBe(6);
        expect(after.body.radar.upcoming.some((i: { key: string }) => i.key === keyOf(FACTS.pending, "expiry"))).toBe(true);
    });

    it("writes nothing when it generates the report or the Word file", async () => {
        as(OWNER);
        const snapshot = () => JSON.stringify(Object.entries(tables()).filter(([, rows]) => rows.length > 0));
        const before = snapshot();
        await request(app).get(`${base}/90d`);
        await download(`${base}/90d/docx`);
        expect(snapshot()).toBe(before);
    });

    it("refuses an unknown period or language", async () => {
        as(OWNER);
        for (const period of ["45d", "90", "180d", "xx"]) expect((await request(app).get(`${base}/${period}`)).status, period).toBe(404);
        const bad = await request(app).get(`${base}/90d?locale=fr-FR`);
        expect(bad.status).toBe(400);
        expect(bad.body.code).toBe("invalid_report");
    });
});

describe("the Word file", () => {
    it("is a valid Word package with the planning-aid text and the scope note", async () => {
        as(OWNER);
        const res = await download(`${base}/90d/docx`);
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toContain("wordprocessingml.document");
        expect(res.headers["content-disposition"]).toContain("attachment");
        expect(res.headers["content-disposition"]).toContain("reporte-iguala-2026-11-17.docx");
        const bytes = res.body as Buffer;
        expect(await validateDocxPackage(Uint8Array.from(bytes).buffer)).toBe(true);
        const text = await docxToMarkdown(bytes);
        expect(text).toContain(ES_DISCLAIMER);
        expect(text).toContain(ES_SCOPE);
        // The scope note comes right after the planning-aid text.
        expect(text.indexOf(ES_SCOPE) - (text.indexOf(ES_DISCLAIMER) + ES_DISCLAIMER.length)).toBeLessThan(10);
        expect(text).not.toMatch(HOURS);
        expect(text).toContain("Vigencia del arrendamiento");
        expect(text).toContain("Solicitudes atendidas");
    });

    it("still makes the Word file when the matter holds as many requests as are ever listed, all of them closed", async () => {
        as(OWNER);
        for (let n = 0; n < 1_500; n++)
            tables().matter_requests.push({
                id: id(10_000 + n), matter_id: MATTER, type_id: TYPE_A, title: `Solicitud masiva ${n}`, complexity: "routine",
                status: "closed", assignee_user_id: null, assignee_level: null, received_on: "2026-10-01", closed_on: "2026-10-11",
                version: 1, created_at: stamp(), updated_at: stamp(),
            });
        const res = await download(`${base}/90d/docx`);
        expect(res.status).toBe(200);
        expect(await validateDocxPackage(Uint8Array.from(res.body as Buffer).buffer)).toBe(true);
    });

    it("carries the English planning-aid text and scope note in the English file", async () => {
        as(OWNER);
        const res = await download(`${base}/90d/docx?locale=en-US`);
        const text = await docxToMarkdown(res.body as Buffer);
        expect(res.headers["content-disposition"]).toContain("retainer-report-2026-11-17.docx");
        expect(text).toContain(EN_DISCLAIMER);
        expect(text).toContain(EN_SCOPE);
        expect(text).not.toMatch(HOURS);
    });

    it("shows a request's title as text, never as Markdown structure", async () => {
        as(OWNER);
        const res = await download(`${base}/90d/docx`);
        const text = await docxToMarkdown(res.body as Buffer);
        // The table still has its columns: the pipe in the title did not split a cell.
        // The characters stay literal (the converter escapes them back), and the row keeps its five cells.
        const row = text.split("\n").find((line) => line.includes("Patito") && line.startsWith("|"))!;
        expect(row).toContain("Contrato \\*\\*con\\*\\* \\[Patito\\](x) | uno | Contratos con clientes | 2026-10-01 | 2026-10-11 | 10 |");
    });
});

describe("who generates the report (permission matrix)", () => {
    it.each([
        ["owner", OWNER, 200],
        ["editor", EDITOR, 200],
        ["viewer", VIEWER, 403],
        ["technical operator", TECH, 403],
        ["org member outside the matter", STRANGER, 404],
        ["org admin without membership", ORG_ADMIN, 404],
        ["person of another firm", OUTSIDER, 404],
        ["removed member", REMOVED, 404],
    ])("%s: preview and Word file", async (_name, user, status) => {
        as(user);
        expect((await request(app).get(`${base}/90d`)).status).toBe(status);
        expect((await download(`${base}/90d/docx`)).status).toBe(status);
    });

    it("a refused member sees the write-required code", async () => {
        as(VIEWER);
        expect((await request(app).get(`${base}/90d`)).body.code).toBe("matter_write_required");
    });

    it("answers 404 for a matter that is not a private retainer", async () => {
        as(OWNER);
        for (const [project, matter] of [[PLAIN_PROJECT, PLAIN_MATTER], [PUBLIC_PROJECT, PUBLIC_MATTER]]) {
            expect((await request(app).get(`/projects/${project}/matters/${matter}/report/90d`)).status).toBe(404);
            expect((await request(app).get(`/projects/${project}/matters/${matter}/report/90d/docx`)).status).toBe(404);
        }
    });

    it("refuses a malformed project or matter id, and a matter of another project, with 404", async () => {
        as(OWNER);
        expect((await request(app).get(`/projects/nope/matters/${MATTER}/report/90d`)).status).toBe(404);
        expect((await request(app).get(`/projects/${PROJECT}/matters/nope/report/90d`)).status).toBe(404);
        expect((await request(app).get(`/projects/${PROJECT}/matters/${SECOND_MATTER}/report/90d`)).status).toBe(404);
    });

    it("keeps the requests of another matter and another firm out", async () => {
        as(OWNER);
        const res = await request(app).get(`${base}/90d`);
        expect(JSON.stringify(res.body)).not.toContain("Solicitud 4");
        expect(JSON.stringify(res.body)).not.toContain("Mapache");
    });
});

describe("marking the report as sent", () => {
    const sent = (period = "90d", path = base) => request(app).post(`${path}/${period}/sent`);

    it.each([
        ["owner", OWNER, 201],
        ["editor", EDITOR, 201],
        ["viewer", VIEWER, 403],
        ["technical operator", TECH, 403],
        ["org admin without membership", ORG_ADMIN, 404],
        ["stranger", STRANGER, 404],
        ["person of another firm", OUTSIDER, 404],
        ["removed member", REMOVED, 404],
    ])("%s", async (_name, user, status) => {
        as(user);
        const res = await sent().send({});
        expect(res.status).toBe(status);
        expect(tables().matter_report_sent_events).toHaveLength(status === 201 ? 1 : 0);
    });

    it("records who, when, which period and the note, and nothing else is sent", async () => {
        as(EDITOR);
        const res = await sent("30d").send({ note: "  Enviado por correo a Patito  " });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            period_start: "2026-10-19",
            period_end: "2026-11-17",
            period_days: 30,
            note: "Enviado por correo a Patito",
            sent_by: EDITOR,
            sent_by_name: "Elena Editora",
        });
        expect(tables().matter_report_sent_events).toEqual([
            expect.objectContaining({ matter_id: MATTER, actor_user_id: EDITOR, period_days: 30, note: "Enviado por correo a Patito" }),
        ]);
    });

    it("takes no note, and the same period may be marked again", async () => {
        as(OWNER);
        expect((await sent().send({})).body.note).toBeNull();
        expect((await sent().send()).status).toBe(201);
        expect(tables().matter_report_sent_events).toHaveLength(2);
    });

    it("refuses a malformed body, a long note and an unknown period", async () => {
        as(OWNER);
        for (const body of [{ note: 5 }, { note: "x".repeat(501) }, []]) {
            const res = await sent().send(body as object);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.body.code).toBe("invalid_report");
        }
        expect((await sent("45d").send({})).status).toBe(404);
        expect(tables().matter_report_sent_events).toHaveLength(0);
    });

    it("refuses a matter that is not a private retainer with 409", async () => {
        as(OWNER);
        for (const [project, matter] of [[PLAIN_PROJECT, PLAIN_MATTER], [PUBLIC_PROJECT, PUBLIC_MATTER]]) {
            const res = await sent("90d", `/projects/${project}/matters/${matter}/report`).send({});
            expect(res.status).toBe(409);
            expect(res.body.code).toBe("matter_not_retainer");
        }
    });

    it("fails, without a success answer, when the record cannot be written", async () => {
        as(OWNER);
        h.state!.failNext("matter_report_sent_events", "insert", { code: "XX000", message: "boom" });
        expect((await sent().send({})).status).toBe(500);
        expect(tables().matter_report_sent_events).toHaveLength(0);
    });

    it("offers no way to change or delete a record", async () => {
        as(OWNER);
        await sent().send({});
        const row = tables().matter_report_sent_events[0];
        for (const method of ["put", "patch", "delete"] as const)
            expect((await request(app)[method](`${base}/sent/${row.id}`).send({})).status).toBeGreaterThanOrEqual(404);
        expect(tables().matter_report_sent_events).toEqual([row]);
    });
});

describe("the sent history", () => {
    it("is read by every member of the matter, newest first", async () => {
        as(EDITOR);
        await request(app).post(`${base}/90d/sent`).send({ note: "primero" });
        // memoryDb applies no column defaults (prod: now()), so seed distinct created_at.
        tables().matter_report_sent_events[0].created_at = "2026-11-17T18:00:00.000Z";
        vi.setSystemTime(new Date("2026-11-18T18:00:00Z"));
        await request(app).post(`${base}/60d/sent`).send({ note: "segundo" });
        tables().matter_report_sent_events[1].created_at = "2026-11-18T18:00:00.000Z";
        expect(tables().matter_report_sent_events.map((row) => row.note)).toEqual(["primero", "segundo"]);
        for (const [user, canWrite] of [[OWNER, true], [EDITOR, true], [VIEWER, false], [TECH, false]] as const) {
            as(user);
            const res = await request(app).get(`${base}/sent`);
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ retainer: true, can_write: canWrite });
            expect(res.body.sent.map((row: { note: string }) => row.note)).toEqual(["segundo", "primero"]);
            expect(res.body.sent[0]).toMatchObject({ sent_by: EDITOR, sent_by_name: "Elena Editora", period_days: 60 });
        }
    });

    it.each([
        ["org admin without membership", ORG_ADMIN],
        ["stranger", STRANGER],
        ["person of another firm", OUTSIDER],
        ["removed member", REMOVED],
    ])("is a 404 for %s", async (_name, user) => {
        as(user);
        expect((await request(app).get(`${base}/sent`)).status).toBe(404);
    });

    it("says a matter that is not a private retainer has none", async () => {
        as(OWNER);
        for (const [project, matter] of [[PLAIN_PROJECT, PLAIN_MATTER], [PUBLIC_PROJECT, PUBLIC_MATTER]]) {
            const res = await request(app).get(`/projects/${project}/matters/${matter}/report/sent`);
            expect(res.body).toEqual({ retainer: false, can_write: false, in_training: false, sent: [] });
        }
    });

    it("keeps the records of another matter out", async () => {
        as(OWNER);
        await request(app).post(`/projects/${SECOND_PROJECT}/matters/${SECOND_MATTER}/report/90d/sent`).send({ note: "otro" });
        expect((await request(app).get(`${base}/sent`)).body.sent).toEqual([]);
    });
});

describe("the quarterly report", () => {
    const reqRow = (n: number, fields: Record<string, unknown>) =>
        tables().matter_requests.push({
            id: id(2000 + n), matter_id: MATTER, type_id: TYPE_A, title: `Trimestral ${n}`, complexity: "routine",
            status: "received", assignee_user_id: null, assignee_level: null, received_on: "2026-07-05", closed_on: null,
            version: 1, created_at: `${fields.received_on ?? "2026-07-05"}T12:00:00.000Z`, updated_at: stamp(), ...fields,
        });
    /** Five requests in the third quarter (two still open on 30 September) and five in the second. */
    const seedQuarters = () => {
        for (let n = 0; n < 3; n++) reqRow(n, { status: "closed", received_on: "2026-07-05", closed_on: `2026-07-${String(9 + n * 2).padStart(2, "0")}` });
        reqRow(3, { received_on: "2026-09-10", status: "closed", closed_on: "2026-10-02" });
        reqRow(4, { received_on: "2026-09-12", status: "in_review" });
        for (let n = 5; n < 10; n++) reqRow(n, { received_on: "2026-05-05", status: "closed", closed_on: "2026-05-08", type_id: TYPE_B });
    };

    it("is the last full calendar quarter, compared with the one before it", async () => {
        as(OWNER);
        seedQuarters();
        const res = await request(app).get(`${base}/quarter`);
        expect(res.status).toBe(200);
        expect(res.body.period).toEqual({ kind: "quarter", days: 92, start: "2026-07-01", end: "2026-09-30", time_zone: "America/Mexico_City", has_data: true, quarter: { year: 2026, number: 3, in_progress: false } });
        expect(res.body.figures).toMatchObject({ total: 5, received: 5, closed: 3, open_at_end: 2, median_calendar_days: 6, average_calendar_days: 6 });
        expect(res.body.requests.open.map((r: { id: string }) => r.id).sort()).toEqual([id(2003), id(2004)]);
        // Request 3 was closed on 2 October, after the quarter: on 30 September it was open, for 20 days.
        const late = res.body.requests.open.find((r: { id: string }) => r.id === id(2003));
        expect(late).toMatchObject({ status: "open_at_end", calendar_days: 20 });
        expect(res.body.requests.by_status).toMatchObject({ closed: 3, open_at_end: 2 });
        // Second quarter: five requests plus the one closed on 2026-06-01 from the seed: six; both quarters have at least five.
        expect(res.body.comparison).toMatchObject({ compared: true, previous_has_data: true, previous_period: { year: 2026, number: 2, start: "2026-04-01", end: "2026-06-30" } });
        expect(res.body.comparison.previous).toMatchObject({ total: 6, closed: 6, median_calendar_days: 3 });
        expect(res.body.comparison.by_type.map((e: { type_id: string; current: number; previous: number }) => [e.type_id, e.current, e.previous])).toEqual([[TYPE_A, 5, 1], [TYPE_B, 0, 5]]);
        expect(res.body.horizon).toEqual({ start: "2026-11-17", end: "2027-02-15" });
    });

    it("does not compare when the quarter holds fewer than five requests", async () => {
        as(OWNER);
        const res = await request(app).get(`${base}/quarter`);
        expect(res.body.figures.total).toBe(0);
        expect(res.body.comparison).toMatchObject({ compared: false, previous: null, by_type: [] });
    });

    it("compares only the retainer's own requests, never another retainer's or an average", async () => {
        as(OWNER);
        seedQuarters();
        for (let n = 0; n < 8; n++)
            tables().matter_requests.push({ id: id(2800 + n), matter_id: SECOND_MATTER, type_id: TYPE_A, title: `Mapache ${n}`, complexity: "complex", status: "closed", assignee_user_id: null, assignee_level: null, received_on: "2026-05-05", closed_on: "2026-05-09", version: 1, created_at: "2026-05-05T12:00:00.000Z", updated_at: stamp() });
        const res = await request(app).get(`${base}/quarter`);
        expect(res.body.comparison.previous).toMatchObject({ total: 6, closed: 6 });
        expect(res.body.comparison.previous).not.toHaveProperty("by_complexity");
        expect(JSON.stringify(res.body)).not.toMatch(/average_of|firm_|benchmark|other_retainers/i);
    });

    it("says no data, never zero, for a quarter before the first request recorded", async () => {
        as(OWNER);
        tables().matter_requests.length = 0;
        reqRow(1, { received_on: "2026-08-05", created_at: "2026-08-05T12:00:00.000Z" });
        const res = await request(app).get(`${base}/quarter`);
        expect(res.body.comparison).toMatchObject({ compared: false, previous_has_data: false, previous: null });
        const text = await docxToMarkdown((await download(`${base}/quarter/docx`)).body as Buffer);
        expect(text).toContain("Sin dato del trimestre anterior");
        tables().matter_requests.length = 0;
        reqRow(2, { received_on: "2026-10-05", created_at: "2026-10-05T12:00:00.000Z" });
        const before = await request(app).get(`${base}/quarter`);
        expect(before.body.period.has_data).toBe(false);
        const empty = await docxToMarkdown((await download(`${base}/quarter/docx?locale=en-US`)).body as Buffer);
        expect(empty).toContain("No data: in this quarter");
        expect(empty).not.toContain("Requests received");
    });

    it("sends nothing anywhere: no outgoing request while it generates, downloads or records", async () => {
        as(OWNER);
        seedQuarters();
        const outgoing = vi.spyOn(globalThis, "fetch");
        await request(app).get(`${base}/quarter`);
        await download(`${base}/quarter/docx`);
        await request(app).post(`${base}/quarter/docx`).send({ sentence: "hola" });
        await request(app).post(`${base}/quarter/sent`).send({});
        expect(outgoing).not.toHaveBeenCalled();
        outgoing.mockRestore();
    });

    it("can also be the quarter in progress, up to today", async () => {
        as(EDITOR);
        const res = await request(app).get(`${base}/current-quarter?locale=en-US`);
        expect(res.status).toBe(200);
        expect(res.body.period).toMatchObject({ kind: "quarter", days: 48, start: "2026-10-01", end: "2026-11-17", quarter: { number: 4, in_progress: true } });
        expect(res.body.requests.total).toBe(2);
        expect(res.body.locale).toBe("en-US");
    });

    it("keeps the same figures for the same data, and writes nothing", async () => {
        as(OWNER);
        seedQuarters();
        const snapshot = () => JSON.stringify(Object.entries(tables()).filter(([, rows]) => rows.length > 0));
        const before = snapshot();
        const first = await request(app).get(`${base}/quarter`);
        const second = await request(app).get(`${base}/quarter`);
        await download(`${base}/quarter/docx`);
        expect(second.body).toEqual(first.body);
        expect(snapshot()).toBe(before);
    });

    it("never names hours, time worked, an estimate or a saving, in either language", async () => {
        as(OWNER);
        seedQuarters();
        for (const locale of ["es-MX", "en-US"]) {
            const res = await request(app).get(`${base}/quarter?locale=${locale}`);
            for (const key of keysOf(res.body)) expect(key).not.toMatch(HOURS);
            expect(JSON.stringify(res.body)).not.toMatch(HOURS);
            const file = await download(`${base}/quarter/docx?locale=${locale}`);
            const text = await docxToMarkdown(file.body as Buffer);
            expect(text).not.toMatch(HOURS);
            expect(text).not.toMatch(/ahorro|saving|estimaci|estimate|\$/i);
        }
    });

    it("is a Word file with the two fixed texts at the start and at the end, the new sections and no person", async () => {
        as(OWNER);
        seedQuarters();
        const res = await download(`${base}/quarter/docx`);
        expect(res.status).toBe(200);
        expect(res.headers["content-disposition"]).toContain("reporte-trimestral-2026-T3.docx");
        expect(await validateDocxPackage(Uint8Array.from(res.body as Buffer).buffer)).toBe(true);
        const text = await docxToMarkdown(res.body as Buffer);
        expect(text).toContain("Reporte trimestral de la iguala");
        expect(text).toContain("Trimestre: T3 2026");
        for (const heading of ["Lo que atendimos", "Cómo respondimos", "Lo que vigilamos", "Qué viene y qué proponemos"]) expect(text).toContain(heading);
        expect(text).not.toContain("atendidos");
        expect(text).toContain("Trimestre anterior");
        expect(text.indexOf(ES_DISCLAIMER)).toBeLessThan(text.indexOf("Lo que atendimos"));
        expect(text.indexOf(ES_SCOPE)).toBeLessThan(text.indexOf("Lo que atendimos"));
        expect(text.lastIndexOf(ES_DISCLAIMER)).toBeGreaterThan(text.indexOf("Qué viene y qué proponemos"));
        expect(text.trimEnd().replace(/[*_]+$/, "").endsWith(ES_SCOPE)).toBe(true);
        for (const name of ["Elena", "elena@example.test", EDITOR, OWNER]) expect(text).not.toContain(name);
        const en = await docxToMarkdown((await download(`${base}/quarter/docx?locale=en-US`)).body as Buffer);
        expect(en).toContain("Quarterly retainer report");
        expect(en).toContain("Previous quarter");
        expect(en.trimEnd().replace(/[*_]+$/, "").endsWith(EN_SCOPE)).toBe(true);
    });

    it("never shows the client the effort behind the work: no level, complexity, rounds or person, in the quarter and the 90 day Word file and their JSON", async () => {
        as(OWNER);
        seedQuarters();
        reqRow(20, { received_on: "2026-07-05", assignee_level: "senior", assignee_user_id: EDITOR, complexity: "complex" });
        reqRow(21, { received_on: "2026-07-06", assignee_level: "senior", assignee_user_id: OWNER });
        tables().matter_request_rounds.push({ id: id(9500), request_id: id(2020), matter_id: MATTER, round_number: 1 });
        for (const locale of ["es-MX", "en-US"])
            for (const period of ["quarter", "current-quarter", "90d"]) {
                const text = await docxToMarkdown((await download(`${base}/${period}/docx?locale=${locale}`)).body as Buffer);
                expect(text, `${period} ${locale}`).not.toMatch(/nivel|Sénior|Junior|Pasante|Socio|complejidad|rondas|rutinaria|estándar|compleja|level|complexity|rounds|routine|standard|complex|apprentice|senior|partner|Elena/i);
                const json = JSON.stringify((await request(app).get(`${base}/${period}?locale=${locale}`)).body);
                expect(json).not.toMatch(/level|complex|round|assignee|apprentice|senior|"unassigned"/i);
            }
    });

    describe("the partner's own sentence", () => {
        const post = (path: string, body: unknown) => request(app).post(path).send(body as object).buffer(true).parse(binary as never);

        it("goes into the Word file, as text, before the closing texts, and is stored nowhere", async () => {
            as(OWNER);
            seedQuarters();
            const snapshot = () => JSON.stringify(Object.entries(tables()).filter(([, rows]) => rows.length > 0));
            const before = snapshot();
            const res = await post(`${base}/quarter/docx`, { sentence: "Proponemos **renovar** la iguala [aquí](x) en enero" });
            expect(res.status).toBe(200);
            const text = await docxToMarkdown(res.body as Buffer);
            expect(text).toContain("Comentario del despacho");
            expect(text).toContain("Proponemos \\*\\*renovar\\*\\* la iguala \\[aquí\\](x) en enero");
            expect(text.indexOf("Qué viene y qué proponemos")).toBeLessThan(text.indexOf("Comentario del despacho"));
            expect(text.indexOf("Comentario del despacho")).toBeLessThan(text.lastIndexOf(ES_DISCLAIMER));
            expect(snapshot()).toBe(before);
            expect(JSON.stringify((await request(app).get(`${base}/quarter`)).body)).not.toContain("renovar");
            expect(JSON.stringify((await request(app).get(`${base}/sent`)).body)).not.toContain("renovar");
        });

        it("is not logged, not reported as an error and not written to the audit trail", async () => {
            as(OWNER);
            const secret = "FRASE-SECRETA-DEL-SOCIO";
            const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => undefined));
            await post(`${base}/quarter/docx`, { sentence: secret });
            await request(app).post(`${base}/quarter/docx`).send({ sentence: secret.repeat(40) });
            await request(app).post(`${base}/quarter/docx`).send({ sentence: [secret] });
            const logged = spies.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call))).join("\n");
            spies.forEach((spy) => spy.mockRestore());
            expect(logged).not.toContain(secret);
            expect(JSON.stringify(Object.values(tables()))).not.toContain(secret);
        });

        it("is optional, and the file without it has no heading for it", async () => {
            as(OWNER);
            const text = await docxToMarkdown((await post(`${base}/quarter/docx`, {})).body as Buffer);
            expect(text).not.toContain("Comentario del despacho");
        });

        it("refuses a long sentence, a sentence that is not text and a body that is not an object", async () => {
            as(OWNER);
            for (const body of [{ sentence: "x".repeat(501) }, { sentence: 5 }, []]) {
                const res = await request(app).post(`${base}/quarter/docx`).send(body as object);
                expect(res.status, JSON.stringify(body)).toBe(400);
                expect(res.body.code).toBe("invalid_report");
            }
            expect((await request(app).post(`${base}/90d/docx?locale=fr-FR`).send({})).status).toBe(400);
            expect((await request(app).post(`${base}/45d/docx`).send({})).status).toBe(404);
        });

        it("is available in the English file and in a rolling report too", async () => {
            as(EDITOR);
            const en = await docxToMarkdown((await post(`${base}/quarter/docx?locale=en-US`, { sentence: "See you in January" })).body as Buffer);
            expect(en).toContain("Note from the firm");
            expect(en).toContain("See you in January");
            const rolling = await docxToMarkdown((await post(`${base}/90d/docx`, { sentence: "Gracias" })).body as Buffer);
            expect(rolling).toContain("Gracias");
        });
    });

    describe("who generates it", () => {
        it.each([
            ["owner", OWNER, 200],
            ["editor", EDITOR, 200],
            ["viewer", VIEWER, 403],
            ["technical operator", TECH, 403],
            ["org member outside the matter", STRANGER, 404],
            ["org admin without membership", ORG_ADMIN, 404],
            ["person of another firm", OUTSIDER, 404],
            ["removed member", REMOVED, 404],
        ])("%s: preview, Word file and Word file with a sentence", async (_name, user, status) => {
            as(user);
            for (const period of ["quarter", "current-quarter"]) {
                expect((await request(app).get(`${base}/${period}`)).status, period).toBe(status);
                expect((await download(`${base}/${period}/docx`)).status, period).toBe(status);
                expect((await request(app).post(`${base}/${period}/docx`).send({ sentence: "hola" })).status, period).toBe(status);
            }
        });

        it("answers 404 for a matter that is not a private retainer and for another matter's project", async () => {
            as(OWNER);
            for (const [project, matter] of [[PLAIN_PROJECT, PLAIN_MATTER], [PUBLIC_PROJECT, PUBLIC_MATTER]]) {
                expect((await request(app).get(`/projects/${project}/matters/${matter}/report/quarter`)).status).toBe(404);
                expect((await request(app).post(`/projects/${project}/matters/${matter}/report/quarter/docx`).send({})).status).toBe(404);
            }
            expect((await request(app).get(`/projects/${PROJECT}/matters/${SECOND_MATTER}/report/quarter`)).status).toBe(404);
        });

        it("keeps the requests of another matter out", async () => {
            as(OWNER);
            seedQuarters();
            tables().matter_requests.push({ id: id(2900), matter_id: SECOND_MATTER, type_id: TYPE_A, title: "Mapache trimestral", complexity: "routine", status: "received", assignee_user_id: null, assignee_level: null, received_on: "2026-08-01", closed_on: null, version: 1, created_at: stamp(), updated_at: stamp() });
            expect(JSON.stringify((await request(app).get(`${base}/quarter`)).body)).not.toContain("Mapache");
        });
    });

    describe("marking a quarter as sent", () => {
        const sent = (period: string) => request(app).post(`${base}/${period}/sent`);

        it("writes one insert-only row with the quarter, and the history says it was a quarter", async () => {
            as(EDITOR);
            const res = await sent("quarter").send({ note: "Por correo" });
            expect(res.status).toBe(201);
            expect(res.body).toMatchObject({ period_kind: "quarter", period_start: "2026-07-01", period_end: "2026-09-30", period_days: 92, note: "Por correo", sent_by: EDITOR });
            expect(tables().matter_report_sent_events).toEqual([expect.objectContaining({ matter_id: MATTER, period_kind: "quarter", period_days: 92 })]);
            const history = await request(app).get(`${base}/sent`);
            expect(history.body.sent[0]).toMatchObject({ period_kind: "quarter", period_days: 92 });
        });

        it("records the quarter in progress up to today, and a rolling period as before", async () => {
            as(OWNER);
            expect((await sent("current-quarter").send({})).body).toMatchObject({ period_kind: "quarter", period_start: "2026-10-01", period_end: "2026-11-17", period_days: 48 });
            expect((await sent("90d").send({})).body).toMatchObject({ period_kind: "days", period_days: 90 });
        });

        it.each([
            ["viewer", VIEWER, 403],
            ["technical operator", TECH, 403],
            ["org admin without membership", ORG_ADMIN, 404],
            ["stranger", STRANGER, 404],
            ["person of another firm", OUTSIDER, 404],
            ["removed member", REMOVED, 404],
        ])("%s writes nothing", async (_name, user, status) => {
            as(user);
            expect((await sent("quarter").send({})).status).toBe(status);
            expect(tables().matter_report_sent_events).toHaveLength(0);
        });

        it("refuses a matter that is not a private retainer with 409, and an unknown period with 404", async () => {
            as(OWNER);
            const res = await request(app).post(`/projects/${PLAIN_PROJECT}/matters/${PLAIN_MATTER}/report/quarter/sent`).send({});
            expect(res.status).toBe(409);
            expect((await sent("last-quarter").send({})).status).toBe(404);
        });
    });
});

describe("a person in training", () => {
    const refused = (res: request.Response) => {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("report_trainee");
    };

    it("does not generate, download or mark the report as sent, quarterly or rolling", async () => {
        as(PASANTE);
        for (const period of ["90d", "30d", "quarter", "current-quarter"]) {
            refused(await request(app).get(`${base}/${period}`));
            refused(await request(app).get(`${base}/${period}/docx`));
            refused(await request(app).post(`${base}/${period}/docx`).send({ sentence: "hola" }));
            refused(await request(app).post(`${base}/${period}/sent`).send({}));
        }
        expect(tables().matter_report_sent_events).toHaveLength(0);
    });

    it("is refused before anything is computed", async () => {
        as(PASANTE);
        h.state!.failNext("matter_requests", "select", { code: "XX000", message: "boom" });
        refused(await request(app).get(`${base}/quarter`));
    });

    it("reads the sent history and is told why there is no report", async () => {
        as(OWNER);
        await request(app).post(`${base}/90d/sent`).send({});
        as(PASANTE);
        const res = await request(app).get(`${base}/sent`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ retainer: true, can_write: false, in_training: true });
        expect(res.body.sent).toHaveLength(1);
        as(OWNER);
        expect((await request(app).get(`${base}/sent`)).body).toMatchObject({ can_write: true, in_training: false });
    });

    it("leaves the answer for a stranger and a reader as it was", async () => {
        as(STRANGER);
        expect((await request(app).get(`${base}/quarter`)).status).toBe(404);
        as(VIEWER);
        expect((await request(app).get(`${base}/quarter`)).body.code).toBe("matter_write_required");
    });
});

describe("the partner's panel", () => {
    const panelPath = `${base}/panel`;
    const reqRow = (n: number, fields: Record<string, unknown>) =>
        tables().matter_requests.push({
            id: id(3000 + n), matter_id: MATTER, type_id: TYPE_A, title: `Titulo reservado ${n}`, complexity: "routine",
            status: "received", assignee_user_id: null, assignee_level: null, received_on: "2026-07-05", closed_on: null,
            version: 1, created_at: `${fields.received_on ?? "2026-07-05"}T12:00:00.000Z`, updated_at: stamp(), ...fields,
        });
    /** Eight requests in the second quarter and five in the third; two of the third are still open on 30 September. */
    const seed = () => {
        for (let n = 0; n < 8; n++)
            reqRow(n, { received_on: "2026-05-05", status: "closed", closed_on: "2026-05-08", type_id: TYPE_B, complexity: "complex", assignee_level: "senior", assignee_user_id: EDITOR });
        for (let n = 10; n < 13; n++) reqRow(n, { status: "closed", received_on: "2026-07-05", closed_on: `2026-07-${String(9 + (n - 10) * 2).padStart(2, "0")}` });
        reqRow(13, { received_on: "2026-09-10", status: "closed", closed_on: "2026-10-02" });
        reqRow(14, { received_on: "2026-09-12", status: "in_review" });
        tables().matter_request_rounds.push({ id: id(9600), request_id: id(3010), matter_id: MATTER, round_number: 1 });
    };

    it("is the last full quarter by default, with the series of four quarters and this retainer's own figures", async () => {
        as(OWNER);
        seed();
        const res = await request(app).get(panelPath);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toContain("no-store");
        expect(res.body.matter_name).toBe("Patito · Iguala 2026");
        expect(res.body.series.map((entry: { quarter: { year: number; number: number } }) => [entry.quarter.year, entry.quarter.number])).toEqual([[2025, 4], [2026, 1], [2026, 2], [2026, 3]]);
        expect(res.body.selected.quarter).toMatchObject({ year: 2026, number: 3, in_progress: false, has_data: true });
        expect(res.body.selected.figures).toMatchObject({ total: 5, received: 5, closed: 3, open_at_end: 2, median_calendar_days: 6, average_calendar_days: 6 });
        expect(res.body.selected.by_type.map((e: { type_id: string; count: number }) => [e.type_id, e.count])).toEqual([[TYPE_A, 5]]);
        expect(res.body.selected.by_complexity).toEqual({ routine: 5, standard: 0, complex: 0 });
        expect(res.body.selected.by_level).toEqual({ apprentice: 0, junior: 0, senior: 0, partner: 0, unassigned: 5 });
        expect(res.body.watch).toEqual({ confirmed_facts: 5, upcoming_90_days: 2 });
        expect(res.body.min_requests).toBe(5);
    });

    it("gives the same figures for the quarter as the quarterly report, and the same answer twice", async () => {
        as(OWNER);
        seed();
        const panel = await request(app).get(panelPath);
        const report = await request(app).get(`${base}/quarter`);
        expect(panel.body.selected.figures).toEqual(report.body.figures);
        expect(panel.body.series[2].figures).toEqual(report.body.comparison.previous);
        expect((await request(app).get(panelPath)).body).toEqual(panel.body);
    });

    it("states a change of at least 40 % in the totals and by type, with the two numbers, and never about a level or a person", async () => {
        as(EDITOR);
        seed();
        const res = await request(app).get(panelPath);
        const kinds = res.body.observations.map((entry: { kind: string; direction: string; from: number; to: number }) => [entry.kind, entry.direction, entry.from, entry.to]);
        // Second quarter 8 + the one the seed closed on 2026-06-01 = 9; third 5.
        expect(kinds).toEqual(expect.arrayContaining([["received", "down", 9, 5]]));
        expect(JSON.stringify(res.body.observations)).not.toMatch(/level|senior|junior|apprentice|assignee|user/i);
    });

    it("can show the quarter in progress or a past quarter, and refuses a future or malformed one", async () => {
        as(OWNER);
        seed();
        const current = await request(app).get(`${panelPath}?quarter=current`);
        expect(current.body.selected.quarter).toMatchObject({ year: 2026, number: 4, in_progress: true });
        expect(current.body.selected.figures.total).toBe(4);
        expect(current.body.observations).toEqual([]);
        const past = await request(app).get(`${panelPath}?quarter=2026-Q2`);
        expect(past.body.selected.quarter).toMatchObject({ year: 2026, number: 2 });
        expect(past.body.selected.by_level).toEqual({ apprentice: 0, junior: 0, senior: 8, partner: 0, unassigned: 1 });
        for (const bad of ["2027-Q1", "2026-Q5", "next", "2026Q2", "1999-Q1"]) {
            const res = await request(app).get(`${panelPath}?quarter=${bad}`);
            expect(res.status, bad).toBe(400);
            expect(res.body.code).toBe("invalid_report");
        }
    });

    it("with fewer than five requests shows the numbers, no levels and no comparison", async () => {
        as(OWNER);
        for (let n = 0; n < 4; n++) reqRow(n, { received_on: "2026-07-05", assignee_level: "senior", assignee_user_id: EDITOR });
        const res = await request(app).get(panelPath);
        expect(res.body.selected.figures).toMatchObject({ total: 4 });
        expect(res.body.selected.by_level).toBeNull();
        expect(res.body.observations).toEqual([]);
    });

    it("says no data, never zero, for a quarter before the first request", async () => {
        as(OWNER);
        tables().matter_requests.length = 0;
        reqRow(1, { received_on: "2026-08-05" });
        const res = await request(app).get(panelPath);
        expect(res.body.series[0]).toMatchObject({ quarter: { has_data: false }, figures: null });
        expect(res.body.series[3].figures).not.toBeNull();
        tables().matter_requests.length = 0;
        const none = await request(app).get(panelPath);
        expect(none.body.selected).toMatchObject({ figures: null, by_complexity: null, rounds_total: null, by_level: null });
    });

    it("carries no title, name, person, day or round next to a level, and no hours or estimate", async () => {
        as(OWNER);
        seed();
        const res = await request(app).get(`${panelPath}?quarter=2026-Q2`);
        const text = JSON.stringify(res.body);
        expect(text).not.toMatch(/Titulo reservado|Elena|elena@|assignee|user_id|sent_by/);
        expect(text).not.toContain(EDITOR);
        expect(text).not.toContain(OWNER);
        for (const key of keysOf(res.body)) expect(key).not.toMatch(HOURS);
        expect(text).not.toMatch(HOURS);
        expect(Object.keys(res.body.selected.by_level)).toEqual(["apprentice", "junior", "senior", "partner", "unassigned"]);
        expect(res.body.selected.rounds_by_type.every((row: Record<string, unknown>) => !("by_level" in row) && !("level" in row))).toBe(true);
    });

    it("keeps the requests of another matter and another firm out", async () => {
        as(OWNER);
        seed();
        for (let n = 0; n < 9; n++)
            tables().matter_requests.push({ id: id(3800 + n), matter_id: SECOND_MATTER, type_id: TYPE_A, title: `Mapache ${n}`, complexity: "complex", status: "closed", assignee_user_id: null, assignee_level: "partner", received_on: "2026-07-05", closed_on: "2026-07-09", version: 1, created_at: "2026-07-05T12:00:00.000Z", updated_at: stamp() });
        const res = await request(app).get(panelPath);
        expect(res.body.selected.figures.total).toBe(5);
        expect(JSON.stringify(res.body)).not.toContain("Mapache");
        expect(res.body.selected.by_level.partner).toBe(0);
    });

    it("writes nothing, sends nothing and offers no download or export", async () => {
        as(OWNER);
        seed();
        const snapshot = () => JSON.stringify(Object.entries(tables()).filter(([, rows]) => rows.length > 0));
        const before = snapshot();
        const outgoing = vi.spyOn(globalThis, "fetch");
        await request(app).get(panelPath);
        expect(snapshot()).toBe(before);
        expect(outgoing).not.toHaveBeenCalled();
        outgoing.mockRestore();
        for (const path of [`${panelPath}/docx`, `${panelPath}.csv`, `${panelPath}/export`, `${base}/panel/sent`])
            expect((await request(app).get(path)).status, path).toBe(404);
        for (const method of ["post", "put", "patch", "delete"] as const) expect((await request(app)[method](panelPath).send({})).status, method).toBeGreaterThanOrEqual(404);
    });

    describe("who reads it", () => {
        it.each([
            ["owner", OWNER, 200, undefined],
            ["editor", EDITOR, 200, undefined],
            ["viewer", VIEWER, 403, "matter_write_required"],
            ["technical operator", TECH, 403, "matter_write_required"],
            ["person in training", PASANTE, 403, "report_trainee"],
            ["org member outside the matter", STRANGER, 404, undefined],
            ["org admin without membership", ORG_ADMIN, 404, undefined],
            ["person of another firm", OUTSIDER, 404, undefined],
            ["removed member", REMOVED, 404, undefined],
        ])("%s", async (_name, user, status, code) => {
            as(user);
            seed();
            const res = await request(app).get(panelPath);
            expect(res.status).toBe(status);
            if (code) expect(res.body.code).toBe(code);
            if (status === 404) expect(JSON.stringify(res.body)).not.toMatch(/Patito|series|selected/);
            // A malformed quarter says nothing to a person who may not read the panel.
            if (status !== 200) expect((await request(app).get(`${panelPath}?quarter=zzz`)).status).toBe(status);
        });

        it("answers 404 for a matter that is not a private retainer, a malformed id and another matter's project", async () => {
            as(OWNER);
            for (const [project, matter] of [[PLAIN_PROJECT, PLAIN_MATTER], [PUBLIC_PROJECT, PUBLIC_MATTER]])
                expect((await request(app).get(`/projects/${project}/matters/${matter}/report/panel`)).status).toBe(404);
            expect((await request(app).get(`/projects/nope/matters/${MATTER}/report/panel`)).status).toBe(404);
            expect((await request(app).get(`/projects/${PROJECT}/matters/${SECOND_MATTER}/report/panel`)).status).toBe(404);
        });

        it("stops showing it to a person who leaves the matter on their next request", async () => {
            as(EDITOR);
            expect((await request(app).get(panelPath)).status).toBe(200);
            tables().matter_memberships.find((row) => row.user_id === EDITOR && row.matter_id === MATTER)!.status = "revoked";
            expect((await request(app).get(panelPath)).status).toBe(404);
        });

        it("is refused before anything is read for a person in training", async () => {
            as(PASANTE);
            h.state!.failNext("matter_requests", "select", { code: "XX000", message: "boom" });
            expect((await request(app).get(panelPath)).body.code).toBe("report_trainee");
        });
    });
});
