import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadActiveVersion } from "../../lib/documentVersions";
import type { Db } from "../../lib/supabase";
import { resolvedVersion } from "../../modules/documents/documents.edits";
import { commitDocumentBatchWithdrawal, commitDocumentEditBatch } from "../../modules/documents/documents.lifecycle";
import { changeColumns, editedVersion } from "../../modules/documents/documents.trackedEdits";

// Stack-level test for a batch of tracked changes over several documents and
// for taking it back: the rows the backend builds, sent through the real REST
// layer to commit_document_edit_batch and withdraw_document_edit_batch. The
// stand-in database of the route tests cannot say whether the real one takes
// those payloads, nor how its refusal arrives (the code, the message and the
// document it names).
// Gated like dbJobs.supabase.test.ts: run a local stack, then export
//   SUPABASE_TEST_URL, SUPABASE_TEST_SERVICE_ROLE_KEY
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

maybeDescribe("a batch of edits over several documents, through the REST layer", () => {
    let db: SupabaseClient;
    let userId: string;
    let grantId: string;
    const clientId = `batch-test-${randomUUID()}`;
    const documentIds: string[] = [];

    /** A document with one current version. */
    async function newDocument(): Promise<{ id: string; base: string; path: string }> {
        const id = randomUUID();
        const base = randomUUID();
        const path = `test/batch/${id}/v1`;
        documentIds.push(id);
        for (const [table, row] of [
            ["documents", { id, user_id: userId }],
            ["document_versions", { id: base, document_id: id, storage_path: path, version_number: 1, filename: "Alfa.docx", file_type: "docx" }],
        ] as const) {
            const { error } = await db.from(table).insert(row);
            if (error) throw new Error(`${table}: ${error.message}`);
        }
        const { error } = await db.from("documents").update({ current_version_id: base }).eq("id", id);
        if (error) throw new Error(`documents: ${error.message}`);
        return { id, base, path };
    }

    /** One document of a batch as the service writes it: the version row and one change row. */
    const item = (doc: { id: string; base: string; path: string }) => ({
        baseVersionId: doc.base,
        baseStoragePath: doc.path,
        version: {
            ...editedVersion({
                authorship: { kind: "author", userId },
                baseVersionId: doc.base,
                documentId: doc.id,
                storagePath: `test/batch/${doc.id}/${randomUUID()}`,
                filename: "Alfa.docx",
                bytes: Buffer.from("Parte B"),
            }),
            id: randomUUID(),
        },
        edits: [{
            id: randomUUID(),
            ...changeColumns(
                { id: "c1", delId: "1", insId: "2", deletedText: "Parte A", insertedText: "Parte B", contextBefore: "", contextAfter: "", reason: "Beta" },
                grantId,
            ),
        }],
    });

    /** One document of a withdrawal as the service writes it: the version row of a decision on the current version. */
    const taken = async (documentId: string, editIds: string[]) => {
        const active = await loadActiveVersion(documentId, db as Db);
        if (!active) throw new Error("no current version");
        const storagePath = `test/batch/${documentId}/${randomUUID()}`;
        const bytes = new TextEncoder().encode("Parte A").buffer as ArrayBuffer;
        return {
            baseVersionId: active.id,
            baseStoragePath: active.storage_path,
            version: { ...resolvedVersion({ documentId, userId, active, storagePath, bytes }), id: randomUUID() },
            editIds,
            closedEditIds: [],
        };
    };

    const versionCount = async (documentId: string) =>
        (await db.from("document_versions").select("id", { count: "exact", head: true }).eq("document_id", documentId)).count;

    beforeAll(async () => {
        db = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        const { data, error } = await db.auth.admin.createUser({
            email: `edit-batch-${Date.now()}@example.test`,
            email_confirm: true,
        });
        if (error || !data.user) throw new Error(error?.message ?? "no user");
        userId = data.user.id;
        const client = await db.from("mcp_oauth_clients").insert({
            client_id: clientId, kind: "dcr", client_name: "Alfa", redirect_uris: ["https://app.example/cb"],
        });
        if (client.error) throw new Error(`mcp_oauth_clients: ${client.error.message}`);
        const grant = await db.from("mcp_grants").insert({
            user_id: userId, client_id: clientId, resource: "https://litt.example/mcp", scopes: ["litt.write"],
            workspaces: ["personal"], default_workspace: "personal", expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        }).select("id").single();
        if (grant.error || !grant.data) throw new Error(`mcp_grants: ${grant.error?.message}`);
        grantId = grant.data.id as string;
    });

    afterAll(async () => {
        if (!userId) return;
        if (documentIds.length) await db.from("documents").delete().in("id", documentIds);
        if (grantId) await db.from("mcp_grants").delete().eq("id", grantId);
        await db.from("mcp_oauth_clients").delete().eq("client_id", clientId);
        await db.auth.admin.deleteUser(userId);
    });

    it("writes the version, the change and the activation of every document and answers each version", async () => {
        const docs = [await newDocument(), await newDocument()];
        const items = docs.map(item);
        const batchId = randomUUID();

        const { data, error } = await commitDocumentEditBatch(db as Db, batchId, items);

        expect(error).toBeNull();
        expect(data).toEqual(docs.map((doc, i) => ({ document_id: doc.id, version_id: items[i].version.id, version_number: 2 })));
        const { data: current } = await db.from("documents").select("id, current_version_id").in("id", docs.map((d) => d.id));
        expect(Object.fromEntries((current ?? []).map((row) => [row.id, row.current_version_id])))
            .toEqual(Object.fromEntries(docs.map((doc, i) => [doc.id, items[i].version.id])));
        const { data: rows } = await db
            .from("document_edits")
            .select("id, document_id, version_id, status, origin_grant_id, deleted_text, inserted_text, reason")
            .eq("batch_id", batchId);
        expect([...(rows ?? [])].sort((a, b) => docs.findIndex((d) => d.id === a.document_id) - docs.findIndex((d) => d.id === b.document_id)))
            .toEqual(docs.map((doc, i) => ({
                id: items[i].edits[0].id, document_id: doc.id, version_id: items[i].version.id, status: "pending",
                origin_grant_id: grantId, deleted_text: "Parte A", inserted_text: "Parte B", reason: "Beta",
            })));
    });

    it("names the document that moved on and writes nothing to the others", async () => {
        const [first, second] = [await newDocument(), await newDocument()];
        // The second document is no longer on the version the batch was built from.
        const moved = randomUUID();
        const insert = await db.from("document_versions").insert({
            id: moved, document_id: second.id, storage_path: `${second.path}-b`, version_number: 2, filename: "Alfa.docx", file_type: "docx",
        });
        expect(insert.error).toBeNull();
        expect((await db.from("documents").update({ current_version_id: moved }).eq("id", second.id)).error).toBeNull();
        const batchId = randomUUID();

        const { data, error } = await commitDocumentEditBatch(db as Db, batchId, [item(first), item(second)]);

        expect(data).toBeNull();
        expect(error).toMatchObject({ code: "P0001", message: "document_version_conflict", details: second.id });
        expect(await versionCount(first.id)).toBe(1);
        expect(await versionCount(second.id)).toBe(2);
        expect((await db.from("document_edits").select("id", { count: "exact", head: true }).eq("batch_id", batchId)).count).toBe(0);
        const { data: stillBase } = await db.from("documents").select("current_version_id").eq("id", first.id).single();
        expect(stillBase?.current_version_id).toBe(first.base);
    });

    it("takes a batch back: every document's new version, its changes closed as the connection's withdrawal, and the activation", async () => {
        const docs = [await newDocument(), await newDocument()];
        const items = docs.map(item);
        const batchId = randomUUID();
        expect((await commitDocumentEditBatch(db as Db, batchId, items)).error).toBeNull();
        const back = await Promise.all(docs.map((doc, i) => taken(doc.id, [items[i].edits[0].id])));

        const { data, error } = await commitDocumentBatchWithdrawal(db as Db, { batchId, originGrantId: grantId, userId }, back);

        expect(error).toBeNull();
        expect(data).toEqual(docs.map((doc, i) => ({ document_id: doc.id, version_id: back[i].version.id, version_number: 3 })));
        const { data: current } = await db.from("documents").select("id, current_version_id").in("id", docs.map((d) => d.id));
        expect(Object.fromEntries((current ?? []).map((row) => [row.id, row.current_version_id])))
            .toEqual(Object.fromEntries(docs.map((doc, i) => [doc.id, back[i].version.id])));
        const { data: rows } = await db
            .from("document_edits")
            .select("id, status, resolved_via, resolved_by, resolved_version_id")
            .eq("batch_id", batchId);
        expect([...(rows ?? [])].sort((a, b) => items.findIndex((it) => it.edits[0].id === a.id) - items.findIndex((it) => it.edits[0].id === b.id)))
            .toEqual(docs.map((_, i) => ({
                id: items[i].edits[0].id, status: "rejected", resolved_via: "mcp_withdrawal", resolved_by: userId, resolved_version_id: back[i].version.id,
            })));
    });

    it("refuses to take a batch back once a person decided one of its changes, names that document and writes nothing", async () => {
        const [first, second] = [await newDocument(), await newDocument()];
        const items = [item(first), item(second)];
        const batchId = randomUUID();
        expect((await commitDocumentEditBatch(db as Db, batchId, items)).error).toBeNull();
        // A person accepted the change of the second document.
        const decided = await db
            .from("document_edits")
            .update({ status: "accepted", resolved_at: new Date().toISOString(), resolved_by: userId, resolved_via: "web" })
            .eq("id", items[1].edits[0].id);
        expect(decided.error).toBeNull();

        const { data, error } = await commitDocumentBatchWithdrawal(
            db as Db,
            { batchId, originGrantId: grantId, userId },
            [await taken(first.id, [items[0].edits[0].id])],
        );

        expect(data).toBeNull();
        expect(error).toMatchObject({ code: "P0001", message: "batch_partly_decided", details: second.id });
        expect(await versionCount(first.id)).toBe(2);
        const { data: left } = await db.from("document_edits").select("status").eq("id", items[0].edits[0].id).single();
        expect(left?.status).toBe("pending");
        const { data: stillBatch } = await db.from("documents").select("current_version_id").eq("id", first.id).single();
        expect(stillBatch?.current_version_id).toBe(items[0].version.id);
    });
});
