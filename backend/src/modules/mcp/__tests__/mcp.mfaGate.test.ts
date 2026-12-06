import { afterEach, describe, expect, it, vi } from "vitest";
import { assertAal2Grant, hasEnrolledSecondFactor, MCP_AAL2_ACTIONS, MFA_CONNECTION_REQUIRED } from "../mcp.mfaGate";
import type { McpPrincipal } from "../mcp.principal";

const principal = (mfaVerifiedAt?: string | null): McpPrincipal => ({
    userId: "user-ana",
    grantId: "grant-1",
    clientId: "claude",
    scopes: ["litt.read", "litt.write"],
    workspaces: [],
    defaultWorkspace: "personal",
    mode: "B",
    personalWorkspaceDisabled: false,
    termsAccepted: true,
    mfaVerifiedAt,
});
const dbWith = (factors: { status: string }[] | "fails") =>
    ({
        auth: {
            admin: {
                getUserById: async () =>
                    factors === "fails" ? { data: null, error: { message: "down" } } : { data: { user: { factors } }, error: null },
            },
        },
    }) as never;
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();

afterEach(() => vi.unstubAllEnvs());

describe("assertAal2Grant", () => {
    it("lets a connection made with the second factor through, with no lookup", async () => {
        expect(await assertAal2Grant(dbWith("fails"), principal(hoursAgo(1)))).toBeNull();
    });

    it("refuses a connection made without it when the person has a verified factor now, with what to ask of them", async () => {
        const refusal = await assertAal2Grant(dbWith([{ status: "verified" }]), principal(null));
        expect(refusal).toMatchObject({ code: MFA_CONNECTION_REQUIRED });
        expect(refusal!.suggestedAction).toMatch(/Reconnect LiTT in Claude/);
    });

    it("does not ask a person with no factor, or only an unfinished one: the web does not either", async () => {
        expect(await assertAal2Grant(dbWith([]), principal(null))).toBeNull();
        expect(await assertAal2Grant(dbWith([{ status: "unverified" }]), principal(undefined))).toBeNull();
    });

    it("lets the verification expire after the configured window (a week by default)", async () => {
        expect(await assertAal2Grant(dbWith([]), principal(hoursAgo(167)))).toBeNull();
        expect(await assertAal2Grant(dbWith([]), principal(hoursAgo(169)))).toMatchObject({ code: MFA_CONNECTION_REQUIRED });
        vi.stubEnv("LITT_MCP_MFA_MAX_AGE_HOURS", "2");
        expect(await assertAal2Grant(dbWith([]), principal(hoursAgo(3)))).toMatchObject({ code: MFA_CONNECTION_REQUIRED });
    });

    it("fails closed when the person's factors cannot be read", async () => {
        await expect(assertAal2Grant(dbWith("fails"), principal(null))).rejects.toThrow();
        await expect(hasEnrolledSecondFactor(dbWith("fails"), "u")).rejects.toThrow();
    });
});

describe("MCP_AAL2_ACTIONS", () => {
    it("names, for every tool, the web routes it stands for", () => {
        for (const [tool, routes] of Object.entries(MCP_AAL2_ACTIONS)) {
            expect(tool).toMatch(/^[a-z_]+$/);
            for (const route of routes) expect(route).toMatch(/^(POST|PUT|PATCH|DELETE) \/\S* \(\w+\/\w+\.routes\.ts \w+\)$/);
        }
    });
});
