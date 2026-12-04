import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    role: null as string | null,
    recordAudit: vi.fn(async () => undefined),
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/access")>()),
    getOrgRole: vi.fn(async () => mocks.role),
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: mocks.recordAudit }));

import { legalSourcesEnabledFor } from "../../../lib/legalSources";
import { legalSourceSettings } from "../../user/user.legalSources";
import { setOrgLegalSources } from "../orgs.legalSources";

type Row = Record<string, unknown>;

/** The organizations row and the person's profile row; reads see them, updates change them. */
function fakeDb(rows: { organizations?: Row; user_profiles?: Row }) {
    const updates: Row[] = [];
    const db = {
        from: (table: "organizations" | "user_profiles") => {
            const row = rows[table] ?? null;
            let patch: Row | null = null;
            const q: Record<string, unknown> = {
                select: () => q,
                eq: () => q,
                update: (value: Row) => {
                    patch = value;
                    return q;
                },
                maybeSingle: async () => ({ data: row ? { ...row } : null, error: null }),
                then: (resolve: (v: unknown) => unknown) => {
                    if (patch && row) {
                        updates.push(patch);
                        Object.assign(row, patch);
                    }
                    return Promise.resolve({ data: row ? [{ id: "org-1" }] : [], error: null }).then(resolve);
                },
            };
            return q;
        },
    };
    return { db: db as never, updates };
}

beforeEach(() => {
    mocks.role = null;
    mocks.recordAudit.mockClear();
    vi.stubEnv("LITT_LEGAL_SOURCES", "contextlex-mx=https://contextlex.test/mcp");
});
afterEach(() => vi.unstubAllEnvs());

describe("the switch for legal sources", () => {
    it("is off for a workspace nobody turned it on for, and off when it cannot be read", async () => {
        const { db } = fakeDb({ organizations: { legal_sources_enabled: false }, user_profiles: { legal_sources_enabled: false } });
        expect(await legalSourcesEnabledFor(db, "u1", "org-1")).toBe(false);
        expect(await legalSourcesEnabledFor(db, "u1", null)).toBe(false);
        expect(await legalSourcesEnabledFor(fakeDb({}).db, "u1", "org-1")).toBe(false);
    });

    it("is the firm's for a firm's workspace and the person's for their own space", async () => {
        const { db } = fakeDb({ organizations: { legal_sources_enabled: true }, user_profiles: { legal_sources_enabled: false } });
        expect(await legalSourcesEnabledFor(db, "u1", "org-1")).toBe(true);
        expect(await legalSourcesEnabledFor(db, "u1", null)).toBe(false);
    });

    it("is changed by an owner or an administrator of the firm, and by nobody else", async () => {
        const { db, updates } = fakeDb({ organizations: { legal_sources_enabled: false } });
        mocks.role = "member";
        expect(await setOrgLegalSources(db, { actorId: "u1", orgId: "org-1", enabled: true })).toMatchObject({ ok: false, kind: "forbidden" });
        mocks.role = null;
        expect(await setOrgLegalSources(db, { actorId: "u1", orgId: "org-1", enabled: true })).toMatchObject({ ok: false, kind: "not_found" });
        mocks.role = "admin";
        expect(await setOrgLegalSources(db, { actorId: "u1", orgId: "org-1", enabled: "yes" })).toMatchObject({ ok: false, kind: "validation" });
        expect(updates).toEqual([]);
        expect(await setOrgLegalSources(db, { actorId: "u1", orgId: "org-1", enabled: true })).toMatchObject({ ok: true });
        expect(updates[0]).toMatchObject({ legal_sources_enabled: true });
        expect(mocks.recordAudit).toHaveBeenCalledWith(db, expect.objectContaining({ action: "org.legal_sources.enabled", orgId: "org-1" }));
    });

    it("tells Connectors what the deployment offers and who may change it", async () => {
        const { db } = fakeDb({ organizations: { legal_sources_enabled: true }, user_profiles: { legal_sources_enabled: false } });
        mocks.role = "member";
        expect(await legalSourceSettings(db, { userId: "u1", orgId: "org-1" })).toEqual({
            sources: [{ id: "contextlex-mx", name: "ContextLex MX", url: "https://contextlex.test/mcp" }],
            enabled: true,
            can_manage: false,
        });
        mocks.role = "owner";
        expect((await legalSourceSettings(db, { userId: "u1", orgId: "org-1" })).can_manage).toBe(true);
        expect(await legalSourceSettings(db, { userId: "u1", orgId: null })).toMatchObject({ enabled: false, can_manage: true });
        vi.stubEnv("LITT_LEGAL_SOURCES", "");
        expect(await legalSourceSettings(db, { userId: "u1", orgId: null })).toEqual({ sources: [], enabled: false, can_manage: false });
    });
});
