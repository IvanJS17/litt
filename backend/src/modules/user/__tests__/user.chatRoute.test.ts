import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import { saveApiKeyFor } from "../../../lib/providerCredentials/store";
import {
    chatRouteHost,
    governChatRoute,
    listChatCredentialOptions,
    loadPinnedChatRoute,
    pinChatRoute,
    subagentRouteGovernor,
    subagentRoutePlan,
    titleModelForRoute,
} from "../user.chatRoute";

type Row = Record<string, unknown>;

/** Tables as arrays; `.eq` filters, `.maybeSingle` returns the first match. */
function fakeDb(tables: Record<string, Row[]>) {
    const calls: { table: string; filters: Record<string, unknown> }[] = [];
    const db = {
        from(table: string) {
            const filters: Record<string, unknown> = {};
            let upsertPayload: Row | null = null;
            const rows = () =>
                (tables[table] ?? []).filter((row) =>
                    Object.entries(filters).every(([column, value]) =>
                        column.includes(".") ? true : row[column] === value,
                    ),
                );
            const builder: Record<string, unknown> = {
                select: () => builder,
                eq: (column: string, value: unknown) => {
                    filters[column] = value;
                    return builder;
                },
                is: () => builder,
                order: () => builder,
                insert: async (payload: Row) => {
                    (tables[table] ??= []).push({ ...payload });
                    return { error: null };
                },
                upsert: (payload: Row) => {
                    upsertPayload = payload;
                    return builder;
                },
                maybeSingle: async () => {
                    calls.push({ table, filters: { ...filters } });
                    return { data: rows()[0] ?? null, error: null };
                },
                then: (resolve: (value: unknown) => unknown) => {
                    if (upsertPayload) {
                        (tables[table] ??= []).push({ ...upsertPayload });
                        return Promise.resolve({ error: null }).then(resolve);
                    }
                    return Promise.resolve({ data: rows(), error: null }).then(resolve);
                },
            };
            return builder;
        },
    };
    return { db: db as unknown as Db, calls, tables };
}

/** A saved key row as the database stores it (version from the trigger). */
async function keyRow(
    owner: { kind: "user" | "org"; id: string },
    provider: string,
    secret: string,
    version = 1,
    extra: Row = {},
): Promise<Row> {
    const capture = fakeDb({});
    await saveApiKeyFor(owner, provider as never, secret, capture.db);
    const table = owner.kind === "user" ? "user_api_keys" : "org_api_keys";
    const row = capture.tables[table]![0]!;
    return {
        ...row,
        version,
        credential_ref: `${provider}:v${version}`,
        ...extra,
    };
}

beforeEach(() => {
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "synthetic-secret");
    for (const name of [
        "ANTHROPIC_API_KEY",
        "CLAUDE_API_KEY",
        "GEMINI_API_KEY",
        "OPENAI_API_KEY",
    ]) {
        vi.stubEnv(name, "");
    }
});
afterEach(() => vi.unstubAllEnvs());

