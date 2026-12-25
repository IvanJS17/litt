import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Donna's triage of a request over HTTP, against an in-memory database, a
// scripted Jev and a scripted AI route: the automatic run on creating a request
// (switch on, off, existing requests), what Jev is sent, the BYOK part with and
// without a key, validation in code, the decisions, the monthly cap and the
// permissions. Constraints, insert-only and the migration: requestTriage.postgres.test.ts.
const h = vi.hoisted(() => ({
    /** What the stand-in for the open-load function answers (nothing until a test says). */
    loadRows: [] as Record<string, unknown>[],
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]>; failNext: (table: string, op: string, error: unknown) => void },
    jev: { calls: [] as { key: string; request: { state: unknown; questions: Record<string, unknown> } }[], answer: null as null | (() => unknown), error: null as unknown },
    llm: { calls: [] as Record<string, unknown>[], answer: "{}", error: null as unknown },
    route: { ok: true },
    texts: {} as Record<string, string | null>,
    /** Documents linked as rounds to every new request, the first time its rounds are read. */
    rounds: [] as { round_number: number; document_id: string; version_id: string; created_at: string }[],
    egress: [] as Record<string, unknown>[],
    audit: [] as Record<string, unknown>[],
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => {
        const state = h.state!;
        const db = state.db as { from: (table: string) => unknown };
        // The automatic run starts as the request is created, before a test could link a
        // document to it: the test says what is linked, and it is there when the run reads.
        return {
            ...db,
            from: (table: string) => {
                if (table === "matter_request_rounds")
                    for (const row of state.tables.matter_requests)
                        if (!state.tables.matter_request_rounds.some((round) => round.request_id === row.id))
                            for (const round of h.rounds)
                                state.tables.matter_request_rounds.push({ id: `${row.id}-${round.round_number}`, request_id: row.id, matter_id: MATTER_ID, round_date: "2026-11-19", ...round });
                return db.from(table);
            },
            rpc: (state.db as { rpc: unknown }).rpc,
        };
    }),
}));
const MATTER_ID = "00000000-0000-4000-8000-000000000130";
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
vi.mock("../../lib/audit", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/audit")>()),
    recordAudit: vi.fn(async () => undefined),
    insertAuditEvent: vi.fn(async (_db: unknown, event: Record<string, unknown>) => {
        h.audit.push(event);
    }),
}));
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
vi.mock("../../lib/jev", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/jev")>()),
    jevApiKey: () => "synthetic-jev-key",
    askJev: vi.fn(async (key: string, req: { state: unknown; questions: Record<string, unknown> }) => {
        h.jev.calls.push({ key, request: JSON.parse(JSON.stringify(req)) });
        if (h.jev.error) throw h.jev.error;
        return h.jev.answer!();
    }),
}));
vi.mock("../../lib/llm", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/llm")>()),
    completeText: vi.fn(async (params: Record<string, unknown>) => {
        h.llm.calls.push(params);
        if (h.llm.error) throw h.llm.error;
        return h.llm.answer;
    }),
}));
vi.mock("../../modules/client-profile/client-profile.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/client-profile/client-profile.service")>()),
    resolveExtractionRoute: vi.fn(async () =>
        h.route.ok
            ? { ok: true, data: { route: { provider: "claude", model: "claude-sonnet-5-5" }, resolved: { route: { provider: "claude", model: "claude-sonnet-5-5", credentialRef: "personal" }, apiKeys: { claude: "sk-own" } } } }
            : { ok: false, kind: "unprocessable", detail: "An API key is required.", code: "missing_api_key" },
    ),
}));
vi.mock("../../modules/user/user.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/user/user.service")>()),
    recordChatEgressOrThrow: vi.fn(async (_db: unknown, args: Record<string, unknown>) => {
        h.egress.push(args);
    }),
}));
vi.mock("../../lib/documentTextCache", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/documentTextCache")>()),
    loadVersionTextState: vi.fn(async (_db: unknown, _doc: string, versionId: string) =>
        versionId in h.texts ? { revision: "r", text: h.texts[versionId], textlessPageCount: 0 } : null,
    ),
}));

import { app } from "../../app";
import { JEV_MODEL, JevError } from "../../lib/jev";
import { flushDocumentTriage, settleTriageRuns, triageTiming } from "../../modules/requests/requests.service";
import { DONNA_MONTHLY_RUN_CAP } from "../../modules/requests/requests.triage.shared";
import { DONNA_DAILY_RUN_CAP_PER_PERSON } from "../../modules/requests/requests.triage.shared";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Each prompt carries random hex: the fence delimiter of the documents (24 hex digits, requests.triage.run.ts) and, in Jev's input, a
// nonce (16). A test that compares two prompts, or looks for a short number in one, must first replace them: a run of 24 random hex
// digits contains "4242" about once in a thousand runs.
const withoutRandom = (text: string) => text.replace(/<<<(END )?[0-9a-f]{24} /g, "<<<$1DELIM ").replace(/nonce=\\"[0-9a-f]{16}\\"/g, "nonce=\\\"N\\\"");
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const MATTER = id(130);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const PASANTE = id(8);
const ORG_ADMIN = id(6);
const STRANGER = id(5);
const DOC = id(200);
const DOC2 = id(201);
const VERSION = id(210);
const VERSION2 = id(211);
const TYPE = id(300);
const TYPE_LABORAL = id(301);
const PLAYBOOK = id(400);
const DRAFT_PLAYBOOK = id(401);

const NAME = "Elena Editora";
const EMAIL = "elena@example.test";
const MARKER = "CLAUSULA-SECRETA-ZX81";

const base = `/projects/${PROJECT}/matters/${MATTER}/requests`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const create = (extra: Record<string, unknown> = {}) =>
    request(app).post(base).send({ title: "Contrato de arrendamiento", type_id: TYPE, complexity: "standard", ...extra });
const card = (requestId: string) => request(app).get(`${base}/${requestId}/triage`);

const choice = (pick: string, p = 0.9) => ({ type: "choice", choice: pick, confidence: p, probabilities: { [pick]: p } });
const jevAnswer = (over: Record<string, unknown> = {}) => ({
    model: JEV_MODEL,
    answers: {
        tipo: choice("tipo_2"),
        tipo_aplica: { type: "noul", noul: 0.95 },
        complejidad: choice("complex"),
        urgencia: { type: "score", score: 0.2, confidence: 0.9 },
        abogado: choice("abogado_1"),
        abogado_aplica: { type: "noul", noul: 0.9 },
        ...over,
    },
    inputTokens: 2_000,
    outputTokens: 40,
    latencyMs: 12,
});
const generative = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
        strategy: [
            { text: "Revisar la cláusula de rescisión", document_id: "doc_1", quote: "rescisión anticipada" },
            { text: "Pedir los anexos", document_id: null, quote: null },
        ],
        questions: ["¿Existen anexos firmados?", "¿Cuándo vence el plazo?"],
        documents: [{ name: "Respuesta al cliente", purpose: "Contestar la consulta", playbook_id: PLAYBOOK }],
        ...over,
    });

/**
 * public.reserve_donna_run, one call at a time (a transaction under the firm's lock):
 * counts the firm's reservations in the month and the person's in the day, and takes
 * the place only if both are under their cap. The real function is proved in
 * dbDonnaReservation.supabase.test.ts.
 */
const reserveDonnaRun = (args: Record<string, unknown>, all: Record<string, Row[]>) => {
    const rows = (all.matter_request_triage_reservations ??= []);
    const within = (row: Row, from: unknown, to: unknown) => String(row.created_at) >= String(from) && String(row.created_at) < String(to);
    const month = rows.filter((row) => row.org_id === args.p_org_id && within(row, args.p_month_start, args.p_month_end)).length;
    if (month >= Number(args.p_month_cap)) return "monthly_cap";
    const day = rows.filter((row) => row.org_id === args.p_org_id && row.user_id === args.p_user_id && within(row, args.p_day_start, args.p_day_end)).length;
    if (day >= Number(args.p_day_cap)) return "daily_cap";
    rows.push({ id: `reservation-${rows.length}`, org_id: args.p_org_id, user_id: args.p_user_id, request_id: args.p_request_id, created_at: new Date().toISOString() });
    return "ok";
};

