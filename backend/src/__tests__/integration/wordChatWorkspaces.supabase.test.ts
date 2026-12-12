import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { creatorCanReachWorkspace, resolveStandaloneOrgId } from "../../lib/access";
import { readableChatMessages } from "../../lib/chatReadAccess";
import { findNewAttachmentsOutsideWorkspace } from "../../lib/documentWorkspace";
import { acceptInvitation, createInvitation, createOrg, removeMember } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";
import { deleteAllUserChats } from "../../application/accounts/dataCleanup";
import { buildUserChatsExport } from "../../application/exports/buildJsonExport";
import { createProject } from "../../modules/projects/projects.crud";

// A Word chat born in a firm's workspace (T20), on the REAL stack.
//
// Fixture rule (docs/safe-local-testing.md): the firm, its members and its
// asuntos are created through the app's own services. The Word chat rows and
// the documents are the only direct inserts: a Word chat is made by a model
// turn, which a stack test does not run.
//
// Gated: runs only against a real (local) Supabase stack; see
// backend/scripts/test-stack.sh.
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

maybeDescribe("a Word chat in a firm's workspace", () => {
    let admin: SupabaseClient;
    let db: Db;
    const suffix = randomUUID().slice(0, 8);
    const person: Record<string, { id: string; email: string }> = {};
    let firmId = "";
    let openProject = "";
    let privateProject = "";
    const doc = { open: randomUUID(), privateMatter: randomUUID(), personal: randomUUID() };
    const wordDocument = randomUUID();
    const chat = { firm: randomUUID(), personal: randomUUID(), leaverFirm: randomUUID() };

    const email = (name: string) => `${name}-${suffix}@example.test`;
    async function identity(name: string) {
        const created = await admin.auth.admin.createUser({ email: email(name), password: "StackTest1!", email_confirm: true });
        if (created.error || !created.data.user) throw created.error ?? new Error(`no ${name}`);
        person[name] = { id: created.data.user.id, email: email(name) };
    }
    async function join(name: string) {
        const invited = await createInvitation(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId: firmId, email: person[name].email, role: "member" });
        if (!invited.ok) throw new Error(`invite ${name}: ${JSON.stringify(invited)}`);
        const accepted = await acceptInvitation(db, { userId: person[name].id, userEmail: person[name].email, invitationId: String(invited.invitation.id) });
        if (!accepted.ok) throw new Error(`accept ${name}: ${JSON.stringify(accepted)}`);
    }
    async function matter(name: string, visibility: "organization" | "private") {
        const made = await createProject(db, { userId: person.owner.id, name, cm_number: `CM-${suffix}`, org_id: firmId, visibility });
        if (!made.ok) throw new Error(`project ${name}: ${JSON.stringify(made)}`);
        return String(made.project.id);
    }
    const ids = (rows: { id?: unknown }[]) => rows.map((row) => String(row.id)).sort();

    beforeAll(async () => {
        process.env.SUPABASE_URL ??= url!;
        process.env.SUPABASE_SECRET_KEY ??= serviceKey!;
        admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        db = admin as unknown as Db;
        for (const name of ["owner", "lawyer", "leaver", "outsider"]) await identity(name);
        const org = await createOrg(db, { userId: person.owner.id, name: `Despacho ${suffix}`, userEmail: person.owner.email });
        if (!org.ok) throw new Error(JSON.stringify(org));
        firmId = String(org.org.id);
        await join("lawyer");
        await join("leaver");
        openProject = await matter(`Asunto abierto ${suffix}`, "organization");
        privateProject = await matter(`Asunto privado ${suffix}`, "private");

        const documents = await admin.from("documents").insert([
            { id: doc.open, user_id: person.owner.id, project_id: openProject, org_id: firmId, status: "ready" },
            { id: doc.privateMatter, user_id: person.owner.id, project_id: privateProject, org_id: firmId, status: "ready" },
            { id: doc.personal, user_id: person.lawyer.id, project_id: null, org_id: null, status: "ready" },
        ]);
        expect(documents.error).toBeNull();
        expect((await admin.from("word_documents").insert({ id: wordDocument, user_id: person.lawyer.id, client_document_id: randomUUID() })).error).toBeNull();
        expect(
            (
                await admin.from("word_chats").insert([
                    { id: chat.firm, word_document_id: wordDocument, user_id: person.lawyer.id, org_id: firmId },
                    { id: chat.personal, word_document_id: wordDocument, user_id: person.lawyer.id, org_id: null },
                ])
            ).error,
        ).toBeNull();
        const cites = (id: string, name: string) => [
            { type: "doc_read", filename: name, document_id: id },
        ];
        expect(
            (
                await admin.from("word_chat_messages").insert([
                    { id: randomUUID(), chat_id: chat.firm, role: "user", content: "Resume el asunto abierto", author_user_id: person.lawyer.id, files: [{ document_id: doc.open, filename: "abierto.docx" }] },
                    { id: randomUUID(), chat_id: chat.firm, role: "assistant", content: cites(doc.open, "abierto.docx"), author_user_id: null },
                    { id: randomUUID(), chat_id: chat.firm, role: "assistant", content: cites(doc.privateMatter, "privado.docx"), author_user_id: null },
                    { id: randomUUID(), chat_id: chat.personal, role: "assistant", content: "Sin fuentes" },
                ])
            ).error,
        ).toBeNull();
    }, 180_000);

    afterAll(async () => {
        // A firm cannot be deleted by a query (the database refuses it, below):
        // the stack is disposable.
    });

    it("lets a member start a chat in the firm and refuses a non-member, the firm and Personal alike", async () => {
        expect(await resolveStandaloneOrgId(db, { userId: person.lawyer.id, orgId: firmId })).toEqual({ ok: true, orgId: firmId });
        expect(await resolveStandaloneOrgId(db, { userId: person.lawyer.id, orgId: undefined })).toEqual({ ok: true, orgId: null });
        expect(await resolveStandaloneOrgId(db, { userId: person.outsider.id, orgId: firmId })).toMatchObject({ ok: false });
    });

    it("keeps a firm's document out of a Personal Word chat, and a Personal one out of the firm's", async () => {
        const turn = (document: string, orgId: string | null) =>
            findNewAttachmentsOutsideWorkspace(db, {
                messages: [{ files: [{ document_id: document }] }],
                chatId: null,
                orgId,
                messagesTable: "word_chat_messages",
                storedHistory: "checked",
            });
        expect(await turn(doc.open, firmId)).toEqual([]);
        expect(await turn(doc.open, null)).toEqual([doc.open]);
        expect(await turn(doc.personal, null)).toEqual([]);
        expect(await turn(doc.personal, firmId)).toEqual([doc.personal]);
    });

    it("lets the lawyer read the firm documents they can open and withholds the private matter's answer", async () => {
        const stored = (await admin.from("word_chat_messages").select("*").eq("chat_id", chat.firm).order("created_at")).data ?? [];
        expect(stored).toHaveLength(3);
        const { messages, withheld } = await readableChatMessages(db, { userId: person.lawyer.id, userEmail: person.lawyer.email }, stored, "word_chat_messages", "live");
        // The answer drawn from the asunto the lawyer cannot open stays behind; the other one is served.
        expect(withheld.size).toBe(1);
        const served = messages.filter((message) => !withheld.has(String(message.id)));
        expect(served.some((message) => JSON.stringify(message.content).includes(doc.open))).toBe(true);
        expect(served.some((message) => JSON.stringify(message.content).includes(doc.privateMatter))).toBe(false);
    });

    it("lets a Word chat learn only for its author and, in a firm, only while they are a member", async () => {
        expect((await admin.rpc("memory_source_org_id", { p_surface: "word", p_conversation_id: chat.firm })).data).toBe(firmId);
        expect((await admin.rpc("memory_source_org_id", { p_surface: "word", p_conversation_id: chat.personal })).data).toBeNull();
        const allows = async (actor: string, conversation: string) =>
            (await admin.rpc("memory_source_allows_app_memory", { p_surface: "word", p_conversation_id: conversation, p_actor_user_id: actor, p_project_id: null })).data;
        expect(await allows(person.lawyer.id, chat.firm)).toBe(true);
        expect(await allows(person.lawyer.id, chat.personal)).toBe(true);
        // Not the author's, however the actor is related to the firm.
        expect(await allows(person.owner.id, chat.firm)).toBe(false);
    });

    it("hides a firm's Word chat from an author who has left, and keeps the row", async () => {
        expect((await admin.from("word_chats").insert({ id: chat.leaverFirm, word_document_id: wordDocument, user_id: person.leaver.id, org_id: firmId })).error).toBeNull();
        expect(await creatorCanReachWorkspace(db, person.leaver.id, firmId)).toBe(true);
        const removed = await removeMember(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId: firmId, targetUserId: person.leaver.id });
        expect(removed.ok).toBe(true);
        expect(await creatorCanReachWorkspace(db, person.leaver.id, firmId)).toBe(false);
        expect(await creatorCanReachWorkspace(db, person.leaver.id, null)).toBe(true);
        // The chat stays with the firm: nothing was deleted by the departure.
        expect((await admin.from("word_chats").select("id").eq("id", chat.leaverFirm)).data).toHaveLength(1);
        // It is marked as left with the firm (so being invited back does not recover it) ...
        const left = await admin.from("word_chats").select("archived_at").eq("id", chat.leaverFirm).single();
        expect(left.data?.archived_at).not.toBeNull();
        // ... and the person's Personal Word chats are not touched.
        const personalId = "00000000-0000-4000-8000-0000000000a1";
        expect((await admin.from("word_chats").insert({ id: personalId, word_document_id: wordDocument, user_id: person.leaver.id, org_id: null })).error).toBeNull();
        expect((await admin.from("word_chats").select("archived_at").eq("id", personalId).single()).data?.archived_at).toBeNull();
        await admin.from("word_chats").delete().eq("id", personalId);
    });

    it("exports each Word chat with its own workspace and clears one workspace at a time", async () => {
        const personal = await buildUserChatsExport(db, person.lawyer.id, person.lawyer.email, null);
        expect(ids(personal.word_addin_chats.chats)).toEqual([chat.personal]);
        const firm = await buildUserChatsExport(db, person.lawyer.id, person.lawyer.email, firmId);
        expect(ids(firm.word_addin_chats.chats)).toEqual([chat.firm]);

        // "Delete all" in Personal never reaches the firm's Word chat ...
        await deleteAllUserChats(db, person.lawyer.id, null, person.lawyer.email);
        expect((await admin.from("word_chats").select("id").eq("id", chat.personal)).data).toEqual([]);
        expect((await admin.from("word_chats").select("id").eq("id", chat.firm)).data).toHaveLength(1);
        // ... and the document row stays: one document can hold chats in several workspaces.
        expect((await admin.from("word_documents").select("id").eq("id", wordDocument)).data).toHaveLength(1);
        await deleteAllUserChats(db, person.lawyer.id, firmId, person.lawyer.email);
        expect((await admin.from("word_chats").select("id").eq("id", chat.firm)).data).toEqual([]);
    });

    it("still never deletes a firm: the purge returns 0 and a firm's deletion is refused with 0A000", async () => {
        const purge = await admin.rpc("purge_expired_organizations", { p_limit: 10 });
        expect(purge.error).toBeNull();
        expect(purge.data).toBe(0);
        const removal = await admin.from("organizations").delete().eq("id", firmId);
        expect(removal.error?.code).toBe("0A000");
        const soft = await admin.rpc("soft_delete_organization", { p_org_id: firmId, p_actor_id: person.owner.id });
        expect(soft.error?.code).toBe("0A000");
        expect((await admin.from("organizations").select("id").eq("id", firmId)).data).toHaveLength(1);
    });
});