describe("pinChatRoute", () => {
    it("pins a new chat to the person's own key, with its version", async () => {
        const { db } = fakeDb({
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own", 3)],
        });
        const result = await pinChatRoute(db, {
            userId: "u1",
            orgId: null,
            model: "claude-sonnet-5-5",
        });
        expect(result).toMatchObject({
            ok: true,
            route: {
                provider: "claude",
                model: "claude-sonnet-5-5",
                credentialRef: "user:u1:claude:v3",
            },
        });
        if (!result.ok) return;
        expect(result.apiKeys.claude).toBe("sk-own");
        // Every other provider is off, so nothing in the turn can reach one.
        expect(result.apiKeys.disabledProviders).toContain("openai");
        expect(result.apiKeys.disabledProviders).not.toContain("claude");
        // Whose key the route sends travels with it: a refusal of a person's
        // own key is theirs to fix, not an operator error.
        expect(result.apiKeys.keySources).toEqual({ claude: "user" });
    });

    it("never resolves an organization's key implicitly", async () => {
        const { db } = fakeDb({
            org_members: [{ org_id: "o1", user_id: "u1" }],
            organizations: [{ id: "o1", allow_personal_ai_keys: false }],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm")],
        });
        const result = await pinChatRoute(db, {
            userId: "u1",
            orgId: "o1",
            model: "claude-sonnet-5-5",
        });
        expect(result).toMatchObject({
            ok: false,
            status: 422,
            code: "chat_route_credential_required",
        });
    });

    it("uses an organization's key when it is chosen explicitly", async () => {
        const { db } = fakeDb({
            org_members: [{ org_id: "o1", user_id: "u1" }],
            organizations: [{ id: "o1", allow_personal_ai_keys: true }],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm", 2)],
        });
        const result = await pinChatRoute(db, {
            userId: "u1",
            orgId: "o1",
            model: "claude-sonnet-5-5",
            requestedCredentialRef: "org:o1:claude:v2",
        });
        expect(result).toMatchObject({
            ok: true,
            route: { credentialRef: "org:o1:claude:v2" },
        });
        if (result.ok) {
            expect(result.apiKeys.claude).toBe("sk-firm");
            // The firm's key is labelled as the firm's, so its refusal is an error to act on.
            expect(result.apiKeys.keySources).toEqual({ claude: "org" });
        }
    });

    it("falls back to the deployment key only when there is no personal key", async () => {
        vi.stubEnv("GEMINI_API_KEY", "env-gemini");
        const { db } = fakeDb({});
        const result = await pinChatRoute(db, {
            userId: "u1",
            orgId: null,
            model: "gemini-3.8-flash",
        });
        expect(result).toMatchObject({
            ok: true,
            route: { provider: "gemini", credentialRef: "env:gemini" },
        });
        if (result.ok) expect(result.apiKeys.keySources).toEqual({ gemini: "env" });
    });

    it("pins an operator endpoint without any saved key", async () => {
        const { db } = fakeDb({});
        const result = await pinChatRoute(db, {
            userId: "u1",
            orgId: null,
            model: "ollama/qwen3.6",
        });
        expect(result).toMatchObject({
            ok: true,
            route: { provider: "ollama", credentialRef: "operator:ollama" },
        });
    });
});

describe("loadPinnedChatRoute", () => {
    const route = {
        provider: "claude" as const,
        model: "claude-sonnet-5-5",
        credentialRef: "user:u1:claude:v1",
    };

    it("refuses a different model on a pinned conversation", async () => {
        const { db } = fakeDb({
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own")],
        });
        await expect(
            loadPinnedChatRoute(db, {
                userId: "u1",
                orgId: null,
                route,
                requestedModel: "gpt-6.1-sol",
            }),
        ).resolves.toMatchObject({ ok: false, status: 409, code: "chat_route_pinned" });
    });

    it("fails closed when the pinned key was rotated, with no fallback", async () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "env-claude");
        const { db } = fakeDb({
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-new", 2)],
        });
        await expect(
            loadPinnedChatRoute(db, { userId: "u1", orgId: null, route }),
        ).resolves.toMatchObject({
            ok: false,
            status: 409,
            code: "chat_route_credential_unavailable",
        });
    });

    it("fails closed when the pinned key was disabled or deleted", async () => {
        const disabled = fakeDb({
            user_api_keys: [
                await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own", 1, { enabled: false }),
            ],
        });
        await expect(
            loadPinnedChatRoute(disabled.db, { userId: "u1", orgId: null, route }),
        ).resolves.toMatchObject({ code: "chat_route_credential_unavailable" });
        const deleted = fakeDb({});
        await expect(
            loadPinnedChatRoute(deleted.db, { userId: "u1", orgId: null, route }),
        ).resolves.toMatchObject({ code: "chat_route_credential_unavailable" });
    });

    it("never runs a colleague's personal key", async () => {
        const { db } = fakeDb({
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own")],
        });
        await expect(
            loadPinnedChatRoute(db, { userId: "u2", orgId: null, route }),
        ).resolves.toMatchObject({ code: "chat_route_credential_unavailable" });
    });

    it("drops an organization key once the actor leaves the organization", async () => {
        const orgRoute = { ...route, credentialRef: "org:o1:claude:v1" };
        const { db } = fakeDb({
            org_members: [],
            organizations: [{ id: "o1", allow_personal_ai_keys: true }],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm")],
        });
        await expect(
            loadPinnedChatRoute(db, { userId: "u1", orgId: "o1", route: orgRoute }),
        ).resolves.toMatchObject({ code: "chat_route_credential_unavailable" });
    });

    it("refuses a stored router model once the firm's list no longer has it", async () => {
        const model = "openrouter/openai/gpt-4.1";
        const orgRoute = { provider: "openrouter" as const, model, credentialRef: "org:o1:openrouter:v1" };
        const world = async (listed: string[]) =>
            fakeDb({
                org_members: [{ org_id: "o1", user_id: "u1" }],
                organizations: [{ id: "o1", allow_personal_ai_keys: true }],
                org_api_keys: [
                    await keyRow({ kind: "org", id: "o1" }, "openrouter", "sk-or-firm"),
                ],
                org_router_models: listed.map((id) => ({ org_id: "o1", router: "openrouter", model_id: id })),
            }).db;
        await expect(
            loadPinnedChatRoute(await world(["openai/gpt-4.1"]), { userId: "u1", orgId: "o1", route: orgRoute }),
        ).resolves.toMatchObject({ ok: true });
        await expect(
            loadPinnedChatRoute(await world(["openai/gpt-5"]), { userId: "u1", orgId: "o1", route: orgRoute }),
        ).resolves.toMatchObject({ ok: false, status: 409, code: "chat_route_credential_unavailable" });
    });

    it("loads the same version and hands over only that key", async () => {
        const { db } = fakeDb({
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own")],
        });
        const result = await loadPinnedChatRoute(db, { userId: "u1", orgId: null, route });
        expect(result).toMatchObject({ ok: true, route });
        if (result.ok) {
            expect(result.apiKeys.claude).toBe("sk-own");
            expect(result.apiKeys.gemini).toBeUndefined();
            expect(result.apiKeys.keySources).toEqual({ claude: "user" });
        }
    });
});

