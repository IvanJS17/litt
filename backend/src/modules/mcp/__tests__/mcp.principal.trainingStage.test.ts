import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { revalidatePrincipal } from "../mcp.principal";

// Any training stage (pasante or junior) puts a firm workspace in mode A,
// which is what refuses edit_document / resolve_document_changes from a
// connected app (`training_stage_refused`). A lawyer without a stage is mode B.
const ORG = "org-1";
const tablesFor = (stage: string | null) => ({
    mcp_grants: [
        {
            id: "grant-1",
            user_id: "user-1",
            client_id: "client-1",
            resource: "https://mcp.test.example/mcp",
            scopes: ["litt.read", "litt.write"],
            workspaces: [ORG],
            default_workspace: ORG,
            mfa_verified_at: null,
            created_at: "2026-11-21T10:00:00.123Z",
            last_used_at: null,
            expires_at: "2999-01-01T00:00:00.000Z",
            revoked_at: null,
        },
    ],
    user_profiles: [{ user_id: "user-1", account_deletion_requested_at: null, sessions_ended_at: null }],
    org_members: [{ org_id: ORG, user_id: "user-1", role: "member" }],
    organizations: [{ id: ORG, deleted_at: null, authorization_epoch: 1 }],
    training_stages: stage ? [{ org_id: ORG, trainee_user_id: "user-1", stage, practice: null }] : [],
});

describe("training stage -> MCP workspace mode", () => {
    beforeEach(() => {
        vi.stubEnv("LITT_MCP_SERVER", "enabled");
        vi.stubEnv("LITT_MCP_PUBLIC_URL", "https://mcp.test.example");
    });
    it.each([
        ["pasante", "A"],
        ["junior", "A"],
        [null, "B"],
    ])("stage %s gives mode %s", async (stage, mode) => {
        const { db } = memoryDb(tablesFor(stage));
        const out = await revalidatePrincipal(db, "grant-1");
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.principal.mode).toBe(mode);
    });
});
