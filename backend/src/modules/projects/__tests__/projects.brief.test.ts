import { describe, expect, it } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";
import { getMatterBrief, type MatterBrief } from "../projects.service";

// The matter's brief as the service assembles it: from when it counts, and what
// it counts over one matter. Invented data only.

const USER = "user-ana";
const MATTER = "matter-alfa";
const ACTION = "mcp.get_matter_brief";
const BEFORE = "2026-03-01T10:00:00.000Z";
const SINCE = "2026-03-10T00:00:00.000Z";
const AFTER = "2026-03-12T10:00:00.000Z";

const project = { id: MATTER, user_id: USER, org_id: null, visibility: "private", archived_at: null, name: "Asunto Alfa", cm_number: "ALFA-1", index_document_id: "doc-index", index_tree_hash: null };
const document = (id: string, over: Record<string, unknown> = {}) => ({
    id: `doc-${id}`, project_id: MATTER, folder_id: null, current_version_id: `v-${id}`, created_at: BEFORE, archived_at: null, trashed_at: null, ...over,
});
const version = (id: string, doc: string, over: Record<string, unknown> = {}, text = "ready") => ({
    id: `v-${id}`, document_id: `doc-${doc}`, filename: `${doc}.docx`, file_type: "docx", storage_path: `${id}.docx`, version_number: 1, label: null,
    created_at: BEFORE, deleted_at: null, training_stage: null, content_sha256: "abc", text_revision: "rev",
    document_version_texts: [{ extractor_version: 1, source_revision: "rev", status: text }], ...over,
});
const edit = (id: string, doc: string, over: Record<string, unknown> = {}) => ({
    id: `e-${id}`, document_id: `doc-${doc}`, status: "pending", created_at: BEFORE, resolved_at: null, ...over,
});
const row = (id: string, created_at: string, over: Record<string, unknown> = {}) => ({
    id, user_id: USER, project_id: MATTER, action: ACTION, created_at, ...over,
});

const brief = async (tables: Record<string, Record<string, unknown>[]>, args: { since?: string } = {}) => {
    const fake = tableDb(tables);
    // The one function the access check asks for: the matter is not a private one.
    fake.db.rpc = (async () => ({ data: [], error: null })) as never;
    return getMatterBrief(fake.db, { projectId: MATTER, userId: USER, userEmail: "ana@firm.test", offset: 0, auditAction: ACTION, ...args });
};
const data = async (...args: Parameters<typeof brief>): Promise<MatterBrief> => {
    const result = await brief(...args);
    if (!result.ok) throw new Error(`brief refused: ${result.kind}`);
    return result.data;
};

describe("the matter's brief", () => {
    it("counts from the person's previous brief, not from the call being answered; a given date rules and a future one is refused", async () => {
        const world = (rows: Record<string, unknown>[]) => ({
            projects: [{ ...project }],
            documents: [document("a")],
            document_versions: [version("a", "a", { created_at: AFTER })],
            audit_events: rows,
        });
        const own = row("own", "2026-03-20T10:00:00.000Z");

        const first = await data(world([own]));
        expect(first.since).toEqual({ source: "first_brief", at: null });
        expect(first.overview!.changed_since).toBeNull();
        expect(first.documents[0]!.new_versions).toBe(0);

        const rows = [
            row("older", "2026-03-02T10:00:00.000Z"),
            own,
            row("previous", SINCE),
            row("someone-else", "2026-03-19T10:00:00.000Z", { user_id: "user-beto" }),
            row("other-matter", "2026-03-19T11:00:00.000Z", { project_id: "matter-beta" }),
            row("other-tool", "2026-03-19T12:00:00.000Z", { action: "mcp.read_document" }),
        ];
        const next = await data(world(rows));
        expect(next.since).toEqual({ source: "previous_brief", at: SINCE });
        expect(next.overview!.changed_since!.new_versions).toBe(1);

        const given = await data(world(rows), { since: "2026-03-13T00:00:00-06:00" });
        expect(given.since).toEqual({ source: "given", at: "2026-03-13T06:00:00.000Z" });
        expect(given.overview!.changed_since!.new_versions).toBe(0);

        expect(await brief(world(rows), { since: "2999-01-01T00:00:00Z" })).toMatchObject({ ok: false, kind: "validation" });
    });

    it("says the same in the totals, in what changed and in each document", async () => {
        const result = await data(
            {
                projects: [{ ...project }],
                project_subfolders: [{ id: "folder-1", project_id: MATTER, name: "Anexos", parent_folder_id: null }],
                documents: [
                    document("a", { current_version_id: "v-a2" }),
                    document("b"),
                    document("trashed", { trashed_at: AFTER }),
                    document("held"),
                    document("new", { created_at: AFTER }),
                    document("index"),
                ],
                document_versions: [
                    version("a1", "a"),
                    version("a2", "a", { version_number: 2, label: "Firmada", created_at: AFTER }),
                    version("a3", "a", { version_number: 3, created_at: AFTER, deleted_at: AFTER }),
                    version("b", "b", {}, "failed"),
                    version("trashed", "trashed", { created_at: AFTER }),
                    version("held", "held", { created_at: AFTER, training_stage: "pasante" }),
                    version("new", "new", { created_at: AFTER }, "pending"),
                    version("index", "index", { created_at: AFTER }),
                ],
                document_edits: [
                    edit("1", "b"),
                    edit("2", "b", { created_at: AFTER }),
                    edit("3", "b", { status: "accepted", resolved_at: AFTER }),
                    edit("4", "b", { status: "rejected", resolved_at: AFTER }),
                    edit("5", "b", { status: "rejected", resolved_at: BEFORE }),
                    edit("6", "held", { created_at: AFTER }),
                ],
                matter_organization_ledger: [{ id: "move", project_id: MATTER, created_at: AFTER, ops: [{ op: "move_document", id: "doc-a" }] }],
            },
            { since: SINCE },
        );

        expect(result.overview!.totals).toEqual({
            documents: 4, folders: 1, documents_with_pending_changes: 1, pending_changes: 2, held_drafts: 1, documents_text_not_ready: 2,
        });
        expect(result.overview!.changed_since).toEqual({
            documents_added: 1, new_versions: 2, changes_proposed: 1, changes_accepted: 1, changes_rejected: 1,
            documents_moved_by_assistant_or_app: 1, documents_moved_to_trash: 1,
        });
        expect(result.documents).toMatchObject([
            { id: "doc-a", current_version: { id: "v-a2", number: 2, label: "Firmada", created_at: AFTER }, pending_changes: 0, training_held: false, text: "ready", new_versions: 1 },
            { id: "doc-b", pending_changes: 2, training_held: false, text: "failed", new_versions: 0 },
            { id: "doc-held", pending_changes: null, training_held: true, text: null, new_versions: null },
            { id: "doc-new", pending_changes: 0, training_held: false, text: "not_ready", new_versions: 1 },
        ]);
        // Of a held draft, no more than the document listing says.
        expect(result.documents[2]!.current_version).toEqual({ id: "v-held", number: 1 });
        expect(result.total_documents).toBe(4);
    });
});
