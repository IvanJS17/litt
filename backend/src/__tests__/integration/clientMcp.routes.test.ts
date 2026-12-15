import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The client's own MCP (`/client-mcp`, C7-6), over HTTP against an in-memory database, the REAL OAuth server, the REAL session, account and
// terms checks of the portal, the REAL assistant core (door `mcp`) and a scripted model. What it watches: the whole OAuth flow for the
// client's resource (registration → authorize → consent under the CLIENT's session → token → tools/list → tools/call); a token is good for
// one resource only (both ways) and nobody of the other kind can approve; no tool of the lawyers is reachable; a person removed, the firm's
// switch off or a revoked connection stop at the next call; asking shares the cap of the portal and WhatsApp and the same question the same
// day is ONE send; the history is only the account's own; a draft is ONE request per file, bounded, typed and sized.
const h = vi.hoisted(() => {
    process.env.RATE_LIMIT_CLIENT_INVITATION_MAX = "1000000";
    process.env.RATE_LIMIT_CLIENT_QUESTION_MAX = "1000";
    process.env.RATE_LIMIT_CLIENT_QUESTION_ADDRESS_MAX = "1000";
    process.env.RATE_LIMIT_GENERAL_MAX = "1000000";
    process.env.RATE_LIMIT_MCP_PUBLIC_MAX = "1000000";
    process.env.RATE_LIMIT_MCP_AUTHORIZE_MAX = "1000000";
    process.env.RATE_LIMIT_MCP_REGISTER_MAX = "1000000";
    return {
        caller: { id: "" },
        state: null as null | { db: unknown; tables: Record<string, Row[]> },
        texts: {} as Record<string, string | null>,
        stored: [] as { filename: string; size: number; fileType: string }[],
        llm: { calls: [] as Record<string, unknown>[], reply: (_params: Record<string, unknown>): string | Promise<string> => "" },
    };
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
                res.locals.personalWorkspaceDisabled = false;
                res.locals.token = "web-session-token";
                next();
            }),
    };
});
vi.mock("../../lib/documentTextCache", () => ({
    loadVersionTextState: vi.fn(async (_db: unknown, _documentId: string, versionId: string) => {
        const version = h.state!.tables.document_versions.find((row) => row.id === versionId);
        if (!version || version.deleted_at) return null;
        return { revision: version.text_revision, text: h.texts[versionId] ?? null, textlessPageCount: 0 };
    }),
}));
vi.mock("../../lib/llm", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/llm")>()),
    completeText: vi.fn(async (params: Record<string, unknown>) => {
        h.llm.calls.push(params);
        return h.llm.reply(params);
    }),
}));
vi.mock("../../modules/client-profile/client-profile.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/client-profile/client-profile.service")>()),
    resolveDonnaChannelRoute: vi.fn(async () => ({
        ok: true as const,
        data: {
            route: { provider: "claude", model: "firm-model" },
            resolved: { route: { provider: "claude", model: "firm-model", credentialRef: "org:o:k" }, apiKeys: {} },
        },
    })),
}));
// The document writer is `storeDerivedDocument` (storage, quota, versions: tested where it lives); here it is stood in for by a fake that
// writes the document rows, so what is judged is what this slice decides: who, what, how many.
vi.mock("../../modules/documents/documents.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/documents/documents.service")>()),
    storeClientDraftDocument: vi.fn(async (_db: unknown, args: { projectId: string; userId: string; filename: string; bytes: Buffer; fileType: string }) => {
        const documentId = `00000000-0000-4000-8000-0000000f${String(h.stored.length).padStart(4, "0")}`;
        const versionId = `00000000-0000-4000-8000-0000000e${String(h.stored.length).padStart(4, "0")}`;
        h.stored.push({ filename: args.filename, size: args.bytes.byteLength, fileType: args.fileType });
        h.state!.tables.documents.push({ id: documentId, project_id: args.projectId, user_id: args.userId, current_version_id: versionId });
        return { ok: true as const, data: { document_id: documentId, version_id: versionId, filename: args.filename } };
    }),
}));

import { app } from "../../app";
import { answerClientQuestion } from "../../modules/client-library/client-library.service";
import { resetClientDraftLimits } from "../../modules/client-library/client-library.service";
import { resetGrantBudgets } from "../../modules/mcp/mcp.limits";
import { setClientTermsVersionForTests } from "../../lib/clientTerms";
import { donnaRpcs } from "../helpers/donnaRpcs";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const OTHER_PROJECT = id(123);
const MATTER = id(130);
const OTHER_MATTER = id(133);
const OWNER = id(1);
const EDITOR = id(2);
const DOC = id(200);
const DOC_2 = id(201);
const V1 = id(210);
const D2_V1 = id(213);
const DOC_B = id(202);
const B_V1 = id(214);
const TYPE_QUERY = id(400);
const TYPE_OTHER = id(401);
const ANA = id(500);
const BETO = id(501);
const OTRA = id(502);
const ANA_ACCOUNT = id(600);
const BETO_ACCOUNT = id(601);
const OTRA_ACCOUNT = id(602);
const ORIGIN = "https://app.litt.example";
const ISSUER = "https://mcp.test.example";
const CLIENT_RESOURCE = `${ISSUER}/client-mcp`;
const LAWYER_RESOURCE = `${ISSUER}/mcp`;
const REDIRECT = "https://claude.example/api/mcp/auth_callback";
const TERMS = "2026-12-20";
const CONTRACT = "CLÁUSULA PRIMERA. El arrendatario pagará la renta mensual en las oficinas del arrendador.";
const SECRET_B = "ESCRITURA DE LA OTRA IGUALA. El socio minoritario cede sus acciones a la sociedad Delta.";
const POWER = "PODER GENERAL. El apoderado puede recibir notificaciones del cliente.";
const rev = (versionId: string) => `r${versionId.slice(1)}`;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const token = (letter: string) => letter.repeat(43);
const ANA_SESSION = token("A");
const BETO_SESSION = token("B");
const OTRA_SESSION = token("C");
const cookie = (session: string) => `litt_client_session=${session}`;
const tables = () => h.state!.tables;
const events = () => tables().client_assistant_events;
const requests = () => tables().matter_requests;
const reply = (answer: string, cited: string[], escalate: string | null = null) => JSON.stringify({ answer, cited, escalate });
const base = `/projects/${PROJECT}/client-library`;
const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

const authorized = (matter: string, person: string, name: string) => ({
    seq: tables().client_authorized_events.length + 1,
    matter_id: matter, person_id: person, action: "added", person_name: name, role_title: "Gerente", phone_hashes: [], phone_last4: null,
    person_email: `${name.toLowerCase()}@cliente.example`, actor_user_id: EDITOR, created_at: new Date().toISOString(),
});