describe("governChatRoute", () => {
    it("pins a chat stored before routes on its next turn", async () => {
        vi.stubEnv("GEMINI_API_KEY", "env-gemini");
        const { db } = fakeDb({});
        const result = await governChatRoute(db, {
            userId: "u1",
            orgId: null,
            chat: { model: "gemini-3.8-flash", model_provider: null, credential_ref: null },
            selectedModel: "gemini-3.8-flash",
        });
        expect(result).toMatchObject({ ok: true, pinNow: true, route: { credentialRef: "env:gemini" } });
    });

    it("refuses a different credential on a pinned chat", async () => {
        const { db } = fakeDb({});
        await expect(
            governChatRoute(db, {
                userId: "u1",
                orgId: null,
                chat: {
                    model: "gemini-3.8-flash",
                    model_provider: "gemini",
                    credential_ref: "env:gemini",
                },
                selectedModel: "gemini-3.8-flash",
                requestedCredentialRef: "user:u1:gemini:v1",
            }),
        ).resolves.toMatchObject({ ok: false, code: "chat_route_pinned" });
    });
});

describe("subagentRouteGovernor", () => {
    const conversation = {
        provider: "gemini" as const,
        model: "gemini-3.8-flash",
        credentialRef: "user:u1:gemini:v1",
    };
    const scope = { userId: "u1", orgId: null, chatId: "c1", surface: "assistant", conversation };

    it("runs a route on its own key and records its egress before it runs", async () => {
        const { db, tables } = fakeDb({
            user_api_keys: [
                await keyRow({ kind: "user", id: "u1" }, "gemini", "sk-gem"),
                await keyRow({ kind: "user", id: "u1" }, "claude", "sk-claude", 2),
            ],
        });
        const govern = subagentRouteGovernor(db, scope);

        const result = await govern({ name: "deep", description: "Deep.", model: "claude-opus-5-5" });

        expect(result).toMatchObject({ ok: true, model: "claude-opus-5-5", provider: "claude" });
        if (!result.ok) return;
        expect(result.apiKeys.claude).toBe("sk-claude");
        expect(result.credentialRef).toBe("user:u1:claude:v2");
        expect(result.apiKeys.disabledProviders).toContain("gemini");
        expect(tables.audit_events).toEqual([
            expect.objectContaining({
                action: "llm.egress",
                chat_id: "c1",
                model: "claude-opus-5-5",
                detail: expect.objectContaining({
                    provider: "claude",
                    credential_ref: "user:u1:claude:v2",
                    subagent_route: "deep",
                }),
            }),
        ]);
    });

    it("fails closed, with no egress, when the route's model has no key", async () => {
        const { db, tables } = fakeDb({
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "gemini", "sk-gem")],
        });

        const result = await subagentRouteGovernor(db, scope)({
            name: "deep",
            description: "Deep.",
            model: "claude-opus-5-5",
        });

        expect(result).toEqual({ ok: false, detail: expect.stringContaining("key") });
        expect(tables.audit_events).toBeUndefined();
    });
});