beforeEach(() => {
    h.jev.calls = [];
    h.jev.error = null;
    h.jev.answer = () => jevAnswer();
    h.llm.calls = [];
    h.llm.error = null;
    h.llm.answer = generative();
    h.route.ok = true;
    h.rounds = [];
    h.egress = [];
    h.audit = [];
    h.loadRows = [];
    h.texts = { [VERSION]: `Contrato. La rescisión anticipada procede por incumplimiento. ${MARKER}`, [VERSION2]: "Anexo sin cláusulas relevantes." };
    h.state = memoryDb({
        organizations: [{ id: ORG, kind: "team" }],
        org_members: [
            { org_id: ORG, user_id: OWNER, role: "owner" },
            { org_id: ORG, user_id: EDITOR, role: "member" },
            { org_id: ORG, user_id: VIEWER, role: "member" },
            { org_id: ORG, user_id: STRANGER, role: "member" },
            { org_id: ORG, user_id: ORG_ADMIN, role: "admin" },
            { org_id: ORG, user_id: PASANTE, role: "member" },
        ],
        workspaces: [{ id: WORKSPACE, organization_id: ORG }],
        // Real access for the reads that do not go through the mocked checkProjectAccess: the drafts' source documents.
        projects: [{ id: PROJECT, org_id: ORG, donna_enabled: true, visibility: "organization" }],
        matters: [{ id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, is_retainer: true, visibility: "private" }],
        matter_memberships: [OWNER, EDITOR, VIEWER, PASANTE].map((user_id) => ({
            matter_id: MATTER,
            user_id,
            status: "active",
            role: { [OWNER]: "matter_owner", [VIEWER]: "viewer" }[user_id] ?? "editor",
        })),
        training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
        user_profiles: [{ user_id: EDITOR, display_name: NAME, email: EMAIL }],
        documents: [
            { id: DOC, project_id: PROJECT, archived_at: null },
            { id: DOC2, project_id: PROJECT, archived_at: null },
        ],
        document_versions: [
            { id: VERSION, document_id: DOC, version_number: 1, filename: "contrato.docx", deleted_at: null },
            { id: VERSION2, document_id: DOC2, version_number: 1, filename: "anexo.docx", deleted_at: null },
        ],
        matter_request_types: [
            { id: TYPE, organization_id: ORG, seed_key: "contracts_clients", name: null, sort_order: 10, archived_at: null },
            { id: TYPE_LABORAL, organization_id: ORG, seed_key: null, name: "Litigio laboral", sort_order: 20, archived_at: null },
        ],
        request_type_playbooks: [{ id: id(500), org_id: ORG, type_id: TYPE_LABORAL, playbook_id: PLAYBOOK, unlinked_at: null, linked_at: "2026-11-01T00:00:00Z" }],
        playbooks: [
            { id: PLAYBOOK, org_id: ORG, visibility: "organization", status: "ready", name: "Playbook laboral" },
            { id: DRAFT_PLAYBOOK, org_id: ORG, visibility: "organization", status: "draft", name: "Borrador" },
        ],
        matter_requests: [],
        matter_request_rounds: [],
        matter_request_events: [],
        matter_request_triage_runs: [],
        matter_request_triage_items: [],
        matter_request_triage_decisions: [],
        matter_request_triage_reservations: [],
    }, { reserve_donna_run: reserveDonnaRun, person_open_load: () => h.loadRows, private_matter_denied_project_ids: () => [] });
});

/** Creates a request (with one linked document) and waits for the automatic run. */
async function createRequest(withDocument = true) {
    h.rounds = withDocument ? [{ round_number: 1, document_id: DOC, version_id: VERSION, created_at: "2026-11-19T10:00:00Z" }] : [];
    as(OWNER);
    const created = await create();
    expect(created.status).toBe(201);
    await settleTriageRuns();
    return created.body.id as string;
}

describe("the automatic run", () => {
    it("classifies and drafts every new request when the project's switch is on", async () => {
        as(OWNER);
        const created = await create();
        expect(created.status).toBe(201);
        await settleTriageRuns();
        const runs = tables().matter_request_triage_runs;
        expect(runs).toHaveLength(1);
        expect(runs[0]).toMatchObject({ trigger: "auto", classify_status: "ok", generative_status: "ok", org_id: ORG, request_id: created.body.id });
        expect(h.jev.calls).toHaveLength(1);
        expect(h.llm.calls).toHaveLength(1);
        expect(tables().matter_request_events.map((row) => row.action)).toContain("triage_proposed");
    });

    it("does not run when the project's switch is off, nor read anything", async () => {
        tables().projects[0].donna_enabled = false;
        as(OWNER);
        expect((await create()).status).toBe(201);
        await settleTriageRuns();
        expect(tables().matter_request_triage_runs).toHaveLength(0);
        expect(h.jev.calls).toHaveLength(0);
        expect(h.llm.calls).toHaveLength(0);
    });

    it("never re-runs a request that already existed when the switch is turned on", async () => {
        tables().projects[0].donna_enabled = false;
        const requestId = await createRequest(false);
        tables().projects[0].donna_enabled = true;
        await settleTriageRuns();
        expect(tables().matter_request_triage_runs).toHaveLength(0);
        const read = await card(requestId);
        expect(read.body).toMatchObject({ enabled: true, run: null, items: [] });
        // Neither opening the card nor reading the list starts a run.
        await request(app).get(base);
        expect(tables().matter_request_triage_runs).toHaveLength(0);
    });

    it("answers the creation at once and shows the card as pending until the run is written", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        h.jev.answer = () => gate.then(() => jevAnswer());
        as(OWNER);
        const created = await create();
        expect(created.status).toBe(201);
        const waiting = await card(created.body.id);
        expect(waiting.body).toMatchObject({ pending: true, run: null });
        release();
        await settleTriageRuns();
        expect((await card(created.body.id)).body).toMatchObject({ pending: false, run: { classify_status: "ok" } });
    });
});

const reservations = () => tables().matter_request_triage_reservations;

describe("documents linked later are read by themselves", () => {
    const link = (requestId: string, versionId: string) => request(app).post(`${base}/${requestId}/rounds`).send({ version_id: versionId });
    const runs = () => tables().matter_request_triage_runs;
    const read = async () => {
        flushDocumentTriage();
        await settleTriageRuns();
    };
    beforeEach(() => {
        // A burst waits this long; the tests fire it by hand.
        triageTiming.docDebounceMs = 60_000;
    });

    it("runs once after a document is linked, reading it, with no button", async () => {
        const requestId = await createRequest(false);
        expect(runs()).toHaveLength(1);
        expect((await link(requestId, VERSION)).status).toBe(201);
        expect(runs()).toHaveLength(1);
        await read();
        expect(runs()).toHaveLength(2);
        expect(runs()[1]).toMatchObject({ trigger: "auto", docs_total: 1, docs_read: 1, read_version_ids: [VERSION] });
        expect(h.jev.calls[1].request.state).toMatchObject({ documentos: [{ texto: expect.stringContaining(MARKER) }] });
    });

    it("makes one run for a burst of links, reading all of them", async () => {
        const requestId = await createRequest(false);
        await link(requestId, VERSION);
        await link(requestId, VERSION2);
        await read();
        expect(runs()).toHaveLength(2);
        expect(runs()[1]).toMatchObject({ docs_total: 2, docs_read: 2 });
    });

    it("does not run when the documents are the ones the last run saw", async () => {
        const requestId = await createRequest(false);
        await link(requestId, VERSION);
        await read();
        expect(runs()).toHaveLength(2);
        const second = await link(requestId, VERSION2);
        await request(app).delete(`${base}/${requestId}/rounds/${second.body.id}`);
        await read();
        expect(runs()).toHaveLength(2);
    });

    it("does not run when the project's switch is off", async () => {
        const requestId = await createRequest(false);
        tables().projects[0].donna_enabled = false;
        await link(requestId, VERSION);
        await read();
        expect(runs()).toHaveLength(1);
        expect(h.jev.calls).toHaveLength(1);
    });

    it("runs once more after a run in progress when a document arrives meanwhile", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        h.jev.answer = () => gate.then(() => jevAnswer());
        as(OWNER);
        const created = await create();
        const requestId = created.body.id as string;
        await link(requestId, VERSION);
        flushDocumentTriage();
        expect(runs()).toHaveLength(0);
        h.jev.answer = () => jevAnswer();
        release();
        await settleTriageRuns();
        expect(runs()).toHaveLength(2);
        expect(runs()[1]).toMatchObject({ docs_read: 1 });
    });

    it("counts against the monthly cap like any run, and stops at it", async () => {
        const requestId = await createRequest(false);
        for (let i = 0; i < DONNA_MONTHLY_RUN_CAP - 2; i += 1)
            reservations().push({ id: id(20_000 + i), org_id: ORG, user_id: id(900 + (i % 50)), created_at: new Date().toISOString() });
        await link(requestId, VERSION);
        await read();
        expect(reservations()).toHaveLength(DONNA_MONTHLY_RUN_CAP);
        await link(requestId, VERSION2);
        await read();
        expect(reservations()).toHaveLength(DONNA_MONTHLY_RUN_CAP);
        expect(runs()).toHaveLength(2);
    });
});

