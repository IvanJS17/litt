import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acceptInvitation, createInvitation, createOrg, removeMember } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";
import { isTrainingMember } from "../../lib/training";
import { decideProfileFacts, getClientProfile, getLineOfBusiness, saveLineOfBusiness } from "../../modules/client-profile/client-profile.service";
import { enableLawAlerts } from "../../modules/law-alerts/lawAlerts.settings";
import { getMatterLawAlerts } from "../../modules/law-alerts/lawAlerts.read";
import { createRetainerMatter } from "../../modules/matters/matters.create";
import { changeProjectCarrier } from "../../modules/projects/projects.carrier";
import { createProject } from "../../modules/projects/projects.crud";
import { assignPupil, designateMentor, getOrgTraining, setStage } from "../../modules/training/training.service";

// «In training» = a stage OR a mentor assigned (owner decision 2026-12-09): one
// definition, public.matter_member_in_training in SQL and isTrainingMember in
// TypeScript. A pupil with a mentor and NO stage is the case under test.
//
// Fixture rule (docs/safe-local-testing.md): every root row is made by the
// app's own services (createOrg, invitations, createProject, designateMentor,
// assignPupil, createRetainerMatter); only the sign-in identity uses the
// identity provider's admin API. Gated: needs the local stack (test-stack.sh).
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