describe("route provenance", () => {
    it("names the host each route sends to", () => {
        expect(
            chatRouteHost(
                { provider: "custom", model: "custom/m", credentialRef: "user:u1:custom:v1" },
                { providerSettings: { custom: { baseUrl: "https://llm.example.com/v1" } } },
            ),
        ).toBe("llm.example.com");
        expect(
            chatRouteHost(
                { provider: "claude", model: "claude-sonnet-5-5", credentialRef: "env:claude" },
                {},
            ),
        ).toBe("api.anthropic.com");
    });

    it("keeps a title model only on the route's provider", () => {
        const route = { provider: "claude" as const, model: "claude-sonnet-5-5", credentialRef: "env:claude" };
        expect(titleModelForRoute(route, "claude-haiku-4-5")).toBe("claude-haiku-4-5");
        expect(titleModelForRoute(route, "gpt-6-luna")).toBeNull();
    });
});

describe("listChatCredentialOptions", () => {
    it("offers the person's key, the firm's key and the deployment's, defaulting like pinChatRoute", async () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "sk-deploy");
        const { db } = fakeDb({
            org_members: [{ org_id: "o1", user_id: "u1" }],
            organizations: [{ id: "o1", allow_personal_ai_keys: true }],
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own", 2)],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm", 5)],
        });
        const listed = await listChatCredentialOptions(db, {
            userId: "u1",
            orgId: "o1",
            model: "claude-sonnet-5-5",
        });
        expect(listed).toEqual({
            provider: "claude",
            options: [
                { credential_ref: "user:u1:claude:v2", source: "personal" },
                { credential_ref: "org:o1:claude:v5", source: "organization" },
                { credential_ref: "env:claude", source: "deployment" },
            ],
            default: "user:u1:claude:v2",
        });
        // Never a secret.
        expect(JSON.stringify(listed)).not.toMatch(/sk-/);
    });

    it("offers no personal key where the firm refuses them, and preselects the firm's key over the deployment's", async () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "sk-deploy");
        const { db } = fakeDb({
            org_members: [{ org_id: "o1", user_id: "u1" }],
            organizations: [{ id: "o1", allow_personal_ai_keys: false }],
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own")],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm")],
        });
        const listed = await listChatCredentialOptions(db, {
            userId: "u1",
            orgId: "o1",
            model: "claude-sonnet-5-5",
        });
        expect(listed?.options).toEqual([
            { credential_ref: "org:o1:claude:v1", source: "organization" },
            { credential_ref: "env:claude", source: "deployment" },
        ]);
        // Working in the firm, its key is what the selector preselects; the
        // client sends it as an explicit credential_ref.
        expect(listed?.default).toBe("org:o1:claude:v1");
    });

    it("has no default when the firm has no key, nor the person, nor the deployment", async () => {
        vi.stubEnv("ANTHROPIC_API_KEY", "");
        const { db } = fakeDb({
            org_members: [{ org_id: "o1", user_id: "u1" }],
            organizations: [{ id: "o1", allow_personal_ai_keys: false }],
        });
        const listed = await listChatCredentialOptions(db, {
            userId: "u1",
            orgId: "o1",
            model: "claude-sonnet-5-5",
        });
        expect(listed?.options).toEqual([]);
        expect(listed?.default).toBeNull();
    });

    it("offers a firm's key only to its members", async () => {
        const { db } = fakeDb({
            organizations: [{ id: "o1", allow_personal_ai_keys: true }],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm")],
        });
        const listed = await listChatCredentialOptions(db, {
            userId: "outsider",
            orgId: "o1",
            model: "claude-sonnet-5-5",
        });
        expect(listed?.options).toEqual([]);
    });

    it("refuses a model the catalog does not know", async () => {
        const { db } = fakeDb({});
        expect(
            await listChatCredentialOptions(db, { userId: "u1", orgId: null, model: "no-such-model" }),
        ).toBeNull();
    });
});

describe("subagentRoutePlan", () => {
    const conversation = {
        provider: "gemini" as const,
        model: "gemini-3.8-flash",
        credentialRef: "user:u1:gemini:v1",
    };
    const scope = { userId: "u1", orgId: null, chatId: "c1", surface: "assistant", conversation };
    const { db } = fakeDb({});

    it("has no plan for no routes, and a plan that refuses everything for routes it could not read", async () => {
        expect(subagentRoutePlan(db, { routes: [], default: null }, scope)).toBeNull();
        expect(subagentRoutePlan(db, undefined, scope)).toBeNull();
        const unreadable = subagentRoutePlan(db, null, scope);
        expect(unreadable).toMatchObject({ unreadable: true, routes: { routes: [] } });
        await expect(
            unreadable?.govern({ name: "deep", description: "Deep.", model: "claude-opus-5-5" }),
        ).resolves.toMatchObject({ ok: false, detail: expect.stringContaining("could not be read") });
    });
});