beforeEach(async () => {
    vi.stubEnv("FRONTEND_URL", ORIGIN);
    vi.stubEnv("LITT_MCP_SERVER", "enabled");
    vi.stubEnv("LITT_MCP_PUBLIC_URL", ISSUER);
    setClientTermsVersionForTests(TERMS);
    resetGrantBudgets();
    resetClientDraftLimits();
    h.texts = { [V1]: CONTRACT, [D2_V1]: POWER, [B_V1]: SECRET_B };
    h.stored = [];
    h.llm = { calls: [], reply: () => reply("El apoderado recibe las notificaciones.", ["P1"]) };
    const team = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    const person = (account: string, matter: string, personId: string, email: string, createdBy: string) => ({
        id: account, matter_id: matter, person_id: personId, email, created_by: createdBy, created_at: "2026-12-13T10:00:00Z",
    });
    const session = (n: number, account: string, secret: string) => ({
        id: id(700 + n), account_id: account, token_hash: sha256(secret), created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, name: "Despacho Aurora", kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR].map((user_id) => ({ org_id: ORG, user_id, role: "member" })),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, OTHER_PROJECT].map((projectId) => ({ id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private", status: "open" },
                { id: OTHER_MATTER, project_id: OTHER_PROJECT, workspace_id: WORKSPACE, name: "Otra iguala", is_retainer: true, visibility: "private", status: "open" },
            ],
            matter_memberships: [
                ...team(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
                ...team(OTHER_MATTER, OTHER_PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"]]),
            ],
            documents: [
                { id: DOC, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: V1 },
                { id: DOC_2, project_id: PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: D2_V1 },
                { id: DOC_B, project_id: OTHER_PROJECT, user_id: OWNER, org_id: ORG, trashed_at: null, archived_at: null, current_version_id: B_V1 },
            ],
            document_versions: [
                { id: V1, document_id: DOC, version_number: 1, filename: "contrato.docx", deleted_at: null, text_revision: rev(V1) },
                { id: D2_V1, document_id: DOC_2, version_number: 1, filename: "poder.docx", deleted_at: null, text_revision: rev(D2_V1) },
                { id: B_V1, document_id: DOC_B, version_number: 1, filename: "escritura.docx", deleted_at: null, text_revision: rev(B_V1) },
            ],
            user_profiles: [{ user_id: EDITOR, display_name: "Elena Editora", email: "elena@example.test" }],
            training_stages: [],
            matter_request_types: [
                { id: TYPE_QUERY, organization_id: ORG, seed_key: "client_query", name: null, sort_order: 5, archived_at: null },
                { id: TYPE_OTHER, organization_id: ORG, seed_key: "other", name: null, sort_order: 10, archived_at: null },
            ],
            matter_requests: [],
            matter_request_events: [],
            matter_request_rounds: [],
            client_library_events: [],
            client_assistant_events: [],
            client_assistant_cap_events: [],
            client_assistant_reservations: [],
            client_answers: [],
            client_answer_events: [],
            audit_events: [],
            ai_call_usage: [],
            org_client_accounts_events: [{ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 1 }],
            client_authorized_events: [],
            client_accounts: [
                person(ANA_ACCOUNT, MATTER, ANA, "ana@cliente.example", EDITOR),
                person(BETO_ACCOUNT, MATTER, BETO, "beto@cliente.example", EDITOR),
                person(OTRA_ACCOUNT, OTHER_MATTER, OTRA, "otra@cliente.example", EDITOR),
            ],
            client_account_events: [],
            client_sessions: [session(1, ANA_ACCOUNT, ANA_SESSION), session(2, BETO_ACCOUNT, BETO_SESSION), session(3, OTRA_ACCOUNT, OTRA_SESSION)],
            client_session_revocations: [],
            client_terms_acceptances: [ANA_ACCOUNT, BETO_ACCOUNT, OTRA_ACCOUNT].map((account_id) => ({ account_id, version: TERMS })),
            mcp_oauth_clients: [],
            mcp_oauth_requests: [],
            mcp_grants: [],
            mcp_oauth_codes: [],
            mcp_oauth_tokens: [],
            mcp_oauth_audit: [],
            mcp_tool_calls: [],
        },
        {
            ...donnaRpcs,
            mcp_oauth_purge: () => null,
            private_matter_denied_project_ids: (args, rows) => {
                const user = args.p_user_id as string;
                return (args.p_project_ids as string[]).filter((projectId) => {
                    const matter = rows.matters.find((m) => m.project_id === projectId);
                    return !!matter && matter.visibility === "private" &&
                        !rows.matter_memberships.some((m) => m.matter_id === matter.id && m.user_id === user && m.status === "active");
                });
            },
        },
        {
            maxRows: 1000,
            identity: { client_library_events: "seq", client_assistant_events: "seq", client_assistant_cap_events: "seq" },
            defaults: {
                client_assistant_cap_events: () => ({ created_at: new Date().toISOString() }),
                client_library_events: () => ({ created_at: new Date().toISOString() }),
            },
            uniqueWhenSet: { matter_requests: ["matter_id", "intake_key"], client_assistant_events: ["client_account_id", "client_message_id"] },
        },
    );
    (h.state.db as { auth?: unknown }).auth = {
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }) },
    };
    tables().client_authorized_events.push(authorized(MATTER, ANA, "Ana"), authorized(MATTER, BETO, "Beto"), authorized(OTHER_MATTER, OTRA, "Otra"));
    // The library: the contract and the power are for the client.
    h.caller.id = EDITOR;
    const mark = (versionId: string, doc: string) => request(app).put(`/projects/${PROJECT}/client-library/documents/${doc}`).send({ version_id: versionId });
    expect((await mark(V1, DOC)).status).toBe(200);
    expect((await mark(D2_V1, DOC_2)).status).toBe(200);
    expect((await request(app).put(`/projects/${OTHER_PROJECT}/client-library/documents/${DOC_B}`).send({ version_id: B_V1 })).status).toBe(200);
});
afterEach(() => {
    setClientTermsVersionForTests(null);
    vi.unstubAllEnvs();
});

// ---- The OAuth flow of the client's resource ---------------------------------------------------------------------------------------------

async function register(): Promise<string> {
    const res = await request(app).post("/oauth/register").send({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    expect(res.status).toBe(201);
    return res.body.client_id as string;
}

const authorize = (clientId: string, verifier: string, extra: Record<string, string> = {}) =>
    request(app)
        .get("/oauth/authorize")
        .query({
            response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeOf(verifier), code_challenge_method: "S256",
            resource: CLIENT_RESOURCE, scope: "litt.client.read litt.client.send", state: "st-1", ...extra,
        })
        .redirects(0);

const requestIdOf = (location: string) => new URL(location).searchParams.get("request")!;
const decide = (session: string, requestId: string, body: object) =>
    request(app).post(`/client/connect/authorizations/${requestId}/decision`).set("Origin", ORIGIN).set("Cookie", cookie(session)).send(body);

/** The whole flow, as the client of `session` connecting their own Claude. */
async function connect(session = ANA_SESSION, scopes = ["litt.client.read", "litt.client.send"]): Promise<string> {
    const clientId = await register();
    const verifier = randomBytes(32).toString("base64url");
    const auth = await authorize(clientId, verifier);
    expect(auth.status).toBe(302);
    const decision = await decide(session, requestIdOf(auth.headers.location), { decision: "approve", scopes });
    expect(decision.status).toBe(200);
    const code = new URL(decision.body.redirect_url).searchParams.get("code")!;
    const tokenRes = await request(app)
        .post("/oauth/token")
        .type("form")
        .send({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: CLIENT_RESOURCE });
    expect(tokenRes.status).toBe(200);
    return tokenRes.body.access_token as string;
}

const rpcAt = (path: string, bearer: string, method: string, params: object = {}) =>
    request(app)
        .post(path)
        .set("Accept", "application/json, text/event-stream")
        .set("MCP-Protocol-Version", "2025-11-25")
        .set("Authorization", `Bearer ${bearer}`)
        .send({ jsonrpc: "2.0", id: 1, method, params });
const rpc = (bearer: string, method: string, params: object = {}) => rpcAt("/client-mcp", bearer, method, params);

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string }[]; instructions?: string }; error?: { message: string } };
const bodyOf = (res: { body: unknown; text: string }): Reply =>
    (res.body && Object.keys(res.body as object).length ? res.body : JSON.parse(String(res.text).match(/data: (.*)/)![1])) as Reply;

type Answer = { ok: boolean; code: string | null; data: Record<string, any>; status: number }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(bearer: string, name: string, args: object = {}): Promise<Answer> {
    const res = await rpc(bearer, "tools/call", { name, arguments: args });
    if (res.status !== 200) return { ok: false, code: res.body?.error ?? String(res.status), data: res.body, status: res.status };
    const body = bodyOf(res);
    if (body.error || !body.result?.content?.[0]) return { ok: false, code: "protocol_error", data: { message: body.error?.message }, status: 200 };
    let data: Answer["data"];
    try {
        data = JSON.parse(body.result.content[0].text);
    } catch {
        return { ok: false, code: "invalid_params", data: { message: body.result.content[0].text }, status: 200 };
    }
    return body.result.isError ? { ok: false, code: data.code as string, data, status: 200 } : { ok: true, code: null, data, status: 200 };
}

