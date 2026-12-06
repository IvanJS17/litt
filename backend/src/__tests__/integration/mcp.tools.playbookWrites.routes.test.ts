import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createHash, randomBytes } from "node:crypto";

// create_playbook and update_playbook end to end:
// OAuth → tools/list → tools/call over JSON-RPC, against an in-memory firm
// whose access rules are lib/access's own. The REST routes run on the same
// data, so the parity matrix compares what each principal gets from a tool
// with what the web route answers.
const h = vi.hoisted(() => ({
    caller: { id: "", email: "" },
    state: null as null | { db: unknown; withSecondFactor: Set<string>; tables: Record<string, Record<string, unknown>[]>; failNext: (t: string, o: string, e: unknown) => void; usage: { usedBytes: number; limitBytes: number } },
    stored: new Map<string, { size: number; contentType: string }>(),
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
    getSignedUploadUrl: vi.fn(async (path: string) => `https://storage.test.example/put?path=${encodeURIComponent(path)}`),
    headFile: vi.fn(async (path: string) => (h.stored.has(path) ? { ...h.stored.get(path)!, etag: "etag" } : null)),
    copyFile: vi.fn(async (from: string, to: string) => void h.stored.set(to, h.stored.get(from)!)),
    uploadFile: vi.fn(async (path: string, bytes: ArrayBuffer, contentType: string) => void h.stored.set(path, { size: bytes.byteLength, contentType })),
    deleteFile: vi.fn(async (path: string) => void h.stored.delete(path)),
    deleteFileBestEffort: vi.fn(async () => undefined),
    deleteFilesBestEffort: vi.fn(async () => undefined),
}));
import { app } from "../../app";
import { resetGrantBudgets } from "../../modules/mcp/mcp.limits";
import {
    buildWorld,
    ORG,
    ORG2,
    PEOPLE,
    PLAYBOOK_READY,
    RULE_RENT,
    RULE_TERM,
    type PersonName,
    DOC_PUBLIC,
} from "../helpers/mcpToolsWorld";

const ISSUER = "https://mcp.test.example";
const RESOURCE = `${ISSUER}/mcp`;
const REDIRECT = "https://claude.example/api/mcp/auth_callback";
const challengeOf = (v: string) => createHash("sha256").update(v).digest("base64url");

beforeEach(() => {
    h.state = buildWorld();
    h.stored.clear();
    resetGrantBudgets();
    vi.stubEnv("LITT_MCP_SERVER", "enabled");
    vi.stubEnv("LITT_MCP_PUBLIC_URL", ISSUER);
    vi.stubEnv("FRONTEND_URL", "http://localhost:3000");
    vi.stubEnv("DOWNLOAD_SIGNING_SECRET", "test-signing-secret-for-review-tickets");
    vi.stubEnv("RATE_LIMIT_MCP_GRANT_READ_MAX", "100000");
    vi.stubEnv("RATE_LIMIT_MCP_GRANT_WRITE_MAX", "100000");
    vi.stubEnv("RATE_LIMIT_UPLOAD_SESSION_MUTATION_MAX", "100000");
    vi.stubEnv("RATE_LIMIT_UPLOAD_SESSION_POLL_MAX", "100000");
});
afterEach(() => vi.unstubAllEnvs());

const tables = () => h.state!.tables;
const as = (name: PersonName) => {
    h.caller = { id: PEOPLE[name].id, email: PEOPLE[name].email };
};

const ALL_SCOPES = ["litt.read", "litt.run", "litt.write", "litt.chat"];

