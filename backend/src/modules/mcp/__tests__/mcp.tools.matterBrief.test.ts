import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, DOC_PUBLIC, ORG, PEOPLE, PROJECT_PUBLIC, VERSION_PUBLIC } from "../../../__tests__/helpers/mcpToolsWorld";

// get_matter_brief through the toolkit's own runner (workspace fence, strict
// audit row, handler), over the in-memory firm: what the reply may carry, its
// pages and the file name convention it shows.
const h = vi.hoisted(() => ({ world: null as unknown as { db: unknown; tables: Record<string, Record<string, unknown>[]> } }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => h.world.db }));
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    headFile: vi.fn(async () => ({ size: 1000 })),
}));

import { downloadName } from "../../../lib/downloadNaming";
import { MCP_TOOLS } from "../mcp.catalog";
import { runMcpTool, type AnyMcpTool } from "../mcp.tools";
import type { McpPrincipal } from "../mcp.principal";

const principal: McpPrincipal = {
    userId: PEOPLE.owner.id,
    grantId: "grant-1",
    clientId: "claude",
    scopes: ["litt.read", "litt.write"],
    workspaces: [{ id: ORG, kind: "organization", mode: "B", authorizationEpoch: 1 }],
    defaultWorkspace: ORG,
    mode: "B",
    personalWorkspaceDisabled: false,
    termsAccepted: true,
};
const run = async (name: string, args: object) => {
    const out = await runMcpTool(MCP_TOOLS.find((t) => t.name === name) as AnyMcpTool, principal, args);
    const text = out.content[0]!.text;
    expect(out.isError, text).toBeFalsy();
    return { body: JSON.parse(text) as Record<string, any>, reply: JSON.stringify(out) }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

beforeEach(() => {
    process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
    h.world = buildWorld();
});

describe("get_matter_brief", () => {
    it("carries no text of the documents", async () => {
        const phrase = "frase irrepetible del contrato Alfa";
        h.world.tables.document_version_texts.find((t) => t.version_id === VERSION_PUBLIC)!.text_content = phrase;
        h.world.tables.document_edits = [{
            id: "edit-1", document_id: DOC_PUBLIC, version_id: VERSION_PUBLIC, status: "pending", created_at: "2026-03-01T10:00:00Z",
            deleted_text: phrase, inserted_text: phrase, context_before: phrase, context_after: phrase, reason: phrase,
        }];

        const { body, reply } = await run("get_matter_brief", { matter_id: PROJECT_PUBLIC, since: "2026-01-01T00:00:00Z" });

        expect(body.totals.pending_changes).toBe(1);
        expect(reply).not.toContain(phrase);
    });

    it("counts the second page from the instant the first one decided", async () => {
        const previous = "2026-03-10T00:00:00.000Z";
        h.world.tables.audit_events.push({ id: "previous", user_id: PEOPLE.owner.id, project_id: PROJECT_PUBLIC, action: "mcp.get_matter_brief", created_at: previous });
        const { documents, document_versions } = h.world.tables;
        const model = documents.find((d) => d.id === DOC_PUBLIC)!;
        for (let i = 0; i < 100; i += 1) {
            const id = `bbbbbbbb-1111-4000-8000-${String(i).padStart(12, "0")}`;
            documents.push({ ...model, id, current_version_id: `v-${id}` });
            document_versions.push({ id: `v-${id}`, document_id: id, filename: `zz ${String(i).padStart(3, "0")}.docx`, file_type: "docx", created_at: "2026-03-12T00:00:00.000Z", deleted_at: null, training_stage: null });
        }

        const first = (await run("get_matter_brief", { matter_id: PROJECT_PUBLIC })).body;
        const second = (await run("get_matter_brief", { matter_id: PROJECT_PUBLIC, cursor: first.next_cursor })).body;

        expect(first.since).toEqual({ source: "previous_brief", at: previous });
        expect(second.since).toEqual(first.since);
        expect(first.documents).toHaveLength(100);
        expect(second.documents).toHaveLength(2);
        // Counted from the first page's instant, not from the first page's own row.
        expect(second.documents.map((d: { new_versions: number }) => d.new_versions)).toEqual([1, 1]);
        expect(second.changed_since).toBeUndefined();
        expect(second.next_cursor).toBeNull();
    });

    it("shows a firm matter the firm's file name convention, the one export_documents names by", async () => {
        const firm = { elements: ["matter_number", "document", "version"], separator: "-", date: "YYYY-MM-DD" };
        h.world.tables.organizations.find((o) => o.id === ORG)!.download_naming = firm;
        h.world.tables.user_profiles.find((p) => p.user_id === PEOPLE.owner.id)!.download_naming = { elements: ["date", "document"], separator: "_", date: "DDMMYYYY" };

        const { file_names } = (await run("get_matter_brief", { matter_id: PROJECT_PUBLIC })).body;
        const exported = (await run("export_documents", { documents: [{ document_id: DOC_PUBLIC }] })).body.documents[0].filename;

        expect(file_names).toEqual({ ...firm, custom: true, belongs_to: "firm" });
        expect(exported).toBe(downloadName(file_names, { filename: "contrato.docx", versionNumber: 1, matterNumber: "CM-001" }));
        // A first version adds no version to the name.
        expect(exported).toBe("CM-001-contrato.docx");
    });
});