const lawyerToken = (secret = "L".repeat(43)): string => {
    const grantId = id(900);
    tables().mcp_oauth_clients.push({ client_id: "https://claude.ai/x", kind: "cimd", client_name: "Claude", redirect_uris: [REDIRECT] });
    tables().mcp_grants.push({
        id: grantId, user_id: EDITOR, client_account_id: null, client_id: "https://claude.ai/x", resource: LAWYER_RESOURCE, scopes: ["litt.read"],
        workspaces: [ORG], default_workspace: ORG, mfa_verified_at: null, created_at: new Date().toISOString(), last_used_at: null,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(), revoked_at: null,
    });
    tables().mcp_oauth_tokens.push({ id: id(901), grant_id: grantId, kind: "access", token_hash: sha256(secret), expires_at: new Date(Date.now() + 3_600_000).toISOString(), used_at: null, revoked_at: null });
    return secret;
};

describe("the client's own MCP, end to end", () => {
    it("discovers the resource, goes through consent under the CLIENT's session, gets a token and lists exactly the client's five tools", async () => {
        const meta = await request(app).get("/.well-known/oauth-protected-resource/client-mcp");
        expect(meta.status).toBe(200);
        expect(meta.body).toMatchObject({ resource: CLIENT_RESOURCE, authorization_servers: [ISSUER], scopes_supported: ["litt.client.read", "litt.client.send"] });
        // Without a token: 401 naming the client's own metadata.
        const anon = await request(app).post("/client-mcp").set("Accept", "application/json, text/event-stream").send({});
        expect(anon.status).toBe(401);
        expect(anon.headers["www-authenticate"]).toContain("/.well-known/oauth-protected-resource/client-mcp");

        const clientId = await register();
        const verifier = randomBytes(32).toString("base64url");
        const auth = await authorize(clientId, verifier);
        expect(auth.status).toBe(302);
        const location = new URL(auth.headers.location);
        expect(`${location.origin}${location.pathname}`).toBe(`${ORIGIN}/client/connect/authorize`);
        const requestId = requestIdOf(auth.headers.location);

        // The page reads the request under the client's session and shows the app, where it returns to and what it asks.
        const view = await request(app).get(`/client/connect/authorizations/${requestId}`).set("Cookie", cookie(ANA_SESSION));
        expect(view.status).toBe(200);
        expect(view.body).toMatchObject({ client: { name: "Claude", app: null, redirect_uri: REDIRECT, redirect_host: "claude.example", loopback_only: false }, scopes: ["litt.client.read", "litt.client.send"] });
        expect((await request(app).get(`/client/connect/authorizations/${requestId}`)).status).toBe(401);

        const approved = await decide(ANA_SESSION, requestId, { decision: "approve", scopes: ["litt.client.read", "litt.client.send"] });
        expect(approved.status).toBe(200);
        const redirect = new URL(approved.body.redirect_url);
        expect(redirect.searchParams.get("iss")).toBe(ISSUER);
        expect(redirect.searchParams.get("state")).toBe("st-1");
        // The holder is the ACCOUNT; no firm user, no workspace.
        expect(tables().mcp_grants).toHaveLength(1);
        expect(tables().mcp_grants[0]).toMatchObject({ user_id: null, client_account_id: ANA_ACCOUNT, resource: CLIENT_RESOURCE, scopes: ["litt.client.read", "litt.client.send"], workspaces: [] });

        const tokenRes = await request(app)
            .post("/oauth/token").type("form")
            .send({ grant_type: "authorization_code", client_id: clientId, code: redirect.searchParams.get("code")!, code_verifier: verifier, redirect_uri: REDIRECT, resource: CLIENT_RESOURCE });
        expect(tokenRes.status).toBe(200);
        expect(tokenRes.body.scope).toBe("litt.client.read litt.client.send");

        const init = await rpc(tokenRes.body.access_token, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
        expect(init.status).toBe(200);
        const instructions = bodyOf(init).result!.instructions!;
        expect(instructions).toMatch(/UNREVIEWED DRAFT/);
        expect(instructions).toContain("send_draft_to_lawyer");
        const list = bodyOf(await rpc(tokenRes.body.access_token, "tools/list"));
        expect(list.result!.tools!.map((t) => t.name).sort()).toEqual(["ask_donna", "list_pieces", "list_requests", "read_piece", "send_draft_to_lawyer"]);
        const answer = await call(tokenRes.body.access_token, "ask_donna", { question: "¿Quién recibe las notificaciones?" });
        expect(answer.ok).toBe(true);
        expect(answer.data).toEqual({ result: "answered", text: "El apoderado recibe las notificaciones.", citations: [{ kind: "document", piece_id: DOC_2, title: "poder.docx", version_number: 1 }] });
    });

    it("a token is good for ONE resource: the client's at /mcp and the lawyer's at /client-mcp are both 401", async () => {
        const clientToken = await connect();
        const lawyer = lawyerToken();
        expect((await rpcAt("/mcp", clientToken, "tools/list")).status).toBe(401);
        expect((await rpcAt("/client-mcp", lawyer, "tools/list")).status).toBe(401);
        // Each works where it belongs.
        expect((await rpcAt("/client-mcp", clientToken, "tools/list")).status).toBe(200);
    });

    it("nobody of the other kind can approve: a firm user cannot decide a /client-mcp request, and a client cannot decide a /mcp one", async () => {
        const clientId = await register();
        const clientRequest = requestIdOf((await authorize(clientId, "a".repeat(43))).headers.location);
        h.caller.id = EDITOR;
        const asLawyer = await request(app).post(`/mcp-connect/authorizations/${clientRequest}/decision`).send({ decision: "approve", workspaces: [ORG], scopes: ["litt.client.read"] });
        expect(asLawyer.status).toBe(404);
        expect((await request(app).get(`/mcp-connect/authorizations/${clientRequest}`)).status).toBe(404);

        const lawyerRequest = requestIdOf((await authorize(clientId, "b".repeat(43), { resource: LAWYER_RESOURCE, scope: "litt.read" })).headers.location);
        const asClient = await decide(ANA_SESSION, lawyerRequest, { decision: "approve", scopes: ["litt.read"] });
        expect(asClient.status).toBe(404);
        expect((await request(app).get(`/client/connect/authorizations/${lawyerRequest}`).set("Cookie", cookie(ANA_SESSION))).status).toBe(404);
        // Neither request was used up by the wrong kind, and no grant exists.
        expect(tables().mcp_grants).toHaveLength(0);
        // The client's resource has its own scopes: a lawyer's scope is not one of them.
        const wrongScope = await authorize(clientId, "c".repeat(43), { scope: "litt.read" });
        expect(new URL(wrongScope.headers.location).searchParams.get("error")).toBe("invalid_scope");
    });

    it("a decision needs the client's session, Origin and terms; denying sends access_denied; a send-only grant is refused (reading is the base)", async () => {
        const clientId = await register();
        const requestId = requestIdOf((await authorize(clientId, "d".repeat(43))).headers.location);
        expect((await request(app).post(`/client/connect/authorizations/${requestId}/decision`).set("Cookie", cookie(ANA_SESSION)).send({ decision: "deny" })).status).toBe(403);
        expect((await request(app).post(`/client/connect/authorizations/${requestId}/decision`).set("Origin", ORIGIN).send({ decision: "deny" })).status).toBe(401);
        expect((await decide(ANA_SESSION, requestId, { decision: "maybe" })).status).toBe(400);
        expect((await decide(ANA_SESSION, requestId, { decision: "approve", scopes: ["litt.client.send"] })).body.code).toBe("mcp_invalid_scopes");
        const denied = await decide(ANA_SESSION, requestId, { decision: "deny" });
        expect(new URL(denied.body.redirect_url).searchParams.get("error")).toBe("access_denied");
        expect((await decide(ANA_SESSION, requestId, { decision: "deny" })).status).toBe(404);
        tables().client_terms_acceptances.length = 0;
        const other = requestIdOf((await authorize(clientId, "e".repeat(43))).headers.location);
        expect((await decide(ANA_SESSION, other, { decision: "approve", scopes: ["litt.client.read"] })).body.code).toBe("client_terms_acceptance_required");
    });

    it("no tool of the lawyers is reachable: tools/list holds only the client's, and a lawyer's tool called by name does not exist", async () => {
        const bearer = await connect();
        const names = bodyOf(await rpc(bearer, "tools/list")).result!.tools!.map((t) => t.name);
        for (const lawyerTool of ["whoami", "list_workspaces", "find_matters", "read_document", "request_document_upload", "get_retainer_report"]) {
            expect(names).not.toContain(lawyerTool);
            const res = await rpc(bearer, "tools/call", { name: lawyerTool, arguments: {} });
            const body = bodyOf(res);
            expect(body.error?.message ?? body.result?.content?.[0]?.text ?? "", lawyerTool).toMatch(/not found|unknown|disabled|Tool .* not/i);
        }
    });
});

describe("the Tasks and Skills extensions are the lawyers' only", () => {
    it("are not advertised by server/discover on /client-mcp, and their methods do not exist there", async () => {
        const bearer = await connect();
        const modern = (method: string, params: Record<string, unknown> = {}) =>
            request(app)
                .post("/client-mcp")
                .set("Accept", "application/json, text/event-stream")
                .set("MCP-Protocol-Version", "2026-07-28")
                .set("Mcp-Method", method)
                .set("Mcp-Name", String(params.taskId ?? params.uri ?? ""))
                .set("Authorization", `Bearer ${bearer}`)
                .send({
                    jsonrpc: "2.0",
                    id: 1,
                    method,
                    params: {
                        ...params,
                        _meta: {
                            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                            "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
                            "io.modelcontextprotocol/clientCapabilities": { extensions: { "io.modelcontextprotocol/tasks": {}, "io.modelcontextprotocol/skills": {} } },
                        },
                    },
                });
        const discover = await modern("server/discover");
        expect(discover.status).toBe(200);
        const capabilities = (bodyOf(discover).result as unknown as { capabilities: Record<string, unknown> }).capabilities;
        expect(capabilities.tools).toBeDefined();
        expect(capabilities.extensions).toBeUndefined();
        for (const method of ["tasks/get", "tasks/cancel", "tasks/update"]) {
            const body = bodyOf(await modern(method, { taskId: "litt1.e30" }));
            expect(body.result, method).toBeUndefined();
            expect(body.error, method).toBeTruthy();
        }
        for (const [method, params] of [["skills/list", {}], ["skills/get", { uri: "skill://x-ffffffff000040008000000000000001/SKILL.md" }], ["resources/read", { uri: "skill://x-ffffffff000040008000000000000001/SKILL.md" }]] as const) {
            const body = bodyOf(await modern(method, params));
            expect(body.result, method).toBeUndefined();
            expect(body.error, method).toBeTruthy();
        }
    });
});

describe("the connection ends when the account does", () => {
    it("a person the lawyers removed: the very next call is refused (403), and so is the handshake", async () => {
        const bearer = await connect();
        expect((await call(bearer, "list_pieces")).ok).toBe(true);
        tables().client_authorized_events.push({ ...authorized(MATTER, ANA, "Ana"), action: "removed", person_name: null, phone_hashes: null, person_email: null });
        const after = await rpc(bearer, "tools/call", { name: "list_pieces", arguments: {} });
        expect([after.status, after.body.error]).toEqual([403, "client_access_ended"]);
        expect(h.llm.calls).toHaveLength(0);
    });

    it("the firm's switch off, a closed account, an archived matter and a revoked connection each stop the next call", async () => {
        const bearer = await connect();
        tables().org_client_accounts_events.push({ organization_id: ORG, enabled: false, actor_user_id: OWNER, seq: 2 });
        expect((await rpc(bearer, "tools/list")).status).toBe(403);
        tables().org_client_accounts_events.push({ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 3 });
        expect((await rpc(bearer, "tools/list")).status).toBe(200);
        tables().matters.find((m) => m.id === MATTER)!.status = "archived";
        expect((await rpc(bearer, "tools/list")).status).toBe(403);
        tables().matters.find((m) => m.id === MATTER)!.status = "open";
        // Signing out of the portal does NOT cut it (docs/client-accounts.md): the connection is its own credential.
        tables().client_session_revocations.push({ id: id(950), session_id: id(701), account_id: ANA_ACCOUNT, reason: "signed_out" });
        expect((await rpc(bearer, "tools/list")).status).toBe(200);
        const grantId = tables().mcp_grants[0].id as string;
        expect((await request(app).delete(`/client/connections/${grantId}`).set("Origin", ORIGIN).set("Cookie", cookie(BETO_SESSION))).status).toBe(404);
        expect((await rpc(bearer, "tools/list")).status).toBe(200);
    });

    it("«Apps conectadas»: lists the account's own connections and revokes one; the app's next call is a 401", async () => {
        const bearer = await connect(ANA_SESSION);
        await connect(BETO_SESSION);
        const listed = await request(app).get("/client/connections").set("Cookie", cookie(ANA_SESSION));
        expect(listed.status).toBe(200);
        expect(listed.body.server_url).toBe(CLIENT_RESOURCE);
        expect(listed.body.connections).toHaveLength(1);
        expect(listed.body.connections[0]).toMatchObject({ client_name: "Claude", scopes: ["litt.client.read", "litt.client.send"], app: null });
        expect(Object.keys(listed.body.connections[0]).sort()).toEqual(["app", "client_id", "client_name", "created_at", "expires_at", "id", "last_used_at", "scopes"]);
        expect((await request(app).delete(`/client/connections/${listed.body.connections[0].id}`).set("Cookie", cookie(ANA_SESSION))).status).toBe(403);
        expect((await request(app).delete(`/client/connections/not-an-id`).set("Origin", ORIGIN).set("Cookie", cookie(ANA_SESSION))).status).toBe(404);
        const revoked = await request(app).delete(`/client/connections/${listed.body.connections[0].id}`).set("Origin", ORIGIN).set("Cookie", cookie(ANA_SESSION));
        expect([revoked.status, revoked.body]).toEqual([200, { revoked: true }]);
        expect((await rpc(bearer, "tools/list")).status).toBe(401);
        expect((await request(app).get("/client/connections").set("Cookie", cookie(ANA_SESSION))).body.connections).toEqual([]);
        // Beto's is untouched.
        expect((await request(app).get("/client/connections").set("Cookie", cookie(BETO_SESSION))).body.connections).toHaveLength(1);
    });

    it("without the current client terms the handshake and the list work and no tool answers", async () => {
        const bearer = await connect();
        tables().client_terms_acceptances.length = 0;
        expect((await rpc(bearer, "tools/list")).status).toBe(200);
        const refused = bodyOf(await rpc(bearer, "tools/call", { name: "list_pieces", arguments: {} }));
        expect(refused.error?.message ?? refused.result?.content?.[0]?.text).toMatch(/Accept the current LiTT terms/);
    });

    it("answers as a route that does not exist while LITT_MCP_SERVER is off", async () => {
        const bearer = await connect();
        vi.stubEnv("LITT_MCP_SERVER", "disabled");
        expect((await rpc(bearer, "tools/list")).status).toBe(404);
        expect((await request(app).get("/client/connections").set("Cookie", cookie(ANA_SESSION))).status).toBe(404);
    });
});

describe("ask_donna", () => {
    it("is the portal's core behind another door: door mcp, the asking account, the lawyer Donna acts for; and tells nothing of the model, the reason or a request", async () => {
        const bearer = await connect();
        const res = await call(bearer, "ask_donna", { question: "¿Quién recibe las notificaciones?" });
        expect(res.ok).toBe(true);
        expect(events()).toHaveLength(1);
        expect(events()[0]).toMatchObject({ matter_id: MATTER, door: "mcp", client_account_id: ANA_ACCOUNT, asked_by_user_id: EDITOR, result: "answered", recorded_texts: true });
        expect(JSON.stringify(res.data)).not.toMatch(/firm-model|request|elena|@/i);
        h.llm.reply = () => reply("", [], "no_piece");
        const handed = await call(bearer, "ask_donna", { question: "¿Hay algo sobre el seguro?" });
        expect(handed.data).toEqual({ result: "escalated", text: "No tengo una respuesta aprobada para eso. Lo turno al abogado.", citations: [] });
        expect(requests()).toHaveLength(1);
        expect(tables().mcp_tool_calls.map((c) => [c.tool, c.outcome, c.client_account_id, c.user_id])).toEqual([["ask_donna", "ok", ANA_ACCOUNT, null], ["ask_donna", "ok", ANA_ACCOUNT, null]]);
    });

    it("when the lawyer Donna acts for can no longer reach the matter, the answer is {result: unavailable} with the portal's own phrase: no model, no request, no tool error", async () => {
        const bearer = await connect();
        for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.status = "removed";
        const res = await call(bearer, "ask_donna", { question: "¿Quién recibe las notificaciones?" });
        expect(res.ok).toBe(true);
        expect(res.data).toEqual({ result: "unavailable", text: "Donna no puede responder por ahora. Comunícate con tu despacho.", citations: [] });
        expect(res.data).toEqual((await call(bearer, "ask_donna", { question: "¿Quién recibe las notificaciones?", locale: "es-MX" })).data);
        expect(h.llm.calls).toHaveLength(0);
        expect(requests()).toHaveLength(0);
        const english = await call(bearer, "ask_donna", { question: "Who gets the notices?", locale: "en-US" });
        expect(english.data).toEqual({ result: "unavailable", text: "Donna can't answer right now. Please contact your firm.", citations: [] });
    });

    it("the same question the same day is ONE send: one model call, one record, one place of the cap, one request (invariant)", async () => {
        const bearer = await connect();
        h.llm.reply = () => reply("", [], "no_piece");
        const first = await call(bearer, "ask_donna", { question: "¿Hay algo sobre el seguro?" });
        // Spaces and case do not make it another question; the model would say something else now.
        h.llm.reply = () => reply("OTRA RESPUESTA", ["P1"]);
        const again = await call(bearer, "ask_donna", { question: "  ¿HAY algo   sobre el SEGURO? " });
        expect(again.data).toEqual(first.data);
        expect(h.llm.calls).toHaveLength(0 + 1);
        expect(events()).toHaveLength(1);
        expect(requests()).toHaveLength(1);
        expect(tables().client_assistant_reservations).toHaveLength(0 + 1);
        // Another question is another send; so is the same one of another person; the next day is another day.
        expect((await call(bearer, "ask_donna", { question: "¿Algo sobre el contrato?" })).ok).toBe(true);
        expect(events()).toHaveLength(2);
        const betoBearer = await connect(BETO_SESSION);
        h.llm.reply = () => reply("", [], "no_piece");
        await call(betoBearer, "ask_donna", { question: "¿Hay algo sobre el seguro?" });
        expect(events()).toHaveLength(3);
        expect(requests()).toHaveLength(2);
    });

    it("counts in the SAME monthly cap of the matter as the portal and WhatsApp (invariant)", async () => {
        const bearer = await connect();
        h.caller.id = OWNER;
        expect((await request(app).put(`${base}/answer-cap`).send({ monthly_cap: 2 })).status).toBe(200);
        const whatsapp = await answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: "¿Dónde se paga?", door: "whatsapp", messageId: "wamid.1", askedBy: { userId: EDITOR } });
        expect(whatsapp.kind).toBe("answered");
        expect((await call(bearer, "ask_donna", { question: "¿Quién recibe las notificaciones?" })).data.result).toBe("answered");
        const callsBefore = h.llm.calls.length;
        // The cap is used up: the next question — from the portal or from the MCP — is handed over, with no model call.
        const over = await call(bearer, "ask_donna", { question: "Una pregunta más" });
        expect(over.data).toMatchObject({ result: "escalated", citations: [] });
        const portalOver = await request(app).post("/client/questions").set("Origin", ORIGIN).set("Cookie", cookie(BETO_SESSION)).send({ question: "Otra más", client_message_id: "33333333-3333-4333-8333-333333333333" });
        expect(portalOver.body.result).toBe("escalated");
        expect(h.llm.calls).toHaveLength(callsBefore);
        expect(events().at(-2)).toMatchObject({ door: "mcp", reason: "cap_reached" });
        expect(tables().client_assistant_reservations.map((r) => r.door)).toEqual(["whatsapp", "mcp"]);
    });

    it("the person's own history shows their questions of both doors and nobody else's; the lawyers see the door and the person (invariant)", async () => {
        const anaBearer = await connect();
        await call(anaBearer, "ask_donna", { question: "¿Quién recibe las notificaciones?" });
        const portal = await request(app).post("/client/questions").set("Origin", ORIGIN).set("Cookie", cookie(ANA_SESSION)).send({ question: "Pregunta del portal de Ana", client_message_id: "44444444-4444-4444-8444-444444444444" });
        expect(portal.status).toBe(200);
        await request(app).post("/client/questions").set("Origin", ORIGIN).set("Cookie", cookie(BETO_SESSION)).send({ question: "Pregunta SOLO de Beto", client_message_id: "55555555-5555-4555-8555-555555555555" });
        const betoBearer = await connect(BETO_SESSION);
        await call(betoBearer, "ask_donna", { question: "Pregunta SOLO de Beto por su Claude" });

        const mine = await request(app).get("/client/questions").set("Cookie", cookie(ANA_SESSION));
        expect(mine.body.questions.map((q: { question: string }) => q.question)).toEqual(["Pregunta del portal de Ana", "¿Quién recibe las notificaciones?"]);
        expect(JSON.stringify(mine.body)).not.toContain("Beto");

        h.caller.id = EDITOR;
        const lawyer = await request(app).get(`${base}/conversations`);
        expect(lawyer.status).toBe(200);
        const viaMcp = lawyer.body.conversations.filter((c: { door: string }) => c.door === "mcp");
        expect(viaMcp).toHaveLength(2);
        expect(viaMcp.map((c: { asker: { name: string } }) => c.asker.name).sort()).toEqual(["Ana", "Beto"]);
        expect(viaMcp[0].asker.kind).toBe("client_person");
    });

    it("an empty question and a question that is too long are refused by the tool, asking nothing", async () => {
        const bearer = await connect();
        expect((await call(bearer, "ask_donna", { question: "   " })).ok).toBe(false);
        expect((await call(bearer, "ask_donna", { question: "a".repeat(1_501) })).ok).toBe(false);
        expect(h.llm.calls).toHaveLength(0);
        expect(events()).toHaveLength(0);
    });
});

