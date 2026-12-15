import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../../lib/supabase";
import type { Row } from "../helpers/memoryDb";

// create_playbook_draft (the questionnaire draft) and import_playbook (a playbook from a document already in LiTT),
// end to end: OAuth → tools/call over JSON-RPC against an in-memory firm. They call the web's own services
// (queuePlaybookDraft, queuePlaybookImport): the checks and the rows are real; only the queue (the job that would
// call the model) is left out, so a test proves WHICH key a draft would be pinned to and that nothing was spent when
// it is refused. Synthetic data only.
vi.hoisted(() => {
    process.env.RATE_LIMIT_MCP_REGISTER_MAX = "100000";
});

const h = vi.hoisted(() => ({
    caller: { id: "", email: "" },
    state: null as null | { db: unknown; withSecondFactor: Set<string>; tables: Record<string, Record<string, unknown>[]> },
    // Every time the queue was handed work: what a model key would have been spent on.
    queued: [] as { kind: string; status?: string }[],
    // What the stored file of a document is, by storage path.
    sizes: new Map<string, number>(),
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
                res.locals.userEmail = h.caller.email;
                res.locals.personalWorkspaceDisabled = false;
                res.locals.token = "web-session-token";
                next();
            }),
    };
});
vi.mock("../../lib/storage", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/storage")>()),
    storageEnabled: true,
    headFile: vi.fn(async (path: string) => (h.sizes.has(path) ? { size: h.sizes.get(path)!, contentType: "application/octet-stream", etag: "etag" } : null)),
}));
// The person's usual model; the keys are the real (encrypted) rows.
vi.mock("../../modules/user/user.settings", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../modules/user/user.settings")>();
    const { getEffectiveApiKeys } = await import("../../lib/providerCredentials/index.js");
    return {
        ...original,
        getUserModelSettings: vi.fn(async (userId: string, db: Db, options: { orgId?: string | null } = {}) => ({
            title_model: null,
            tabular_model: null,
            memory_curator_model: null,
            subagent_model: null,
            subagent_reasoning: null,
            last_selected_chat_model: "claude-sonnet-5-5",
            last_selected_reasoning_level: null,
            api_keys: await getEffectiveApiKeys(userId, options.orgId, db),
            router_models: {},
            subagent_routes: null,
        })),
    };
});
// The web's own checks and rows (beginPlaybookDraft, playbookImportDocument + beginPlaybookImport) with the queue left out.
vi.mock("../../modules/playbooks/playbooks.jobs", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../modules/playbooks/playbooks.jobs")>();
    const ops = await import("../../modules/playbooks/playbooks.operations.js");
    const draft = await import("../../modules/playbooks/playbooks.draft.js");
    return {
        ...original,
        queuePlaybookDraft: vi.fn(async (args: Parameters<typeof draft.beginPlaybookDraft>[0]) => {
            const { attempt } = await draft.beginPlaybookDraft(args);
            h.queued.push({ kind: "draft" });
            return attempt;
        }),
        queuePlaybookImport: vi.fn(async (args: Parameters<typeof original.queuePlaybookImport>[0]) => {
            const db = (args.db ?? h.state!.db) as Db;
            const { source, ...rest } = args;
            if (!("documentId" in source)) throw new Error("the connected app imports from a saved document only");
            const file = await ops.playbookImportDocument(db, args.userId, args.userEmail, source.documentId);
            const { attempt, work } = await ops.beginPlaybookImport({ ...rest, documentId: source.documentId, db, filename: file.filename, size: file.size });
            // The work the job would save the playbook from: its status is what a person finds in LiTT.
            h.queued.push({ kind: "import", status: work.status });
            return attempt;
        }),
    };
});
import { app } from "../../app";
import { resetGrantBudgets } from "../../modules/mcp/mcp.limits";
import { saveApiKeyFor } from "../../lib/providerCredentials/store";
import { buildWorld, DOC_PRIVATE, DOC_PUBLIC, ORG, ORG2, PEOPLE, VERSION_PUBLIC, type PersonName } from "../helpers/mcpToolsWorld";