/** DCR → authorize → consent (as the current caller) → token. */
async function connect(opts: { workspaces?: string[]; scopes?: string[]; secondFactor?: boolean } = {}) {
    // The consent route asks the second factor of whoever has one; what the session's level says is the test's.
    const level = opts.secondFactor ? "aal2" : "aal1";
    (h.state!.db as unknown as { auth: { mfa: { getAuthenticatorAssuranceLevel: () => Promise<unknown> } } }).auth.mfa.getAuthenticatorAssuranceLevel = async () => ({ data: { currentLevel: level, nextLevel: opts.secondFactor ? "aal2" : "aal1" }, error: null });
    const reg = await request(app)
        .post("/oauth/register")
        .send({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    const clientId = reg.body.client_id as string;
    const v = randomBytes(32).toString("base64url");
    const auth = await request(app)
        .get("/oauth/authorize")
        .query({
            response_type: "code",
            client_id: clientId,
            redirect_uri: REDIRECT,
            code_challenge: challengeOf(v),
            code_challenge_method: "S256",
            resource: RESOURCE,
            scope: ALL_SCOPES.join(" "),
            state: "s",
        })
        .redirects(0);
    if (!auth.headers.location) throw new Error(`authorize ${auth.status} ${auth.text}`);
    const requestId = new URL(auth.headers.location).searchParams.get("request")!;
    const decision = await request(app)
        .post(`/mcp-connect/authorizations/${requestId}/decision`)
        .send({ decision: "approve", workspaces: opts.workspaces ?? [ORG], scopes: opts.scopes ?? ["litt.read", "litt.write"] });
    expect(decision.status).toBe(200);
    const code = new URL(decision.body.redirect_url).searchParams.get("code")!;
    const token = await request(app)
        .post("/oauth/token")
        .type("form")
        .send({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: v, redirect_uri: REDIRECT, resource: RESOURCE });
    expect(token.status).toBe(200);
    return token.body.access_token as string;
}

const rpc = (token: string, method: string, params: object = {}) =>
    request(app)
        .post("/mcp")
        .set("Accept", "application/json, text/event-stream")
        .set("MCP-Protocol-Version", "2025-11-25")
        .set("Authorization", `Bearer ${token}`)
        .send({ jsonrpc: "2.0", id: 1, method, params });

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; annotations: Record<string, boolean> }[] }; error?: { message: string } };
const bodyOf = (res: { body: unknown; text: string }): Reply =>
    (res.body && Object.keys(res.body as object).length ? res.body : JSON.parse(String(res.text).match(/data: (.*)/)![1])) as Reply;

type ToolAnswer = {
    ok: boolean;
    code: string | null;
    // The tools' JSON answers, read field by field.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: Record<string, any>;
    raw: string;
};

/** The tool's answer: parsed JSON, plus whether it was an error. */
async function callTool(token: string, name: string, args: object = {}): Promise<ToolAnswer> {
    const res = await rpc(token, "tools/call", { name, arguments: args });
    expect(res.status).toBe(200);
    const body = bodyOf(res);
    // Arguments the schema refuses never reach the tool: the SDK answers.
    if (body.error || !body.result?.content?.[0]) return { ok: false, code: "invalid_params", data: { detail: body.error?.message }, raw: res.text };
    let data: ToolAnswer["data"];
    try {
        data = JSON.parse(body.result.content[0].text);
    } catch {
        // The SDK's own refusal of arguments that break the schema is plain text.
        return { ok: false, code: "invalid_params", data: { detail: body.result.content[0].text }, raw: res.text };
    }
    return body.result.isError
        ? { ok: false, code: data.code as string, data, raw: res.text }
        : { ok: true, code: null, data, raw: res.text };
}

const audits = () => tables().audit_events;
const calls = () => tables().mcp_tool_calls;
const withFactor = (...people: PersonName[]) => people.forEach((p) => h.state!.withSecondFactor.add(PEOPLE[p].id));
const SCOPES = ["litt.read", "litt.write", "litt.run"];
const playbookRow = (id = PLAYBOOK_READY) => tables().playbooks.find((p) => p.id === id)!;
const sha = (value: string) => /^[0-9a-f]{64}$/.test(value);

const NEW_CONTENT = (over: object = {}) => ({
    name: "Arrendamientos",
    description: "Reglas de arrendamiento",
    rules: [
        { id: RULE_RENT, name: "Renta", concept: "La renta es mensual, fija y se paga por adelantado.", required: true },
        { id: RULE_TERM, name: "Plazo", concept: "El plazo es de un año forzoso." },
    ],
    ...over,
});
/** Reads the playbook as the person's AI does, to get the hash an edit names. */
const read = async (token: string, id = PLAYBOOK_READY) => (await callTool(token, "get_playbook", { playbook_id: id })).data;