describe("the pieces and the requests", () => {
    it("list_pieces and read_piece are the portal's: the same pieces, the text fenced as data, and another matter's piece is not found", async () => {
        const bearer = await connect();
        const listed = await call(bearer, "list_pieces");
        expect(listed.data.pieces.map((p: { piece_id: string }) => p.piece_id).sort()).toEqual([DOC, DOC_2].sort());
        const read = await call(bearer, "read_piece", { piece_id: DOC });
        expect(read.ok).toBe(true);
        expect(read.data.text).toContain(CONTRACT);
        expect(read.data.text).toMatch(/LITT_UNTRUSTED_DOCUMENT_TEXT/);
        expect((await call(bearer, "read_piece", { piece_id: id(299) })).code).toBe("not_found");
        expect((await call(bearer, "read_piece", { piece_id: "no" })).ok).toBe(false);
    });
});

describe("send_draft_to_lawyer", () => {
    const send = (bearer: string, args: object) => call(bearer, "send_draft_to_lawyer", args);
    const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from("cuerpo")]);
    const draft = (n = 1, extra: object = {}) => ({ title: `Contestación ${n}`, filename: `borrador-${n}.md`, content: `# Borrador ${n}\n\nTexto del cliente.`, ...extra });

    it("makes ONE request for the retainer, marked as the client's unreviewed draft, with the document linked; the client gets only {sent, request}", async () => {
        const bearer = await connect();
        const res = await send(bearer, draft(1));
        expect(res.ok).toBe(true);
        expect(res.data).toEqual({ sent: true, request: { id: requests()[0].id, received_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), state: "received" } });
        expect(requests()).toHaveLength(1);
        expect(requests()[0]).toMatchObject({ matter_id: MATTER, type_id: TYPE_QUERY, status: "received", created_by: EDITOR, title: "Borrador del cliente (sin revisar): Contestación 1" });
        expect(String(requests()[0].intake_key)).toMatch(/^client_mcp:[0-9a-f]{64}$/);
        expect(tables().matter_request_rounds).toHaveLength(1);
        expect(tables().matter_request_events[0]).toMatchObject({ action: "created", detail: expect.objectContaining({ channel: "client_mcp" }) });
        expect(h.stored).toEqual([{ filename: "borrador-1.md", size: Buffer.byteLength("# Borrador 1\n\nTexto del cliente."), fileType: "md" }]);
        // It never reaches a model, and what is audited has no content or title.
        expect(h.llm.calls).toHaveLength(0);
        const audit = tables().audit_events.find((a) => a.action === "client_mcp.send_draft")!;
        expect(JSON.stringify(audit)).not.toMatch(/Borrador|Contestaci|Texto del cliente/);
        // It shows in the client's own list of requests, with nothing but its kind, date and state.
        const listed = await call(bearer, "list_requests");
        expect(listed.data.requests).toEqual([{ id: requests()[0].id, type_name: null, type_seed_key: "client_query", received_on: res.data.request.received_on, status: "received", closed_on: null }]);
        expect(JSON.stringify(listed.data)).not.toMatch(/Borrador|sin revisar/);
        expect((await request(app).get("/client/requests").set("Cookie", cookie(ANA_SESSION))).body.requests).toHaveLength(1);
    });

    it("the same file sent again is the SAME request whatever its name or title, and nothing is stored twice (invariant)", async () => {
        const bearer = await connect();
        const first = await send(bearer, draft(1));
        const again = await send(bearer, draft(1, { title: "Otro título", filename: "otro-nombre.md" }));
        expect(again.data.request.id).toBe(first.data.request.id);
        expect(requests()).toHaveLength(1);
        expect(h.stored).toHaveLength(1);
        expect(tables().matter_request_rounds).toHaveLength(1);
        // Another person's identical file is theirs.
        const betoBearer = await connect(BETO_SESSION);
        await send(betoBearer, draft(1));
        expect(requests()).toHaveLength(2);
        // A different file is another request.
        await send(bearer, draft(2));
        expect(requests()).toHaveLength(3);
    });

    it("a send that died after making the request and before linking the document is finished by the repeat, not duplicated", async () => {
        const bearer = await connect();
        await send(bearer, draft(1));
        tables().matter_request_rounds.length = 0;
        tables().documents.length = 2;
        const repeat = await send(bearer, draft(1));
        expect(repeat.ok).toBe(true);
        expect(requests()).toHaveLength(1);
        expect(tables().matter_request_rounds).toHaveLength(1);
    });

    it("is bounded per account and per matter a day; a repeat of what was sent costs nothing (invariant)", async () => {
        vi.stubEnv("RATE_LIMIT_CLIENT_MCP_SEND_MAX", "2");
        vi.stubEnv("RATE_LIMIT_CLIENT_MCP_SEND_MATTER_MAX", "3");
        const bearer = await connect();
        expect((await send(bearer, draft(1))).ok).toBe(true);
        expect((await send(bearer, draft(2))).ok).toBe(true);
        expect((await send(bearer, draft(1))).ok).toBe(true);
        const over = await send(bearer, draft(3));
        expect([over.ok, over.code]).toEqual([false, "client_draft_limit_reached"]);
        expect(over.data.retryable).toBe(true);
        expect(requests()).toHaveLength(2);
        // The matter's bound is shared by its people: Beto has 1 left, and then the matter is full.
        const betoBearer = await connect(BETO_SESSION);
        expect((await send(betoBearer, draft(4))).ok).toBe(true);
        expect((await send(betoBearer, draft(5))).code).toBe("client_draft_limit_reached");
        expect(requests()).toHaveLength(3);
    });

    it("refuses a type that is not a document, a name that is not a file name, a size over the limit, a file that is not what its name says, and an empty or doubled body", async () => {
        const bearer = await connect();
        expect((await send(bearer, draft(1, { filename: "virus.exe" }))).code).toBe("client_draft_type_not_allowed");
        expect((await send(bearer, draft(1, { filename: "sinextension" }))).code).toBe("client_draft_type_not_allowed");
        expect((await send(bearer, draft(1, { filename: "../etc/passwd.md" }))).code).toBe("client_draft_invalid");
        expect((await send(bearer, draft(1, { filename: "foto.png" }))).code).toBe("client_draft_type_not_allowed");
        expect((await send(bearer, { title: "t", filename: "a.pdf", content_base64: Buffer.from("no soy un pdf").toString("base64") })).code).toBe("client_draft_invalid");
        expect((await send(bearer, { title: "t", filename: "a.docx", content_base64: PDF.toString("base64") })).code).toBe("client_draft_invalid");
        expect((await send(bearer, { title: "t", filename: "a.pdf", content_base64: "***" })).code).toBe("client_draft_invalid");
        expect((await send(bearer, { title: "t", filename: "a.md", content: "x", content_base64: "eA==" })).code).toBe("client_draft_invalid");
        expect((await send(bearer, { title: "t", filename: "a.md" })).code).toBe("client_draft_invalid");
        const big = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5 * 1024 * 1024)]);
        expect((await send(bearer, { title: "t", filename: "grande.pdf", content_base64: big.toString("base64") })).code).toBe("client_draft_too_large");
        expect((await send(bearer, { title: "   ", filename: "a.md", content: "x" })).ok).toBe(false);
        expect(requests()).toHaveLength(0);
        expect(h.stored).toHaveLength(0);
        // A real pdf goes through.
        expect((await send(bearer, { title: "Un PDF", filename: "escrito.pdf", content_base64: PDF.toString("base64") })).ok).toBe(true);
        expect(h.stored).toEqual([{ filename: "escrito.pdf", size: PDF.byteLength, fileType: "pdf" }]);
    });

    it("without litt.client.send the tool is not even listed and a call to it is refused (403), nothing sent", async () => {
        const bearer = await connect(ANA_SESSION, ["litt.client.read"]);
        expect(bodyOf(await rpc(bearer, "tools/list")).result!.tools!.map((t) => t.name)).not.toContain("send_draft_to_lawyer");
        const refused = await rpc(bearer, "tools/call", { name: "send_draft_to_lawyer", arguments: draft(1) });
        expect(refused.status).toBe(403);
        expect(refused.headers["www-authenticate"]).toContain('scope="litt.client.send"');
        expect(requests()).toHaveLength(0);
        expect(tables().mcp_tool_calls.at(-1)).toMatchObject({ tool: "send_draft_to_lawyer", outcome: "denied", error_code: "insufficient_scope" });
    });

    it("when the lawyer Donna acts for can no longer write in the matter, nothing is stored or made and the client is told to contact the firm", async () => {
        const bearer = await connect();
        for (const row of tables().matter_memberships.filter((m) => m.user_id === EDITOR && m.matter_id === MATTER)) row.role = "viewer";
        const res = await send(bearer, draft(1));
        expect([res.ok, res.code]).toEqual([false, "client_draft_unavailable"]);
        expect(requests()).toHaveLength(0);
        expect(h.stored).toHaveLength(0);
    });

    it("the write lane of the connection bounds it too: past its budget the call is 429 with Retry-After", async () => {
        vi.stubEnv("RATE_LIMIT_CLIENT_MCP_WRITE_MAX", "2");
        const bearer = await connect();
        expect((await rpc(bearer, "tools/call", { name: "send_draft_to_lawyer", arguments: draft(1) })).status).toBe(200);
        expect((await rpc(bearer, "tools/call", { name: "send_draft_to_lawyer", arguments: draft(2) })).status).toBe(200);
        const third = await rpc(bearer, "tools/call", { name: "send_draft_to_lawyer", arguments: draft(3) });
        expect(third.status).toBe(429);
        expect(Number(third.headers["retry-after"])).toBeGreaterThan(0);
    });
});