describe("what leaves LiTT", () => {
    it("sends Jev the title and the documents, and the candidates only as an opaque key and a function", async () => {
        await createRequest();
        const sent = JSON.stringify(h.jev.calls[0].request);
        expect(h.jev.calls[0].key).toBe("synthetic-jev-key");
        expect(sent).toContain("Contrato de arrendamiento");
        expect(sent).toContain(MARKER);
        expect(sent).toContain("abogado_1");
        for (const secret of [NAME, EMAIL, OWNER, EDITOR, VIEWER, PASANTE, ORG, MATTER, PROJECT, TYPE, "contrato.docx"]) expect(sent).not.toContain(secret);
        expect(Object.keys(h.jev.calls[0].request.questions)).toEqual(
            expect.arrayContaining(["tipo", "tipo_aplica", "complejidad", "urgencia", "abogado", "abogado_aplica"]),
        );
    });

    it("sends Jev and the firm's AI the same thing whatever capacity, practice areas and load the firm recorded", async () => {
        await createRequest();
        const before = { jev: withoutRandom(JSON.stringify(h.jev.calls[0].request)), llm: withoutRandom(JSON.stringify(h.llm.calls[0].messages ?? h.llm.calls[0])) };

        const SECRET_AREA = "AREA-SECRETA-QW42";
        (tables().person_capacity ??= []).push(
            { org_id: ORG, user_id: EDITOR, open_cap: 4242, practice_areas: [SECRET_AREA], updated_at: "2026-12-01T10:00:00Z" },
            { org_id: ORG, user_id: OWNER, open_cap: 4243, practice_areas: [SECRET_AREA], updated_at: "2026-12-01T10:00:00Z" },
        );
        h.loadRows = [
            { user_id: EDITOR, open_count: 4141, count_hidden: false, open_cap: 4242, status: "near" },
            { user_id: OWNER, open_count: 4140, count_hidden: false, open_cap: 4243, status: "near" },
        ];
        await createRequest();
        expect(h.jev.calls).toHaveLength(2);
        const after = { jev: withoutRandom(JSON.stringify(h.jev.calls[1].request)), llm: withoutRandom(JSON.stringify(h.llm.calls[1].messages ?? h.llm.calls[1])) };

        // The very same question and state go to Jev; nothing of the load or the capacity is in either engine's input.
        expect(after.jev).toBe(before.jev);
        expect(after.llm).toBe(before.llm);
        for (const text of [after.jev, after.llm])
            for (const secret of [SECRET_AREA, "4242", "4243", "4141", "open_cap", "open_count", "load_status", "practice_areas", "count_hidden"])
                expect(text, secret).not.toContain(secret);
        expect(JSON.stringify(h.llm.calls)).not.toContain(SECRET_AREA);
        expect(JSON.stringify(h.audit)).not.toContain(SECRET_AREA);
    });

    it("sends the same to Jev and the firm's AI for the same request once the card carries a suggested owner", async () => {
        const requestId = await createRequest();
        // Each prompt fences the document with a fresh random delimiter; that is the only difference allowed.
        const before = { jev: withoutRandom(JSON.stringify(h.jev.calls[0].request)), llm: withoutRandom(JSON.stringify(h.llm.calls[0].messages ?? h.llm.calls[0])) };
        expect((await card(requestId)).body.suggested_owner.options.length).toBeGreaterThan(0);

        tables().projects[0].practice = "AREA-SECRETA-QW42";
        (tables().person_capacity ??= []).push({ org_id: ORG, user_id: EDITOR, open_cap: 4242, practice_areas: ["AREA-SECRETA-QW42"], updated_at: "2026-12-01T10:00:00Z" });
        h.loadRows = [{ user_id: EDITOR, open_count: 4141, count_hidden: false, open_cap: 4242, status: "within" }];
        const suggested = (await card(requestId)).body.suggested_owner;
        expect(JSON.stringify(suggested)).toContain("practice_match");

        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
        await settleTriageRuns();
        expect(h.jev.calls).toHaveLength(2);
        const after = { jev: withoutRandom(JSON.stringify(h.jev.calls[1].request)), llm: withoutRandom(JSON.stringify(h.llm.calls[1].messages ?? h.llm.calls[1])) };
        expect(after).toEqual(before);
        for (const text of [after.jev, after.llm, JSON.stringify(h.egress), JSON.stringify(h.audit)])
            for (const secret of ["AREA-SECRETA-QW42", "practice_match", "load_within", "suggested_owner", "Elena Editora", "elena@example.test"]) expect(text, secret).not.toContain(secret);
    });

    it("records the egress of both engines before the text leaves, and never uses the firm's key for Jev", async () => {
        await createRequest();
        expect(h.audit).toHaveLength(1);
        expect(h.audit[0]).toMatchObject({ action: "llm.egress", surface: "donna_triage_jev", model: JEV_MODEL, orgId: ORG });
        expect(JSON.stringify(h.audit)).not.toContain(MARKER);
        expect(h.egress).toHaveLength(1);
        expect(h.egress[0]).toMatchObject({ surface: "donna_triage", orgId: ORG, projectId: PROJECT });
        expect(h.jev.calls[0].key).not.toBe("sk-own");
        expect(h.llm.calls[0].apiKeys).toEqual({ claude: "sk-own" });
    });
});

