import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { createInvitation, acceptInvitation, createOrg } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";
import { hashWhatsappSender } from "../../lib/whatsappSender";
import {
    addClientAuthorizedPerson,
    getClientAuthorizedPeople,
    isAuthorizedClientSender,
    reconfirmClientAuthorizedPerson,
    removeClientAuthorizedPerson,
} from "../../modules/client-library/client-library.service";
import { createRetainerMatter } from "../../modules/matters/matters.create";
import { createProject } from "../../modules/projects/projects.crud";
import { assignPupil, designateMentor, setStage } from "../../modules/training/training.service";

// The client's authorized people and the client library's record, on the REAL stack (docs/client-library.md):
// the migrations' constraints, the insert-only guard, the privileges of the table, and the select policy of
// client_library_events that must refuse a person in training as the API does.
//
// Fixture rule (docs/safe-local-testing.md): the firm, its members, the asunto, the iguala and the pupil are
// created through the app's own services; only the sign-in identity uses the identity provider's admin API.
// The records are insert-only, so nothing is cleaned up: each run uses a firm of its own.
//
// Gated like the other *.supabase.test.ts: runs only against a real (local) Supabase stack, which CI starts in
// the stack-tests workflow (backend/scripts/test-stack.sh locally).
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_TEST_ANON_KEY;
const maybeDescribe = url && serviceKey && anonKey ? describe : describe.skip;

