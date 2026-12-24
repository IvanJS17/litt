import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkProjectAccess } from "../../lib/access";
import { acceptInvitation, createInvitation, createOrg, removeMember } from "../../lib/orgs";
import { setOrgAccessOverride } from "../../lib/orgAccessOverrides";
import type { Db } from "../../lib/supabase";
import { mattersOf } from "../../modules/email-intake/emailIntake.settings";
import { authorizeMatterMember } from "../../modules/matters/matters.access";
import {
    createRetainerMatter,
    readRetainerTeamSetup,
    setMatterTeam,
} from "../../modules/matters/matters.create";
import { assignMatterOwner, listMattersWithoutOwner } from "../../modules/matters/matters.succession";
import { setMatterRetainer } from "../../modules/matters/matters.retainer";
import { setRetainerCap } from "../../modules/retainer-report/retainer-report.service";
import { createProject, getProjectDetail } from "../../modules/projects/projects.crud";
import { createIntakeRequest } from "../../modules/requests/requests.service";
import { assignPupil, designateMentor, setStage } from "../../modules/training/training.service";
import { eligibleProjects } from "../../modules/whatsapp/whatsapp.projects";

// An iguala made from the app, on the REAL stack (docs/matter-requests.md).
//
// Fixture rule (docs/safe-local-testing.md): every root row is created through
// the app's own service, never by SQL. The firm (createOrg), its members
// (createInvitation + acceptInvitation), the asuntos (createProject), the
// access of a person to one (setOrgAccessOverride), a pupil (designateMentor,
// assignPupil, setStage) and a request (createIntakeRequest) are all app paths.
// The one exception is the sign-in identity (`auth.users`), which belongs to the
// identity provider, so it is created with its admin API.
//
// Gated: runs only against a real (local) Supabase stack; see
// backend/scripts/test-stack.sh.
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