describe("the card", () => {
    it("proposes type, complexity, urgency and candidate, and the drafts, with the playbooks linked to the suggested type", async () => {
        const requestId = await createRequest();
        const read = await card(requestId);
        expect(read.status).toBe(200);
        const byKind = (kind: string) => read.body.items.filter((item: { kind: string }) => item.kind === kind);
        expect(byKind("type")[0]).toMatchObject({ type_id: TYPE_LABORAL });
        expect(byKind("complexity")[0]).toMatchObject({ enum_value: "complex" });
        expect(byKind("urgency")[0]).toMatchObject({ enum_value: "low", forced_by_alarm: false });
        expect(byKind("candidate")[0]).toMatchObject({ user_id: OWNER });
        expect(byKind("strategy").map((item: { text: string }) => item.text)).toEqual(["Revisar la cláusula de rescisión", "Pedir los anexos"]);
        expect(byKind("strategy")[0].cited).toBe(true);
        expect(byKind("strategy")[1].cited).toBe(false);
        expect(byKind("question")).toHaveLength(2);
        expect(byKind("document")[0]).toMatchObject({ text: "Respuesta al cliente", playbook: { id: PLAYBOOK, name: "Playbook laboral" } });
        expect(read.body.playbooks).toEqual([{ id: PLAYBOOK, name: "Playbook laboral" }]);
        expect(read.body.run).toMatchObject({ docs_total: 1, docs_read: 1, docs_partial: 0, unread: [] });
        expect(read.body.usage).toEqual({ used: 1, limit: DONNA_MONTHLY_RUN_CAP });
    });

    it("never assigns anybody and never changes the request by itself", async () => {
        const requestId = await createRequest();
        const row = tables().matter_requests.find((one) => one.id === requestId)!;
        expect(row).toMatchObject({ type_id: TYPE, complexity: "standard", version: 1 });
        expect(row.assignee_user_id ?? null).toBeNull();
    });

    it("raises the urgency from an alarm word, whatever Jev said", async () => {
        as(OWNER);
        const created = await create({ title: "Emplazamiento recibido hoy" });
        await settleTriageRuns();
        const item = tables().matter_request_triage_items.find((row) => row.kind === "urgency")!;
        expect(item).toMatchObject({ value_enum: "urgent", forced_by_alarm: true });
        expect(created.status).toBe(201);
    });

    it("drops a strategy step whose cited passage is not in the document, and counts it", async () => {
        h.llm.answer = generative({ strategy: [{ text: "Paso inventado", document_id: "doc_1", quote: "texto que no existe" }, { text: "Paso libre", document_id: null, quote: null }] });
        const requestId = await createRequest();
        const read = await card(requestId);
        expect(read.body.items.filter((item: { kind: string }) => item.kind === "strategy").map((item: { text: string }) => item.text)).toEqual(["Paso libre"]);
        expect(read.body.run.quotes_rejected).toBe(1);
    });

    it("drops a playbook the model was not offered, and a type or candidate outside the lists", async () => {
        h.llm.answer = generative({ documents: [{ name: "Escrito", purpose: "x", playbook_id: DRAFT_PLAYBOOK }] });
        h.jev.answer = () => jevAnswer({ tipo: choice("tipo_9"), abogado: choice("abogado_9") });
        const requestId = await createRequest();
        const read = await card(requestId);
        expect(read.body.items.find((item: { kind: string }) => item.kind === "document").playbook).toBeNull();
        expect(read.body.items.some((item: { kind: string }) => item.kind === "type" || item.kind === "candidate")).toBe(false);
    });

    it("reports what was not read when the documents pass the size budget", async () => {
        h.texts[VERSION] = "a".repeat(79_000);
        h.texts[VERSION2] = "b".repeat(5_000);
        h.rounds = [
            { round_number: 2, document_id: DOC2, version_id: VERSION2, created_at: "2026-11-19T10:00:00Z" },
            { round_number: 1, document_id: DOC, version_id: VERSION, created_at: "2026-11-19T09:00:00Z" },
        ];
        as(OWNER);
        const created = await create();
        await settleTriageRuns();
        const read = await card(created.body.id);
        // Newest round first: the 5,000-character annex fits, the 79,000 one does not.
        expect(read.body.run).toMatchObject({ docs_total: 2, docs_read: 1, docs_partial: 0, unread: [{ version_id: VERSION, filename: "contrato.docx" }] });
    });
});

describe("a document in the matter's Papelera", () => {
    const SECRET_ANNEX = "Anexo reservado que ya no es del asunto";
    const TWO_ROUNDS = () => [
        { round_number: 2, document_id: DOC2, version_id: VERSION2, created_at: "2026-11-19T10:00:00Z" },
        { round_number: 1, document_id: DOC, version_id: VERSION, created_at: "2026-11-19T09:00:00Z" },
    ];
    const trash = (docId: string) => {
        h.state!.tables.documents.find((doc) => doc.id === docId)!.trashed_at = "2026-12-01T00:00:00Z";
    };

    it("is not read, not sent to Jev or the firm's AI, and not counted in the egress", async () => {
        h.texts[VERSION2] = SECRET_ANNEX;
        trash(DOC2);
        h.rounds = TWO_ROUNDS();
        as(OWNER);
        const created = await create();
        await settleTriageRuns();
        const everything = JSON.stringify([h.jev.calls, h.llm.calls, h.egress, h.audit]);
        expect(everything).toContain(MARKER);
        expect(everything).not.toContain(SECRET_ANNEX);
        const read = await card(created.body.id);
        expect(read.body.run).toMatchObject({ docs_total: 1, docs_read: 1 });
        expect(JSON.stringify(read.body)).not.toContain("anexo.docx");
    });

    it("is read again once it is restored", async () => {
        h.texts[VERSION2] = SECRET_ANNEX;
        h.rounds = TWO_ROUNDS();
        as(OWNER);
        await create();
        await settleTriageRuns();
        expect(JSON.stringify(h.jev.calls)).toContain(SECRET_ANNEX);
    });

    it("keeps its file name off the card of a run that left it unread before it was removed", async () => {
        h.texts[VERSION] = "a".repeat(79_000);
        h.texts[VERSION2] = "b".repeat(5_000);
        h.rounds = TWO_ROUNDS();
        as(OWNER);
        const created = await create();
        await settleTriageRuns();
        expect((await card(created.body.id)).body.run.unread).toEqual([{ version_id: VERSION, filename: "contrato.docx" }]);
        trash(DOC);
        const after = await card(created.body.id);
        expect(JSON.stringify(after.body)).not.toContain("contrato.docx");
    });
});

describe("drafts are served only to who can open what Donna read", () => {
    const drafted = ["strategy", "question", "document"];
    const draftsOf = (body: { items: { kind: string; text: string | null; purpose: string | null }[] }) => body.items.filter((item) => drafted.includes(item.kind));
    const decide = (requestId: string, itemId: string, body: Record<string, unknown>) => request(app).post(`${base}/${requestId}/triage/items/${itemId}/decision`).send(body);

    async function analysed() {
        const requestId = await createRequest();
        const open = (await card(requestId)).body;
        const [step, question] = draftsOf(open) as unknown as { id: string; kind: string }[];
        as(EDITOR);
        expect((await decide(requestId, step.id, { action: "edited", text: "Mi propio paso" })).status).toBe(200);
        return { requestId, open, question };
    }
    async function expectWithheld({ requestId, open, question }: Awaited<ReturnType<typeof analysed>>) {
        const held = (await card(requestId)).body;
        expect(held).toMatchObject({ drafts_withheld: true, run: { read_version_ids: [VERSION] } });
        expect(draftsOf(held).map((item) => [item.text, item.purpose])).toEqual(draftsOf(open).map(() => [null, null]));
        expect(JSON.stringify(held)).not.toContain("Mi propio paso");
        // The rest of the card is the same.
        const rest = (body: typeof open) => body.items.filter((item: { kind: string }) => !drafted.includes(item.kind));
        expect(rest(held)).toEqual(rest(open));
        const refused = await decide(requestId, question.id, { action: "accepted" });
        expect([refused.status, refused.body.code]).toEqual([403, "triage_drafts_withheld"]);
        expect(tables().matter_request_triage_decisions).toHaveLength(1);
    }

    it("withholds them when a document she read is in the Papelera", async () => {
        const before = await analysed();
        expect(before.open.drafts_withheld).toBe(false);
        tables().documents.find((doc) => doc.id === DOC)!.trashed_at = "2026-12-01T00:00:00Z";
        await expectWithheld(before);
    });

    it("withholds them when a version she read no longer exists", async () => {
        const before = await analysed();
        tables().document_versions.find((version) => version.id === VERSION)!.deleted_at = "2026-12-01T00:00:00Z";
        await expectWithheld(before);
    });
});