const ISSUER = "https://mcp.test.example";
const RESOURCE = `${ISSUER}/mcp`;
const REDIRECT = "https://claude.example/api/mcp/auth_callback";
const challengeOf = (v: string) => createHash("sha256").update(v).digest("base64url");
const MODEL = "claude-sonnet-5-5";
const OWNER = PEOPLE.owner.id;
const USER_REF = `user:${OWNER}:claude:v1`;
const FIRM_REF = `org:${ORG}:claude:v2`;
const ANSWERS = { q1: "Representamos a la arrendadora Inmobiliaria Sintética.", q6: "Nunca aceptar renuncia a la garantía de saneamiento." };

async function keyRow(owner: { kind: "user" | "org"; id: string }, provider: string, secret: string, version = 1): Promise<Row> {
    let captured: Row = {};
    const capture = { from: () => ({ upsert: async (payload: Row) => ((captured = payload), { error: null }) }) };
    await saveApiKeyFor(owner, provider as never, secret, capture as never);
    return { ...captured, version, credential_ref: `${provider}:v${version}` };
}
type Keys = "firm_only" | "own_and_firm" | "own_only_personal_keys_off" | "none";
async function setUp(keys: Keys) {
    const t = h.state!.tables;
    t.user_api_keys = [];
    t.org_api_keys = [];
    const own = async () => t.user_api_keys.push({ ...(await keyRow({ kind: "user", id: OWNER }, "claude", "sk-own", 1)), user_id: OWNER });
    const firm = async () => t.org_api_keys.push({ ...(await keyRow({ kind: "org", id: ORG }, "claude", "sk-firm", 2)), org_id: ORG });
    if (keys === "firm_only") await firm();
    if (keys === "own_and_firm") (await own(), await firm());
    if (keys === "own_only_personal_keys_off") {
        await own();
        t.organizations.find((o) => o.id === ORG)!.allow_personal_ai_keys = false;
    }
}