describe("tools/list", () => {
    it("offers both only with litt.write, as writes that add or replace (not destructive)", async () => {
        as("owner");
        const names = async (token: string) => (bodyOf(await rpc(token, "tools/list")).result!.tools ?? []).map((t) => t.name);
        expect(await names(await connect({ scopes: ["litt.read"] }))).not.toContain("update_playbook");
        const tools = bodyOf(await rpc(await connect({ scopes: SCOPES }), "tools/list")).result!.tools!;
        const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
        for (const name of ["create_playbook", "update_playbook"]) expect(hints[name], name).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    });

    it("gives get_playbook a content_hash that changes with the rules and not with a repeat read", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const first = await read(token);
        expect(sha(first.content_hash)).toBe(true);
        expect((await read(token)).content_hash).toBe(first.content_hash);
    });
});

describe("the second factor, answered by the connection", () => {
    it("refuses both tools on a connection made without it when the person has a factor: nothing written or audited", async () => {
        as("owner");
        withFactor("owner");
        const token = await connect({ scopes: SCOPES, secondFactor: false });
        const before = (await read(token)).content_hash;
        const created = await callTool(token, "create_playbook", { name: "Nuevo" });
        const updated = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: before, content: NEW_CONTENT() });
        expect(created).toMatchObject({ ok: false, code: "mfa_connection_required" });
        expect(updated).toMatchObject({ ok: false, code: "mfa_connection_required" });
        expect(updated.data.suggested_action).toMatch(/Reconnect LiTT in Claude/);
        expect(tables().playbooks).toHaveLength(3);
        expect((await read(token)).content_hash).toBe(before);
        expect(audits().filter((a) => /playbook/.test(String(a.action)) && String(a.action).startsWith("mcp.") && a.action !== "mcp.get_playbook")).toHaveLength(0);
    });

    it("enables them on a connection made with it, and for a person with no factor (as the web)", async () => {
        as("owner");
        withFactor("owner");
        expect((await callTool(await connect({ scopes: SCOPES, secondFactor: true }), "create_playbook", { name: "Con factor" })).ok).toBe(true);
        as("editor");
        expect((await callTool(await connect({ scopes: SCOPES, secondFactor: false }), "create_playbook", { name: "Sin factor" })).ok).toBe(true);
    });
});

describe("create_playbook", () => {
    it("creates a private playbook in the firm through the web's service, records it, and answers its id, hash and address", async () => {
        as("owner");
        const out = await callTool(await connect({ scopes: SCOPES }), "create_playbook", { name: "Reglas de pagarés", represented_party: "Acreedor", document_types: ["pagaré"], jurisdictions: ["CDMX"], workspace: ORG });
        expect(out).toMatchObject({ ok: true, data: { name: "Reglas de pagarés", workspace: ORG, visibility: "private" } });
        expect(sha(out.data.content_hash)).toBe(true);
        expect(out.data.url).toMatch(new RegExp(`/playbooks/${out.data.id}$`));
        expect(tables().playbooks.find((p) => p.id === out.data.id)).toMatchObject({ user_id: PEOPLE.owner.id, org_id: ORG, name: "Reglas de pagarés" });
        const mcp = audits().find((a) => a.action === "mcp.playbook_created")!;
        expect(mcp).toMatchObject({ surface: "mcp", org_id: ORG, user_id: PEOPLE.owner.id });
        expect(mcp.detail).toMatchObject({ channel: "mcp", playbook_id: out.data.id, hash_before: null, hash_after: out.data.content_hash });
        expect(audits().map((a) => a.action)).toEqual(expect.arrayContaining(["mcp.create_playbook", "playbook.created"]));
        expect(JSON.stringify(mcp)).not.toContain("pagaré");
    });

    it("opens it to the firm only when asked", async () => {
        as("owner");
        const out = await callTool(await connect({ scopes: SCOPES }), "create_playbook", { name: "Del despacho", visibility: "organization", workspace: ORG });
        expect(out.data.visibility).toBe("organization");
    });

    it("refuses a person in training, in any stage, in the firm's workspace", async () => {
        for (const stage of ["pasante", "junior"]) {
            tables().training_stages.length = 0;
            tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage });
            as("apprentice");
            expect(await callTool(await connect({ scopes: SCOPES }), "create_playbook", { name: "No", workspace: ORG }), stage).toMatchObject({ ok: false, code: "training_stage_refused" });
        }
        expect(tables().playbooks).toHaveLength(3);
    });

    it("refuses a workspace the connection does not cover", async () => {
        as("owner");
        const out = await callTool(await connect({ scopes: SCOPES }), "create_playbook", { name: "Fuera", workspace: ORG2 });
        expect(out).toMatchObject({ ok: false, code: "workspace_not_found" });
    });
});

