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

import { getFirmKeyUsage, setMemberFirmKeyLimit } from "../orgs.firmKeyLimit";

type Row = Record<string, unknown>;
const ORG = "00000000-0000-4000-8000-000000000001";
const ACTOR = "00000000-0000-4000-8000-0000000000a1";
const MEMBER = "00000000-0000-4000-8000-0000000000b2";
const OWNER = "00000000-0000-4000-8000-0000000000d4";
const STRANGER = "00000000-0000-4000-8000-0000000000c3";

/** org_members rows: reads filter by `.eq`, updates change the matching row; the count function is an rpc. */
function fakeDb(members: Row[], counts: Row[] = []) {
    const rpc = vi.fn(async () => ({ data: counts, error: null }));
    const db = {
        rpc,
        from: (table: string) => {
            expect(table).toBe("org_members");
            const filters: Record<string, unknown> = {};
            let patch: Row | null = null;
            const rows = () => members.filter((row) => Object.entries(filters).every(([k, v]) => row[k] === v));
            const q: Record<string, unknown> = {
                select: () => q,
                eq: (column: string, value: unknown) => ((filters[column] = value), q),
                update: (value: Row) => ((patch = value), q),
                maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
                then: (resolve: (v: unknown) => unknown) => {
                    if (patch) for (const row of rows()) Object.assign(row, patch);
                    return Promise.resolve({ data: rows(), error: null }).then(resolve);
                },
            };
            return q;
        },
    };
    return { db: db as never, rpc };
}
const roster = (): Row[] => [
    { org_id: ORG, user_id: ACTOR, role: "admin", firm_key_monthly_limit: null },
    { org_id: ORG, user_id: MEMBER, role: "member", firm_key_monthly_limit: 20 },
];
const set = (db: never, limit: unknown, targetUserId = MEMBER) =>
    setMemberFirmKeyLimit(db, { actorId: ACTOR, actorEmail: "a@example.test", orgId: ORG, targetUserId, limit });

beforeEach(() => {
    mocks.role = "admin";
    mocks.recordAudit.mockClear();
});

describe("setMemberFirmKeyLimit", () => {
    it.each(["owner", "admin"])("lets a firm %s set a member's limit and records old and new", async (role) => {
        mocks.role = role;
        const members = roster();
        const { db } = fakeDb(members);
        await expect(set(db, 50)).resolves.toEqual({ ok: true, member: { user_id: MEMBER, monthly_limit: 50 } });
        expect(members[1]!.firm_key_monthly_limit).toBe(50);
        expect(mocks.recordAudit).toHaveBeenCalledTimes(1);
        expect(mocks.recordAudit).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                userId: ACTOR,
                action: "org.firm_key_limit.changed",
                detail: { org_id: ORG, target_user_id: MEMBER, old_limit: 20, new_limit: 50 },
            }),
        );
    });

    it("clears the limit with null, and accepts 0 and the largest value", async () => {
        const members = roster();
        const { db } = fakeDb(members);
        await expect(set(db, null)).resolves.toMatchObject({ ok: true, member: { monthly_limit: null } });
        await expect(set(db, 0)).resolves.toMatchObject({ ok: true, member: { monthly_limit: 0 } });
        await expect(set(db, 1_000_000)).resolves.toMatchObject({ ok: true, member: { monthly_limit: 1_000_000 } });
        expect(members[1]!.firm_key_monthly_limit).toBe(1_000_000);
    });

    it.each([-1, 1.5, "3", 1_000_001, Number.NaN, Number.POSITIVE_INFINITY, undefined, true])(
        "refuses %s and changes nothing",
        async (bad) => {
            const members = roster();
            const { db } = fakeDb(members);
            await expect(set(db, bad)).resolves.toMatchObject({ ok: false, kind: "validation" });
            expect(members[1]!.firm_key_monthly_limit).toBe(20);
            expect(mocks.recordAudit).not.toHaveBeenCalled();
        },
    );

    it("refuses a member, and answers as an unknown firm to someone outside it", async () => {
        const members = roster();
        const { db } = fakeDb(members);
        mocks.role = "member";
        await expect(set(db, 5)).resolves.toMatchObject({ ok: false, kind: "forbidden" });
        mocks.role = null;
        await expect(set(db, 5)).resolves.toMatchObject({ ok: false, kind: "not_found" });
        expect(members[1]!.firm_key_monthly_limit).toBe(20);
        expect(mocks.recordAudit).not.toHaveBeenCalled();
    });

    it("lets only the owner set the owner's limit; an administrator gets the owner-only refusal", async () => {
        const members = [...roster(), { org_id: ORG, user_id: OWNER, role: "owner", firm_key_monthly_limit: 8 }];
        const { db } = fakeDb(members);
        mocks.role = "admin";
        await expect(set(db, 1, OWNER)).resolves.toEqual({ ok: false, kind: "owner_required" });
        expect(members[2]!.firm_key_monthly_limit).toBe(8);
        expect(mocks.recordAudit).not.toHaveBeenCalled();
        mocks.role = "owner";
        await expect(set(db, 1, OWNER)).resolves.toMatchObject({ ok: true, member: { user_id: OWNER, monthly_limit: 1 } });
        expect(members[2]!.firm_key_monthly_limit).toBe(1);
        // An administrator still sets the limit of members and of other administrators.
        mocks.role = "admin";
        await expect(set(db, 2, ACTOR)).resolves.toMatchObject({ ok: true });
    });

    it("refuses a target who is not a current member of the firm, or not an id", async () => {
        const { db } = fakeDb(roster());
        await expect(set(db, 5, STRANGER)).resolves.toMatchObject({ ok: false, kind: "validation" });
        await expect(set(db, 5, "not-an-id")).resolves.toMatchObject({ ok: false, kind: "validation" });
        // The database's answer to text that is not an id is the same refusal, not a failure.
        const malformed = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: "22P02", message: "invalid input syntax for type uuid" } }) }) }) }) }) } as never;
        await expect(set(malformed, 5, "not-an-id")).resolves.toMatchObject({ ok: false, kind: "validation" });
        expect(mocks.recordAudit).not.toHaveBeenCalled();
    });
});

describe("getFirmKeyUsage", () => {
    it("gives each member's month count and limit, zero for a member with no job", async () => {
        const { db, rpc } = fakeDb(roster(), [{ user_id: MEMBER, jobs: 7 }]);
        await expect(getFirmKeyUsage(db, { actorId: ACTOR, orgId: ORG, now: new Date("2026-12-15T12:00:00Z") })).resolves.toEqual({
            ok: true,
            usage: {
                month: "2026-12",
                members: [
                    { user_id: ACTOR, monthly_limit: null, jobs: 0 },
                    { user_id: MEMBER, monthly_limit: 20, jobs: 7 },
                ],
            },
        });
        expect(rpc).toHaveBeenCalledWith("firm_key_job_counts", {
            p_org_id: ORG,
            p_month_start: "2026-12-01T06:00:00.000Z",
            p_month_end: "2027-01-01T06:00:00.000Z",
        });
    });

    it("is for owners and administrators only", async () => {
        const { db, rpc } = fakeDb(roster());
        mocks.role = "member";
        await expect(getFirmKeyUsage(db, { actorId: ACTOR, orgId: ORG })).resolves.toMatchObject({ ok: false, kind: "forbidden" });
        mocks.role = null;
        await expect(getFirmKeyUsage(db, { actorId: ACTOR, orgId: ORG })).resolves.toMatchObject({ ok: false, kind: "not_found" });
        expect(rpc).not.toHaveBeenCalled();
    });
});