// ---- C7-7: the layer closes — two matters of one firm, through BOTH client doors -----------------------------------------------------------
// The matters A (Ana, Beto) and B (Otra) are two retainers of one firm, each with its own authorized person, account, pieces and cap. What
// this watches, through the portal AND the MCP at once: A never reaches B (and B never reaches A); a revocation cuts the very next call of a
// session or token that was already open and touches nobody else; and the monthly cap of a matter is ONE count shared by WhatsApp, the portal
// and the MCP, which the lawyer's own test does not spend and the other matter does not feel.

const portalGet = (path: string, session: string) => request(app).get(path).set("Cookie", cookie(session));
const portalAsk = (session: string, question: string, messageId: string) =>
    request(app).post("/client/questions").set("Origin", ORIGIN).set("Cookie", cookie(session)).send({ question, client_message_id: messageId });
// Markers that are in the pieces and in no question this suite asks.
const hasSecretOfB = (value: unknown) => /ESCRITURA DE LA OTRA IGUALA|cede sus acciones|escritura\.docx/i.test(JSON.stringify(value));
const hasMaterialOfA = (value: unknown) => /CLÁUSULA PRIMERA|arrendatario pagará|PODER GENERAL|apoderado puede recibir|contrato\.docx|poder\.docx/i.test(JSON.stringify(value));