maybeDescribe("an iguala is created from the app", () => {
    let admin: SupabaseClient;
    let db: Db;
    const suffix = randomUUID().slice(0, 8);
    const person: Record<string, { id: string; email: string }> = {};
    let orgId = "";
    let otherOrgId = "";
    const asunto: Record<string, string> = {};

    const email = (name: string) => `${name}-${suffix}@example.test`;
    async function identity(name: string) {
        const created = await admin.auth.admin.createUser({
            email: email(name),
            password: "StackTest1!",
            email_confirm: true,
        });
        if (created.error || !created.data.user) throw created.error ?? new Error(`no ${name}`);
        person[name] = { id: created.data.user.id, email: email(name) };
    }
    async function join(name: string, role: "admin" | "member") {
        const invited = await createInvitation(db, {
            actorId: person.owner.id,
            actorEmail: person.owner.email,
            orgId,
            email: person[name].email,
            role,
        });
        if (!invited.ok) throw new Error(`invite ${name}: ${JSON.stringify(invited)}`);
        const accepted = await acceptInvitation(db, {
            userId: person[name].id,
            userEmail: person[name].email,
            invitationId: String(invited.invitation.id),
        });
        if (!accepted.ok) throw new Error(`accept ${name}: ${JSON.stringify(accepted)}`);
    }
    async function project(owner: string, name: string, visibility: "organization" | "private") {
        const made = await createProject(db, {
            userId: person[owner].id,
            name,
            cm_number: `CM-${suffix}`,
            org_id: orgId,
            visibility,
        });
        if (!made.ok) throw new Error(`project ${name}: ${JSON.stringify(made)}`);
        asunto[name] = String(made.project.id);
        // The app no longer lets a person in training carry what they create (the mentor does);
        // these cases are about legacy data, so the pupil is put back as the carrier by SQL.
        if (owner === "pupil") {
            expect((await admin.from("projects").update({ user_id: person.pupil.id }).eq("id", asunto[name])).error).toBeNull();
            expect((await admin.from("project_org_access_overrides").delete().eq("project_id", asunto[name]).eq("user_id", person.pupil.id)).error).toBeNull();
        }
        return asunto[name];
    }
    const as = (name: string) => ({ userId: person[name].id, userEmail: person[name].email });
    const team = (...rows: [string, string][]) => rows.map(([name, role]) => ({ user_id: person[name].id, role }));
    const matterOf = async (projectId: string) =>
        (await admin.from("matters").select("*").eq("project_id", projectId).maybeSingle()).data as
            | { id: string; workspace_id: string; visibility: string; is_retainer: boolean }
            | null;
    const roster = async (matterId: string) =>
        ((await admin.from("matter_memberships").select("user_id, role, status").eq("matter_id", matterId)).data ??
            []) as { user_id: string; role: string; status: string }[];
    const nameOf = (userId: string) => Object.keys(person).find((key) => person[key].id === userId);

    beforeAll(async () => {
        // Inviting asks the identity service whether the address already has an account.
        process.env.SUPABASE_URL ??= url!;
        process.env.SUPABASE_SECRET_KEY ??= serviceKey!;
        admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        db = admin as unknown as Db;
        for (const name of ["owner", "boss", "lawyer", "colleague", "guest", "mentor", "pupil", "stranger", "leaver", "leaver2"])
            await identity(name);
        const org = await createOrg(db, { userId: person.owner.id, name: `Despacho ${suffix}`, userEmail: person.owner.email });
        if (!org.ok) throw new Error(JSON.stringify(org));
        orgId = String(org.org.id);
        const other = await createOrg(db, { userId: person.stranger.id, name: `Otro ${suffix}`, userEmail: person.stranger.email });
        if (!other.ok) throw new Error(JSON.stringify(other));
        otherOrgId = String(other.org.id);
        await join("boss", "admin");
        for (const name of ["lawyer", "colleague", "guest", "mentor", "pupil", "leaver", "leaver2"]) await join(name, "member");
        // A pupil: the owner names a mentor, the mentor takes the pupil and sets the stage.
        const actor = { actorId: person.owner.id, actorEmail: person.owner.email, orgId };
        expect((await designateMentor(db, { ...actor, userId: person.mentor.id })).ok).toBe(true);
        const mentor = { actorId: person.mentor.id, actorEmail: person.mentor.email, orgId };
        expect((await assignPupil(db, { ...mentor, userId: person.pupil.id })).ok).toBe(true);
        expect((await setStage(db, { ...mentor, userId: person.pupil.id, practice: null, stage: "pasante" })).ok).toBe(true);
    }, 120_000);

    afterAll(async () => {
        // A firm cannot be deleted by a query (the database refuses it), and a
        // member who owns rows cannot be erased here: the stack is disposable.
    });

    it("proposes the owner, the person marking and who already had access — not the whole firm", async () => {
        const open = await project("lawyer", "Asunto abierto", "organization");
        const closed = await project("lawyer", "Asunto cerrado", "private");
        expect((await setOrgAccessOverride(db, { kind: "project", resourceId: closed, orgId, userId: person.guest.id, role: "viewer", assignedBy: person.lawyer.id })).ok).toBe(true);

        const forOpen = await readRetainerTeamSetup(db, { ...as("lawyer"), projectId: open });
        expect(forOpen.ok && forOpen.data.mode).toBe("create");
        if (!forOpen.ok) throw new Error("setup failed");
        expect(forOpen.data.team.map((row) => [nameOf(row.user_id), row.role])).toEqual([["lawyer", "matter_owner"]]);
        // Everyone of the firm is there to add, but nobody is on the team unasked.
        expect(forOpen.data.members.length).toBe(9);

        const forBoss = await readRetainerTeamSetup(db, { ...as("boss"), projectId: open });
        if (!forBoss.ok) throw new Error("admin setup failed");
        expect(forBoss.data.team.map((row) => [nameOf(row.user_id), row.role, row.reason])).toEqual([
            ["lawyer", "matter_owner", "project_owner"],
            ["boss", "editor", "you"],
        ]);

        const forClosed = await readRetainerTeamSetup(db, { ...as("lawyer"), projectId: closed });
        if (!forClosed.ok) throw new Error("closed setup failed");
        expect(forClosed.data.team.map((row) => [nameOf(row.user_id), row.role])).toEqual([
            ["lawyer", "matter_owner"],
            ["guest", "viewer"],
        ]);
    });

    it("refuses a lawyer who does not own the asunto, a pupil and a stranger — and writes nothing", async () => {
        const open = asunto["Asunto abierto"];
        const colleague = await createRetainerMatter(db, { ...as("colleague"), projectId: open, team: team(["colleague", "matter_owner"], ["lawyer", "editor"]) });
        expect(colleague).toMatchObject({ ok: false, kind: "forbidden", code: "retainer_forbidden" });
        expect(await readRetainerTeamSetup(db, { ...as("colleague"), projectId: open })).toMatchObject({ ok: false, code: "retainer_forbidden" });

        const own = await project("pupil", "Asunto del pasante", "private");
        expect(await readRetainerTeamSetup(db, { ...as("pupil"), projectId: own })).toMatchObject({ ok: false, code: "retainer_trainee" });
        expect(await createRetainerMatter(db, { ...as("pupil"), projectId: own, team: team(["pupil", "matter_owner"]) })).toMatchObject({ ok: false, code: "retainer_trainee" });

        expect(await createRetainerMatter(db, { ...as("stranger"), projectId: open, team: team(["lawyer", "matter_owner"]) })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await matterOf(open)).toBeNull();
        expect(await matterOf(own)).toBeNull();
        // Nobody got a workspace out of the refusals.
        expect((await admin.from("workspaces").select("id").eq("organization_id", orgId)).data).toEqual([]);
    });

    it("refuses an invalid team atomically: no matter, no workspace", async () => {
        const open = asunto["Asunto abierto"];
        const bad = async (rows: unknown, code: string) =>
            expect(await createRetainerMatter(db, { ...as("lawyer"), projectId: open, team: rows })).toMatchObject({ ok: false, kind: "validation", code });
        await bad(team(["lawyer", "editor"]), "matter_team_owner_missing");
        await bad(team(["stranger", "matter_owner"], ["lawyer", "matter_owner"]), "matter_team_invalid");
        await bad(team(["colleague", "matter_owner"]), "matter_team_project_owner_missing");
        await bad([...team(["lawyer", "matter_owner"]), ...team(["lawyer", "editor"])], "matter_team_invalid");
        await bad([{ user_id: person.lawyer.id, role: "technical_operator" }], "matter_team_invalid");
        await bad([], "matter_team_invalid");
        expect(await matterOf(open)).toBeNull();
        expect((await admin.from("workspaces").select("id").eq("organization_id", orgId)).data).toEqual([]);
    });

    it("creates the private iguala with its team in one step, and leaves the rest of the firm out", async () => {
        const open = asunto["Asunto abierto"];
        const made = await createRetainerMatter(db, { ...as("lawyer"), projectId: open, team: team(["lawyer", "matter_owner"], ["colleague", "editor"], ["guest", "viewer"]) });
        if (!made.ok) throw new Error(JSON.stringify(made));

        const matter = await matterOf(open);
        expect(matter).toMatchObject({ visibility: "private", is_retainer: true });
        const workspaces = (await admin.from("workspaces").select("id, organization_id").eq("organization_id", orgId)).data ?? [];
        expect(workspaces).toHaveLength(1);
        expect(matter!.workspace_id).toBe(workspaces[0].id);
        expect((await roster(matter!.id)).map((row) => [nameOf(row.user_id), row.role, row.status]).sort()).toEqual([
            ["colleague", "editor", "active"],
            ["guest", "viewer", "active"],
            ["lawyer", "matter_owner", "active"],
        ]);
        // The existing triggers made the asunto private, and the team reaches it with its roles.
        expect((await admin.from("projects").select("visibility").eq("id", open).single()).data?.visibility).toBe("private");
        expect((await checkProjectAccess(open, person.lawyer.id, person.lawyer.email, db)).ok).toBe(true);
        expect((await checkProjectAccess(open, person.colleague.id, person.colleague.email, db)).ok).toBe(true);
        // The firm's owner and admin, and the firm's other members, do not reach it.
        for (const outsider of ["owner", "boss", "mentor", "pupil"])
            expect((await checkProjectAccess(open, person[outsider].id, person[outsider].email, db)).ok, outsider).toBe(false);

        // Solicitudes are reachable: the matter takes a request from its owner.
        const matterId = matter!.id;
        const access = await authorizeMatterMember(db, { ...as("lawyer"), projectId: open, matterId, write: true });
        expect(access).toMatchObject({ ok: true, data: { isRetainer: true, isPrivate: true, role: "matter_owner" } });
        expect(await authorizeMatterMember(db, { ...as("boss"), projectId: open, matterId })).toMatchObject({ ok: false });

        // Audit: insert-only events with ids, no title.
        const events = (await admin.from("audit_events").select("action, detail, project_id").eq("project_id", open).like("action", "matter.%")).data ?? [];
        expect(events.map((event) => event.action).sort()).toEqual(["matter.created", "matter.retainer_marked"]);
        expect(JSON.stringify(events)).not.toContain("Asunto abierto");

        // A second attempt is refused and changes nothing.
        expect(await createRetainerMatter(db, { ...as("lawyer"), projectId: open, team: team(["lawyer", "matter_owner"]) })).toMatchObject({ ok: false, kind: "conflict", code: "matter_exists" });
        expect((await admin.from("matters").select("id").eq("project_id", open)).data).toHaveLength(1);
    });

    it("lets a firm admin who reaches the asunto make it an iguala, reusing the firm's workspace", async () => {
        const second = await project("colleague", "Asunto del colega", "organization");
        const made = await createRetainerMatter(db, { ...as("boss"), projectId: second, team: team(["colleague", "matter_owner"], ["boss", "editor"]) });
        if (!made.ok) throw new Error(JSON.stringify(made));
        const matter = await matterOf(second);
        expect(matter?.is_retainer).toBe(true);
        expect((await admin.from("workspaces").select("id").eq("organization_id", orgId)).data).toHaveLength(1);
        expect((await roster(matter!.id)).map((row) => nameOf(row.user_id)).sort()).toEqual(["boss", "colleague"]);
    });

    it("tells the asunto's detail who may use the switch", async () => {
        const fresh = await project("lawyer", "Asunto para el interruptor", "organization");
        const detailFor = async (name: string, projectId: string) => {
            const detail = await getProjectDetail(db, { projectId, userId: person[name].id, userEmail: person[name].email });
            if (!detail.ok) throw new Error(`no detail for ${name}`);
            return detail.body;
        };
        expect(await detailFor("lawyer", fresh)).toMatchObject({ can_mark_retainer: true });
        expect(await detailFor("boss", fresh)).toMatchObject({ can_mark_retainer: true });
        expect(await detailFor("colleague", fresh)).toMatchObject({ can_mark_retainer: false });
        const iguala = await detailFor("lawyer", asunto["Asunto abierto"]);
        expect(iguala).toMatchObject({ private_matter: true, matter_retainer: true, matter_role: "matter_owner", matter_has_requests: false });
        expect(iguala).not.toHaveProperty("can_mark_retainer");
        expect(await detailFor("colleague", asunto["Asunto abierto"])).toMatchObject({ matter_role: "editor" });
    });

    it("hangs everything on the iguala: email rules and WhatsApp see it", async () => {
        const open = asunto["Asunto abierto"];
        const forLawyer = await mattersOf(db, orgId, person.lawyer.id);
        expect(forLawyer.ok && forLawyer.data.map((row) => row.project_id)).toContain(open);
        const forGuest = await mattersOf(db, orgId, person.guest.id);
        expect(forGuest.ok && forGuest.data.map((row) => row.project_id)).not.toContain(open);

        const groups = await eligibleProjects(db, orgId, person.lawyer.id, person.lawyer.email);
        if (!groups.ok) throw new Error("eligible failed");
        expect(groups.data.find((row) => row.project_id === open)).toMatchObject({ matter_id: (await matterOf(open))!.id });
        const forBoss = await eligibleProjects(db, orgId, person.boss.id, person.boss.email);
        expect(forBoss.ok && forBoss.data.map((row) => row.project_id)).not.toContain(open);
    });

    it("changes the team afterwards, only by the matter owner, always keeping an owner", async () => {
        const open = asunto["Asunto abierto"];
        const matterId = (await matterOf(open))!.id;
        const edit = (name: string, rows: unknown) => setMatterTeam(db, { ...as(name), projectId: open, matterId, team: rows });

        expect(await edit("colleague", team(["colleague", "matter_owner"]))).toMatchObject({ ok: false, kind: "forbidden", code: "matter_owner_required" });
        expect(await edit("boss", team(["boss", "matter_owner"]))).toMatchObject({ ok: false, kind: "not_found" });
        expect(await edit("lawyer", team(["lawyer", "editor"]))).toMatchObject({ ok: false, code: "matter_team_owner_missing" });
        expect(await edit("lawyer", team(["lawyer", "matter_owner"], ["stranger", "editor"]))).toMatchObject({ ok: false, code: "matter_team_invalid" });

        const changed = await edit("lawyer", team(["lawyer", "matter_owner"], ["colleague", "viewer"], ["mentor", "editor"]));
        expect(changed, JSON.stringify(changed)).toMatchObject({ ok: true });
        expect((await roster(matterId)).filter((row) => row.status === "active").map((row) => [nameOf(row.user_id), row.role]).sort()).toEqual([
            ["colleague", "viewer"],
            ["lawyer", "matter_owner"],
            ["mentor", "editor"],
        ]);
        // The person removed loses the asunto at once; the person added reaches it.
        expect((await checkProjectAccess(open, person.guest.id, person.guest.email, db)).ok).toBe(false);
        expect((await checkProjectAccess(open, person.mentor.id, person.mentor.email, db)).ok).toBe(true);
        const events = (await admin.from("audit_events").select("action").eq("project_id", open).eq("action", "matter.team_changed")).data ?? [];
        expect(events).toHaveLength(1);
    });

    it("cannot stop being an iguala with requests; can without them, staying private with its team", async () => {
        const open = asunto["Asunto abierto"];
        const matterId = (await matterOf(open))!.id;
        const request = await createIntakeRequest(db, { ...as("lawyer"), projectId: open, matterId, title: "Revisar contrato" });
        expect(request.ok).toBe(true);
        expect(await setMatterRetainer(db, { ...as("lawyer"), projectId: open, matterId, isRetainer: false })).toMatchObject({ ok: false, kind: "conflict", code: "retainer_has_requests" });
        expect((await matterOf(open))?.is_retainer).toBe(true);
        expect(await getProjectDetail(db, { projectId: open, userId: person.lawyer.id })).toMatchObject({ ok: true, body: { matter_has_requests: true } });

        const second = asunto["Asunto del colega"];
        const secondMatter = (await matterOf(second))!.id;
        expect((await setMatterRetainer(db, { ...as("colleague"), projectId: second, matterId: secondMatter, isRetainer: false })).ok).toBe(true);
        expect(await matterOf(second)).toMatchObject({ is_retainer: false, visibility: "private" });
        expect((await roster(secondMatter)).filter((row) => row.status === "active")).toHaveLength(2);
        expect((await checkProjectAccess(second, person.owner.id, person.owner.email, db)).ok).toBe(false);
        // It no longer takes email rules.
        const rules = await mattersOf(db, orgId, person.colleague.id);
        expect(rules.ok && rules.data.map((row) => row.project_id)).not.toContain(second);
        // Marking it again needs no new team: the matter is already there.
        expect((await setMatterRetainer(db, { ...as("colleague"), projectId: second, matterId: secondMatter, isRetainer: true })).ok).toBe(true);
    });

    // People in training do not decide who reaches a retainer or whether a matter is one
    // (the rule of requests.members.ts, assign_trainee), whatever seat they hold.
    describe("a person in training", () => {
        let withPupil = "";
        let matterId = "";

        it("can be on the team as an editor, never Responsable — in the setup, in creating and in editing", async () => {
            withPupil = await project("lawyer", "Asunto con pasante", "organization");
            expect((await admin.from("projects").select("id").eq("id", withPupil)).data).toHaveLength(1);
            const setup = await readRetainerTeamSetup(db, { ...as("lawyer"), projectId: withPupil });
            if (!setup.ok) throw new Error("setup");
            expect(setup.data.members.find((m) => m.user_id === person.pupil.id)?.in_training).toBe(true);
            expect(setup.data.members.find((m) => m.user_id === person.mentor.id)?.in_training).toBe(false);

            expect(await createRetainerMatter(db, { ...as("lawyer"), projectId: withPupil, team: team(["lawyer", "editor"], ["pupil", "matter_owner"]) })).toMatchObject({ ok: false, kind: "validation", code: "matter_team_trainee_owner" });
            expect(await matterOf(withPupil)).toBeNull();

            const made = await createRetainerMatter(db, { ...as("lawyer"), projectId: withPupil, team: team(["lawyer", "matter_owner"], ["pupil", "editor"]) });
            if (!made.ok) throw new Error(JSON.stringify(made));
            matterId = made.data.matter_id;
            expect(await setMatterTeam(db, { ...as("lawyer"), projectId: withPupil, matterId, team: team(["lawyer", "editor"], ["pupil", "matter_owner"]) })).toMatchObject({ ok: false, code: "matter_team_trainee_owner" });
            expect((await roster(matterId)).find((row) => row.user_id === person.pupil.id)?.role).toBe("editor");
        });

        it("cannot change the team, unmark the iguala or set its cap, even as a legacy matter_owner", async () => {
            // Legacy data the app no longer writes: a pupil promoted to owner by SQL.
            expect((await admin.from("matter_memberships").update({ role: "matter_owner" }).eq("matter_id", matterId).eq("user_id", person.pupil.id)).error).toBeNull();
            const seat = { ...as("pupil"), projectId: withPupil, matterId };
            expect(await setMatterTeam(db, { ...seat, team: team(["pupil", "matter_owner"]) })).toMatchObject({ ok: false, kind: "forbidden", code: "retainer_trainee" });
            expect(await setMatterRetainer(db, { ...seat, isRetainer: false })).toMatchObject({ ok: false, kind: "forbidden", code: "retainer_trainee" });
            expect(await setRetainerCap(db, { ...seat, body: { included_requests: 5 } })).toMatchObject({ ok: false, kind: "forbidden", code: "report_trainee" });
            expect(await readRetainerTeamSetup(db, { ...as("pupil"), projectId: withPupil })).toMatchObject({ ok: false, code: "retainer_trainee" });
            // The database says the same when the service is skipped.
            const direct = await admin.rpc("set_matter_team", { p_actor_id: person.pupil.id, p_matter_id: matterId, p_team: team(["pupil", "matter_owner"]) });
            expect(direct.error?.code).toBe("42501");
            expect(direct.error?.hint).toBe("retainer_trainee");
            expect((await matterOf(withPupil))?.is_retainer).toBe(true);
            const detail = await getProjectDetail(db, { projectId: withPupil, userId: person.pupil.id, userEmail: person.pupil.email });
            expect(detail).toMatchObject({ ok: true, body: { matter_role: "matter_owner", retainer_in_training: true } });
            // The real owner can fix the legacy seat: the pupil goes back to editing.
            expect((await setMatterTeam(db, { ...as("lawyer"), projectId: withPupil, matterId, team: team(["lawyer", "matter_owner"], ["pupil", "editor"]) })).ok).toBe(true);
            expect((await roster(matterId)).find((row) => row.user_id === person.pupil.id)?.role).toBe("editor");
        });

        it("cannot make an iguala of its own asunto, and is told so by the detail", async () => {
            const own = asunto["Asunto del pasante"];
            expect(await createRetainerMatter(db, { ...as("pupil"), projectId: own, team: team(["pupil", "editor"], ["mentor", "matter_owner"]) })).toMatchObject({ ok: false, code: "retainer_trainee" });
            expect(await getProjectDetail(db, { projectId: own, userId: person.pupil.id, userEmail: person.pupil.email })).toMatchObject({
                ok: true,
                body: { can_mark_retainer: false, retainer_in_training: true },
            });
        });

        it("naming a matter owner never names a person in training; a lawyer is fine", async () => {
            const orphan = await project("lawyer", "Asunto sin responsable", "private");
            const made = await createRetainerMatter(db, { ...as("lawyer"), projectId: orphan, team: team(["lawyer", "matter_owner"], ["pupil", "editor"], ["colleague", "editor"]) });
            if (!made.ok) throw new Error(JSON.stringify(made));
            // Legacy state the app no longer produces: a matter left without an active owner.
            expect((await admin.from("matter_memberships").update({ status: "revoked" }).eq("matter_id", made.data.matter_id).eq("user_id", person.lawyer.id)).error).toBeNull();
            const listed = await listMattersWithoutOwner(db, { actorId: person.owner.id, orgId });
            expect(listed.ok && listed.data.map((row) => row.matter_id)).toContain(made.data.matter_id);
            expect(await assignMatterOwner(db, { actorId: person.owner.id, matterId: made.data.matter_id, targetUserId: person.pupil.id })).toMatchObject({ ok: false, kind: "validation", code: "matter_team_trainee_owner" });
            expect((await roster(made.data.matter_id)).find((row) => row.user_id === person.pupil.id)?.role).toBe("editor");
            expect((await assignMatterOwner(db, { actorId: person.owner.id, matterId: made.data.matter_id, targetUserId: person.colleague.id })).ok).toBe(true);
        });

        it("when the Responsable leaves, the next valid person succeeds, never a pupil; with none on the team the firm's successor does", async () => {
            const withLawyer = await project("leaver", "Asunto que hereda un abogado", "private");
            const a = await createRetainerMatter(db, { ...as("leaver"), projectId: withLawyer, team: team(["leaver", "matter_owner"], ["pupil", "editor"], ["colleague", "editor"]) });
            const onlyPupil = await project("leaver2", "Asunto con solo un pasante", "private");
            const b = await createRetainerMatter(db, { ...as("leaver2"), projectId: onlyPupil, team: team(["leaver2", "matter_owner"], ["pupil", "editor"]) });
            if (!a.ok || !b.ok) throw new Error("setup");
            for (const leaver of ["leaver", "leaver2"]) {
                const removed = await removeMember(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, targetUserId: person[leaver].id });
                expect(removed.ok, JSON.stringify(removed)).toBe(true);
            }
            const rosterA = await roster(a.data.matter_id);
            expect(rosterA.find((row) => row.status === "active" && row.role === "matter_owner")?.user_id).toBe(person.colleague.id);
            expect(rosterA.find((row) => row.user_id === person.pupil.id)?.role).toBe("editor");
            const rosterB = await roster(b.data.matter_id);
            // Only the pupil was left on the team: the firm's default successor (its owner) takes it, never the pupil.
            expect(rosterB.filter((row) => row.status === "active" && row.role === "matter_owner").map((row) => row.user_id)).toEqual([person.owner.id]);
            expect(rosterB.find((row) => row.user_id === person.pupil.id)?.role).toBe("editor");
        });

        it("has its asunto marked by an admin or a mentor, who proposes the pupil as editor", async () => {
            const own = asunto["Asunto del pasante"];
            const setup = await readRetainerTeamSetup(db, { ...as("boss"), projectId: own });
            // The admin does not reach a private asunto of a pupil; the pupil shares it first.
            expect(setup.ok).toBe(false);
            expect((await setOrgAccessOverride(db, { kind: "project", resourceId: own, orgId, userId: person.boss.id, role: "editor", assignedBy: person.pupil.id })).ok).toBe(true);
            const proposed = await readRetainerTeamSetup(db, { ...as("boss"), projectId: own });
            if (!proposed.ok) throw new Error(JSON.stringify(proposed));
            expect(proposed.data.team.find((row) => row.user_id === person.pupil.id)).toMatchObject({ role: "editor", reason: "project_owner" });
            expect(await createRetainerMatter(db, { ...as("boss"), projectId: own, team: team(["pupil", "matter_owner"], ["boss", "editor"]) })).toMatchObject({ ok: false, code: "matter_team_trainee_owner" });
            expect((await createRetainerMatter(db, { ...as("boss"), projectId: own, team: team(["pupil", "editor"], ["boss", "matter_owner"]) })).ok).toBe(true);

            const mentorOwn = await project("mentor", "Asunto del mentor", "private");
            expect((await createRetainerMatter(db, { ...as("mentor"), projectId: mentorOwn, team: team(["mentor", "matter_owner"], ["pupil", "editor"]) })).ok).toBe(true);
            // The mentor, not in training, changes that team.
            const mentorMatter = (await matterOf(mentorOwn))!.id;
            expect((await setMatterTeam(db, { ...as("mentor"), projectId: mentorOwn, matterId: mentorMatter, team: team(["mentor", "matter_owner"]) })).ok).toBe(true);
        });
    });

    it("keeps one firm out of another's asuntos", async () => {
        const open = asunto["Asunto abierto"];
        expect(await readRetainerTeamSetup(db, { ...as("stranger"), projectId: open })).toMatchObject({ ok: false, kind: "not_found" });
        expect((await admin.from("workspaces").select("id").eq("organization_id", otherOrgId)).data).toEqual([]);
    });
});
