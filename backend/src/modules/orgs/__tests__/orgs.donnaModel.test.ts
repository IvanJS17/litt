// «Modelo de Donna»: the one model Donna uses for channel work (no person
// behind it), set by an owner or administrator and charged to the firm's own
// key. Stored with the firm's other model settings; audited.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    role: null as string | null,
    firmKeys: {} as Record<string, unknown>,
    recordAudit: vi.fn(async () => undefined),
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/access")>()),
    getOrgRole: vi.fn(async () => mocks.role),
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: mocks.recordAudit }));
vi.mock("../../../lib/providerCredentials/index", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/providerCredentials/index")>()),
    getFirmApiKeys: vi.fn(async () => mocks.firmKeys),
}));
vi.mock("../../../lib/routerModels", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/routerModels")>()),
    getAllOrgRouterModels: vi.fn(async () => ({})),
}));
vi.mock("../../user/user.service", () => ({
    getUserModelSettings: vi.fn(async () => ({ tabular_model: null })),
}));

import { getOrgModelDefaults, getOrgOfferedModels, setOrgModelDefaults } from "../orgs.modelDefaults";

type Row = Record<string, unknown>;

function fakeDb(org: Row) {
    const updates: Row[] = [];
    const db = {
        from: () => {
            let patch: Row | null = null;
            const q: Record<string, unknown> = {
                select: () => q,
                eq: () => q,
                in: () => q,
                update: (value: Row) => {
                    patch = value;
                    return q;
                },
                maybeSingle: async () => ({ data: { ...org }, error: null }),
                then: (resolve: (v: unknown) => unknown) => {
                    if (patch) {
                        updates.push(patch);
                        Object.assign(org, patch);
                    }
                    return Promise.resolve({ data: [{ id: "org-1" }], error: null }).then(resolve);
                },
            };
            return q;
        },
    };
    return { db: db as never, updates };
}

const actor = { actorId: "u1", actorEmail: "a@firm.test", orgId: "org-1" };
const FIRM_CLAUDE = { claude: "firm-claude", keySources: { claude: "org" } };
const DEPLOYMENT_CLAUDE = { claude: "deployment-claude", keySources: { claude: "env" } };

beforeEach(() => {
    mocks.role = "admin";
    mocks.firmKeys = FIRM_CLAUDE;
    mocks.recordAudit.mockClear();
});

describe("Modelo de Donna", () => {
    it("is set by an owner or an administrator and by nobody else", async () => {
        const { db, updates } = fakeDb({ model_search_defaults: {} });
        const body = { donna_model: "claude-sonnet-5-5" };
        mocks.role = "member";
        expect(await setOrgModelDefaults(db, { ...actor, body })).toMatchObject({ ok: false, kind: "forbidden" });
        mocks.role = null;
        expect(await setOrgModelDefaults(db, { ...actor, body })).toMatchObject({ ok: false, kind: "not_found" });
        expect(updates).toEqual([]);
        mocks.role = "owner";
        expect(await setOrgModelDefaults(db, { ...actor, body })).toMatchObject({
            ok: true,
            settings: { donna_model: "claude-sonnet-5-5", donna_status: "ready" },
        });
        expect(updates[0].model_search_defaults).toEqual({ donna_model: "claude-sonnet-5-5" });
    });

    it("must run on a key the firm itself saved: the deployment's key is not the firm's", async () => {
        mocks.firmKeys = DEPLOYMENT_CLAUDE;
        const { db, updates } = fakeDb({ model_search_defaults: {} });
        expect(
            await setOrgModelDefaults(db, { ...actor, body: { donna_model: "claude-sonnet-5-5" } }),
        ).toMatchObject({ ok: false, kind: "validation" });
        // An internal-task default may still use what the firm offers.
        expect(
            await setOrgModelDefaults(db, { ...actor, body: { title_model: "claude-sonnet-5-5" } }),
        ).toMatchObject({ ok: true });
        expect(updates).toHaveLength(1);
        const listed = (await getOrgOfferedModels(db, actor)) as { models: string[]; donna_models: string[] };
        expect(listed.models).toContain("claude-sonnet-5-5");
        expect(listed.donna_models).toEqual([]);
    });

    it("refuses a model that is not on offer, and is cleared with null", async () => {
        const { db } = fakeDb({ model_search_defaults: { donna_model: "claude-sonnet-5-5" } });
        expect(await setOrgModelDefaults(db, { ...actor, body: { donna_model: "gpt-6.1-sol" } })).toMatchObject({
            ok: false,
            kind: "validation",
        });
        expect(await setOrgModelDefaults(db, { ...actor, body: { donna_model: null } })).toMatchObject({
            ok: true,
            settings: { donna_model: null, donna_status: "no_model" },
        });
    });

    it("writes one audit event with the old and the new model", async () => {
        const { db } = fakeDb({ model_search_defaults: { donna_model: "claude-haiku-4-5" } });
        await setOrgModelDefaults(db, { ...actor, body: { donna_model: "claude-sonnet-5-5" } });
        expect(mocks.recordAudit).toHaveBeenCalledTimes(1);
        expect(mocks.recordAudit).toHaveBeenCalledWith(
            db,
            expect.objectContaining({
                action: "org.model_search_defaults.changed",
                orgId: "org-1",
                detail: expect.objectContaining({
                    old: { donna_model: "claude-haiku-4-5" },
                    new: { donna_model: "claude-sonnet-5-5" },
                }),
            }),
        );
    });

    it("tells any member whether Donna's channel work can run, and with which model", async () => {
        mocks.role = "member";
        const none = fakeDb({ model_search_defaults: {} });
        expect(await getOrgModelDefaults(none.db, actor)).toMatchObject({
            ok: true,
            settings: { donna_model: null, donna_status: "no_model", can_manage: false },
        });
        // A model is saved but the firm's key is gone: it fails closed.
        mocks.firmKeys = DEPLOYMENT_CLAUDE;
        const saved = fakeDb({ model_search_defaults: { donna_model: "claude-sonnet-5-5" } });
        expect(await getOrgModelDefaults(saved.db, actor)).toMatchObject({
            ok: true,
            settings: { donna_model: "claude-sonnet-5-5", donna_status: "no_key" },
        });
    });

    it("does not change what a member's own choice for the internal tasks is checked against", async () => {
        const { db } = fakeDb({ model_search_defaults: { donna_model: "claude-sonnet-5-5" } });
        const result = await getOrgModelDefaults(db, actor);
        expect(result).toMatchObject({
            ok: true,
            settings: { models: { title_model: null, tabular_model: null, memory_curator_model: null } },
        });
    });
});