// A member's monthly limit on jobs that run with the firm's key: one
// reservation per job start, only where the conversation's key is the firm's.
describe("governChatRoute and the member's monthly limit on the firm's key", () => {
    const firmChat = { model: "claude-sonnet-5-5", model_provider: "claude", credential_ref: "org:o1:claude:v2" };
    const job = { kind: "chat", jobRef: "11111111-1111-4111-8111-111111111111" } as const;

    async function firmDb(answer: string) {
        const fake = fakeDb({
            org_members: [{ org_id: "o1", user_id: "u1" }],
            organizations: [{ id: "o1", allow_personal_ai_keys: true }],
            org_api_keys: [await keyRow({ kind: "org", id: "o1" }, "claude", "sk-firm", 2)],
            user_api_keys: [await keyRow({ kind: "user", id: "u1" }, "claude", "sk-own", 1)],
        });
        const rpc = vi.fn(async () => ({ data: answer, error: null }));
        return { db: { ...fake.db, rpc } as unknown as Db, rpc, tables: fake.tables };
    }

    it("refuses a new job on the firm's key at the limit, with the code, and moves nothing to another key", async () => {
        const { db, rpc } = await firmDb("limit");
        const result = await governChatRoute(db, {
            userId: "u1",
            orgId: "o1",
            chat: firmChat,
            selectedModel: "claude-sonnet-5-5",
            job,
        });
        expect(result).toMatchObject({ ok: false, status: 409, code: "firm_key_monthly_limit" });
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith(
            "reserve_firm_key_job",
            expect.objectContaining({ p_org_id: "o1", p_user_id: "u1", p_kind: "chat", p_job_ref: job.jobRef }),
        );
    });

    it("reserves once for a job on the firm's key with room, new chat or pinned", async () => {
        const pinned = await firmDb("ok");
        await expect(
            governChatRoute(pinned.db, { userId: "u1", orgId: "o1", chat: firmChat, selectedModel: "claude-sonnet-5-5", job }),
        ).resolves.toMatchObject({ ok: true, route: { credentialRef: "org:o1:claude:v2" } });
        expect(pinned.rpc).toHaveBeenCalledTimes(1);

        const fresh = await firmDb("ok");
        await expect(
            governChatRoute(fresh.db, {
                userId: "u1",
                orgId: "o1",
                chat: null,
                selectedModel: "claude-sonnet-5-5",
                requestedCredentialRef: "org:o1:claude:v2",
                job,
            }),
        ).resolves.toMatchObject({ ok: true, pinNow: true });
        expect(fresh.rpc).toHaveBeenCalledTimes(1);
    });

    it("neither reserves nor refuses a job on the person's own key or the deployment's", async () => {
        const own = await firmDb("limit");
        await expect(
            governChatRoute(own.db, {
                userId: "u1",
                orgId: "o1",
                chat: { ...firmChat, credential_ref: "user:u1:claude:v1" },
                selectedModel: "claude-sonnet-5-5",
                job,
            }),
        ).resolves.toMatchObject({ ok: true });
        expect(own.rpc).not.toHaveBeenCalled();

        vi.stubEnv("GEMINI_API_KEY", "env-gemini");
        const env = await firmDb("limit");
        await expect(
            governChatRoute(env.db, {
                userId: "u1",
                orgId: "o1",
                chat: { model: "gemini-3.8-flash", model_provider: "gemini", credential_ref: "env:gemini" },
                selectedModel: "gemini-3.8-flash",
                job,
            }),
        ).resolves.toMatchObject({ ok: true });
        expect(env.rpc).not.toHaveBeenCalled();
    });

    it("does not count a call that names no job (work the system starts)", async () => {
        const { db, rpc } = await firmDb("limit");
        await expect(
            governChatRoute(db, { userId: "u1", orgId: "o1", chat: firmChat, selectedModel: "claude-sonnet-5-5" }),
        ).resolves.toMatchObject({ ok: true });
        expect(rpc).not.toHaveBeenCalled();
    });

    it("fails closed when the reservation cannot be made", async () => {
        const { db, rpc } = await firmDb("ok");
        rpc.mockResolvedValueOnce({ data: null, error: { message: "down" } } as never);
        await expect(
            governChatRoute(db, { userId: "u1", orgId: "o1", chat: firmChat, selectedModel: "claude-sonnet-5-5", job }),
        ).rejects.toBeDefined();
    });
});