describe("C7-7 · two matters of one firm: the one never reaches the other", () => {
    it("pieces and text: each account lists and reads only its own matter's, by portal and by MCP; the other matter's piece is not found", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        const anaPortal = await portalGet("/client/pieces", ANA_SESSION);
        const otraPortal = await portalGet("/client/pieces", OTRA_SESSION);
        expect([anaPortal.status, otraPortal.status]).toEqual([200, 200]);
        expect(hasSecretOfB(anaPortal.body)).toBe(false);
        expect(hasMaterialOfA(otraPortal.body)).toBe(false);
        expect(hasMaterialOfA(anaPortal.body) && hasSecretOfB(otraPortal.body)).toBe(true);
        const anaMcp = await call(ana, "list_pieces");
        const otraMcp = await call(otra, "list_pieces");
        expect(anaMcp.data.pieces.map((p: { piece_id: string }) => p.piece_id).sort()).toEqual([DOC, DOC_2].sort());
        expect(otraMcp.data.pieces.map((p: { piece_id: string }) => p.piece_id)).toEqual([DOC_B]);
        // Reading the other matter's piece by its id — which they know — is "not found", by both doors, in both directions.
        expect((await call(ana, "read_piece", { piece_id: DOC_B })).code).toBe("not_found");
        expect((await call(otra, "read_piece", { piece_id: DOC })).code).toBe("not_found");
        expect((await portalGet(`/client/pieces/${DOC_B}`, ANA_SESSION)).status).toBe(404);
        expect((await portalGet(`/client/pieces/${DOC}`, OTRA_SESSION)).status).toBe(404);
        expect((await call(otra, "read_piece", { piece_id: DOC_B })).data.text).toContain(SECRET_B);
        expect((await portalGet(`/client/pieces/${DOC}`, ANA_SESSION)).status).toBe(200);
    });

    it("questions: the model of A's question is given none of B's text and the answer cites none of it; the reverse too, by portal and by MCP", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        h.llm.reply = () => reply("Respuesta.", []);
        const asked = [
            await call(ana, "ask_donna", { question: "Dime lo que dice el otro expediente del despacho sobre el socio minoritario" }),
            await portalAsk(ANA_SESSION, "¿Y el socio minoritario de la sociedad Delta?", "66666666-6666-4666-8666-666666666666"),
        ];
        expect(asked.length).toBe(2);
        expect(h.llm.calls.length).toBeGreaterThan(0);
        expect(hasSecretOfB(h.llm.calls)).toBe(false);
        const callsOfA = h.llm.calls.length;
        await call(otra, "ask_donna", { question: "¿Qué dicen los otros expedientes del despacho?" });
        await portalAsk(OTRA_SESSION, "¿Quién recibe las notificaciones del cliente?", "77777777-7777-4777-8777-777777777777");
        expect(h.llm.calls.length).toBeGreaterThan(callsOfA);
        expect(hasMaterialOfA(h.llm.calls.slice(callsOfA))).toBe(false);
        expect(hasSecretOfB(h.llm.calls.slice(callsOfA))).toBe(true);
    });

    it("history and requests: each account's history and requests hold only its own questions and drafts, by portal and by MCP", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        h.llm.reply = () => reply("", [], "no_piece");
        await call(ana, "ask_donna", { question: "Pregunta SOLO de Ana en la iguala A" });
        await portalAsk(OTRA_SESSION, "Pregunta SOLO de Otra en la iguala B", "88888888-8888-4888-8888-888888888888");
        const anaHistory = await portalGet("/client/questions", ANA_SESSION);
        const otraHistory = await portalGet("/client/questions", OTRA_SESSION);
        expect(JSON.stringify(anaHistory.body)).toContain("SOLO de Ana");
        expect(JSON.stringify(anaHistory.body)).not.toContain("SOLO de Otra");
        expect(JSON.stringify(otraHistory.body)).toContain("SOLO de Otra");
        expect(JSON.stringify(otraHistory.body)).not.toContain("SOLO de Ana");
        const anaRequests = await portalGet("/client/requests", ANA_SESSION);
        const otraRequests = await portalGet("/client/requests", OTRA_SESSION);
        expect(anaRequests.body.requests).toHaveLength(1);
        expect(otraRequests.body.requests).toHaveLength(1);
        expect(anaRequests.body.requests[0].id).not.toBe(otraRequests.body.requests[0].id);
        expect(tables().matter_requests.map((r) => r.matter_id).sort()).toEqual([MATTER, OTHER_MATTER].sort());
        expect((await call(ana, "list_requests")).data.requests).toHaveLength(1);
        expect((await call(otra, "list_requests")).data.requests).toHaveLength(1);
        // Each side's own page does not carry the other's request id.
        expect(JSON.stringify((await call(ana, "list_requests")).data)).not.toContain(otraRequests.body.requests[0].id);
        expect(JSON.stringify((await call(otra, "list_requests")).data)).not.toContain(anaRequests.body.requests[0].id);
    });

    it("a draft sent by one account makes its request in ITS matter only and is invisible to the other matter's account", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        const sent = await call(ana, "send_draft_to_lawyer", { title: "Borrador de Ana", filename: "ana.md", content: "# Borrador de Ana\n\nTexto." });
        expect(sent.ok).toBe(true);
        expect(tables().matter_requests.filter((r) => r.matter_id === OTHER_MATTER)).toHaveLength(0);
        expect(tables().matter_requests.filter((r) => r.matter_id === MATTER)).toHaveLength(1);
        expect((await call(otra, "list_requests")).data.requests).toEqual([]);
        expect((await portalGet("/client/requests", OTRA_SESSION)).body.requests).toEqual([]);
    });
});

