import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    buildWorld,
    DOC_HELD,
    DOC_PRIVATE,
    DOC_PUBLIC,
    ORG,
    PEOPLE,
    PROJECT_PRIVATE,
    PROJECT_PUBLIC,
    VERSION_HELD,
    VERSION_PUBLIC,
} from "../../../__tests__/helpers/mcpToolsWorld";

// get_matter_timeline through the toolkit's own runner (workspace fence, strict
// audit row, handler), over the in-memory firm: what happened, in what order,
// whose outputs it shows and what it leaves out.
const h = vi.hoisted(() => ({ world: null as unknown as { db: unknown; tables: Record<string, Record<string, unknown>[]> } }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => h.world.db }));

import { TIMELINE_LIMITS } from "../../projects/projects.timeline";
import { MCP_TOOLS } from "../mcp.catalog";
import { runMcpTool, type AnyMcpTool } from "../mcp.tools";
import type { McpPrincipal } from "../mcp.principal";

const principalOf = (userId: string): McpPrincipal => ({
    userId,
    grantId: "grant-1",
    clientId: "claude",
    scopes: ["litt.read"],
    workspaces: [{ id: ORG, kind: "organization", mode: "B", authorizationEpoch: 1 }],
    defaultWorkspace: ORG,
    mode: "B",
    personalWorkspaceDisabled: false,
    termsAccepted: true,
});

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (args: object, userId: string = PEOPLE.owner.id) => {
    const out = await runMcpTool(MCP_TOOLS.find((t) => t.name === "get_matter_timeline") as AnyMcpTool, principalOf(userId), args);
    return { body: JSON.parse(out.content[0]!.text) as Body, isError: !!out.isError };
};
const WINDOW = { matter_id: PROJECT_PUBLIC, since: "2026-02-01T00:00:00Z", until: "2026-02-28T00:00:00Z" };
const timeline = async (args: object = {}) => {
    const { body, isError } = await call({ ...WINDOW, ...args });
    expect(isError, JSON.stringify(body)).toBe(false);
    return body;
};

/** A day of the window, as the database writes an instant. */
const on = (day: number, hour = 10) => `2026-02-${String(day).padStart(2, "0")}T${hour}:00:00+00:00`;
const BEFORE = "2026-01-10T10:00:00+00:00";

const ALFA = "bbbbbbbb-2222-4000-8000-000000000001";
const BETA = "bbbbbbbb-2222-4000-8000-000000000002";
const INDEX = "bbbbbbbb-2222-4000-8000-000000000003";
const GONE = "bbbbbbbb-2222-4000-8000-000000000004";

const add = (table: string, ...rows: Record<string, unknown>[]) => (h.world.tables[table] ??= []).push(...rows);
const document = (id: string, created_at: string, current_version_id: string, more: Record<string, unknown> = {}) =>
    add("documents", { id, project_id: PROJECT_PUBLIC, org_id: ORG, user_id: PEOPLE.owner.id, status: "ready", folder_id: null, archived_at: null, trashed_at: null, current_version_id, created_at, ...more });
const version = (id: string, document_id: string, version_number: number, created_at: string, more: Record<string, unknown> = {}) =>
    add("document_versions", { id, document_id, version_number, source: "user_upload", filename: "contrato.docx", file_type: "docx", label: null, created_by: null, via_client_id: null, deleted_at: null, training_stage: null, created_at, ...more });
const change = (id: string, more: Record<string, unknown> = {}) =>
    add("document_edits", { id, document_id: DOC_PUBLIC, version_id: "v-public-2", status: "pending", origin_grant_id: null, created_at: on(5), resolved_at: null, resolved_by: null, resolved_via: null, resolved_version_id: null, deleted_text: "Parte A", inserted_text: "Parte B", reason: "Cambio de prueba", ...more });
const event = (action: string, more: Record<string, unknown>) =>
    add("audit_events", { id: `audit-${h.world.tables.audit_events.length}`, user_id: PEOPLE.owner.id, project_id: null, document_id: null, title: null, surface: "web", detail: null, action, ...more });

beforeEach(() => {
    h.world = buildWorld();
    h.world.tables.user_profiles.find((p) => p.user_id === PEOPLE.editor.id)!.display_name = "Ana Prueba";
});

