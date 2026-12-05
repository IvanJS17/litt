import { beforeEach, describe, expect, it, vi } from "vitest";

// request_document_upload: where the file waits. The upload session is the web's
// own and stood in here; what is checked is the destination the tool asks for.
const h = vi.hoisted(() => ({ open: vi.fn(), landing: vi.fn(), access: vi.fn() }));
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => ({
        auth: { admin: { getUserById: async () => ({ data: { user: { email: "ana@firm.test", email_confirmed_at: "2026-01-01" } }, error: null }) } },
        from: () => ({ insert: async () => ({ error: null }) }),
    }),
}));
vi.mock("../../../lib/access", async (original) => ({ ...(await original<typeof import("../../../lib/access")>()), checkProjectAccess: (...a: unknown[]) => h.access(...a) }));
vi.mock("../../../lib/storage", async (original) => ({ ...(await original<typeof import("../../../lib/storage")>()), storageEnabled: true }));
vi.mock("../../uploads/uploads.service", async (original) => ({ ...(await original<typeof import("../../uploads/uploads.service")>()), openUploadSession: (...a: unknown[]) => h.open(...a) }));
vi.mock("../../projects/projects.service", async (original) => ({ ...(await original<typeof import("../../projects/projects.service")>()), landingFolderForUpload: (...a: unknown[]) => h.landing(...a) }));

import { MCP_TOOLS } from "../mcp.catalog";
import { runMcpTool, type AnyMcpTool } from "../mcp.tools";
import type { McpPrincipal } from "../mcp.principal";

const M = "11111111-1111-4111-8111-111111111111";
const CHOSEN = "44444444-4444-4444-8444-444444444441";
const LANDING = "44444444-4444-4444-8444-444444444442";
const principal: McpPrincipal = {
    userId: "user-ana", grantId: "grant-1", clientId: "claude", scopes: ["litt.read", "litt.write"],
    workspaces: [{ id: "personal", kind: "personal", mode: "B", authorizationEpoch: null }], defaultWorkspace: "personal", mode: "B",
    personalWorkspaceDisabled: false, termsAccepted: true,
};
const upload = (extra: object = {}) =>
    runMcpTool(MCP_TOOLS.find((t) => t.name === "request_document_upload") as AnyMcpTool, principal, { matter_id: M, filename: "escrito.pdf", size_bytes: 10, ...extra });
const destination = () => h.open.mock.calls[0][1].body.destination;

beforeEach(() => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    vi.clearAllMocks();
    h.access.mockResolvedValue({ ok: true, projectRole: "editor", project: { org_id: null } });
    h.landing.mockResolvedValue(LANDING);
    h.open.mockResolvedValue({ ok: true, data: { session: { id: "s1", status: "open", expires_at: "x" }, files: [{ filename: "escrito.pdf", expected_size_bytes: 10, upload: { url: "u" } }] } });
});

describe("request_document_upload: where the file waits", () => {
    it("with no folder chosen it goes to the matter's «Por clasificar»", async () => {
        expect((await upload()).isError).toBeFalsy();
        expect(destination()).toMatchObject({ scope: "project", project_id: M, folder_id: LANDING });
    });
    it("a folder the person or the client chose is respected, and nothing is made for it", async () => {
        await upload({ folder_id: CHOSEN });
        expect(destination()).toMatchObject({ folder_id: CHOSEN });
        expect(h.landing).not.toHaveBeenCalled();
    });
    it("where no landing folder can be made (a viewer) the upload keeps its own destination and its own refusal", async () => {
        h.landing.mockResolvedValue(null);
        await upload();
        expect(destination()).toEqual({ scope: "project", project_id: M });
    });
});