beforeEach(() => {
    h.state = buildWorld();
    h.state.tables.playbook_imports = [];
    h.queued = [];
    h.sizes = new Map([["p/1", 1000]]);
    h.caller = { id: OWNER, email: PEOPLE.owner.email };
    resetGrantBudgets();
    vi.stubEnv("LITT_MCP_SERVER", "enabled");
    vi.stubEnv("LITT_MCP_PUBLIC_URL", ISSUER);
    vi.stubEnv("FRONTEND_URL", "http://localhost:3000");
    vi.stubEnv("DOWNLOAD_SIGNING_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "synthetic-secret");
    for (const name of ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"]) vi.stubEnv(name, "");
    vi.stubEnv("RATE_LIMIT_MCP_GRANT_READ_MAX", "100000");
    vi.stubEnv("RATE_LIMIT_MCP_GRANT_WRITE_MAX", "100000");
    vi.stubEnv("LITT_MCP_RUN_WAIT_MS", "100");
    vi.stubEnv("LITT_MCP_RUN_POLL_MS", "20");
});
afterEach(() => vi.unstubAllEnvs());

const tables = () => h.state!.tables;
const as = (name: PersonName) => {
    h.caller = { id: PEOPLE[name].id, email: PEOPLE[name].email };
};
const imports = () => tables().playbook_imports;
const audits = () => tables().audit_events;
const SCOPES = ["litt.read", "litt.write", "litt.run"];

async function connect(opts: { workspaces?: string[]; scopes?: string[]; secondFactor?: boolean } = {}) {
    const level = opts.secondFactor ? "aal2" : "aal1";
    (h.state!.db as unknown as { auth: { mfa: { getAuthenticatorAssuranceLevel: () => Promise<unknown> } } }).auth.mfa.getAuthenticatorAssuranceLevel = async () => ({ data: { currentLevel: level, nextLevel: level }, error: null });
    const reg = await request(app).post("/oauth/register").send({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    const clientId = reg.body.client_id as string;
    const v = randomBytes(32).toString("base64url");
    const auth = await request(app)
        .get("/oauth/authorize")
        .query({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeOf(v), code_challenge_method: "S256", resource: RESOURCE, scope: SCOPES.join(" "), state: "s" })
        .redirects(0);
    const requestId = new URL(auth.headers.location!).searchParams.get("request")!;
    const decision = await request(app).post(`/mcp-connect/authorizations/${requestId}/decision`).send({ decision: "approve", workspaces: opts.workspaces ?? [ORG], scopes: opts.scopes ?? SCOPES });
    expect(decision.status).toBe(200);
    const code = new URL(decision.body.redirect_url).searchParams.get("code")!;
    const token = await request(app).post("/oauth/token").type("form").send({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: v, redirect_uri: REDIRECT, resource: RESOURCE });
    expect(token.status).toBe(200);
    return token.body.access_token as string;
}

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; description: string; annotations: Record<string, boolean> }[] }; error?: { message: string } };
const bodyOf = (res: { body: unknown; text: string }): Reply =>
    (res.body && Object.keys(res.body as object).length ? res.body : JSON.parse(String(res.text).match(/data: (.*)/)![1])) as Reply;
const rpc = (token: string, method: string, params: object = {}) =>
    request(app).post("/mcp").set("Accept", "application/json, text/event-stream").set("MCP-Protocol-Version", "2025-11-25").set("Authorization", `Bearer ${token}`).send({ jsonrpc: "2.0", id: 1, method, params });

type Answer = { ok: boolean; code: string | null; data: Record<string, any>; raw: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function callTool(token: string, name: string, args: object = {}): Promise<Answer> {
    const res = await rpc(token, "tools/call", { name, arguments: args });
    expect(res.status).toBe(200);
    const body = bodyOf(res);
    if (body.error || !body.result?.content?.[0]) return { ok: false, code: "invalid_params", data: { detail: body.error?.message }, raw: res.text };
    let data: Answer["data"];
    try {
        data = JSON.parse(body.result.content[0].text);
    } catch {
        return { ok: false, code: "invalid_params", data: { detail: body.result.content[0].text }, raw: res.text };
    }
    return body.result.isError ? { ok: false, code: data.code as string, data, raw: res.text } : { ok: true, code: null, data, raw: res.text };
}
const startedAudits = () => audits().filter((a) => ["mcp.playbook_draft_started", "mcp.playbook_import_started"].includes(String(a.action)));

describe("tools/list", () => {
    it("offers both only with litt.write, spending the firm's key and creating a draft said in the description; not destructive", async () => {
        as("owner");
        const names = async (token: string) => (bodyOf(await rpc(token, "tools/list")).result!.tools ?? []).map((t) => t.name);
        expect(await names(await connect({ scopes: ["litt.read"] }))).not.toContain("import_playbook");
        const tools = bodyOf(await rpc(await connect(), "tools/list")).result!.tools!;
        for (const name of ["create_playbook_draft", "import_playbook"]) {
            const tool = tools.find((t) => t.name === name)!;
            expect(tool.annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: false });
            expect(tool.description, name).toMatch(/key/i);
            expect(tool.description, name).toMatch(/draft/i);
            expect(tool.description, name).toMatch(/review/i);
        }
    });
});

describe("create_playbook_draft", () => {
    it("creates a draft attempt on the firm's key through the web's service and records it without content", async () => {
        await setUp("firm_only");
        as("owner");
        const out = await callTool(await connect(), "create_playbook_draft", { answers: ANSWERS, name: "Arrendamientos sintéticos", workspace: ORG, model: MODEL });
        expect(out.ok, out.raw).toBe(true);
        expect(out.data).toMatchObject({ status: "running" });
        expect(h.queued).toEqual([{ kind: "draft" }]);
        expect(imports()).toHaveLength(1);
        expect(imports()[0]).toMatchObject({ kind: "draft", user_id: OWNER, org_id: ORG, requested_name: "Arrendamientos sintéticos", credential_ref: FIRM_REF, model: MODEL });
        const row = startedAudits()[0]!;
        expect(row).toMatchObject({ action: "mcp.playbook_draft_started", surface: "mcp", org_id: ORG, user_id: OWNER });
        expect(row.detail).toMatchObject({ channel: "mcp", import_id: out.data.import_id });
        expect(JSON.stringify(row)).not.toContain("Inmobiliaria");
        expect(JSON.stringify(row)).not.toContain("saneamiento");
    });

    it("runs on the firm's key first, then on the person's own where the firm allows it (the web's selector default)", async () => {
        await setUp("own_and_firm");
        as("owner");
        await callTool(await connect(), "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL });
        expect(imports()[0]!.credential_ref).toBe(FIRM_REF);
        h.queued.length = 0;
        imports().length = 0;
        await setUp("own_and_firm");
        tables().org_api_keys = [];
        await callTool(await connect(), "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL });
        expect(imports()[0]!.credential_ref).toBe(USER_REF);
    });

    it("an explicit credential_ref wins; one the person cannot use is refused as the web refuses it", async () => {
        await setUp("own_and_firm");
        as("owner");
        const token = await connect();
        await callTool(token, "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL, credential_ref: USER_REF });
        expect(imports()[0]!.credential_ref).toBe(USER_REF);
        const refused = await callTool(token, "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL, credential_ref: `org:${ORG2}:claude:v9` });
        expect(refused.ok).toBe(false);
        expect(imports()).toHaveLength(1);
    });

    it("with no key the firm allows: refuses with what to do, nothing recorded, queued or spent", async () => {
        for (const keys of ["none", "own_only_personal_keys_off"] as const) {
            await setUp(keys);
            as("owner");
            const out = await callTool(await connect(), "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL });
            expect(out, keys).toMatchObject({ ok: false, code: "no_allowed_key" });
            expect(out.data.suggested_action, keys).toMatch(/key/i);
            expect(imports(), keys).toHaveLength(0);
            expect(h.queued, keys).toHaveLength(0);
            expect(startedAudits(), keys).toHaveLength(0);
        }
    });

    it("refuses a person in training before anything is recorded or spent", async () => {
        await setUp("firm_only");
        tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage: "pasante" });
        as("apprentice");
        const out = await callTool(await connect(), "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL });
        expect(out).toMatchObject({ ok: false, code: "training_stage_refused" });
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
    });

    it("refuses a workspace the connection does not cover", async () => {
        await setUp("firm_only");
        as("owner");
        const token = await connect();
        expect(await callTool(token, "create_playbook_draft", { answers: ANSWERS, workspace: ORG2, model: MODEL })).toMatchObject({ ok: false, code: "workspace_not_found" });
        expect(imports()).toHaveLength(0);
    });

    it("answers that go beyond the web's limits are refused as the web refuses them", async () => {
        await setUp("firm_only");
        as("owner");
        const out = await callTool(await connect(), "create_playbook_draft", { answers: { q1: "x".repeat(4_001) }, workspace: ORG, model: MODEL });
        expect(out.ok).toBe(false);
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
    });
});

describe("import_playbook", () => {
    it("imports from a document the person can read now: an import attempt on the firm's key in the document's workspace", async () => {
        await setUp("firm_only");
        as("owner");
        const out = await callTool(await connect(), "import_playbook", { document_id: DOC_PUBLIC, name: "Desde contrato", model: MODEL });
        expect(out.ok, out.raw).toBe(true);
        expect(out.data).toMatchObject({ status: "running" });
        // a draft until a person marks it ready in LiTT (the web's import names no status and creates a ready playbook)
        expect(h.queued).toEqual([{ kind: "import", status: "draft" }]);
        expect(out.data.playbook_status).toBeUndefined(); // not completed yet: nothing claimed before there is a playbook
        expect(imports()).toHaveLength(1);
        expect(imports()[0]).toMatchObject({ user_id: OWNER, org_id: ORG, filename: "contrato.docx", requested_name: "Desde contrato", credential_ref: FIRM_REF });
        expect(imports()[0]!.playbook_id ?? null).toBeNull();
        const row = startedAudits()[0]!;
        expect(row).toMatchObject({ action: "mcp.playbook_import_started", surface: "mcp", org_id: ORG });
        expect(row.detail).toMatchObject({ channel: "mcp", import_id: out.data.import_id, document_id: DOC_PUBLIC });
        expect(JSON.stringify(row)).not.toContain("contrato.docx");
    });

    it("a document the person cannot read, a document of another firm and a document in the Papelera are not_found with no insert", async () => {
        await setUp("firm_only");
        // unreadable: the private matter's document, for a member who is not on its team
        as("narrow");
        expect(await callTool(await connect({ workspaces: [ORG] }), "import_playbook", { document_id: DOC_PRIVATE, model: MODEL })).toMatchObject({ ok: false, code: "not_found" });
        // the firm's document, on a connection that covers only another firm
        expect(await callTool(await connect({ workspaces: [ORG2] }), "import_playbook", { document_id: DOC_PUBLIC, model: MODEL })).toMatchObject({ ok: false, code: "not_found" });
        // in the matter's Papelera
        as("owner");
        tables().documents.find((d) => d.id === DOC_PUBLIC)!.trashed_at = "2026-12-01T00:00:00Z";
        expect(await callTool(await connect(), "import_playbook", { document_id: DOC_PUBLIC, model: MODEL })).toMatchObject({ ok: false, code: "not_found" });
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
        expect(startedAudits()).toHaveLength(0);
    });

    it("refuses a file that is not Word or PDF before anything is recorded", async () => {
        await setUp("firm_only");
        as("owner");
        const version = tables().document_versions.find((v) => v.id === VERSION_PUBLIC)!;
        version.filename = "nota.md";
        version.file_type = "md";
        const out = await callTool(await connect(), "import_playbook", { document_id: DOC_PUBLIC, model: MODEL });
        expect(out.ok).toBe(false);
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
    });

    it("with no key the firm allows: refuses with what to do, nothing recorded or spent", async () => {
        await setUp("none");
        as("owner");
        const out = await callTool(await connect(), "import_playbook", { document_id: DOC_PUBLIC, model: MODEL });
        expect(out).toMatchObject({ ok: false, code: "no_allowed_key" });
        expect(out.data.suggested_action).toMatch(/key/i);
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
    });

    it("refuses a person in training before anything is recorded", async () => {
        await setUp("firm_only");
        tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage: "junior" });
        as("apprentice");
        const out = await callTool(await connect(), "import_playbook", { document_id: DOC_PUBLIC, model: MODEL });
        expect(out).toMatchObject({ ok: false, code: "training_stage_refused" });
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
    });
});

describe("the second factor, answered by the connection (the web asks it on both routes)", () => {
    it("refuses both on a connection made without it when the person has a factor: nothing recorded, queued or audited", async () => {
        await setUp("firm_only");
        as("owner");
        h.state!.withSecondFactor.add(OWNER);
        const token = await connect({ secondFactor: false });
        const draft = await callTool(token, "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL });
        const imported = await callTool(token, "import_playbook", { document_id: DOC_PUBLIC, model: MODEL });
        expect(draft).toMatchObject({ ok: false, code: "mfa_connection_required" });
        expect(imported).toMatchObject({ ok: false, code: "mfa_connection_required" });
        expect(imports()).toHaveLength(0);
        expect(h.queued).toHaveLength(0);
        expect(startedAudits()).toHaveLength(0);
    });

    it("enables both on a connection made with it", async () => {
        await setUp("firm_only");
        as("owner");
        h.state!.withSecondFactor.add(OWNER);
        const token = await connect({ secondFactor: true });
        expect((await callTool(token, "create_playbook_draft", { answers: ANSWERS, workspace: ORG, model: MODEL })).ok).toBe(true);
        expect((await callTool(token, "import_playbook", { document_id: DOC_PUBLIC, model: MODEL })).ok).toBe(true);
    });
});

describe("a draft and an import as MCP tasks", () => {
    const TASKS = "io.modelcontextprotocol/tasks";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type Body = { result?: Record<string, any>; error?: { code: number; message: string } };
    const modern = async (token: string, method: string, params: Record<string, unknown>, tasks = true): Promise<Body> =>
        bodyOf(
            await request(app)
                .post("/mcp")
                .set("Accept", "application/json, text/event-stream")
                .set("MCP-Protocol-Version", "2026-07-28")
                .set("Mcp-Method", method)
                .set("Mcp-Name", String(params.taskId ?? params.name ?? ""))
                .set("Authorization", `Bearer ${token}`)
                .send({
                    jsonrpc: "2.0",
                    id: 1,
                    method,
                    params: {
                        ...params,
                        _meta: {
                            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                            "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
                            "io.modelcontextprotocol/clientCapabilities": tasks ? { extensions: { [TASKS]: {} } } : {},
                        },
                    },
                }),
        ) as Body;

    it.each([
        ["create_playbook_draft", { answers: ANSWERS, name: "Arrendamientos sintéticos", workspace: ORG, model: MODEL }],
        ["import_playbook", { document_id: DOC_PUBLIC, name: "Desde contrato", model: MODEL }],
    ] as const)("%s: a task while LiTT writes it, then completed with the state the attempt reports", async (tool, args) => {
        await setUp("firm_only");
        as("owner");
        const token = await connect();
        const started = await modern(token, "tools/call", { name: tool, arguments: args });
        expect(started.result, JSON.stringify(started)).toMatchObject({ resultType: "task", status: "working" });
        const taskId = started.result!.taskId as string;
        expect(imports()).toHaveLength(1);

        const working = await modern(token, "tasks/get", { taskId });
        expect(working.result).toMatchObject({ status: "working", taskId });
        expect(working.result?.result).toBeUndefined();

        // The job finishes: the attempt is what the web's page reads.
        Object.assign(imports()[0]!, { status: "completed", stage: "done", playbook_id: "eeeeeeee-0000-4000-8000-0000000000aa", completed_at: new Date().toISOString() });
        const done = await modern(token, "tasks/get", { taskId });
        expect(done.result).toMatchObject({ status: "completed", taskId });
        expect(JSON.parse(done.result!.result.content[0].text)).toMatchObject({
            import_id: imports()[0]!.id,
            status: "completed",
            playbook_id: "eeeeeeee-0000-4000-8000-0000000000aa",
            playbook_status: "draft",
        });
        // No stop exists for a draft or an import: cancel is acknowledged (after the ownership check) and nothing changes.
        expect((await modern(token, "tasks/cancel", { taskId })).error).toBeUndefined();
        expect(imports()[0]!.status).toBe("completed");
        // The task's reader is not a tool a client can list or call.
        const listed = bodyOf(await rpc(token, "tools/list")).result!.tools!.map((t) => t.name);
        expect(listed).not.toContain("task_read_playbook_import");
        const named = await rpc(token, "tools/call", { name: "task_read_playbook_import", arguments: { import_id: imports()[0]!.id } });
        expect(JSON.stringify(bodyOf(named))).not.toContain("completed");
    });

    it("a client that did not declare the extension gets today's answer, and another person's attempt is not found", async () => {
        await setUp("firm_only");
        as("owner");
        const token = await connect();
        const plain = await modern(token, "tools/call", { name: "create_playbook_draft", arguments: { answers: ANSWERS, workspace: ORG, model: MODEL } }, false);
        expect(plain.result?.taskId).toBeUndefined();
        expect(JSON.parse(plain.result!.content[0].text)).toMatchObject({ status: "running", import_id: imports()[0]!.id });
        const started = await modern(token, "tools/call", { name: "create_playbook_draft", arguments: { answers: ANSWERS, workspace: ORG, model: MODEL } });
        const taskId = started.result!.taskId as string;
        // The same attempt id read by someone else's connection finds nothing.
        as("editor");
        const other = await connect();
        expect((await modern(other, "tasks/get", { taskId })).error).toMatchObject({ code: -32602, message: "That task was not found." });
    });
});