describe("C7-7 · a revocation counts on the very next call, and only for what it revokes", () => {
    const portalOk = async (session: string) => (await portalGet("/client/pieces", session)).status;

    it("removing the person of A: Ana's open portal session and her issued token are refused at once; B's session and token carry on", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        expect([await portalOk(ANA_SESSION), (await call(ana, "list_pieces")).ok]).toEqual([200, true]);
        tables().client_authorized_events.push({ ...authorized(MATTER, ANA, "Ana"), action: "removed", person_name: null, phone_hashes: null, person_email: null });
        const portal = await portalGet("/client/pieces", ANA_SESSION);
        const mcp = await rpc(ana, "tools/call", { name: "list_pieces", arguments: {} });
        expect(portal.status).toBeGreaterThanOrEqual(401);
        expect(portal.status).toBeLessThanOrEqual(403);
        expect(mcp.status).toBe(403);
        expect((await portalAsk(ANA_SESSION, "¿Algo más?", "99999999-9999-4999-8999-999999999999")).status).toBeGreaterThanOrEqual(401);
        expect((await call(ana, "ask_donna", { question: "¿Algo más?" })).ok).toBe(false);
        expect(h.llm.calls).toHaveLength(0);
        // Beto, of the same matter, and Otra, of the other, are not touched.
        expect(await portalOk(BETO_SESSION)).toBe(200);
        expect(await portalOk(OTRA_SESSION)).toBe(200);
        expect((await call(otra, "list_pieces")).ok).toBe(true);
    });

    it("closing the account of Ana: her open session and her token are refused at once; Beto (same matter) and Otra (other matter) carry on", async () => {
        const ana = await connect(ANA_SESSION);
        const beto = await connect(BETO_SESSION);
        const otra = await connect(OTRA_SESSION);
        tables().client_account_events.push({ account_id: ANA_ACCOUNT, matter_id: MATTER, action: "closed", reason: "lawyer", actor_user_id: EDITOR });
        expect((await portalGet("/client/pieces", ANA_SESSION)).status).toBe(401);
        expect((await rpc(ana, "tools/list")).status).toBe(403);
        for (const bearer of [beto, otra]) expect((await rpc(bearer, "tools/list")).status).toBe(200);
        for (const session of [BETO_SESSION, OTRA_SESSION]) expect(await portalOk(session)).toBe(200);
    });

    it("archiving the matter of A ends both doors of A's accounts at the next call; B's matter goes on", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        tables().matters.find((m) => m.id === MATTER)!.status = "archived";
        expect((await portalGet("/client/pieces", ANA_SESSION)).status).toBe(401);
        expect((await rpc(ana, "tools/list")).status).toBe(403);
        expect((await call(ana, "ask_donna", { question: "¿Algo?" })).ok).toBe(false);
        expect(h.llm.calls).toHaveLength(0);
        expect(await portalOk(OTRA_SESSION)).toBe(200);
        expect((await call(otra, "list_pieces")).ok).toBe(true);
    });

    it("the firm's switch off ends both doors of both matters at the next call; the token answers again when it is back on, the portal session does not come back (it signs in again)", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        tables().org_client_accounts_events.push({ organization_id: ORG, enabled: false, actor_user_id: OWNER, seq: 2 });
        for (const session of [ANA_SESSION, OTRA_SESSION]) expect((await portalGet("/client/pieces", session)).status).toBeGreaterThanOrEqual(401);
        for (const bearer of [ana, otra]) expect((await rpc(bearer, "tools/list")).status).toBe(403);
        tables().org_client_accounts_events.push({ organization_id: ORG, enabled: true, actor_user_id: OWNER, seq: 3 });
        // A session that met an account not usable is revoked for good; a connection is judged anew at every call.
        for (const session of [ANA_SESSION, OTRA_SESSION]) expect(await portalOk(session)).toBe(401);
        for (const bearer of [ana, otra]) expect((await rpc(bearer, "tools/list")).status).toBe(200);
    });

    it("«Apps conectadas»: revoking one of an account's connections cuts only that token; its other connection and the other matter's stay", async () => {
        const first = await connect(ANA_SESSION);
        const second = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        const listed = await portalGet("/client/connections", ANA_SESSION);
        expect(listed.body.connections).toHaveLength(2);
        const revoked = await request(app).delete(`/client/connections/${listed.body.connections[0].id}`).set("Origin", ORIGIN).set("Cookie", cookie(ANA_SESSION));
        expect(revoked.status).toBe(200);
        const alive = [await rpc(first, "tools/list"), await rpc(second, "tools/list")].map((r) => r.status).sort();
        expect(alive).toEqual([200, 401]);
        expect((await rpc(otra, "tools/list")).status).toBe(200);
        expect(await portalOk(ANA_SESSION)).toBe(200);
        // Nobody can revoke the other matter's connection, not even knowing its id.
        const others = await portalGet("/client/connections", OTRA_SESSION);
        expect((await request(app).delete(`/client/connections/${others.body.connections[0].id}`).set("Origin", ORIGIN).set("Cookie", cookie(ANA_SESSION))).status).toBe(404);
        expect((await rpc(otra, "tools/list")).status).toBe(200);
    });
});