describe("get_matter_timeline", () => {
    it("tells one event of each kind, newest first, without the matter's index and marking what is in the Papelera", async () => {
        add("mcp_oauth_clients", { client_id: "app-alfa", client_name: "Aplicación Alfa" });
        h.world.tables.projects.find((p) => p.id === PROJECT_PUBLIC)!.index_document_id = INDEX;
        // Added in the window, by a colleague, through a connected application.
        document(ALFA, on(2), "v-alfa-1");
        version("v-alfa-1", ALFA, 1, on(2), { filename: "Contrato de servicios.docx", created_by: PEOPLE.editor.id, via_client_id: "app-alfa" });
        // A second version, and one deleted in the window.
        version("v-public-2", DOC_PUBLIC, 2, on(3), { label: "Versión firmada", source: "user_edit" });
        version("v-public-3", DOC_PUBLIC, 3, BEFORE, { deleted_at: on(4) });
        change("edit-1", { origin_grant_id: "grant-1" });
        change("edit-2", { origin_grant_id: "grant-1", status: "accepted", resolved_at: on(6), resolved_by: PEOPLE.owner.id, resolved_via: "web", resolved_version_id: "v-public-2" });
        add("matter_organization_ledger", {
            id: "ledger-1", project_id: PROJECT_PUBLIC, source: "mcp", kind: "plan", actor_user_id: PEOPLE.owner.id, created_at: on(7),
            ops: [{ op: "create_folder", ref: "anexos", name: "Anexos", parent: null }, { op: "move_document", id: DOC_PUBLIC }, { op: "rename_document", id: ALFA }],
        });
        // In the Papelera today, with a version that arrived in the window.
        document(BETA, BEFORE, "v-beta-2", { trashed_at: on(8) });
        version("v-beta-1", BETA, 1, BEFORE, { filename: "Anexo Beta.docx" });
        version("v-beta-2", BETA, 2, on(1), { filename: "Anexo Beta.docx" });
        event("document.trashed", { project_id: PROJECT_PUBLIC, document_id: BETA, title: "Anexo Beta.docx", surface: "mcp", created_at: on(8) });
        event("document.restored", { project_id: PROJECT_PUBLIC, document_id: DOC_PUBLIC, title: "contrato.docx", created_at: on(9) });
        event("document.purged", { project_id: PROJECT_PUBLIC, document_id: GONE, title: "Borrador Beta.docx", created_at: on(10) });
        // The index LiTT writes: none of it is told.
        document(INDEX, on(11), "v-index-1");
        version("v-index-1", INDEX, 1, on(11), { filename: "Índice.md" });
        // The person's own outputs.
        event("mcp.client_ai_egress", { document_id: DOC_PUBLIC, surface: "mcp", detail: { version_id: VERSION_PUBLIC, characters: 120 }, created_at: on(12) });
        event("mcp.document_exported", { document_id: DOC_PUBLIC, surface: "mcp", detail: { version_id: VERSION_PUBLIC, variant: "original", bytes: 1000, sha256: "d".repeat(64) }, created_at: on(13) });
        event("document.downloaded", { project_id: PROJECT_PUBLIC, document_id: ALFA, detail: { how: "link", version_id: "v-alfa-1" }, created_at: on(14) });

        const body = await timeline();

        const contract = { id: DOC_PUBLIC, name: "contrato.docx" };
        const alfa = { id: ALFA, name: "Contrato de servicios.docx" };
        expect(body.events).toEqual([
            { at: on(10), kind: "deleted_for_good", document: { id: GONE, name: "Borrador Beta.docx" }, via: "web", by_you: true },
            { at: on(9), kind: "restored", document: contract, via: "web", by_you: true },
            { at: on(8), kind: "trashed", document: { id: BETA, name: "Anexo Beta.docx" }, via: "connected_app", by_you: true },
            { at: on(7), kind: "organized", documents_moved: 1, documents_renamed: 1, undo: false, via: "connected_app", by_you: true },
            { at: on(6), kind: "changes_decided", document: contract, count: 1, outcome: "accepted", via: "web", by_you: true, resulting_version_id: "v-public-2" },
            { at: on(5), kind: "changes_proposed", document: contract, version_id: "v-public-2", count: 2, from_connected_app: true },
            { at: on(4), kind: "version_deleted", document: contract, version: { id: "v-public-3", number: 3 } },
            { at: on(3), kind: "version_added", document: contract, version: { id: "v-public-2", number: 2, label: "Versión firmada" }, origin: "user_edit", by: null, via_app: null },
            { at: on(2), kind: "document_added", document: alfa, origin: "user_upload", by: "Ana Prueba", via_app: "Aplicación Alfa" },
            { at: on(1), kind: "version_added", document: { id: BETA, name: "Anexo Beta.docx", in_trash: true }, version: { id: "v-beta-2", number: 2, label: null }, origin: "user_upload", by: null, via_app: null },
        ]);
        expect(body.total_events).toBe(10);
        expect(body.next_cursor).toBeNull();
        expect(body.matter).toMatchObject({ id: PROJECT_PUBLIC, matter_number: "CM-001" });
        expect(body.window).toEqual({ since: "2026-02-01T00:00:00.000Z", until: "2026-02-28T00:00:00.000Z" });
        expect(JSON.stringify(body)).not.toMatch(/Índice|Parte A|Parte B|Cambio de prueba/);
    });

    // Protects: a change LiTT closed because a file from outside no longer had it is not told as «rejected», and a
    // proposal whose connection record is gone does not claim it came from the web.
    it("tells a change closed for a file from outside as closed, and says nothing of an origin it no longer knows", async () => {
        document(DOC_PUBLIC, BEFORE, "v-public-2");
        version("v-public-2", DOC_PUBLIC, 2, on(3), { filename: "contrato.docx" });
        change("edit-1", { status: "gone", resolved_at: on(6), resolved_version_id: "v-public-2" });

        const body = await timeline();

        expect(body.events).toContainEqual({
            at: on(6), kind: "changes_decided", document: { id: DOC_PUBLIC, name: "contrato.docx" },
            count: 1, outcome: "no_longer_found", via: null, by_you: false, resulting_version_id: "v-public-2",
        });
        const proposed = body.events.find((event: Body) => event.kind === "changes_proposed")!;
        expect(proposed).toMatchObject({ document: { id: DOC_PUBLIC }, count: 1 });
        expect(proposed).not.toHaveProperty("from_connected_app");
    });

    it("says of another person's decision and move to the Papelera only that it was not the asker", async () => {
        change("edit-1", { created_at: BEFORE, status: "rejected", resolved_at: on(6), resolved_by: PEOPLE.editor.id, resolved_via: "word" });
        event("document.trashed", { user_id: PEOPLE.editor.id, user_email: PEOPLE.editor.email, project_id: PROJECT_PUBLIC, document_id: DOC_PUBLIC, title: "contrato.docx", created_at: on(8) });

        const body = await timeline();

        expect(body.events.map((e: Body) => [e.kind, e.by_you])).toEqual([["trashed", false], ["changes_decided", false]]);
        const reply = JSON.stringify(body);
        for (const identity of [PEOPLE.editor.id, PEOPLE.editor.email, "Ana Prueba"]) expect(reply).not.toContain(identity);
    });

    it("lists the asker's three kinds of output of this matter's documents, and nobody else's", async () => {
        const out = (userId: string, documentId: string) => {
            event("mcp.client_ai_egress", { user_id: userId, document_id: documentId, detail: { characters: 100 }, created_at: on(3) });
            event("mcp.document_exported", { user_id: userId, document_id: documentId, detail: { version_id: VERSION_PUBLIC, variant: "original", bytes: 1000, sha256: "d".repeat(64) }, created_at: on(4) });
            event("document.downloaded", { user_id: userId, document_id: documentId, detail: { how: "file" }, created_at: on(5) });
            event("document.downloaded", { user_id: userId, detail: { how: "zip", documents: [{ document_id: documentId }] }, created_at: on(6) });
        };
        out(PEOPLE.owner.id, DOC_PUBLIC);
        event("mcp.client_ai_egress", { document_id: DOC_PUBLIC, detail: { characters: 50 }, created_at: on(7) });
        // Another matter's document, and a colleague's outputs of this one.
        out(PEOPLE.owner.id, DOC_PRIVATE);
        out(PEOPLE.editor.id, DOC_PUBLIC);

        const body = await timeline();

        const contract = { id: DOC_PUBLIC, name: "contrato.docx" };
        expect(body.your_outputs).toEqual({
            text_to_connected_apps: [{ document: contract, times: 2, characters: 150 }],
            exported_files: [{ document: contract, version_id: VERSION_PUBLIC, variant: "original", bytes: 1000, sha256: "d".repeat(64), times: 1 }],
            web_downloads: [{ document: contract, times: 2, how: ["zip", "file"] }],
        });
    });

    it("leaves out every event of a document whose current version is held, and says it left one out", async () => {
        version("v-held-0", DOC_HELD, 2, on(3), { filename: "borrador.docx" });
        change("edit-held", { document_id: DOC_HELD, version_id: VERSION_HELD });
        event("document.trashed", { project_id: PROJECT_PUBLIC, document_id: DOC_HELD, title: "borrador.docx", created_at: on(8) });
        event("document.downloaded", { document_id: DOC_HELD, detail: { how: "link" }, created_at: on(9) });
        add("matter_organization_ledger", { id: "ledger-held", project_id: PROJECT_PUBLIC, source: "chat", kind: "direct", actor_user_id: PEOPLE.owner.id, created_at: on(7), ops: [{ op: "move_document", id: DOC_HELD }] });

        const body = await timeline();

        expect(body.events).toEqual([]);
        expect(body.your_outputs.web_downloads).toEqual([]);
        expect(body.held_documents_left_out).toBe(1);
        expect(JSON.stringify(body)).not.toContain(DOC_HELD);
    });

    it("tells nothing outside the window, and refuses a window or cursor it cannot use before any audit row", async () => {
        version("v-old", DOC_PUBLIC, 2, BEFORE);
        version("v-later", DOC_PUBLIC, 3, "2026-03-05T10:00:00+00:00");
        event("document.trashed", { project_id: PROJECT_PUBLIC, document_id: DOC_PUBLIC, title: "contrato.docx", created_at: BEFORE });
        expect((await timeline()).events).toEqual([]);
        h.world.tables.audit_events.length = 0;

        const refusals = [
            await call({ ...WINDOW, since: "2026-02-28T00:00:00Z", until: "2026-02-01T00:00:00Z" }),
            await call({ ...WINDOW, since: "2025-01-01T00:00:00Z" }),
            await call({ ...WINDOW, since: "2026-02-01T00:00:00" }),
            await call({ ...WINDOW, cursor: "not-a-cursor" }),
        ];

        expect(refusals.map((r) => [r.isError, r.body.code])).toEqual(Array(4).fill([true, "invalid_arguments"]));
        expect(h.world.tables.audit_events).toEqual([]);
    });

    it("continues on the second page without repeating or skipping, with the outputs on the first only", async () => {
        for (let n = 2; n <= 151; n += 1) version(`v-${n}`, DOC_PUBLIC, n, on(1 + (n % 20)));

        const first = await timeline();
        const second = (await call({ matter_id: PROJECT_PUBLIC, cursor: first.next_cursor })).body;

        expect(first.events).toHaveLength(100);
        expect(second.events).toHaveLength(50);
        expect(new Set([...first.events, ...second.events].map((e: Body) => e.version.id)).size).toBe(150);
        expect(second.window).toEqual(first.window);
        expect(second.next_cursor).toBeNull();
        expect(first.your_outputs).toBeDefined();
        expect(second.your_outputs).toBeUndefined();
    });

    it("says which source reached its limit of rows", async () => {
        for (let n = 2; n <= 4; n += 1) version(`v-${n}`, DOC_PUBLIC, n, on(n));
        const limit = TIMELINE_LIMITS.rowsPerSource;
        TIMELINE_LIMITS.rowsPerSource = 2;
        try {
            const body = await timeline();
            expect(body.incomplete.sources).toEqual(["versions_added"]);
            expect(body.events.map((e: Body) => e.version.id)).toEqual(["v-4", "v-3"]);
        } finally {
            TIMELINE_LIMITS.rowsPerSource = limit;
        }
    });

    it("is not found for a person who cannot open the matter", async () => {
        const { body, isError } = await call({ matter_id: PROJECT_PRIVATE }, PEOPLE.admin.id);
        expect([isError, body.code]).toEqual([true, "not_found"]);
    });
});