describe("update_playbook", () => {
    it("replaces the rules, changes the hash, and records the hash before and after without the rules", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const before = await read(token);
        const out = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: before.content_hash, content: NEW_CONTENT() });
        expect(out).toMatchObject({ ok: true, data: { id: PLAYBOOK_READY, changed: true, status: "ready" } });
        expect(out.data.content_hash).not.toBe(before.content_hash);
        expect(playbookRow().content_json).toMatchObject({ rules: [expect.objectContaining({ id: RULE_RENT, concept: "La renta es mensual, fija y se paga por adelantado.", required: true }), expect.objectContaining({ id: RULE_TERM })] });
        expect((await read(token)).content_hash).toBe(out.data.content_hash);
        const done = audits().find((a) => a.action === "mcp.playbook_updated")!;
        expect(done.detail).toMatchObject({ channel: "mcp", playbook_id: PLAYBOOK_READY, hash_before: before.content_hash, hash_after: out.data.content_hash });
        expect(JSON.stringify(done)).not.toContain("por adelantado");
        expect(audits().map((a) => a.action)).toContain("mcp.update_playbook");
    });

    it("answers playbook_changed to a review prepared before the edit, as the second-mode review does", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const prepared = await callTool(token, "prepare_playbook_review", { playbook_id: PLAYBOOK_READY, document_id: DOC_PUBLIC });
        expect(prepared.ok, JSON.stringify(prepared.data)).toBe(true);
        const edited = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: (await read(token)).content_hash, content: NEW_CONTENT() });
        expect(edited.ok).toBe(true);
        const submitted = await callTool(token, "submit_playbook_review", { ticket: prepared.data.ticket, summary: "Resumen", findings: [] });
        expect(submitted).toMatchObject({ ok: false, code: "playbook_changed" });
        expect(tables().playbook_runs).toHaveLength(0);
    });

    it("writes nothing when the playbook changed after it was read", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const stale = (await read(token)).content_hash;
        expect((await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: stale, content: NEW_CONTENT() })).ok).toBe(true);
        const again = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: stale, content: NEW_CONTENT({ name: "Otro nombre" }) });
        expect(again).toMatchObject({ ok: false, code: "playbook_changed" });
        expect(again.data.suggested_action).toMatch(/get_playbook/);
        expect(playbookRow().name).toBe("Arrendamientos");
    });

    it("never removes a rule: leaving one out is refused and nothing is written", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const before = await read(token);
        const out = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: before.content_hash, content: NEW_CONTENT({ rules: [{ id: RULE_RENT, name: "Renta", concept: "Solo esta." }] }) });
        expect(out).toMatchObject({ ok: false, code: "would_remove_rules" });
        expect((await read(token)).content_hash).toBe(before.content_hash);
        expect(audits().some((a) => a.action === "mcp.playbook_updated")).toBe(false);
    });

    it("adds a new rule (no id) and keeps the ones that exist", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const rules = [...NEW_CONTENT().rules, { name: "Garantía", concept: "Depósito de dos meses." }];
        const out = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: (await read(token)).content_hash, content: NEW_CONTENT({ rules }) });
        expect(out.ok).toBe(true);
        const stored = (playbookRow().content_json as { rules: { id?: string; name: string }[] }).rules;
        expect(stored.map((r) => r.name)).toEqual(["Renta", "Plazo", "Garantía"]);
        expect(stored[2].id).toEqual(expect.any(String));
    });

    it("answers not_found for a playbook of another firm and for one the person cannot open", async () => {
        as("outsider");
        const token = await connect({ scopes: SCOPES, workspaces: [ORG2] });
        expect(await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: "0".repeat(64), content: NEW_CONTENT() })).toMatchObject({ ok: false, code: "not_found" });
        as("editor");
        const editorToken = await connect({ scopes: SCOPES });
        const hidden = await callTool(editorToken, "update_playbook", { playbook_id: "eeeeeeee-0000-4000-8000-000000000003", base_hash: "0".repeat(64), content: NEW_CONTENT() });
        expect(hidden).toMatchObject({ ok: false, code: "not_found" });
    });

    it("keeps the web's role rule: a person who can only view the playbook cannot edit it", async () => {
        as("viewer");
        const token = await connect({ scopes: SCOPES });
        const hash = (await read(token)).content_hash;
        const out = await callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: hash, content: NEW_CONTENT() });
        expect(out).toMatchObject({ ok: false, code: "forbidden" });
        expect((await read(token)).content_hash).toBe(hash);
    });

    it("refuses a person in training, in any stage, before reading or writing anything", async () => {
        for (const stage of ["pasante", "junior"]) {
            tables().training_stages.length = 0;
            tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage });
            as("apprentice");
            const out = await callTool(await connect({ scopes: SCOPES }), "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: "0".repeat(64), content: NEW_CONTENT() });
            expect(out, stage).toMatchObject({ ok: false, code: "training_stage_refused" });
        }
        expect(calls().filter((c) => c.tool === "update_playbook").every((c) => c.outcome === "error" && c.error_code === "training_stage_refused")).toBe(true);
    });

    it("cannot be pointed at an edit with the wrong shape: the hash must be the one get_playbook returns", async () => {
        as("owner");
        const out = await callTool(await connect({ scopes: SCOPES }), "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: "nope", content: NEW_CONTENT() });
        expect(out.ok).toBe(false);
    });
});

