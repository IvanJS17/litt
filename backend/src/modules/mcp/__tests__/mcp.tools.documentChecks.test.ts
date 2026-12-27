import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, DOC_HELD, DOC_PUBLIC, ORG, PEOPLE, PROJECT_PUBLIC, VERSION_HELD } from "../../../__tests__/helpers/mcpToolsWorld";

// check_documents through the toolkit's own runner (workspace fence, strict
// audit row, handler), over the in-memory firm: what a held draft gives, and a
// reply that does not fit.
const h = vi.hoisted(() => ({ world: null as unknown as { db: unknown; tables: Record<string, Record<string, unknown>[]> } }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => h.world.db }));
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    downloadFile: vi.fn(async () => null),
}));

import { downloadFile } from "../../../lib/storage";
import { MCP_TOOLS } from "../mcp.catalog";
import { MCP_MAX_RESULT_CHARS, runMcpTool, type AnyMcpTool } from "../mcp.tools";
import { unwrapUntrusted } from "../mcp.toolkit";
import type { McpPrincipal } from "../mcp.principal";

const principal: McpPrincipal = {
    userId: PEOPLE.owner.id,
    grantId: "grant-1",
    clientId: "claude",
    scopes: ["litt.read"],
    workspaces: [{ id: ORG, kind: "organization", mode: "B", authorizationEpoch: 1 }],
    defaultWorkspace: ORG,
    mode: "B",
    personalWorkspaceDisabled: false,
    termsAccepted: true,
};
const check = async (args: object = {}) => {
    const out = await runMcpTool(MCP_TOOLS.find((t) => t.name === "check_documents") as AnyMcpTool, principal, { matter_id: PROJECT_PUBLIC, ...args });
    const text = out.content[0]!.text;
    expect(out.isError, text).toBeFalsy();
    return { body: JSON.parse(text) as Record<string, any>, reply: JSON.stringify(out), size: text.length }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const egress = () => h.world.tables.audit_events.filter((row) => row.action === "mcp.client_ai_egress") as { document_id: string; detail: { characters: number } }[];
const idsOf = (documents: { document_id: string }[]) => documents.map((d) => d.document_id);

beforeEach(() => {
    h.world = buildWorld();
});

describe("check_documents", () => {
    it("gives nothing of a draft held for approval but that it is held, and records nothing of it as leaving", async () => {
        const phrase = "frase irrepetible del borrador Zeta";
        h.world.tables.document_versions.find((v) => v.id === VERSION_HELD)!.file_type = "pdf";
        h.world.tables.document_version_texts.find((t) => t.version_id === VERSION_HELD)!.text_content = `${phrase} [•] y [${phrase}], de ${phrase} Alfa, S.A.`;
        h.world.tables.document_edits = [{ id: "e1", document_id: DOC_HELD, status: "pending" }];

        const { body, reply } = await check({ document_ids: [DOC_HELD] });

        expect(reply).not.toContain("irrepetible");
        expect(body.documents).toEqual([{ document_id: DOC_HELD, filename: "borrador.docx", version_id: VERSION_HELD, version_number: 1, training_held: true }]);
        expect(egress()).toEqual([]);
    });

    it("gives no count of the tracked changes of a draft held for approval, and does not open its file", async () => {
        const zip = new JSZip();
        zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:ins w:id="1" w:author="Parte B"><w:r><w:t>Alfa</w:t></w:r></w:ins></w:p></w:body></w:document>`);
        const bytes = await zip.generateAsync({ type: "nodebuffer" });
        vi.mocked(downloadFile).mockResolvedValue(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);

        const { body, reply } = await check({ document_ids: [DOC_HELD] });

        expect(body.documents).toEqual([{ document_id: DOC_HELD, filename: "borrador.docx", version_id: VERSION_HELD, version_number: 1, training_held: true }]);
        expect(body.tracked_changes_notice).toBeUndefined();
        expect(reply).not.toContain("Parte B");
        expect(downloadFile).not.toHaveBeenCalled();
    });

    it("answers the first documents of a reply that does not fit, names the rest and records only what it sends", async () => {
        const { documents, document_versions, document_version_texts } = h.world.tables;
        // No file is stored here: with no Word document in the matter, no comments are read.
        document_versions.forEach((version) => (version.file_type = "pdf"));
        const model = documents.find((d) => d.id === DOC_PUBLIC)!;
        const text = Array.from({ length: 40 }, (_, i) => `[Campo ${i} ${"por definir ".repeat(15)}]`).join("\n");
        const ids = Array.from({ length: 20 }, (_, i) => `bbbbbbbb-1111-4000-8000-${String(i).padStart(12, "0")}`);
        ids.forEach((id, i) => {
            documents.push({ ...model, id, current_version_id: `v-${id}` });
            document_versions.push({ id: `v-${id}`, document_id: id, filename: `zz ${String(i).padStart(2, "0")}.pdf`, file_type: "pdf", storage_path: `s/${id}`, version_number: 1, text_revision: "rev", training_stage: null, deleted_at: null });
            document_version_texts.push({ version_id: `v-${id}`, source_revision: "rev", extractor_version: 1, status: "ready", text_content: text });
        });

        const first = await check({ document_ids: ids });

        const kept = first.body.documents.length as number;
        expect(kept).toBeGreaterThan(1);
        expect(kept).toBeLessThan(20);
        expect(first.size).toBeLessThanOrEqual(MCP_MAX_RESULT_CHARS);
        expect(idsOf(first.body.documents)).toEqual(ids.slice(0, kept));
        expect(first.body.documents_not_answered).toEqual(ids.slice(kept));
        expect(egress().map((row) => row.document_id)).toEqual(ids.slice(0, kept));
        expect(egress()[0]!.detail.characters).toBeGreaterThanOrEqual(unwrapUntrusted(first.body.documents[0].fragments).length);

        const rest = await check({ document_ids: first.body.documents_not_answered });
        expect(idsOf(rest.body.documents).concat(rest.body.documents_not_answered)).toEqual(ids.slice(kept));
        expect(rest.body.documents.length).toBeGreaterThan(0);

        // Without a list, the cursor points at the first document not answered.
        const page = await check();
        const next = await check({ cursor: page.body.next_cursor });
        expect(next.body.documents[0].filename).toBe(`zz ${String(page.body.documents.length - 2).padStart(2, "0")}.pdf`);

        // One document larger than a reply is still answered, with shorter lists that say what they leave out.
        // A control character takes seven characters of the reply: every list at its cap, and then some.
        const wide = "\u0001".repeat(40);
        const longTexts = Array.from({ length: 40 }, (_, i) => `[a${i}${"\u0001".repeat(190)}]`);
        const markers = Array.from({ length: 30 }, (_, i) => `[${"*".repeat(i + 1)}${"\u0001".repeat(39 - i)}]`);
        const dates = Array.from({ length: 400 }, (_, i) => `${(i % 28) + 1} de${" ".repeat((i % 4) + 1)}${i < 200 ? "enero" : "marzo"} de 2027`);
        const lines = [...longTexts, ...markers.concat(markers).map((marker) => `${wide}${marker}${wide}`), ...dates];
        document_version_texts.find((t) => t.version_id === `v-${ids[0]}`)!.text_content = lines.join("\n");
        const alone = await check({ document_ids: [ids[0]] });
        expect(alone.size).toBeLessThanOrEqual(MCP_MAX_RESULT_CHARS);
        expect(alone.body.documents[0].bracketed_texts.distinct_not_shown).toBeGreaterThan(0);
    });
});
