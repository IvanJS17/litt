import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createHash, randomBytes } from "node:crypto";

// share_matter and share_chat end to end:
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
    PROJECT_PRIVATE,
    PROJECT_PUBLIC,
    type PersonName,
} from "../helpers/mcpToolsWorld";

const CHAT = "f1000000-0000-4000-8000-000000000001";
const MATTER_CHAT = "f1000000-0000-4000-8000-000000000002";
const ISSUER = "https://mcp.test.example";
const RESOURCE = `${ISSUER}/mcp`;
const REDIRECT = "https://claude.example/api/mcp/auth_callback";
const challengeOf = (v: string) => createHash("sha256").update(v).digest("base64url");

beforeEach(() => {
    h.state = buildWorld();
    h.state.tables.chats.push({ id: CHAT, user_id: PEOPLE.owner.id, project_id: null, org_id: ORG, title: "Duda de renta", model: "claude-sonnet-4-5", origin: "web", created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T11:00:00Z" }, { id: MATTER_CHAT, user_id: PEOPLE.owner.id, project_id: PROJECT_PUBLIC, org_id: ORG, title: "Del asunto", model: "claude-sonnet-4-5", origin: "web", created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T11:00:00Z" });
    h.stored.clear();
    resetGrantBudgets();
    vi.stubEnv("LITT_MCP_SERVER", "enabled");
    vi.stubEnv("LITT_MCP_PUBLIC_URL", ISSUER);
    vi.stubEnv("FRONTEND_URL", "http://localhost:3000");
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

/**
 * The private matter's team, as the database keeps it from the access rows (the world's stand-in for that upkeep reads this
 * table): its creator and the people the matter was given to.
 */
function keepTeamInStep() {
    const team = new Set<string>([PEOPLE.owner.id, ...tables().project_org_access_overrides.filter((o) => o.project_id === PROJECT_PRIVATE && o.role !== "deny").map((o) => String(o.user_id))]);
    tables().private_matter_team = [...team].map((user_id) => ({ project_id: PROJECT_PRIVATE, user_id }));
}

/** The tool's answer: parsed JSON, plus whether it was an error. */
async function callTool(token: string, name: string, args: object = {}): Promise<ToolAnswer> {
    try {
        return await callToolOnce(token, name, args);
    } finally {
        keepTeamInStep();
    }
}
async function callToolOnce(token: string, name: string, args: object = {}): Promise<ToolAnswer> {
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
const overrides = (project = PROJECT_PRIVATE) => tables().project_org_access_overrides.filter((o) => o.project_id === project);
const chatGrants = () => tables().chat_access_grants;
const withFactor = (...people: PersonName[]) => people.forEach((p) => h.state!.withSecondFactor.add(PEOPLE[p].id));

const NARROW_ROLE = { matter_id: PROJECT_PRIVATE, action: "add", email: PEOPLE.narrow.email, role: "viewer" } as const;

describe("tools/list", () => {
    it("offers both tools only with litt.write, as writes that can take access away (destructive hint)", async () => {
        as("owner");
        const names = async (token: string) => (bodyOf(await rpc(token, "tools/list")).result!.tools ?? []).map((t) => t.name);
        expect(await names(await connect({ scopes: ["litt.read"] }))).not.toContain("share_matter");
        const tools = bodyOf(await rpc(await connect({ scopes: ["litt.read", "litt.write"] }), "tools/list")).result!.tools!;
        const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
        for (const name of ["share_matter", "share_chat"]) expect(hints[name], name).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    });

    it("says in whoami whether the connection was made with two-step verification", async () => {
        as("owner");
        withFactor("owner");
        expect((await callTool(await connect({ secondFactor: true }), "whoami")).data.two_step_verified).toBe(true);
        expect((await callTool(await connect({ secondFactor: false }), "whoami")).data.two_step_verified).toBe(false);
    });
});

describe("the second factor, answered by the connection", () => {
    it("stores that the connection passed it only when the person has one", async () => {
        as("owner");
        withFactor("owner");
        await connect({ secondFactor: true });
        expect(tables().mcp_grants.at(-1)!.mfa_verified_at).toEqual(expect.any(String));
        as("editor");
        await connect({ secondFactor: false });
        expect(tables().mcp_grants.at(-1)!.mfa_verified_at).toBeNull();
    });

    it("refuses an action the web guards when the person has a factor and the connection was made without it: nothing written, nothing audited, and tells what to do", async () => {
        as("owner");
        withFactor("owner");
        const token = await connect({ secondFactor: false });
        const matter = await callTool(token, "share_matter", NARROW_ROLE);
        expect(matter).toMatchObject({ ok: false, code: "mfa_connection_required" });
        expect(matter.data.suggested_action).toMatch(/Reconnect LiTT in Claude/);
        expect(matter.data.suggested_action).toMatch(/turn it on in LiTT/);
        const chat = await callTool(token, "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.viewer.email, role: "viewer" });
        expect(chat.code).toBe("mfa_connection_required");
        expect(overrides()).toHaveLength(3);
        expect(chatGrants()).toHaveLength(0);
        expect(audits().filter((a) => String(a.action).includes("share_") || String(a.action).includes("_access_"))).toHaveLength(0);
        expect(calls().filter((c) => c.tool === "share_matter")).toEqual([expect.objectContaining({ outcome: "denied", error_code: "mfa_connection_required" })]);
    });

    it("enables the same call on a connection made with it", async () => {
        as("owner");
        withFactor("owner");
        const result = await callTool(await connect({ secondFactor: true }), "share_matter", NARROW_ROLE);
        expect(result).toMatchObject({ ok: true, data: { action: "add", role: "viewer" } });
        expect(overrides().find((o) => o.user_id === PEOPLE.narrow.id)).toMatchObject({ role: "viewer", org_id: ORG });
    });

    it("does not ask a person who has no second factor, as the web does not (requireMfaIfEnrolled)", async () => {
        as("owner");
        const result = await callTool(await connect({ secondFactor: false }), "share_matter", NARROW_ROLE);
        expect(result.ok).toBe(true);
    });

    it("asks again when the person turned the factor on after connecting", async () => {
        as("owner");
        const token = await connect({ secondFactor: false });
        expect((await callTool(token, "share_matter", NARROW_ROLE)).ok).toBe(true);
        withFactor("owner");
        expect((await callTool(token, "share_matter", { ...NARROW_ROLE, action: "remove" })).code).toBe("mfa_connection_required");
    });

    it("lets the verification go stale: past the window the action is refused until the app is reconnected", async () => {
        as("owner");
        withFactor("owner");
        const token = await connect({ secondFactor: true });
        expect((await callTool(token, "share_matter", NARROW_ROLE)).ok).toBe(true);
        tables().mcp_grants.at(-1)!.mfa_verified_at = new Date(Date.now() - 8 * 86_400_000).toISOString();
        expect((await callTool(token, "share_matter", { ...NARROW_ROLE, action: "remove" })).code).toBe("mfa_connection_required");
    });

    it("leaves what the web does not guard alone: a read and a write that is not sharing need no verification", async () => {
        as("owner");
        withFactor("owner");
        const token = await connect({ secondFactor: false });
        expect((await callTool(token, "whoami")).ok).toBe(true);
        expect((await callTool(token, "create_note_document", { matter_id: PROJECT_PUBLIC, title: "Nota", markdown: "hola" })).ok).toBe(true);
    });
});

describe("share_matter", () => {
    it("adds a firm member, records who and what in an insert-only audit with the channel, and answers without ids of other people", async () => {
        as("owner");
        const result = await callTool(await connect(), "share_matter", NARROW_ROLE);
        expect(result).toMatchObject({ ok: true, data: { matter_id: PROJECT_PRIVATE, action: "add", email: PEOPLE.narrow.email, role: "viewer" } });
        const events = audits().map((a) => a.action);
        expect(events).toEqual(expect.arrayContaining(["mcp.share_matter", "mcp.matter_access_granted"]));
        const done = audits().find((a) => a.action === "mcp.matter_access_granted")!;
        expect(done).toMatchObject({ surface: "mcp", project_id: PROJECT_PRIVATE, org_id: ORG, user_id: PEOPLE.owner.id });
        expect(done.detail).toMatchObject({ channel: "mcp", grantee_user_id: PEOPLE.narrow.id, role: "viewer" });
        expect(JSON.stringify(done)).not.toContain(PEOPLE.narrow.email);
    });

    it("cuts the access on the person's very next call", async () => {
        as("owner");
        const ownerToken = await connect();
        expect((await callTool(ownerToken, "share_matter", NARROW_ROLE)).ok).toBe(true);
        as("narrow");
        const narrowToken = await connect();
        expect((await callTool(narrowToken, "get_matter", { matter_id: PROJECT_PRIVATE })).ok).toBe(true);
        as("owner");
        const removed = await callTool(ownerToken, "share_matter", { ...NARROW_ROLE, action: "remove" });
        expect(removed.ok).toBe(true);
        as("narrow");
        expect(await callTool(narrowToken, "get_matter", { matter_id: PROJECT_PRIVATE })).toMatchObject({ ok: false, code: "not_found" });
        expect(audits().map((a) => a.action)).toContain("mcp.matter_access_revoked");
    });

    it("answers not_found for a person of another firm and for an address nobody has, the same, and writes nothing", async () => {
        as("owner");
        const token = await connect();
        const other = await callTool(token, "share_matter", { ...NARROW_ROLE, email: PEOPLE.outsider.email });
        const unknown = await callTool(token, "share_matter", { ...NARROW_ROLE, email: "nadie@sin-cuenta.example" });
        expect(other).toMatchObject({ ok: false, code: "not_found" });
        expect(unknown).toMatchObject({ ok: false, code: "not_found" });
        expect(other.data.detail).toBe(unknown.data.detail);
        expect(overrides()).toHaveLength(3);
    });

    it("keeps a matter of another firm out of reach: not_found", async () => {
        as("outsider");
        const token = await connect({ workspaces: [ORG2] });
        expect(await callTool(token, "share_matter", { ...NARROW_ROLE, email: PEOPLE.narrow.email })).toMatchObject({ ok: false, code: "not_found" });
    });

    it("refuses a person who cannot manage access (a viewer) with the web's own refusal", async () => {
        as("viewer");
        const result = await callTool(await connect(), "share_matter", { matter_id: PROJECT_PUBLIC, action: "add", email: PEOPLE.narrow.email, role: "viewer" });
        expect(result).toMatchObject({ ok: false, code: "forbidden" });
    });

    it("refuses an apprentice, whatever the stage, before anything else", async () => {
        for (const stage of ["pasante", "junior"]) {
            tables().training_stages.length = 0;
            tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage });
            as("apprentice");
            const result = await callTool(await connect(), "share_matter", { matter_id: PROJECT_PUBLIC, action: "add", email: PEOPLE.narrow.email, role: "viewer" });
            expect(result, stage).toMatchObject({ ok: false, code: "training_stage_refused" });
        }
        expect(tables().project_org_access_overrides).toHaveLength(4);
    });

    it("does not share what is not in a firm workspace", async () => {
        tables().projects.push({ id: "aaaaaaaa-0000-4000-8000-000000000009", user_id: PEOPLE.owner.id, org_id: null, name: "Personal", visibility: "private", archived_at: null, created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z" });
        as("owner");
        const token = await connect({ workspaces: ["personal", ORG] });
        expect(await callTool(token, "share_matter", { matter_id: "aaaaaaaa-0000-4000-8000-000000000009", action: "add", email: PEOPLE.narrow.email, role: "viewer" })).toMatchObject({ ok: false, code: "not_in_firm" });
    });

    it("stops a former member: once out of the firm, the connection no longer reaches its matters", async () => {
        as("owner");
        const token = await connect();
        tables().org_members = tables().org_members.filter((m) => m.user_id !== PEOPLE.owner.id);
        const res = await rpc(token, "tools/call", { name: "share_matter", arguments: NARROW_ROLE });
        expect(res.status).toBe(403);
        expect(overrides()).toHaveLength(3);
    });

    it("needs a role to add and takes none to remove", async () => {
        as("owner");
        const token = await connect();
        expect(await callTool(token, "share_matter", { matter_id: PROJECT_PRIVATE, action: "add", email: PEOPLE.narrow.email })).toMatchObject({ ok: false, code: "invalid_request" });
        expect(await callTool(token, "share_matter", { matter_id: PROJECT_PRIVATE, action: "remove", email: PEOPLE.viewer.email })).toMatchObject({ ok: true });
        expect(overrides().some((o) => o.user_id === PEOPLE.viewer.id)).toBe(false);
    });
});

describe("share_chat", () => {
    it("adds and removes a firm member on a conversation, and records it", async () => {
        as("owner");
        const token = await connect();
        const added = await callTool(token, "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.viewer.email, role: "editor" });
        expect(added).toMatchObject({ ok: true, data: { chat_id: CHAT, action: "add", role: "editor" } });
        expect(chatGrants()).toEqual([expect.objectContaining({ chat_id: CHAT, email: PEOPLE.viewer.email, role: "editor" })]);
        as("viewer");
        const viewerToken = await connect({ scopes: ["litt.read", "litt.chat"] });
        expect((await callTool(viewerToken, "get_chat", { chat_id: CHAT })).ok).toBe(true);
        as("owner");
        expect((await callTool(token, "share_chat", { chat_id: CHAT, action: "remove", email: PEOPLE.viewer.email })).ok).toBe(true);
        expect(chatGrants()).toHaveLength(0);
        as("viewer");
        expect(await callTool(viewerToken, "get_chat", { chat_id: CHAT })).toMatchObject({ ok: false, code: "not_found" });
        const done = audits().filter((a) => String(a.action).startsWith("mcp.chat_access_"));
        expect(done.map((a) => a.action)).toEqual(["mcp.chat_access_granted", "mcp.chat_access_revoked"]);
        expect(done[0]).toMatchObject({ chat_id: CHAT, surface: "mcp" });
    });

    it("answers not_found for a person outside the firm, and refuses a matter's conversation, a non-owner and an apprentice", async () => {
        as("owner");
        const token = await connect();
        expect(await callTool(token, "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.outsider.email, role: "viewer" })).toMatchObject({ ok: false, code: "not_found" });
        expect(await callTool(token, "share_chat", { chat_id: MATTER_CHAT, action: "add", email: PEOPLE.viewer.email, role: "viewer" })).toMatchObject({ ok: false, code: "access_inherited" });
        expect(await callTool(token, "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.owner.email, role: "viewer" })).toMatchObject({ ok: false, code: "invalid_request" });
        as("viewer");
        expect((await callTool(await connect(), "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.editor.email, role: "viewer" })).code).toBe("not_found");
        tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage: "pasante" });
        as("apprentice");
        expect((await callTool(await connect(), "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.editor.email, role: "viewer" })).code).toBe("not_found");
        expect(chatGrants()).toHaveLength(0);
    });

    it("refuses an apprentice who owns a conversation of their own", async () => {
        tables().chats.push({ id: "f1000000-0000-4000-8000-000000000003", user_id: PEOPLE.apprentice.id, project_id: null, org_id: ORG, title: "Mía", model: "claude-sonnet-4-5", origin: "web", created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T11:00:00Z" });
        tables().training_stages.push({ org_id: ORG, trainee_user_id: PEOPLE.apprentice.id, practice: null, stage: "junior" });
        as("apprentice");
        expect(await callTool(await connect(), "share_chat", { chat_id: "f1000000-0000-4000-8000-000000000003", action: "add", email: PEOPLE.editor.email, role: "viewer" })).toMatchObject({ ok: false, code: "training_stage_refused" });
    });

    it("is refused on a connection without the second factor, like the matter", async () => {
        as("owner");
        withFactor("owner");
        expect((await callTool(await connect({ secondFactor: false }), "share_chat", { chat_id: CHAT, action: "add", email: PEOPLE.viewer.email, role: "viewer" })).code).toBe("mfa_connection_required");
        expect(chatGrants()).toHaveLength(0);
    });
});