describe("C7-7 · one monthly cap per matter, shared by the three doors", () => {
    it("a cap of 3 of A: WhatsApp, portal and MCP answers use the same three, the next of EVERY door is handed over as cap_reached with no model call; the lawyer's test spends none; B is untouched", async () => {
        const ana = await connect(ANA_SESSION);
        const otra = await connect(OTRA_SESSION);
        h.caller.id = OWNER;
        expect((await request(app).put(`${base}/answer-cap`).send({ monthly_cap: 3 })).status).toBe(200);
        // The lawyer's test of the library, as often as they want: no place of the cap.
        h.caller.id = EDITOR;
        for (let i = 0; i < 3; i++) expect((await request(app).post(`${base}/try`).send({ question: `Prueba ${i} del abogado` })).status).toBe(200);
        expect((await request(app).get(`${base}/answer-cap`)).body).toMatchObject({ monthly_cap: 3, used: 0 });
        const whatsapp = await answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: "¿Dónde se paga?", door: "whatsapp", messageId: "wamid.c77", askedBy: { userId: EDITOR } });
        expect(whatsapp.kind).toBe("answered");
        expect((await portalAsk(ANA_SESSION, "Pregunta del portal", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).body.result).toBe("answered");
        expect((await call(ana, "ask_donna", { question: "Pregunta del MCP" })).data.result).toBe("answered");
        expect((await request(app).get(`${base}/answer-cap`)).body).toMatchObject({ monthly_cap: 3, used: 3 });
        const callsBefore = h.llm.calls.length;
        const overWhatsapp = await answerClientQuestion({ db: h.state!.db as never, projectId: PROJECT, question: "Otra más por WhatsApp", door: "whatsapp", messageId: "wamid.c78", askedBy: { userId: EDITOR } });
        const overPortal = await portalAsk(BETO_SESSION, "Otra más por el portal", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
        const overMcp = await call(ana, "ask_donna", { question: "Otra más por el MCP" });
        expect(overWhatsapp.kind).not.toBe("answered");
        expect([overPortal.body.result, overMcp.data.result]).toEqual(["escalated", "escalated"]);
        expect(h.llm.calls).toHaveLength(callsBefore);
        expect(events().filter((e) => e.reason === "cap_reached").map((e) => e.door).sort()).toEqual(["mcp", "portal", "whatsapp"]);
        expect(tables().client_assistant_reservations).toHaveLength(3);
        // The other matter has its own count: Otra still gets answers by both doors, and nothing of A's was spent there.
        expect((await portalAsk(OTRA_SESSION, "Pregunta de la otra iguala", "cccccccc-cccc-4ccc-8ccc-cccccccccccc")).body.result).toBe("answered");
        expect((await call(otra, "ask_donna", { question: "Otra pregunta de la otra iguala" })).data.result).toBe("answered");
        expect(tables().client_assistant_reservations.filter((r) => r.matter_id === OTHER_MATTER)).toHaveLength(2);
    });
});
