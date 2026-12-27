import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertAuditEvent } from "../../lib/audit";
import type { Db } from "../../lib/supabase";
import { isChangeInstant } from "../../modules/documents/documents.service";
import { createProject, getMatterBrief } from "../../modules/projects/projects.service";

// Stack-level test for the brief of a matter: every read it makes, sent through
// the real REST layer. The stand-in database of the unit tests accepts any
// column, filter and embedded read, and writes its dates in another form than
// the database does; the brief counts from a date it reads back and hands on.
// Gated like dbJobs.supabase.test.ts: run a local stack, then export
//   SUPABASE_TEST_URL, SUPABASE_TEST_SERVICE_ROLE_KEY
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

const ACTION = "mcp.get_matter_brief";

maybeDescribe("the brief of a matter, through the REST layer", () => {
    let db: SupabaseClient;
    let userId: string;
    let projectId: string;
    const documentIds: string[] = [];

    async function write(table: string, run: (from: ReturnType<SupabaseClient["from"]>) => PromiseLike<{ error: { message: string } | null }>) {
        const { error } = await run(db.from(table));
        if (error) throw new Error(`${table}: ${error.message}`);
    }

    /** One more version of a document, made its current one. */
    async function newVersion(documentId: string, number: number, filename: string): Promise<string> {
        const id = randomUUID();
        await write("document_versions", (t) =>
            t.insert({ id, document_id: documentId, storage_path: `test/brief/${documentId}/v${number}`, version_number: number, filename, file_type: "docx" }),
        );
        await write("documents", (t) => t.update({ current_version_id: id }).eq("id", documentId));
        return id;
    }

    /** A document of the matter with one current version. */
    async function newDocument(filename: string): Promise<{ id: string; version: string }> {
        const id = randomUUID();
        documentIds.push(id);
        await write("documents", (t) => t.insert({ id, user_id: userId, project_id: projectId }));
        return { id, version: await newVersion(id, 1, filename) };
    }

    const propose = (documentId: string, versionId: string, id = randomUUID()) =>
        write("document_edits", (t) => t.insert({ id, document_id: documentId, version_id: versionId, change_id: `c-${id}`, deleted_text: "Parte A", inserted_text: "Parte B" })).then(() => id);

    /** A brief as the tool asks for it: the row of the call is written first. */
    async function brief() {
        await insertAuditEvent(db as Db, { userId, action: ACTION, surface: "mcp", projectId });
        const result = await getMatterBrief(db as Db, { projectId, userId, offset: 0, auditAction: ACTION });
        if (!result.ok) throw new Error(`brief: ${JSON.stringify(result)}`);
        return result.data;
    }

    beforeAll(async () => {
        db = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        const { data, error } = await db.auth.admin.createUser({ email: `matter-brief-${Date.now()}@example.test`, email_confirm: true });
        if (error || !data.user) throw new Error(error?.message ?? "no user");
        userId = data.user.id;
        const created = await createProject(db as Db, { userId, name: "Asunto Alfa", cm_number: "ALFA-1", auditCreation: false });
        if (!created.ok) throw new Error(`project: ${JSON.stringify(created)}`);
        projectId = created.project.id as string;
    });

    afterAll(async () => {
        if (!userId) return;
        if (documentIds.length) await db.from("documents").delete().in("id", documentIds);
        // The rows of audit_events are never deleted, so neither is the account that has them: the stack is disposable.
        if (projectId) await db.from("projects").delete().eq("id", projectId);
    });

    it("reads the state of each document and counts what changed from the date of the previous brief as the database wrote it", async () => {
        const contract = await newDocument("Contrato de servicios.docx");
        const agreement = await newDocument("Convenio.docx");
        const annex = await newDocument("Anexo.docx");
        const { data: version } = await db.from("document_versions").select("text_revision").eq("id", agreement.version).single();
        await write("document_version_texts", (t) =>
            t.upsert({ version_id: agreement.version, source_revision: version!.text_revision, extractor_version: 1, status: "ready", text_content: "Texto inventado." }),
        );
        const decided = await propose(agreement.id, agreement.version);
        await propose(agreement.id, agreement.version);

        const first = await brief();

        expect(first.since).toEqual({ source: "first_brief", at: null });
        expect(first.overview?.changed_since).toBeNull();
        expect(first.overview?.totals).toMatchObject({ documents: 3, documents_with_pending_changes: 1, pending_changes: 2, held_drafts: 0, documents_text_not_ready: 2 });
        expect(first.overview?.file_names).toMatchObject({ custom: false, belongs_to: "person" });
        expect(first.documents.map((d) => [d.filename, d.current_version?.number, d.pending_changes, d.text, d.new_versions])).toEqual([
            ["Anexo.docx", 1, 0, "not_ready", 0],
            ["Contrato de servicios.docx", 1, 0, "not_ready", 0],
            ["Convenio.docx", 1, 2, "ready", 0],
        ]);

        // What happens between the two briefs: one of each thing the brief counts.
        const now = () => new Date().toISOString();
        await newVersion(contract.id, 2, "Contrato de servicios.docx");
        await write("document_edits", (t) => t.update({ status: "accepted", resolved_at: now(), resolved_by: userId, resolved_via: "mcp" }).eq("id", decided));
        await propose(agreement.id, agreement.version);
        await write("documents", (t) => t.update({ trashed_at: now(), trashed_by: userId, trashed_via: "mcp" }).eq("id", annex.id));
        await newDocument("Carta.docx");
        await write("matter_organization_ledger", (t) =>
            t.insert({
                project_id: projectId, actor_user_id: userId, source: "mcp", kind: "direct",
                plan_hash: "a".repeat(64), tree_before: "b".repeat(64), tree_after: "c".repeat(64),
                ops: [{ op: "move_document", id: contract.id, from: null, to: null }],
            }),
        );

        const second = await brief();

        const { data: rows } = await db.from("audit_events").select("created_at").eq("user_id", userId).eq("project_id", projectId).eq("action", ACTION).order("created_at");
        expect(rows).toHaveLength(2);
        expect(second.since).toEqual({ source: "previous_brief", at: rows![0]!.created_at });
        // The pages that follow carry this date as it is: it has to be one the cursor accepts.
        expect(isChangeInstant(second.since.at!)).toBe(true);
        expect(second.overview?.changed_since).toEqual({
            documents_added: 1,
            new_versions: 2,
            changes_proposed: 1,
            changes_accepted: 1,
            changes_rejected: 0,
            documents_moved_by_assistant_or_app: 1,
            documents_moved_to_trash: 1,
        });
        expect(second.overview?.totals).toMatchObject({ documents: 3, documents_with_pending_changes: 1, pending_changes: 2 });
        expect(second.documents.map((d) => [d.filename, d.current_version?.number, d.new_versions])).toEqual([
            ["Carta.docx", 1, 1],
            ["Contrato de servicios.docx", 2, 1],
            ["Convenio.docx", 1, 0],
        ]);
    }, 60_000);
});
