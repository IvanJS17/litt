import { expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";

// The saved file name convention reaching what leaves: the web's download link
// and the names export_documents proposes, through the real document service.
const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => h.db }));
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    headFile: vi.fn(async () => ({ size: 10 })),
    getSignedUrl: vi.fn(async () => "https://files.test/x"),
}));

import { getDownloadUrl } from "../../documents/documents.service";
import { MCP_TOOLS } from "../mcp.catalog";
import { runMcpTool, type AnyMcpTool } from "../mcp.tools";
import type { McpPrincipal } from "../mcp.principal";

const USER = "user-ana";
const DOC = "aaaaaaaa-1111-4111-8111-111111111111";
const DOC_B = "aaaaaaaa-2222-4222-8222-222222222222";

const document = (id: string) => ({
    id, user_id: USER, project_id: null, org_id: null, skill_id: null, current_version_id: `v-${id}`, archived_at: null, trashed_at: null,
});
const version = (id: string, filename: string) => ({
    id: `v-${id}`, document_id: id, filename, version_number: 3, file_type: "docx", storage_path: `${id}.docx`,
    created_at: "2026-12-26T18:00:00Z", label: null, created_by: USER, content_sha256: "abc", training_stage: null, deleted_at: null,
});

it("names a download by the saved convention, and export_documents too unless a name is asked for", async () => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    const fake = tableDb({
        user_profiles: [{ id: "p", user_id: USER, download_naming: { elements: ["date", "document", "version"], separator: "_", date: "YYYY-MM-DD" } }],
        documents: [document(DOC), document(DOC_B)],
        document_versions: [version(DOC, "Contrato de servicios.docx"), version(DOC_B, "Anexo.docx")],
    });
    h.db = Object.assign(fake.db, {
        auth: { admin: { getUserById: async () => ({ data: { user: { email: "ana@firm.test", email_confirmed_at: "2026-01-01" } }, error: null }) } },
    });

    const link = await getDownloadUrl(DOC, USER, "ana@firm.test", null, fake.db);
    expect(link).toMatchObject({ ok: true, payload: { filename: "2026-12-26_Contrato de servicios_V3.docx" } });

    const principal: McpPrincipal = {
        userId: USER,
        grantId: "grant-1",
        clientId: "claude",
        scopes: ["litt.read", "litt.write"],
        workspaces: [{ id: "personal", kind: "personal", mode: "B", authorizationEpoch: null }],
        defaultWorkspace: "personal",
        mode: "B",
        personalWorkspaceDisabled: false,
        termsAccepted: true,
    };
    const readsBefore = fake.calls.filter((call) => call.table === "user_profiles").length;
    const tool = MCP_TOOLS.find((t) => t.name === "export_documents") as AnyMcpTool;
    const out = await runMcpTool(tool, principal, { documents: [{ document_id: DOC }, { document_id: DOC_B, filename: "Anexo firmado" }] });
    const body = JSON.parse((out.content[0] as { text: string }).text) as { documents: { filename: string }[] };

    expect(body.documents.map((d) => d.filename)).toEqual(["2026-12-26_Contrato de servicios_V3.docx", "Anexo firmado.docx"]);
    // Two documents of one workspace: its convention is read once for the request.
    expect(fake.calls.filter((call) => call.table === "user_profiles").length - readsBefore).toBe(1);
});