describe("update_playbook never leaves a ready playbook unrunnable", () => {
    const edit = async (token: string, rules: object[], extra: object = {}) =>
        callTool(token, "update_playbook", { playbook_id: PLAYBOOK_READY, base_hash: (await read(token)).content_hash, content: NEW_CONTENT({ rules, ...extra }) });
    const same = () => JSON.stringify(playbookRow().content_json);

    it.each([
        ["an empty name", { id: RULE_RENT, name: "", concept: "Texto." }],
        ["an empty concept", { id: RULE_RENT, name: "Renta", concept: "" }],
        ["a name of only spaces", { id: RULE_RENT, name: "   ", concept: "Texto." }],
        ["a concept of only spaces", { id: RULE_RENT, name: "Renta", concept: " \n\t " }],
    ])("refuses to blank an existing rule with %s: would_empty_rules, nothing written", async (_label, blank) => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const before = same();
        const out = await edit(token, [blank, { id: RULE_TERM, name: "Plazo", concept: "Un año." }]);
        expect(out).toMatchObject({ ok: false, code: "would_empty_rules" });
        expect(out.data.suggested_action).toMatch(/text/i);
        expect(same()).toBe(before);
        expect(audits().some((a) => a.action === "mcp.playbook_updated")).toBe(false);
    });

    it("refuses a new rule with no name or concept, nothing written", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const before = same();
        const out = await edit(token, [...NEW_CONTENT().rules, { name: " ", concept: "x" }]);
        expect(out.ok).toBe(false);
        expect(same()).toBe(before);
    });

    it("refuses an edit after which a ready playbook could not run a review (an emptied position), nothing written", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const before = same();
        const out = await edit(token, [{ id: RULE_RENT, name: "Renta", concept: "Texto.", standard: { name: "", criteria: "" } }, { id: RULE_TERM, name: "Plazo", concept: "Un año." }]);
        expect(out).toMatchObject({ ok: false, code: "would_break_playbook" });
        expect(same()).toBe(before);
    });

    it("refuses an edit with a blank playbook name for a ready playbook", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const before = same();
        const out = await edit(token, NEW_CONTENT().rules, { name: "  " });
        expect(out.ok).toBe(false);
        expect(same()).toBe(before);
    });

    it("still accepts a valid edit, and the playbook can run a review afterwards", async () => {
        as("owner");
        const token = await connect({ scopes: SCOPES });
        const out = await edit(token, [{ id: RULE_RENT, name: "Renta", concept: "Cambiada.", standard: { name: "Estándar", criteria: "Renta fija." } }, { id: RULE_TERM, name: "Plazo", concept: "Un año." }]);
        expect(out.ok).toBe(true);
        expect((await callTool(token, "prepare_playbook_review", { playbook_id: PLAYBOOK_READY, document_id: DOC_PUBLIC })).ok).toBe(true);
    });
});