describe("who should take it", () => {
    const JUNIOR = id(9);
    const SENIOR = id(10);
    const ELSEWHERE = id(131);
    type Option = { user_id: string; level: string | null; reasons: { code: string; [key: string]: unknown }[]; jev: boolean };
    const owners = async (requestId: string, user = OWNER) => {
        as(user);
        const read = await card(requestId);
        return read.body.suggested_owner as { options: Option[] } | null;
    };
    const codes = (option: Option) => option.reasons.map((reason) => reason.code);
    const near = (user: string) => ({ user_id: user, open_count: 9, count_hidden: false, open_cap: 10, status: "near" });
    const within = (user: string) => ({ user_id: user, open_count: 1, count_hidden: true, open_cap: 10, status: "within" });
    const capacity = (user: string, areas: string[]) => (tables().person_capacity ??= []).push({ org_id: ORG, user_id: user, open_cap: 10, practice_areas: areas, updated_at: "2026-12-01T10:00:00Z" });
    const withAnswers = (over: Record<string, unknown>) => {
        h.jev.answer = () => jevAnswer(over);
    };

    beforeEach(() => {
        tables().org_members.push({ org_id: ORG, user_id: JUNIOR, role: "member" }, { org_id: ORG, user_id: SENIOR, role: "admin" });
        tables().matter_memberships.push(
            { matter_id: MATTER, user_id: JUNIOR, status: "active", role: "editor" },
            { matter_id: MATTER, user_id: SENIOR, status: "active", role: "editor" },
        );
        tables().training_stages.push({ org_id: ORG, trainee_user_id: JUNIOR, practice: null, stage: "junior" });
        tables().training_pupils = [{ org_id: ORG, trainee_user_id: PASANTE, mentor_user_id: OWNER }];
    });

    it("is only for somebody who decides on the card: a trainee, a viewer and a request without a run see none", async () => {
        const requestId = await createRequest();
        expect(await owners(requestId, OWNER)).not.toBeNull();
        expect(await owners(requestId, EDITOR)).not.toBeNull();
        expect(await owners(requestId, PASANTE)).toBeNull();
        expect(await owners(requestId, VIEWER)).toBeNull();
        tables().projects[0].donna_enabled = false;
        const quiet = await createRequest(false);
        expect(await owners(quiet, OWNER)).toBeNull();
    });

    it("orders a complex request by level fit, lists at most three, and gives the same list every time", async () => {
        withAnswers({ complejidad: choice("complex") });
        const requestId = await createRequest();
        const first = await owners(requestId);
        const second = await owners(requestId);
        expect(second).toEqual(first);
        const list = first!.options;
        expect(list.length).toBeLessThanOrEqual(3);
        expect(list.map((option) => option.level).slice(0, 2).sort()).toEqual(["partner", "senior"]);
        expect(list.find((option) => option.level === "junior") ?? { level: "x" }).not.toBe(list[0]);
        expect(codes(list[0])).toContain("level_fits");
        expect(list[0].reasons.find((reason) => reason.code === "level_fits")).toMatchObject({ complexity: "complex" });
    });

    it("suggests an apprentice or a junior for a routine request, and not a partner who is near their capacity", async () => {
        withAnswers({ complejidad: choice("routine") });
        h.loadRows = [near(OWNER), within(JUNIOR)];
        const requestId = await createRequest();
        const list = (await owners(requestId))!.options;
        expect(list.map((option) => option.user_id)).not.toContain(OWNER);
        expect(["junior", "apprentice"]).toContain(list[0].level);
    });

    it("does not suggest an apprentice for an urgent request, unless their mentor is on the matter", async () => {
        withAnswers({ complejidad: choice("routine"), urgencia: { type: "score", score: 2, confidence: 0.9 } });
        const requestId = await createRequest();
        const mentored = (await owners(requestId))!.options.find((option) => option.level === "apprentice");
        expect(mentored).toBeDefined();
        expect(codes(mentored!)).toContain("mentor_in_matter");
        tables().training_pupils = [{ org_id: ORG, trainee_user_id: PASANTE, mentor_user_id: STRANGER }];
        expect((await owners(requestId))!.options.map((option) => option.user_id)).not.toContain(PASANTE);
    });

    it("an alarm word makes the request urgent for the list too", async () => {
        withAnswers({ complejidad: choice("routine") });
        tables().training_pupils = [];
        h.texts[VERSION] = "Emplazamiento a juicio. Contestar en nueve días.";
        const requestId = await createRequest();
        expect((await owners(requestId))!.options.map((option) => option.user_id)).not.toContain(PASANTE);
    });

    it("says «sin dato» for a practice area or a capacity nobody recorded, and invents nothing", async () => {
        const requestId = await createRequest();
        for (const option of (await owners(requestId))!.options) {
            expect(codes(option)).toContain("practice_no_data");
            expect(codes(option)).toContain("load_no_data");
        }
    });

    it("counts a practice area match and where each person stands, and shows no number of open requests", async () => {
        tables().projects[0].practice = "Mercantil";
        capacity(SENIOR, ["Mercantil"]);
        capacity(OWNER, ["Laboral"]);
        h.loadRows = [{ user_id: SENIOR, open_count: 7777, count_hidden: false, open_cap: 8888, status: "within" }, near(OWNER)];
        withAnswers({ complejidad: choice("complex") });
        const requestId = await createRequest();
        const read = await owners(requestId);
        const list = read!.options;
        expect(list[0].user_id).toBe(SENIOR);
        expect(list[0].reasons).toEqual(expect.arrayContaining([{ code: "practice_match", practice: "mercantil" }, { code: "load_within" }]));
        const partner = list.find((option) => option.user_id === OWNER)!;
        expect(codes(partner)).toEqual(expect.arrayContaining(["practice_other", "load_near"]));
        const text = JSON.stringify(read);
        for (const secret of ["7777", "8888", "open_count", "open_cap", "hours", "horas"]) expect(text).not.toContain(secret);
    });

    it("lets history count only inside this matter", async () => {
        withAnswers({ complejidad: choice("complex") });
        const closed = (matter: string, user: string, n: number) =>
            tables().matter_requests.push({ id: id(900 + n), matter_id: matter, type_id: TYPE, status: "closed", assignee_user_id: user, version: 2 });
        // Two closed in another matter for the partner; one here for the senior.
        closed(ELSEWHERE, OWNER, 1);
        closed(ELSEWHERE, OWNER, 2);
        closed(MATTER, SENIOR, 3);
        const requestId = await createRequest();
        const list = (await owners(requestId))!.options;
        expect(list[0].user_id).toBe(SENIOR);
        expect(list[0].reasons).toContainEqual({ code: "history", count: 1 });
        expect(codes(list.find((option) => option.user_id === OWNER)!)).not.toContain("history");
    });

    it("ranks with the request's current complexity, never a proposal the lawyer discarded", async () => {
        withAnswers({ complejidad: choice("complex") });
        h.loadRows = [near(OWNER), within(JUNIOR)];
        const requestId = await createRequest();
        const item = (await card(requestId)).body.items.find((one: { kind: string }) => one.kind === "complexity");
        as(EDITOR);
        const discarded = await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "discarded" });
        expect(discarded.status).toBe(200);
        tables().matter_requests.find((row) => row.id === requestId)!.complexity = "routine";
        const list = (await owners(requestId))!.options;
        expect(list.map((option) => option.user_id)).not.toContain(OWNER);
    });

    it("counts history of the request's current type, not the type Jev proposed", async () => {
        const closed = (n: number, user: string, type: string) =>
            tables().matter_requests.push({ id: id(950 + n), matter_id: MATTER, type_id: type, status: "closed", assignee_user_id: user, version: 2 });
        closed(1, SENIOR, TYPE);
        closed(2, OWNER, TYPE_LABORAL);
        closed(3, OWNER, TYPE_LABORAL);
        // Jev proposes the laboral type; the lawyer discards it, so the request stays on its own type.
        const requestId = await createRequest();
        const item = (await card(requestId)).body.items.find((one: { kind: string }) => one.kind === "type");
        as(EDITOR);
        expect((await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "discarded" })).status).toBe(200);
        const list = (await owners(requestId))!.options;
        expect(list.find((option) => option.user_id === SENIOR)!.reasons).toContainEqual({ code: "history", count: 1 });
        expect(codes(list.find((option) => option.user_id === OWNER)!)).not.toContain("history");
    });

    it("offers at least two people when two are eligible, and marks Jev's candidate without merging it", async () => {
        const requestId = await createRequest();
        const list = (await owners(requestId))!.options;
        expect(list.length).toBeGreaterThanOrEqual(2);
        expect(list.filter((option) => option.jev).map((option) => option.user_id)).toEqual([OWNER]);
    });

    it("tells equal candidates apart by the request, not by who comes first in the alphabet", async () => {
        // Fixed request ids, not random ones: the tie-break is a hash of the request id, so with
        // random ids eight requests could (rarely) all put the same person first and fail the run.
        // The same one request is read under eight fixed ids; the property is unchanged: the
        // person on top is not the same for every request.
        const requestId = await createRequest(false);
        let current = requestId;
        const first = async (n: number) => {
            const next = id(7000 + n);
            // The id is carried by every row that refers to the request: rename it everywhere.
            for (const rows of Object.values(tables()))
                for (const row of rows)
                    for (const [key, value] of Object.entries(row)) if (value === current) row[key] = next;
            current = next;
            return (await owners(next))!.options[0].user_id;
        };
        const firsts = new Set<string>();
        const top: string[] = [];
        for (let n = 0; n < 8; n += 1) top.push(await first(n));
        for (const user of top) firsts.add(user);
        expect(firsts.size).toBeGreaterThan(1);
        // And it is a function of the request: reading the same id again gives the same person.
        expect(await first(0)).toBe(top[0]);
    });

    it("never changes the request or assigns anybody", async () => {
        const requestId = await createRequest();
        await owners(requestId);
        expect(tables().matter_requests[0]).toMatchObject({ id: requestId, assignee_user_id: null, version: 1 });
    });
});