maybeDescribe("the client's authorized people", () => {
    let admin: SupabaseClient;
    let db: Db;
    const suffix = randomUUID().slice(0, 8);
    const person: Record<string, { id: string; email: string }> = {};
    let orgId = "";
    let projectId = "";
    let matterId = "";
    const as = (name: string) => ({ userId: person[name].id, userEmail: person[name].email, projectId });
    const sender = "5215512345678@s.whatsapp.net";

    async function identity(name: string) {
        const email = `${name}-${suffix}@example.test`;
        const created = await admin.auth.admin.createUser({ email, password: "StackTest1!", email_confirm: true });
        if (created.error || !created.data.user) throw created.error ?? new Error(`no ${name}`);
        person[name] = { id: created.data.user.id, email };
    }
    async function join(name: string) {
        const invited = await createInvitation(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, email: person[name].email, role: "member" });
        if (!invited.ok) throw new Error(`invite ${name}: ${JSON.stringify(invited)}`);
        const accepted = await acceptInvitation(db, { userId: person[name].id, userEmail: person[name].email, invitationId: String(invited.invitation.id) });
        if (!accepted.ok) throw new Error(`accept ${name}: ${JSON.stringify(accepted)}`);
    }
    async function signedIn(name: string) {
        const client = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        const session = await client.auth.signInWithPassword({ email: person[name].email, password: "StackTest1!" });
        if (session.error) throw session.error;
        return client;
    }

    beforeAll(async () => {
        process.env.SUPABASE_URL ??= url!;
        process.env.SUPABASE_SECRET_KEY ??= serviceKey!;
        admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        db = admin as unknown as Db;
        for (const name of ["owner", "lawyer", "viewer", "pupil", "stranger"]) await identity(name);
        const org = await createOrg(db, { userId: person.owner.id, name: `Despacho ${suffix}`, userEmail: person.owner.email });
        if (!org.ok) throw new Error(JSON.stringify(org));
        orgId = String(org.org.id);
        for (const name of ["lawyer", "viewer", "pupil"]) await join(name);
        // A pupil: the lawyer is named mentor by the owner, takes the pupil and sets the stage.
        expect((await designateMentor(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, userId: person.lawyer.id })).ok).toBe(true);
        const mentor = { actorId: person.lawyer.id, actorEmail: person.lawyer.email, orgId };
        expect((await assignPupil(db, { ...mentor, userId: person.pupil.id })).ok).toBe(true);
        expect((await setStage(db, { ...mentor, userId: person.pupil.id, practice: null, stage: "pasante" })).ok).toBe(true);

        const made = await createProject(db, { userId: person.owner.id, name: `Iguala ${suffix}`, cm_number: `CM-${suffix}`, org_id: orgId, visibility: "private" });
        if (!made.ok) throw new Error(JSON.stringify(made));
        projectId = String(made.project.id);
        const retainer = await createRetainerMatter(db, {
            userId: person.owner.id,
            userEmail: person.owner.email,
            projectId,
            team: [
                { user_id: person.owner.id, role: "matter_owner" },
                { user_id: person.lawyer.id, role: "editor" },
                { user_id: person.viewer.id, role: "viewer" },
                { user_id: person.pupil.id, role: "editor" },
            ],
        });
        if (!retainer.ok) throw new Error(JSON.stringify(retainer));
        matterId = retainer.data.matter_id;
    }, 180_000);

    it("a lawyer of the matter authorizes a person: only the hashes and the last four digits reach the database", async () => {
        const added = await addClientAuthorizedPerson(db, { ...as("lawyer"), body: { name: "Ana Pérez", role_title: "Directora", whatsapp_number: "+52 1 55 1234 5678" } });
        if (!added.ok) throw new Error(JSON.stringify(added));
        expect(added.data).toMatchObject({ name: "Ana Pérez", phone_last4: "5678", status: "active", added_by: person.lawyer.id });
        const rows = (await admin.from("client_authorized_events").select("*").eq("matter_id", matterId)).data ?? [];
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows)).not.toContain("5512345678");
        expect(rows[0].phone_hashes).toContain(hashWhatsappSender(orgId, sender));
        // The sender W-3 keeps under that hash is authorized; a stranger, another matter and another firm are not.
        expect(await isAuthorizedClientSender(db, projectId, hashWhatsappSender(orgId, sender))).toBe(true);
        expect(await isAuthorizedClientSender(db, projectId, hashWhatsappSender(orgId, "5215512345679@s.whatsapp.net"))).toBe(false);
        expect(await isAuthorizedClientSender(db, projectId, hashWhatsappSender(randomUUID(), sender))).toBe(false);
        expect(await isAuthorizedClientSender(db, randomUUID(), hashWhatsappSender(orgId, sender))).toBe(false);
        // The same number again, typed another way, is the same person.
        const again = await addClientAuthorizedPerson(db, { ...as("owner"), body: { name: "Otra", whatsapp_number: "55 1234 5678" } });
        expect(again).toMatchObject({ ok: false, code: "client_person_duplicate" });
    });

    it("reconfirms, lists and removes; a removal counts at once", async () => {
        const listed = await getClientAuthorizedPeople(db, as("viewer"));
        if (!listed.ok) throw new Error(JSON.stringify(listed));
        expect(listed.data).toMatchObject({ retainer: true, can_write: false });
        expect(listed.data.people).toHaveLength(1);
        const personId = listed.data.people[0].person_id;
        const done = await reconfirmClientAuthorizedPerson(db, { ...as("lawyer"), personId });
        expect(done.ok && done.data.status).toBe("active");
        expect(await removeClientAuthorizedPerson(db, { ...as("viewer"), personId })).toMatchObject({ ok: false, code: "matter_write_required" });
        const removed = await removeClientAuthorizedPerson(db, { ...as("owner"), personId });
        expect(removed.ok && removed.data.changed).toBe(true);
        expect(await isAuthorizedClientSender(db, projectId, hashWhatsappSender(orgId, sender))).toBe(false);
        expect((await admin.from("client_authorized_events").select("action").eq("matter_id", matterId).order("seq")).data?.map((row) => row.action)).toEqual(["added", "reconfirmed", "removed"]);
    });

    it("a person in training and a stranger do nothing and read nothing through the API", async () => {
        expect(await addClientAuthorizedPerson(db, { ...as("pupil"), body: { name: "X", whatsapp_number: "5511112222" } })).toMatchObject({ ok: false, code: "client_library_trainee" });
        expect(await getClientAuthorizedPeople(db, as("pupil"))).toMatchObject({ ok: false, code: "client_library_trainee" });
        expect(await getClientAuthorizedPeople(db, as("stranger"))).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("the table is insert-only, takes only well-formed rows, and names a person already added to the same matter", async () => {
        const person_id = randomUUID();
        const added = { matter_id: matterId, person_id, action: "added", person_name: "Beto", phone_hashes: ["a".repeat(32)], phone_last4: "0000", actor_user_id: person.lawyer.id };
        expect((await admin.from("client_authorized_events").insert(added)).error).toBeNull();
        const refused = async (row: Record<string, unknown>) => (await admin.from("client_authorized_events").insert({ ...added, person_id: randomUUID(), ...row })).error;
        // A number in the clear, a wrong hash, a name that is empty, and a description on a removal.
        expect(await refused({ phone_hashes: ["+5215512345678"] })).not.toBeNull();
        expect(await refused({ phone_hashes: ["g".repeat(32)] })).not.toBeNull();
        expect(await refused({ person_name: "" })).not.toBeNull();
        expect(await refused({ action: "removed" })).not.toBeNull();
        expect(await refused({ person_id, action: "added" })).not.toBeNull();
        expect((await admin.from("client_authorized_events").insert({ matter_id: matterId, person_id: randomUUID(), action: "removed", actor_user_id: person.lawyer.id })).error?.message).toContain("not added");
        expect((await admin.from("client_authorized_events").update({ action: "removed" }).eq("person_id", person_id)).error).not.toBeNull();
        expect((await admin.from("client_authorized_events").delete().eq("person_id", person_id)).error).not.toBeNull();
        expect((await admin.from("client_authorized_events").select("id").eq("person_id", person_id)).data).toHaveLength(1);
    });

    it("the browser role reads nothing of the people, and the events of the library only when it is allowed to read the library", async () => {
        const event = { matter_id: matterId, document_id: randomUUID(), version_id: randomUUID(), version_revision: randomUUID(), action: "marked", actor_user_id: person.lawyer.id };
        expect((await admin.from("client_library_events").insert(event)).error).toBeNull();

        const lawyer = await signedIn("lawyer");
        const pupil = await signedIn("pupil");
        const stranger = await signedIn("stranger");
        const count = async (client: SupabaseClient) => (await client.from("client_library_events").select("id").eq("matter_id", matterId)).data?.length ?? 0;
        expect(await count(lawyer)).toBe(1);
        // The pupil is on the matter's roster; the API refuses them, and so does the policy.
        expect(await count(pupil)).toBe(0);
        expect(await count(stranger)).toBe(0);

        for (const client of [lawyer, pupil]) {
            const read = await client.from("client_authorized_events").select("id");
            expect(read.error?.code).toBe("42501");
            expect((await client.from("client_authorized_events").insert({ matter_id: matterId, person_id: randomUUID(), action: "removed" })).error).not.toBeNull();
        }
    });
});
