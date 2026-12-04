import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    role: null as string | null,
    recordAudit: vi.fn(async () => undefined),
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/access")>()),
    getOrgRole: vi.fn(async () => mocks.role),
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: mocks.recordAudit }));
vi.mock("../../../lib/providerCredentials/index", () => ({
    // The firm holds a Claude key; nothing else is offered.
    getFirmApiKeys: vi.fn(async () => ({ claude: "firm-claude" })),
}));
vi.mock("../../../lib/routerModels", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/routerModels")>()),
    getAllOrgRouterModels: vi.fn(async () => ({})),
}));

vi.mock("../../user/user.service", () => ({
    getUserModelSettings: vi.fn(async () => ({ tabular_model: "claude-haiku-4-5" })),
}));

import { getOrgModelDefaults, getOrgOfferedModels, setOrgModelDefaults } from "../orgs.modelDefaults";

type Row = Record<string, unknown>;

/** The firm's row, and which search keys the firm has saved. */
function fakeDb(org: Row | null, searchKeys: string[] = []) {
    const updates: Row[] = [];
    const db = {
        from: (table: string) => {
            let patch: Row | null = null;
            const q: Record<string, unknown> = {
                select: () => q,
                eq: () => q,
                in: () => q,
                update: (value: Row) => {
                    patch = value;
                    return q;
                },
                maybeSingle: async () => ({ data: org ? { ...org } : null, error: null }),
                then: (resolve: (v: unknown) => unknown) => {
                    if (table === "org_api_keys")
                        return Promise.resolve({
                            data: searchKeys.map((provider) => ({ provider, enabled: true })),
                            error: null,
                        }).then(resolve);
                    if (patch && org) {
                        updates.push(patch);
                        Object.assign(org, patch);
                    }
                    return Promise.resolve({ data: org ? [{ id: "org-1" }] : [], error: null }).then(resolve);
                },
            };
            return q;
        },
    };
    return { db: db as never, updates };
}

const actor = { actorId: "u1", actorEmail: "a@firm.test", orgId: "org-1" };

beforeEach(() => {
    mocks.role = "admin";
    mocks.recordAudit.mockClear();
});