describe("the training route", () => {
    const MENTOR_ELSEWHERE = id(11);
    type Route = { user_id: string; user_label: string | null; stage: string; mentor_user_id: string; mentor_label: string | null; mentor_on_matter: boolean };
    const routes = async (requestId: string, user = OWNER) => {
        as(user);
        const read = await card(requestId);
        return read.body.suggested_owner === null ? null : (read.body.suggested_owner.training as Route[]);
    };
    const mark = (typeId = TYPE, formative = true) => {
        tables().matter_request_types.find((row) => row.id === typeId)!.formative = formative;
    };
    const routine = (over: Record<string, unknown> = {}) => {
        h.jev.answer = () => jevAnswer({ complejidad: choice("routine"), ...over });
    };

    beforeEach(() => {
        tables().training_pupils = [{ org_id: ORG, trainee_user_id: PASANTE, mentor_user_id: OWNER }];
        tables().user_profiles.push({ user_id: OWNER, display_name: "Marta Mentora", email: "marta@example.test" });
        routine();
    });

    it("suggests a pupil with their stage and mentor for a routine, not urgent request of a type the firm marked", async () => {
        mark();
        const requestId = await createRequest();
        expect(await routes(requestId)).toEqual([
            { user_id: PASANTE, user_label: null, stage: "pasante", mentor_user_id: OWNER, mentor_label: "Marta Mentora", mentor_on_matter: true },
        ]);
    });

    it("suggests nothing for a type the firm did not mark, and nothing for a request that is not routine", async () => {
        const requestId = await createRequest();
        expect(await routes(requestId)).toEqual([]);
        mark();
        h.jev.answer = () => jevAnswer({ complejidad: choice("standard") });
        const standard = await createRequest();
        expect(await routes(standard)).toEqual([]);
    });

    it("suggests nothing for an urgent request, an alarm word or an urgency Jev did not give", async () => {
        mark();
        routine({ urgencia: { type: "score", score: 2, confidence: 0.9 } });
        expect(await routes(await createRequest())).toEqual([]);
        routine();
        h.texts[VERSION] = "Emplazamiento a juicio. Contestar en nueve días.";
        expect(await routes(await createRequest())).toEqual([]);
        h.texts[VERSION] = "Contrato.";
        h.jev.error = new JevError("unavailable", 503);
        expect(await routes(await createRequest())).toEqual([]);
    });

    it("counts the stage the pupil holds for the matter's practice area, and none other", async () => {
        mark();
        tables().projects[0].practice = "Mercantil";
        const stages = tables().training_stages;
        stages.find((row) => row.trainee_user_id === PASANTE)!.practice = "laboral";
        const requestId = await createRequest();
        expect(await routes(requestId)).toEqual([]);
        stages.find((row) => row.trainee_user_id === PASANTE)!.practice = "mercantil";
        expect((await routes(requestId))!.map((one) => one.user_id)).toEqual([PASANTE]);
    });

    it("does not suggest a pupil who has no mentor", async () => {
        mark();
        tables().training_pupils = [];
        expect(await routes(await createRequest())).toEqual([]);
    });

    it("offers a mentor who cannot open the matter only to somebody who may add them, and marks it", async () => {
        mark();
        tables().org_members.push({ org_id: ORG, user_id: MENTOR_ELSEWHERE, role: "member" });
        tables().training_pupils = [{ org_id: ORG, trainee_user_id: PASANTE, mentor_user_id: MENTOR_ELSEWHERE }];
        const requestId = await createRequest();
        expect((await routes(requestId, OWNER))!.map((one) => [one.user_id, one.mentor_on_matter])).toEqual([[PASANTE, false]]);
        expect(await routes(requestId, EDITOR)).toEqual([]);
        expect(await routes(requestId, VIEWER)).toBeNull();
    });

    it("is not shown to a person in training", async () => {
        mark();
        expect(await routes(await createRequest(), PASANTE)).toBeNull();
    });

    it("reads and writes nothing of the learning history, and changes no request", async () => {
        mark();
        const requestId = await createRequest();
        const before = JSON.stringify({
            stages: tables().training_stages,
            pupils: tables().training_pupils,
            matter_requests: tables().matter_requests,
            events: tables().matter_request_events,
            memberships: tables().matter_memberships,
        });
        expect((await routes(requestId))!.length).toBe(1);
        expect(JSON.stringify({
            stages: tables().training_stages,
            pupils: tables().training_pupils,
            matter_requests: tables().matter_requests,
            events: tables().matter_request_events,
            memberships: tables().matter_memberships,
        })).toBe(before);
        for (const table of Object.keys(tables())) expect(table).not.toMatch(/training_(attempts|notes|evidence|history|turns)/);
    });

    it("sends Jev and the firm's AI the same thing once a type is marked and the card carries a training route", async () => {
        const requestId = await createRequest();
        const before = { jev: withoutRandom(JSON.stringify(h.jev.calls[0].request)), llm: withoutRandom(JSON.stringify(h.llm.calls[0].messages ?? h.llm.calls[0])) };
        mark();
        expect((await routes(requestId))!.length).toBe(1);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
        await settleTriageRuns();
        expect(h.jev.calls).toHaveLength(2);
        const after = { jev: withoutRandom(JSON.stringify(h.jev.calls[1].request)), llm: withoutRandom(JSON.stringify(h.llm.calls[1].messages ?? h.llm.calls[1])) };
        expect(after).toEqual(before);
        for (const text of [after.jev, after.llm, JSON.stringify(h.egress), JSON.stringify(h.audit)])
            for (const secret of ["Marta Mentora", "marta@example.test", "formative", "mentor", "training", "pasante"]) expect(text, secret).not.toContain(secret);
        for (const text of [after.jev, after.llm]) expect(text).not.toContain(PASANTE);
    });
});

describe("without an AI key and when Jev fails", () => {
    it("classifies but drafts nothing when the firm has no key, and says so", async () => {
        h.route.ok = false;
        const requestId = await createRequest();
        expect(h.llm.calls).toHaveLength(0);
        expect(h.egress).toHaveLength(0);
        const read = await card(requestId);
        expect(read.body.run).toMatchObject({ classify_status: "ok", generative_status: "no_key" });
        expect(read.body.items.map((item: { kind: string }) => item.kind).sort()).toEqual(["candidate", "complexity", "type", "urgency"]);
    });

    it("says «clasificación no disponible» when Jev fails and never classifies with the firm's key", async () => {
        h.jev.error = new JevError("unavailable", 503);
        const requestId = await createRequest();
        const read = await card(requestId);
        expect(read.body.run).toMatchObject({ classify_status: "unavailable", generative_status: "ok" });
        expect(read.body.items.filter((item: { kind: string }) => ["type", "complexity", "candidate"].includes(item.kind))).toEqual([]);
        expect(tables().matter_request_triage_runs[0]).toMatchObject({ classify_error: "unavailable", jev_input_tokens: null, jev_cost_usd: null });
        // The drafts used the firm's route; the classification did not.
        const system = String(h.llm.calls[0].systemPrompt);
        expect(system).not.toMatch(/classif/i);
    });

    it("keeps the run when the firm's route fails: the classification stands", async () => {
        h.llm.error = new Error("provider said: " + MARKER);
        const requestId = await createRequest();
        const read = await card(requestId);
        expect(read.body.run).toMatchObject({ classify_status: "ok", generative_status: "unavailable" });
        expect(JSON.stringify(tables())).not.toContain("provider said");
    });

    it("rejects a generative answer with an extra key whole, and keeps the classification", async () => {
        h.llm.answer = JSON.stringify({ strategy: [], questions: [], documents: [], extra: "x" });
        const requestId = await createRequest();
        const read = await card(requestId);
        expect(read.body.run.generative_status).toBe("invalid");
        expect(read.body.items.some((item: { kind: string }) => item.kind === "strategy")).toBe(false);
    });
});

