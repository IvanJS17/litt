import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acceptInvitation, createInvitation, createOrg } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";
import { getLineOfBusiness, saveLineOfBusiness } from "../../modules/client-profile/client-profile.service";
import { createRetainerMatter } from "../../modules/matters/matters.create";
import { createProject } from "../../modules/projects/projects.crud";
import { assignPupil, designateMentor, setStage } from "../../modules/training/training.service";

// The client's giro and materias in the iguala's ficha, on the REAL stack
// (docs/client-profile.md). Fixture rule (docs/safe-local-testing.md): the firm,
// its members, the asunto, the pupil and the iguala are made through the app's
// own services; only the sign-in identity (auth.users) is made with the
// identity provider's admin API. Gated: runs only against a local Supabase
// stack (backend/scripts/test-stack.sh).
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

maybeDescribe("the client's giro and materias in the ficha of an iguala", () => {
    let admin: SupabaseClient;
    let db: Db;
    const suffix = randomUUID().slice(0, 8);
    const person: Record<string, { id: string; email: string }> = {};
    let orgId = "";
    let projectId = "";
    let matterId = "";
    let otherProjectId = "";
    let otherMatterId = "";

    const email = (name: string) => `${name}-${suffix}@example.test`;
    async function identity(name: string) {
        const created = await admin.auth.admin.createUser({ email: email(name), password: "StackTest1!", email_confirm: true });
        if (created.error || !created.data.user) throw created.error ?? new Error(`no ${name}`);
        person[name] = { id: created.data.user.id, email: email(name) };
    }
    async function join(name: string, role: "admin" | "member") {
        const invited = await createInvitation(db, {
            actorId: person.owner.id, actorEmail: person.owner.email, orgId, email: person[name].email, role,
        });
        if (!invited.ok) throw new Error(`invite ${name}: ${JSON.stringify(invited)}`);
        const accepted = await acceptInvitation(db, {
            userId: person[name].id, userEmail: person[name].email, invitationId: String(invited.invitation.id),
        });
        if (!accepted.ok) throw new Error(`accept ${name}: ${JSON.stringify(accepted)}`);
    }
    async function iguala(name: string, team: [string, string][]) {
        const made = await createProject(db, {
            userId: person.lawyer.id, name, cm_number: `CM-${suffix}`, org_id: orgId, visibility: "private",
        });
        if (!made.ok) throw new Error(`project ${name}: ${JSON.stringify(made)}`);
        const project = String(made.project.id);
        const retainer = await createRetainerMatter(db, {
            userId: person.lawyer.id, userEmail: person.lawyer.email, projectId: project,
            team: team.map(([who, role]) => ({ user_id: person[who].id, role })),
        });
        if (!retainer.ok) throw new Error(`iguala ${name}: ${JSON.stringify(retainer)}`);
        return { project, matter: retainer.data.matter_id };
    }
    const as = (name: string) => ({ userId: person[name].id, userEmail: person[name].email, projectId, matterId });
    const stored = async () =>
        (await admin.from("matter_client_line_of_business").select("*").eq("matter_id", matterId).maybeSingle()).data as
            | { giro: string | null; materias: string[]; updated_by: string }
            | null;
    const audits = async () =>
        ((await admin.from("audit_events").select("user_id, action, project_id, detail").eq("project_id", projectId)
            .eq("action", "client_profile.line_of_business_set").order("created_at")).data ?? []) as
            { user_id: string; action: string; project_id: string; detail: Record<string, unknown> }[];

    beforeAll(async () => {
        process.env.SUPABASE_URL ??= url!;
        process.env.SUPABASE_SECRET_KEY ??= serviceKey!;
        admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        db = admin as unknown as Db;
        for (const name of ["owner", "lawyer", "editor", "viewer", "mentor", "pupil", "bystander", "stranger"])
            await identity(name);
        const org = await createOrg(db, { userId: person.owner.id, name: `Despacho ${suffix}`, userEmail: person.owner.email });
        if (!org.ok) throw new Error(JSON.stringify(org));
        orgId = String(org.org.id);
        const other = await createOrg(db, { userId: person.stranger.id, name: `Otro ${suffix}`, userEmail: person.stranger.email });
        if (!other.ok) throw new Error(JSON.stringify(other));
        for (const name of ["lawyer", "editor", "viewer", "mentor", "pupil", "bystander"]) await join(name, "member");
        const actor = { actorId: person.owner.id, actorEmail: person.owner.email, orgId };
        expect((await designateMentor(db, { ...actor, userId: person.mentor.id })).ok).toBe(true);
        const mentor = { actorId: person.mentor.id, actorEmail: person.mentor.email, orgId };
        expect((await assignPupil(db, { ...mentor, userId: person.pupil.id })).ok).toBe(true);
        expect((await setStage(db, { ...mentor, userId: person.pupil.id, practice: null, stage: "pasante" })).ok).toBe(true);

        ({ project: projectId, matter: matterId } = await iguala("Iguala con giro", [
            ["lawyer", "matter_owner"], ["editor", "editor"], ["viewer", "viewer"], ["pupil", "editor"],
        ]));
        ({ project: otherProjectId, matter: otherMatterId } = await iguala("Otra iguala", [["lawyer", "matter_owner"]]));
    }, 180_000);

    afterAll(async () => {
        // A firm cannot be deleted by a query: the stack is disposable.
    });

    it("starts empty and not ready for the radar", async () => {
        const read = await getLineOfBusiness(db, as("lawyer"));
        expect(read).toMatchObject({
            ok: true,
            data: { retainer: true, can_write: true, giro: null, materias: [], has_law_alert_profile: false, captured_by: null, captured_at: null },
        });
    });

    it("saves what the lawyer wrote, says who and when, and audits it", async () => {
        const saved = await saveLineOfBusiness(db, {
            ...as("lawyer"), body: { giro: "  distribución de herramienta  ", materias: ["fiscal", "mercantil"] },
        });
        if (!saved.ok) throw new Error(JSON.stringify(saved));
        expect(saved.data).toMatchObject({
            giro: "distribución de herramienta",
            materias: ["mercantil", "fiscal"],
            has_law_alert_profile: true,
            captured_by: { user_id: person.lawyer.id },
        });
        expect(Number.isNaN(Date.parse(saved.data.captured_at!))).toBe(false);

        const read = await getLineOfBusiness(db, as("viewer"));
        expect(read).toMatchObject({ ok: true, data: { giro: "distribución de herramienta", materias: ["mercantil", "fiscal"], can_write: false } });
        expect(await stored()).toMatchObject({ giro: "distribución de herramienta", materias: ["mercantil", "fiscal"], updated_by: person.lawyer.id });

        const rows = await audits();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ user_id: person.lawyer.id, project_id: projectId });
        expect(rows[0].detail).toMatchObject({ matter_id: matterId, materias: ["mercantil", "fiscal"] });
    });

    it("lets an editor replace it, and the audit trail keeps both saves", async () => {
        const saved = await saveLineOfBusiness(db, { ...as("editor"), body: { giro: "restaurantes", materias: ["salud"] } });
        expect(saved).toMatchObject({ ok: true, data: { giro: "restaurantes", materias: ["salud"], captured_by: { user_id: person.editor.id } } });
        expect(await stored()).toMatchObject({ giro: "restaurantes", materias: ["salud"] });
        expect((await audits()).map((row) => row.user_id)).toEqual([person.lawyer.id, person.editor.id]);
    });

    it("accepts only the materias of the closed list and nothing else in the body", async () => {
        for (const body of [
            { giro: "x", materias: ["agrario"] },
            { giro: "x", materias: ["educación"] },
            { giro: "x", materias: "civil" },
            { giro: "x", materias: ["civil"], captured_by: person.owner.id },
        ]) {
            expect(await saveLineOfBusiness(db, { ...as("lawyer"), body })).toMatchObject({ ok: false, kind: "validation", code: "invalid_line_of_business" });
        }
        expect(await stored()).toMatchObject({ giro: "restaurantes", materias: ["salud"] });
        expect(await audits()).toHaveLength(2);
    });

    it("bounds the giro at 120 characters", async () => {
        expect(await saveLineOfBusiness(db, { ...as("lawyer"), body: { giro: "a".repeat(121), materias: ["civil"] } })).toMatchObject({
            ok: false, kind: "validation", code: "invalid_line_of_business",
        });
        expect(await saveLineOfBusiness(db, { ...as("lawyer"), body: { giro: "a".repeat(120), materias: ["civil"] } })).toMatchObject({ ok: true });
        // The database holds the same bound and the same closed list.
        expect((await admin.from("matter_client_line_of_business").update({ giro: "a".repeat(121) }).eq("matter_id", matterId)).error).not.toBeNull();
        expect((await admin.from("matter_client_line_of_business").update({ materias: ["agrario"] }).eq("matter_id", matterId)).error).not.toBeNull();
    });

    it("refuses a viewer", async () => {
        expect(await saveLineOfBusiness(db, { ...as("viewer"), body: { giro: "x", materias: ["civil"] } })).toMatchObject({
            ok: false, kind: "forbidden", code: "matter_write_required",
        });
    });

    it("lets a person in training read it and refuses to let them write, on the server", async () => {
        const before = await stored();
        const read = await getLineOfBusiness(db, as("pupil"));
        expect(read).toMatchObject({ ok: true, data: { can_write: false, giro: "a".repeat(120) } });
        expect(await saveLineOfBusiness(db, { ...as("pupil"), body: { giro: "otro", materias: ["penal"] } })).toMatchObject({
            ok: false, kind: "forbidden", code: "retainer_trainee",
        });
        expect(await stored()).toEqual(before);
    });

    it("shows nothing to, and takes nothing from, a firm member outside the team, the firm's owner without a seat and a stranger", async () => {
        const before = await stored();
        const body = { giro: "intruso", materias: ["penal"] };
        for (const who of ["bystander", "owner", "stranger"]) {
            expect(await getLineOfBusiness(db, as(who))).toMatchObject({ ok: false, kind: "not_found" });
            expect(await saveLineOfBusiness(db, { ...as(who), body })).toMatchObject({ ok: false, kind: "not_found" });
        }
        // The matter of another iguala is not reached through this one's address.
        expect(await getLineOfBusiness(db, { ...as("lawyer"), matterId: otherMatterId })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await getLineOfBusiness(db, { ...as("lawyer"), projectId: otherProjectId })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await stored()).toEqual(before);
        expect(await audits()).toHaveLength(3);
    });

    it("keeps each iguala's own giro", async () => {
        const read = await getLineOfBusiness(db, { ...as("lawyer"), projectId: otherProjectId, matterId: otherMatterId });
        expect(read).toMatchObject({ ok: true, data: { giro: null, materias: [], has_law_alert_profile: false } });
    });
});