describe("the firm's models and web search settings", () => {
    it("are changed by an owner or an administrator, and by nobody else", async () => {
        const { db, updates } = fakeDb({ model_search_defaults: {} });
        const body = { title_model: "claude-haiku-4-5" };
        mocks.role = "member";
        expect(await setOrgModelDefaults(db, { ...actor, body })).toMatchObject({ ok: false, kind: "forbidden" });
        mocks.role = null;
        expect(await setOrgModelDefaults(db, { ...actor, body })).toMatchObject({ ok: false, kind: "not_found" });
        expect(updates).toEqual([]);
        mocks.role = "owner";
        expect(await setOrgModelDefaults(db, { ...actor, body })).toMatchObject({ ok: true });
        expect(updates).toHaveLength(1);
    });

    it("name only models the firm offers, and only search services it has a saved key for", async () => {
        const { db, updates } = fakeDb({ model_search_defaults: {} }, ["brave"]);
        // The firm has no OpenAI key: its model is not on offer.
        expect(await setOrgModelDefaults(db, { ...actor, body: { tabular_model: "gpt-6.1-sol" } })).toMatchObject({
            ok: false,
            kind: "validation",
        });
        expect(await setOrgModelDefaults(db, { ...actor, body: { tabular_model: "not-a-model" } })).toMatchObject({
            ok: false,
            kind: "validation",
        });
        // Tavily has no saved firm key; Brave has.
        expect(
            await setOrgModelDefaults(db, { ...actor, body: { web_search: { backend: "tavily" } } }),
        ).toMatchObject({ ok: false, kind: "validation" });
        expect(await setOrgModelDefaults(db, { ...actor, body: { web_search: { backend: "bing" } } })).toMatchObject({
            ok: false,
            kind: "validation",
        });
        expect(await setOrgModelDefaults(db, { ...actor, body: { surprise: 1 } })).toMatchObject({
            ok: false,
            kind: "validation",
        });
        expect(updates).toEqual([]);
        expect(
            await setOrgModelDefaults(db, { ...actor, body: { web_search: { backend: "brave" } } }),
        ).toMatchObject({ ok: true });
    });

    it("keep what was not sent, clear what is sent as null, and write one event with the old and the new", async () => {
        const { db, updates } = fakeDb({
            model_search_defaults: { title_model: "claude-haiku-4-5", web_search: { enabled: false } },
        });
        const result = await setOrgModelDefaults(db, {
            ...actor,
            body: { tabular_model: "claude-sonnet-5-5", title_model: null, web_search: { enabled: true } },
        });
        expect(result).toMatchObject({
            ok: true,
            settings: {
                models: { title_model: null, tabular_model: "claude-sonnet-5-5", memory_curator_model: null },
                web_search: { enabled: true, backend: null },
                can_manage: true,
            },
        });
        expect(updates[0].model_search_defaults).toEqual({ tabular_model: "claude-sonnet-5-5" });
        expect(mocks.recordAudit).toHaveBeenCalledTimes(1);
        expect(mocks.recordAudit).toHaveBeenCalledWith(
            db,
            expect.objectContaining({
                action: "org.model_search_defaults.changed",
                orgId: "org-1",
                detail: expect.objectContaining({
                    old: { title_model: "claude-haiku-4-5", web_search: { enabled: false } },
                    new: { tabular_model: "claude-sonnet-5-5" },
                }),
            }),
        );
    });

    it("can be read by any member, who is told whether they may change them", async () => {
        const { db } = fakeDb({ model_search_defaults: { tabular_model: "claude-sonnet-5-5" } });
        mocks.role = "member";
        expect(await getOrgModelDefaults(db, actor)).toMatchObject({
            ok: true,
            settings: {
                models: { tabular_model: "claude-sonnet-5-5" },
                can_manage: false,
                // What applies to this person in the workspace, not the firm's raw value.
                effective_tabular_model: "claude-haiku-4-5",
            },
        });
        mocks.role = null;
        expect(await getOrgModelDefaults(db, actor)).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("are checked against the very list the picker is given: what it lists is accepted, what it leaves out is refused", async () => {
        const { db } = fakeDb({ model_search_defaults: {} });
        const listed = await getOrgOfferedModels(db, actor);
        expect(listed).toMatchObject({ ok: true });
        const models = (listed as { models: string[] }).models;
        expect(models).toContain("claude-sonnet-5-5");
        expect(models).not.toContain("gpt-6.1-sol");
        for (const model of models.slice(0, 3))
            expect(await setOrgModelDefaults(db, { ...actor, body: { title_model: model } })).toMatchObject({ ok: true });
        expect(await setOrgModelDefaults(db, { ...actor, body: { title_model: "gpt-6.1-sol" } })).toMatchObject({
            ok: false,
            kind: "validation",
        });
    });

    it("no longer take a subagent model: the chat runs subagents on the user's routes", async () => {
        const { db, updates } = fakeDb({ model_search_defaults: {} });
        expect(
            await setOrgModelDefaults(db, { ...actor, body: { subagent_model: "claude-sonnet-5-5" } }),
        ).toMatchObject({ ok: false, kind: "validation" });
        expect(updates).toEqual([]);
    });

    it("are listed for owners and administrators only", async () => {
        const { db } = fakeDb({ model_search_defaults: {} });
        mocks.role = "member";
        expect(await getOrgOfferedModels(db, actor)).toMatchObject({ ok: false, kind: "forbidden" });
        mocks.role = null;
        expect(await getOrgOfferedModels(db, actor)).toMatchObject({ ok: false, kind: "not_found" });
    });
});