describe("what is stored", () => {
    it("keeps no document text and no title in the run, the items or the events, and records tokens, engine and cost", async () => {
        const requestId = await createRequest();
        await request(app).get(`${base}/${requestId}/triage`);
        const stored = JSON.stringify({
            runs: tables().matter_request_triage_runs,
            items: tables().matter_request_triage_items,
            decisions: tables().matter_request_triage_decisions,
            events: tables().matter_request_events,
        });
        expect(stored).not.toContain(MARKER);
        expect(stored).not.toContain("rescisión anticipada procede");
        expect(stored).not.toContain("Contrato de arrendamiento");
        const run = tables().matter_request_triage_runs[0];
        expect(run).toMatchObject({ jev_model: JEV_MODEL, jev_input_tokens: 2_000, jev_output_tokens: 40, jev_cost_usd: 0.000084, generative_provider: "claude", generative_model: "claude-sonnet-5-5" });
        // Tokens and engine of each call go to ai_call_usage through the shared meter (Jev here; the scripted AI route reports no usage).
        const usage = tables().ai_call_usage;
        expect(usage.find((row) => row.engine === "jev")).toMatchObject({ surface: "donna_triage_jev", provider: "typesafe", model: JEV_MODEL, input_tokens: 2_000, output_tokens: 40, cost_usd: 0.000084, org_id: ORG });
        expect(usage.find((row) => row.engine === "byok")).toMatchObject({ surface: "donna_triage", provider: "claude", cost_usd: null });
        expect(JSON.stringify(usage)).not.toContain(MARKER);
        expect(run.input_sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(run.read_version_ids).toEqual([VERSION]);
        // A citation is a position and a hash, not the passage.
        expect(tables().matter_request_triage_items.find((row) => row.kind === "strategy")).toMatchObject({ version_id: VERSION, text_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    });
});

describe("deciding", () => {
    it("accepting a type changes the request with its version; an edit chooses another catalog type", async () => {
        const requestId = await createRequest();
        const read = await card(requestId);
        const item = read.body.items.find((one: { kind: string }) => one.kind === "type");
        as(EDITOR);
        const stale = await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "accepted", version: 99 });
        expect(stale.status).toBe(409);
        expect(stale.body.code).toBe("request_version_conflict");
        expect(tables().matter_request_triage_decisions).toHaveLength(0);
        const accepted = await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "accepted", version: 1 });
        expect(accepted.status).toBe(200);
        expect(tables().matter_requests.find((row) => row.id === requestId)).toMatchObject({ type_id: TYPE_LABORAL, version: 2 });
        expect(accepted.body.items.find((one: { id: string }) => one.id === item.id).decision).toMatchObject({ action: "accepted" });
        expect(tables().matter_request_events.map((row) => row.action)).toEqual(expect.arrayContaining(["triage_accepted", "edited"]));
        // One decision per item.
        const again = await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "discarded" });
        expect(again.status).toBe(409);
        expect(again.body.code).toBe("triage_item_decided");
    });

    it("edits a complexity and a draft, discards another, and records the decision, not the text, in the events", async () => {
        const requestId = await createRequest();
        const read = await card(requestId);
        const complexity = read.body.items.find((one: { kind: string }) => one.kind === "complexity");
        const step = read.body.items.find((one: { kind: string }) => one.kind === "strategy");
        const question = read.body.items.find((one: { kind: string }) => one.kind === "question");
        as(EDITOR);
        const decide = (itemId: string, body: Record<string, unknown>) => request(app).post(`${base}/${requestId}/triage/items/${itemId}/decision`).send(body);
        expect((await decide(complexity.id, { action: "edited", complexity: "routine", version: 1 })).status).toBe(200);
        expect(tables().matter_requests.find((row) => row.id === requestId)!.complexity).toBe("routine");
        expect((await decide(step.id, { action: "edited", text: "Mi propio paso" })).status).toBe(200);
        expect((await decide(question.id, { action: "discarded" })).status).toBe(200);
        const decisions = tables().matter_request_triage_decisions;
        expect(decisions.map((row) => row.action)).toEqual(["edited", "edited", "discarded"]);
        expect(decisions[1]).toMatchObject({ edited_text: "Mi propio paso", actor_user_id: EDITOR });
        const events = JSON.stringify(tables().matter_request_events);
        expect(events).not.toContain("Mi propio paso");
        expect(tables().matter_request_events.filter((row) => String(row.action).startsWith("triage_"))).toHaveLength(4);
        // An urgency or a candidate is recorded as a decision and assigns nobody.
        const candidate = read.body.items.find((one: { kind: string }) => one.kind === "candidate");
        expect((await decide(candidate.id, { action: "accepted" })).status).toBe(200);
        expect(tables().matter_requests.find((row) => row.id === requestId)!.assignee_user_id ?? null).toBeNull();
        // Invalid edits are refused.
        const urgency = read.body.items.find((one: { kind: string }) => one.kind === "urgency");
        expect((await decide(urgency.id, { action: "edited", urgency: "enorme" })).status).toBe(400);
        expect((await decide(urgency.id, { action: "edited", urgency: "urgent", titulo: "x" })).status).toBe(400);
        expect((await decide(urgency.id, { action: "edited", urgency: "urgent" })).status).toBe(200);
    });

    it("refuses to decide on an earlier run's proposals", async () => {
        const requestId = await createRequest();
        const first = await card(requestId);
        as(OWNER);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
        const stale = await request(app).post(`${base}/${requestId}/triage/items/${first.body.items[0].id}/decision`).send({ action: "discarded" });
        expect(stale.status).toBe(409);
        expect(stale.body.code).toBe("triage_item_obsolete");
    });
});

describe("permissions", () => {
    it("lets a trainee see the card but not run it or decide", async () => {
        const requestId = await createRequest();
        const item = (await card(requestId)).body.items[0];
        as(PASANTE);
        const seen = await card(requestId);
        expect(seen.status).toBe(200);
        expect(seen.body.can_decide).toBe(false);
        const accept = await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "discarded" });
        expect(accept.status).toBe(403);
        expect(accept.body.code).toBe("triage_trainee");
        const run = await request(app).post(`${base}/${requestId}/triage`);
        expect(run.status).toBe(403);
        expect(run.body.code).toBe("triage_trainee");
        expect(tables().matter_request_triage_decisions).toHaveLength(0);
    });

    it("lets a viewer read and nothing more; a stranger and a firm admin without membership get 404", async () => {
        const requestId = await createRequest();
        const item = (await card(requestId)).body.items[0];
        as(VIEWER);
        const seen = await card(requestId);
        expect(seen.status).toBe(200);
        expect(seen.body.can_decide).toBe(false);
        expect((await request(app).post(`${base}/${requestId}/triage/items/${item.id}/decision`).send({ action: "discarded" })).body.code).toBe("matter_write_required");
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(403);
        for (const user of [STRANGER, ORG_ADMIN]) {
            as(user);
            expect((await card(requestId)).status).toBe(404);
        }
    });

    it("refuses a manual run when the project's switch is off", async () => {
        const requestId = await createRequest();
        tables().projects[0].donna_enabled = false;
        as(OWNER);
        const run = await request(app).post(`${base}/${requestId}/triage`);
        expect(run.status).toBe(409);
        expect(run.body.code).toBe("donna_disabled");
    });
});