maybeDescribe("a pupil with a mentor and no stage is in training", () => {
    let admin: SupabaseClient;
    let db: Db;
    const suffix = randomUUID().slice(0, 8);
    const person: Record<string, { id: string; email: string }> = {};
    let orgId = "";
    const email = (name: string) => `${name}-${suffix}@example.test`;
    const owner = () => ({ actorId: person.owner.id, actorEmail: person.owner.email, orgId });
    const mentor = () => ({ actorId: person.mentor.id, actorEmail: person.mentor.email, orgId });

    async function identity(name: string) {
        const created = await admin.auth.admin.createUser({ email: email(name), password: "StackTest1!", email_confirm: true });
        if (created.error || !created.data.user) throw created.error ?? new Error(`no ${name}`);
        person[name] = { id: created.data.user.id, email: email(name) };
    }
    async function join(name: string) {
        const invited = await createInvitation(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, email: person[name].email, role: "member" });
        if (!invited.ok) throw new Error(`invite ${name}: ${JSON.stringify(invited)}`);
        const accepted = await acceptInvitation(db, { userId: person[name].id, userEmail: person[name].email, invitationId: String(invited.invitation.id) });
        if (!accepted.ok) throw new Error(`accept ${name}: ${JSON.stringify(accepted)}`);
    }
    async function project(who: string, name: string) {
        const made = await createProject(db, { userId: person[who].id, name, cm_number: `CM-${suffix}`, org_id: orgId, visibility: "organization" });
        if (!made.ok) throw new Error(`project ${name}: ${JSON.stringify(made)}`);
        return made.project as { id: string; user_id: string };
    }

    beforeAll(async () => {
        process.env.SUPABASE_URL ??= url!;
        process.env.SUPABASE_SECRET_KEY ??= serviceKey!;
        admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        db = admin as unknown as Db;
        for (const name of ["owner", "mentor", "pupil", "lawyer", "busy", "responsible", "other", "penalista"]) await identity(name);
        const org = await createOrg(db, { userId: person.owner.id, name: `Despacho ${suffix}`, userEmail: person.owner.email });
        if (!org.ok) throw new Error(JSON.stringify(org));
        orgId = String(org.org.id);
        for (const name of ["mentor", "pupil", "lawyer", "busy", "responsible", "other", "penalista"]) await join(name);
        expect((await designateMentor(db, { ...owner(), userId: person.mentor.id })).ok).toBe(true);
        // The pupil has a mentor and NEVER a stage.
        expect((await assignPupil(db, { ...mentor(), userId: person.pupil.id })).ok).toBe(true);
        expect((await admin.from("training_stages").select("trainee_user_id").eq("org_id", orgId)).data).toEqual([]);
    }, 120_000);

    afterAll(async () => {
        // The stack is disposable; a firm cannot be deleted by a query.
    });

    it("reads as in training in the one TypeScript definition (the SQL function is exercised through the rules below)", async () => {
        expect(await isTrainingMember(db, person.pupil.id, orgId)).toBe(true);
        expect(await isTrainingMember(db, person.lawyer.id, orgId)).toBe(false);
        const overview = await getOrgTraining(db, owner());
        expect(overview.ok && overview.data.in_training).toEqual([person.pupil.id]);
    });

    it("does not carry what they create: the mentor does, and the pupil keeps editor access", async () => {
        const made = await project("pupil", "Asunto del pasante sin etapa");
        expect(made.user_id).toBe(person.mentor.id);
        const access = await admin.from("project_org_access_overrides").select("role").eq("project_id", made.id).eq("user_id", person.pupil.id);
        expect(access.data).toEqual([{ role: "editor" }]);
    });

    it("cannot be designated a mentor", async () => {
        const res = await designateMentor(db, { ...owner(), userId: person.pupil.id });
        expect(res).toMatchObject({ ok: false, kind: "conflict", code: "mentor_is_trainee" });
        const row = await admin.from("training_mentors").select("user_id").eq("org_id", orgId).eq("user_id", person.pupil.id);
        expect(row.data).toEqual([]);
    });

    it("cannot receive an asunto: not by changing the carrier, not by the database function, not as a successor", async () => {
        const asunto = await project("lawyer", "Asunto del abogado");
        const changed = await changeProjectCarrier(db, { ...as("owner"), projectId: asunto.id, body: { user_id: person.pupil.id } });
        expect(changed).toMatchObject({ ok: false, code: "carrier_target_trainee" });
        const direct = await admin.rpc("change_project_carrier", { p_actor_id: person.owner.id, p_project_id: asunto.id, p_target_user_id: person.pupil.id });
        expect(direct.error?.code).toBe("LT004");
        const departing = await removeMember(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, targetUserId: person.lawyer.id, assignTo: person.pupil.id });
        expect(departing).toMatchObject({ ok: false });
        expect((await admin.from("projects").select("user_id").eq("id", asunto.id).single()).data?.user_id).toBe(person.lawyer.id);
    });

    it("assigning a mentor to someone who carries an asunto is refused with 409 and nothing is written", async () => {
        await project("busy", "Asunto de quien no puede ser pasante");
        const res = await assignPupil(db, { ...mentor(), userId: person.busy.id });
        expect(res).toMatchObject({ ok: false, kind: "conflict", code: "trainee_carries_asunto", detail: expect.stringContaining("Hand their asuntos") });
        expect((await admin.from("training_pupils").select("trainee_user_id").eq("org_id", orgId).eq("trainee_user_id", person.busy.id)).data).toEqual([]);
    });

    it("assigning a mentor to the Responsable of an iguala is refused with the same 409", async () => {
        const matter = await project("responsible", "Iguala del responsable");
        const made = await createRetainerMatter(db, { userId: person.responsible.id, userEmail: person.responsible.email, projectId: matter.id, team: [{ user_id: person.responsible.id, role: "matter_owner" }] });
        expect(made.ok, JSON.stringify(made)).toBe(true);
        const res = await assignPupil(db, { ...mentor(), userId: person.responsible.id });
        expect(res).toMatchObject({ ok: false, kind: "conflict", code: "trainee_carries_asunto" });
    });

    it("assigning a mentor to another mentor is refused with 409 trainee_is_mentor", async () => {
        expect((await designateMentor(db, { ...owner(), userId: person.other.id })).ok).toBe(true);
        const res = await assignPupil(db, { ...mentor(), userId: person.other.id });
        expect(res).toMatchObject({ ok: false, kind: "conflict", code: "trainee_is_mentor", detail: "This person is a mentor. Assign their pupils to another mentor first." });
    });

    it("a pasante in one practice area (penal) carries no asunto of another (fiscal): the rule is per person and firm", async () => {
        expect((await assignPupil(db, { ...mentor(), userId: person.penalista.id })).ok).toBe(true);
        expect((await setStage(db, { ...mentor(), userId: person.penalista.id, practice: "penal", stage: "pasante" })).ok).toBe(true);
        const fiscal = await project("lawyer", "Asunto fiscal");
        const changed = await changeProjectCarrier(db, { ...as("owner"), projectId: fiscal.id, body: { user_id: person.penalista.id } });
        expect(changed).toMatchObject({ ok: false, code: "carrier_target_trainee" });
        const own = await project("penalista", "Asunto fiscal creado por el penalista");
        expect(own.user_id).toBe(person.mentor.id);
    });

    // The class rule: a flag the page uses to offer an action (can_write, can_decide, can_switch) is computed with
    // the SAME predicate the server's write uses (isTrainingMember: a stage OR a mentor). A pupil with a mentor and
    // no stage is the case that told the two apart: the form was offered, and refused on save.
    it("every capability flag agrees with what the server then accepts, for a pupil without a stage", async () => {
        const made = await createProject(db, { userId: person.lawyer.id, name: "Iguala con pasante", cm_number: `CM-${suffix}`, org_id: orgId, visibility: "private" });
        if (!made.ok) throw new Error(JSON.stringify(made));
        const projectId = String(made.project.id);
        const retainer = await createRetainerMatter(db, {
            userId: person.lawyer.id, userEmail: person.lawyer.email, projectId,
            team: [{ user_id: person.lawyer.id, role: "matter_owner" }, { user_id: person.pupil.id, role: "editor" }],
        });
        if (!retainer.ok) throw new Error(JSON.stringify(retainer));
        const matterId = retainer.data.matter_id;
        const scope = (name: string) => ({ ...as(name), projectId, matterId });
        const refused = { ok: false, kind: "forbidden", code: "retainer_trainee" };

        // giro y materias
        expect(await getLineOfBusiness(db, scope("pupil"))).toMatchObject({ ok: true, data: { can_write: false } });
        expect(await saveLineOfBusiness(db, { ...scope("pupil"), body: { giro: "x", materias: ["civil"] } })).toMatchObject(refused);
        expect(await getLineOfBusiness(db, scope("lawyer"))).toMatchObject({ ok: true, data: { can_write: true } });
        expect(await saveLineOfBusiness(db, { ...scope("lawyer"), body: { giro: "x", materias: ["civil"] } })).toMatchObject({ ok: true });

        // the client's profile: deciding a fact
        expect(await getClientProfile(db, scope("pupil"))).toMatchObject({ ok: true, data: { can_decide: false } });
        expect(await decideProfileFacts(db, { ...scope("pupil"), body: { action: "confirm", factIds: [] } })).toMatchObject(refused);
        expect(await getClientProfile(db, scope("lawyer"))).toMatchObject({ ok: true, data: { can_decide: true } });

        // Cambios de ley: the switch and deciding an alert
        expect(await getMatterLawAlerts(db, scope("pupil"))).toMatchObject({ ok: true, data: { can_switch: false, can_write: false } });
        expect(await enableLawAlerts(db, scope("pupil"))).toMatchObject(refused);
        expect(await getMatterLawAlerts(db, scope("lawyer"))).toMatchObject({ ok: true, data: { can_switch: true, can_write: true } });
    });

    function as(name: string) {
        return { userId: person[name].id, userEmail: person[name].email };
    }
});