describe("the monthly cap", () => {
    const fill = (count: number, orgId = ORG, createdAt = new Date().toISOString()) => {
        for (let i = 0; i < count; i += 1)
            reservations().push({ id: id(10_000 + i), org_id: orgId, user_id: id(900 + (i % 50)), created_at: createdAt });
    };

    it("answers 429 with the message once the firm has used 1,000 runs this month, and runs nothing", async () => {
        const requestId = await createRequest();
        fill(DONNA_MONTHLY_RUN_CAP - 2);
        as(OWNER);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
        h.jev.calls = [];
        h.llm.calls = [];
        const refused = await request(app).post(`${base}/${requestId}/triage`);
        expect(refused.status).toBe(429);
        expect(refused.body.code).toBe("donna_monthly_cap");
        expect(refused.body.detail).toContain("Límite mensual de Donna");
        expect(h.jev.calls).toHaveLength(0);
        expect(h.llm.calls).toHaveLength(0);
        expect((await card(requestId)).body.usage).toMatchObject({ limit: 1_000 });
    });

    it("stops the automatic run too, but still creates the request, and counts only this month and this firm", async () => {
        fill(DONNA_MONTHLY_RUN_CAP);
        as(OWNER);
        expect((await create()).status).toBe(201);
        await settleTriageRuns();
        expect(h.jev.calls).toHaveLength(0);
        expect(reservations()).toHaveLength(DONNA_MONTHLY_RUN_CAP);
        expect(tables().matter_request_triage_runs).toHaveLength(0);
        reservations().length = 0;
        fill(DONNA_MONTHLY_RUN_CAP, id(101));
        fill(DONNA_MONTHLY_RUN_CAP, ORG, "2020-01-15T12:00:00.000Z");
        expect((await create()).status).toBe(201);
        await settleTriageRuns();
        expect(h.jev.calls).toHaveLength(1);
    });
});

describe("a run takes its place before anything is sent", () => {
    const openAll = async (count: number) => {
        // Requests are created with the switch off (no automatic run), then it goes on.
        tables().projects[0].donna_enabled = false;
        as(OWNER);
        const ids: string[] = [];
        for (let i = 0; i < count; i += 1) {
            const created = await create({ title: `Solicitud ${i}` });
            expect(created.status).toBe(201);
            ids.push(created.body.id as string);
        }
        await settleTriageRuns();
        tables().projects[0].donna_enabled = true;
        return ids;
    };
    const post = (requestId: string, user = OWNER) => {
        as(user);
        return request(app).post(`${base}/${requestId}/triage`).then((res) => res);
    };

    it("lets exactly the free places through when 13 runs start together, with the classifier held open", async () => {
        const ids = await openAll(13);
        for (let i = 0; i < DONNA_MONTHLY_RUN_CAP - 3; i += 1)
            reservations().push({ id: id(30_000 + i), org_id: ORG, user_id: id(900 + (i % 50)), created_at: new Date().toISOString() });
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        h.jev.answer = () => gate.then(() => jevAnswer());
        const all = ids.map((requestId) => post(requestId));
        // Wait until the refused ones have answered and the allowed ones sit at the classifier.
        for (let i = 0; i < 200 && h.jev.calls.length < 3; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(h.jev.calls).toHaveLength(3);
        release();
        const results = await Promise.all(all);
        expect(results.filter((res) => res.status === 200)).toHaveLength(3);
        const refused = results.filter((res) => res.status === 429);
        expect(refused).toHaveLength(10);
        for (const res of refused) expect(res.body.code).toBe("donna_monthly_cap");
        expect(h.jev.calls).toHaveLength(3);
        expect(h.llm.calls).toHaveLength(3);
        expect(reservations()).toHaveLength(DONNA_MONTHLY_RUN_CAP);
    });

    it("keeps the place of a run that fails after taking it", async () => {
        const [requestId] = await openAll(1);
        h.state!.failNext("matter_request_triage_runs", "insert", { message: "down" });
        as(OWNER);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(500);
        expect(tables().matter_request_triage_runs).toHaveLength(0);
        expect(reservations()).toHaveLength(1);
        expect(h.jev.calls).toHaveLength(1);
    });

    it("takes no place when nothing was sent: the documents are unchanged, the switch is off, or the request is unknown", async () => {
        const requestId = await createRequest(false);
        expect(reservations()).toHaveLength(1);
        triageTiming.docDebounceMs = 60_000;
        await request(app).post(`${base}/${requestId}/rounds`).send({ version_id: VERSION });
        flushDocumentTriage();
        await settleTriageRuns();
        expect(reservations()).toHaveLength(2);
        const second = await request(app).post(`${base}/${requestId}/rounds`).send({ version_id: VERSION2 });
        await request(app).delete(`${base}/${requestId}/rounds/${second.body.id}`);
        flushDocumentTriage();
        await settleTriageRuns();
        expect(reservations()).toHaveLength(2);
        tables().projects[0].donna_enabled = false;
        as(OWNER);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(409);
        expect(reservations()).toHaveLength(2);
    });

    it("reserves before the classifier call and before the drafting call", async () => {
        const [requestId] = await openAll(1);
        h.jev.answer = () => {
            expect(reservations()).toHaveLength(1);
            return jevAnswer();
        };
        as(OWNER);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
        expect(h.egress).toHaveLength(1);
    });
});

describe("the daily cap of a person", () => {
    const today = () => new Date().toISOString();
    const fillPerson = (user: string, count: number, createdAt = today()) => {
        for (let i = 0; i < count; i += 1) reservations().push({ id: id(40_000 + i), org_id: ORG, user_id: user, created_at: createdAt });
    };

    it("refuses the 101st run of a person in a day with donna_daily_cap (429) and still runs another person of the firm", async () => {
        expect(DONNA_DAILY_RUN_CAP_PER_PERSON).toBe(100);
        const requestId = await createRequest();
        fillPerson(OWNER, DONNA_DAILY_RUN_CAP_PER_PERSON - 2);
        as(OWNER);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
        h.jev.calls = [];
        h.llm.calls = [];
        const refused = await request(app).post(`${base}/${requestId}/triage`);
        expect(refused.status).toBe(429);
        expect(refused.body.code).toBe("donna_daily_cap");
        expect(refused.body.detail).toContain("Se reanuda mañana");
        expect(h.jev.calls).toHaveLength(0);
        expect(h.llm.calls).toHaveLength(0);
        as(EDITOR);
        expect((await request(app).post(`${base}/${requestId}/triage`)).status).toBe(200);
    });

    it("counts the automatic runs of the person who created the request, and not yesterday's", async () => {
        fillPerson(OWNER, DONNA_DAILY_RUN_CAP_PER_PERSON);
        as(OWNER);
        expect((await create()).status).toBe(201);
        await settleTriageRuns();
        expect(h.jev.calls).toHaveLength(0);
        reservations().length = 0;
        fillPerson(OWNER, DONNA_DAILY_RUN_CAP_PER_PERSON, new Date(Date.now() - 2 * 86_400_000).toISOString());
        expect((await create()).status).toBe(201);
        await settleTriageRuns();
        expect(h.jev.calls).toHaveLength(1);
    });
});

describe("the usage view", () => {
    it("shows the firm's owner or admin the month's runs, tokens and cost, with no text and no names", async () => {
        const requestId = await createRequest();
        as(OWNER);
        await request(app).post(`${base}/${requestId}/triage`);
        for (const user of [OWNER, ORG_ADMIN]) {
            as(user);
            const usage = await request(app).get(`/orgs/${ORG}/donna/usage`);
            expect(usage.status).toBe(200);
            expect(usage.body).toMatchObject({
                limit: 1_000,
                used: 2,
                remaining: 998,
                engines: { jev: { runs: 2, input_tokens: 4_000, output_tokens: 80, cost_usd: 0.000168 }, byok: { runs: 2 } },
                projects: [{ label: "Proyecto 1", runs: 2 }],
            });
            const body = JSON.stringify(usage.body);
            expect(body).not.toContain(MARKER);
            expect(body).not.toContain("Contrato de arrendamiento");
            expect(body).not.toContain(PROJECT);
        }
    });

    it("is closed to a member who is not an owner or admin, and to a stranger to the firm", async () => {
        as(EDITOR);
        const member = await request(app).get(`/orgs/${ORG}/donna/usage`);
        expect(member.status).toBe(403);
        expect(member.body.code).toBe("org_admin_required");
        as(id(77));
        expect((await request(app).get(`/orgs/${ORG}/donna/usage`)).status).toBe(404);
    });
});
