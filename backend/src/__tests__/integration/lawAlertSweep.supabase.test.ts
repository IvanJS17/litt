import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acceptInvitation, createInvitation, createOrg, removeMember } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";
import { saveLineOfBusiness } from "../../modules/client-profile/client-profile.service";
import {
  acceptLawAlert,
  disableLawAlerts,
  dismissLawAlert,
  enableLawAlerts,
  getLawAlertSettings,
  lawAlertStatusFor,
  runLawAlertSweep,
  type DofNotice,
} from "../../modules/law-alerts/lawAlerts.service";
import { mexicoCityDay } from "../../modules/law-alerts/lawAlerts.days";
import { createRetainerMatter } from "../../modules/matters/matters.create";
import { createProject } from "../../modules/projects/projects.crud";
import { assignPupil, designateMentor, setStage } from "../../modules/training/training.service";

// «Cambios de ley», slice N3, on the REAL stack: the iguala's switch and its
// titular, the daily sweep over the real tables, the alerts, the decisions and
// the status. Fixture rule (docs/safe-local-testing.md): the firm, its members,
// the asuntos, the pupil and the igualas are made through the app's own
// services; only the sign-in identity (auth.users) is made with the identity
// provider's admin API. ContextLex MX, its coverage list and Jev are fakes: no
// real service is ever called. Gated: runs only against a local Supabase stack.
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const maybeDescribe = url && serviceKey ? describe : describe.skip;

maybeDescribe("law alerts: switch, sweep, alerts and status", () => {
    let admin: SupabaseClient;
    let db: Db;
    const suffix = randomUUID().slice(0, 8);
    const person: Record<string, { id: string; email: string }> = {};
    let orgId = "";
    const igualas: Record<string, { project: string; matter: string }> = {};
    const today = mexicoCityDay(new Date());
    const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

    const email = (name: string) => `${name}-${suffix}@example.test`;
    async function identity(name: string) {
        const created = await admin.auth.admin.createUser({ email: email(name), password: "StackTest1!", email_confirm: true });
        if (created.error || !created.data.user) throw created.error ?? new Error(`no ${name}`);
        person[name] = { id: created.data.user.id, email: email(name) };
    }
    async function join(name: string, role: "admin" | "member") {
        const invited = await createInvitation(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, email: person[name].email, role });
        if (!invited.ok) throw new Error(`invite ${name}: ${JSON.stringify(invited)}`);
        const accepted = await acceptInvitation(db, { userId: person[name].id, userEmail: person[name].email, invitationId: String(invited.invitation.id) });
        if (!accepted.ok) throw new Error(`accept ${name}: ${JSON.stringify(accepted)}`);
    }
    async function iguala(key: string, team: [string, string][], profile: boolean, creator = "lawyer") {
        const made = await createProject(db, { userId: person[creator].id, name: `Iguala ${key}`, cm_number: `CM-${suffix}-${key}`, org_id: orgId, visibility: "private" });
        if (!made.ok) throw new Error(`project ${key}: ${JSON.stringify(made)}`);
        const project = String(made.project.id);
        const retainer = await createRetainerMatter(db, {
            userId: person[creator].id, userEmail: person[creator].email, projectId: project,
            team: team.map(([who, role]) => ({ user_id: person[who].id, role })),
        });
        if (!retainer.ok) throw new Error(`iguala ${key}: ${JSON.stringify(retainer)}`);
        igualas[key] = { project, matter: retainer.data.matter_id };
        if (profile) {
            const saved = await saveLineOfBusiness(db, {
                userId: person[creator].id, userEmail: person[creator].email, projectId: project, matterId: retainer.data.matter_id,
                body: { giro: "distribución de herramienta", materias: ["fiscal", "mercantil"] },
            });
            if (!saved.ok) throw new Error(`giro ${key}: ${JSON.stringify(saved)}`);
        }
    }
    const as = (name: string, key: string) => ({ userId: person[name].id, userEmail: person[name].email, projectId: igualas[key].project, matterId: igualas[key].matter });
    const settings = async (key: string) =>
        (await admin.from("matter_law_alert_settings").select("*").eq("matter_id", igualas[key].matter).maybeSingle()).data as
            | { enabled: boolean; titular_user_id: string; since_date: string; enabled_at: string; org_id: string }
            | null;
    const audits = async (action: string) =>
        ((await admin.from("audit_events").select("user_id, action, detail").eq("org_id", orgId).eq("action", action).order("created_at")).data ?? []) as
            { user_id: string; action: string; detail: Record<string, unknown> }[];
    const alertsOf = async (key: string) =>
        ((await admin.from("law_alerts").select("id, classification, status, materia, outside_materias, notice_id, law_alert_notices(event_key, title)").eq("matter_id", igualas[key].matter).order("created_at")).data ?? []) as unknown as
            { id: string; classification: string; status: string; materia: string | null; outside_materias: boolean; law_alert_notices: { event_key: string; title: string } }[];

    const notice = (key: string, published: string, over: Partial<DofNotice> = {}): DofNotice => ({
        event_key: key, title: `Decreto ${key}`, published_at: published, effective_from: null, effective_rule: null, status: "detected",
        work: null, official_title: null, notice_url: `https://www.dof.gob.mx/${key}`, official: true, ...over,
    });
    function fetcher(byUser: Record<string, DofNotice[] | "quota">) {
        const calls: { userId: string; since: string }[] = [];
        const fetchNotices = (async (input: { userId: string; since: string }) => {
            calls.push({ userId: input.userId, since: input.since });
            const own = byUser[input.userId] ?? [];
            const query = { since: input.since, limit: 100, offset: 0, work: null, status: null };
            if (own === "quota") return { ok: true, data: { status: "failed", run_id: "r", query, code: "quota", label: "quota" } };
            return { ok: true, data: { status: "ok", run_id: "r", query, total: own.length, has_more: false, notices: own } };
        }) as never;
        return { fetchNotices, calls };
    }
    const classify = vi.fn(async () => "tal_vez" as const);
    const sweep = (deps: Parameters<typeof runLawAlertSweep>[2]) => runLawAlertSweep(db, orgId, { classify, lookupMateria: async () => null, ...deps });

    beforeAll(async () => {
        process.env.SUPABASE_URL ??= url!;
        process.env.SUPABASE_SECRET_KEY ??= serviceKey!;
        vi.stubEnv("LITT_LEGAL_SOURCES", "contextlex-mx=https://contextlex.test/mcp");
        admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
        db = admin as unknown as Db;
        for (const name of ["owner", "lawyer", "lawyer2", "orgadmin", "editor", "viewer", "mentor", "pupil", "bystander", "stranger"]) await identity(name);
        const org = await createOrg(db, { userId: person.owner.id, name: `Despacho ${suffix}`, userEmail: person.owner.email });
        if (!org.ok) throw new Error(JSON.stringify(org));
        orgId = String(org.org.id);
        const other = await createOrg(db, { userId: person.stranger.id, name: `Otro ${suffix}`, userEmail: person.stranger.email });
        if (!other.ok) throw new Error(JSON.stringify(other));
        for (const name of ["lawyer", "lawyer2", "editor", "viewer", "mentor", "pupil", "bystander"]) await join(name, "member");
        await join("orgadmin", "admin");
        const actor = { actorId: person.owner.id, actorEmail: person.owner.email, orgId };
        expect((await designateMentor(db, { ...actor, userId: person.mentor.id })).ok).toBe(true);
        const mentor = { actorId: person.mentor.id, actorEmail: person.mentor.email, orgId };
        expect((await assignPupil(db, { ...mentor, userId: person.pupil.id })).ok).toBe(true);
        expect((await setStage(db, { ...mentor, userId: person.pupil.id, practice: null, stage: "pasante" })).ok).toBe(true);

        // A: Responsable lawyer; an org admin, an editor, a viewer and the pupil on the team. B: Responsable lawyer2.
        await iguala("A", [["lawyer", "matter_owner"], ["orgadmin", "editor"], ["editor", "editor"], ["viewer", "viewer"], ["pupil", "editor"]], true);
        await iguala("B", [["lawyer2", "matter_owner"], ["editor", "editor"]], true, "lawyer2");
        await iguala("C", [["lawyer", "matter_owner"], ["orgadmin", "editor"]], true);
        await iguala("D", [["lawyer", "matter_owner"]], false); // no giro, no materias
        const switchOn = await admin.from("organizations").update({ legal_sources_enabled: true }).eq("id", orgId);
        if (switchOn.error) throw switchOn.error;
    }, 240_000);

    afterAll(() => vi.unstubAllEnvs());

    describe("turning the radar on and off", () => {
        it("is refused to everyone who is not the Responsable or an org owner/admin on the team, and to a trainee", async () => {
            for (const who of ["editor", "viewer"]) {
                const result = await enableLawAlerts(db, as(who, "A"));
                expect(result, who).toMatchObject({ ok: false, code: "law_alert_forbidden" });
            }
            expect(await enableLawAlerts(db, as("pupil", "A"))).toMatchObject({ ok: false, code: "retainer_trainee" });
            // Not on the iguala's team at all (even an org member): the same «not found» as a stranger.
            expect(await enableLawAlerts(db, as("bystander", "A"))).toMatchObject({ ok: false, kind: "not_found" });
            expect(await enableLawAlerts(db, as("stranger", "A"))).toMatchObject({ ok: false, kind: "not_found" });
            // The org owner is not on the team of A: matter access is the team's.
            expect(await enableLawAlerts(db, as("owner", "A"))).toMatchObject({ ok: false, kind: "not_found" });
            expect(await settings("A")).toBeNull();
            expect(await audits("law_alerts.enabled")).toEqual([]);
        });

        it("needs the client's giro and materias, and the firm's switch", async () => {
            expect(await enableLawAlerts(db, as("lawyer", "D"))).toMatchObject({ ok: false, code: "law_alert_profile_missing" });
            await admin.from("organizations").update({ legal_sources_enabled: false }).eq("id", orgId);
            expect(await enableLawAlerts(db, as("lawyer", "A"))).toMatchObject({ ok: false, code: "law_alert_switch_off" });
            await admin.from("organizations").update({ legal_sources_enabled: true }).eq("id", orgId);
            expect(await settings("A")).toBeNull();
            expect(await settings("D")).toBeNull();
        });

        it("is turned on by the Responsable, who becomes the titular, from today and no earlier; audited", async () => {
            const on = await enableLawAlerts(db, as("lawyer", "A"));
            expect(on).toMatchObject({ ok: true, data: { enabled: true, titular_user_id: person.lawyer.id, since_date: today } });
            const row = await settings("A");
            expect(row).toMatchObject({ enabled: true, titular_user_id: person.lawyer.id, since_date: today, org_id: orgId });
            expect(Date.parse(row!.enabled_at)).toBeGreaterThan(Date.now() - 60_000);
            const events = await audits("law_alerts.enabled");
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({ user_id: person.lawyer.id, detail: { matter_id: igualas.A.matter, titular_user_id: person.lawyer.id, since_date: today, previous_titular_user_id: null } });
            // Turning it on again by the same person changes nothing and is not audited twice.
            await enableLawAlerts(db, as("lawyer", "A"));
            expect(await audits("law_alerts.enabled")).toHaveLength(1);
            // The whole team reads the switch, including the pupil and the viewer.
            for (const who of ["editor", "viewer", "pupil"])
                expect(await getLawAlertSettings(db, as(who, "A")), who).toMatchObject({ ok: true, data: { enabled: true, titular_user_id: person.lawyer.id } });
        });

        it("a firm admin on the team who turns it on becomes the new titular; the days already covered stay covered", async () => {
            await admin.from("matter_law_alert_settings").update({ since_date: daysAgo(3) }).eq("matter_id", igualas.A.matter);
            const again = await enableLawAlerts(db, as("orgadmin", "A"));
            expect(again).toMatchObject({ ok: true, data: { titular_user_id: person.orgadmin.id, since_date: daysAgo(3) } });
            const events = await audits("law_alerts.enabled");
            expect(events.at(-1)).toMatchObject({ user_id: person.orgadmin.id, detail: { previous_titular_user_id: person.lawyer.id } });
            // And back to the Responsable for what follows.
            await enableLawAlerts(db, as("lawyer", "A"));
            expect((await settings("A"))!.titular_user_id).toBe(person.lawyer.id);
        });

        it("is turned off by the same people, audited, and turning it on again starts from that day", async () => {
            expect(await disableLawAlerts(db, as("editor", "A"))).toMatchObject({ ok: false, code: "law_alert_forbidden" });
            expect(await disableLawAlerts(db, as("pupil", "A"))).toMatchObject({ ok: false, code: "retainer_trainee" });
            expect((await settings("A"))!.enabled).toBe(true);
            expect(await disableLawAlerts(db, as("lawyer", "A"))).toMatchObject({ ok: true, data: { enabled: false } });
            expect((await audits("law_alerts.disabled")).at(-1)).toMatchObject({ user_id: person.lawyer.id, detail: { matter_id: igualas.A.matter } });
            // Off twice: nothing more to audit.
            const count = (await audits("law_alerts.disabled")).length;
            await disableLawAlerts(db, as("lawyer", "A"));
            expect(await audits("law_alerts.disabled")).toHaveLength(count);
            await enableLawAlerts(db, as("lawyer", "A"));
            expect((await settings("A"))!.since_date).toBe(today);
        });
    });

    describe("the daily sweep over the real tables", () => {
        it("fetches once per titular, stores the notices once and alerts per iguala from its since_date, and repeats without duplicating", async () => {
            await enableLawAlerts(db, as("lawyer", "C"));
            await enableLawAlerts(db, as("lawyer2", "B"));
            // Same titular for A and C: ONE fetch for both. B has another titular.
            await admin.from("matter_law_alert_settings").update({ since_date: daysAgo(2) }).in("matter_id", [igualas.A.matter, igualas.B.matter]);
            const f = fetcher({
                [person.lawyer.id]: [
                    notice("dof:old", daysAgo(5)), // before every since_date: stored, no alert
                    notice("dof:a", daysAgo(1), { work: "w-penal", official_title: "Código Penal" }),
                    notice("dof:today", today),
                ],
                [person.lawyer2.id]: [notice("dof:a", daysAgo(1), { work: "w-penal" })],
            });
            const lookup = vi.fn(async () => "penal" as const);
            const first = await sweep({ fetchNotices: f.fetchNotices, lookupMateria: lookup });
            expect(f.calls.map((c) => c.userId).sort()).toEqual([person.lawyer.id, person.lawyer2.id].sort());
            expect(first.titulars.map((t) => t.status)).toEqual(["ok", "ok"]);
            // A (since 2 days ago) and C (since today): A has dof:a and dof:today; C only dof:today. No alert for dof:old.
            expect((await alertsOf("A")).map((a) => a.law_alert_notices.event_key).sort()).toEqual(["dof:a", "dof:today"]);
            expect((await alertsOf("C")).map((a) => a.law_alert_notices.event_key)).toEqual(["dof:today"]);
            expect((await alertsOf("B")).map((a) => a.law_alert_notices.event_key)).toEqual(["dof:a"]);
            // Outside the client's materias (penal vs fiscal, mercantil): kept and marked, still classified.
            const penal = (await alertsOf("A")).find((a) => a.law_alert_notices.event_key === "dof:a")!;
            expect(penal).toMatchObject({ materia: "penal", outside_materias: true, classification: "tal_vez", status: "pending" });
            // The notice is the firm's: stored once though two titulars saw it.
            const stored = await admin.from("law_alert_notices").select("event_key").eq("org_id", orgId);
            expect((stored.data ?? []).map((r) => r.event_key).sort()).toEqual(["dof:a", "dof:old", "dof:today"]);
            // A repeated sweep adds nothing.
            const before = await admin.from("law_alerts").select("id", { count: "exact", head: true }).eq("org_id", orgId);
            await sweep({ fetchNotices: f.fetchNotices, lookupMateria: lookup });
            const after = await admin.from("law_alerts").select("id", { count: "exact", head: true }).eq("org_id", orgId);
            expect(after.count).toBe(before.count);
            // The second fetch starts the day before the last good sweep.
            expect(f.calls.filter((c) => c.userId === person.lawyer.id).at(-1)!.since).toBe(daysAgo(1));
        });

        it("a failed fetch is a failed sweep: «Sin revisar desde», never «no changes», and only for that titular's igualas", async () => {
            const f = fetcher({ [person.lawyer.id]: "quota", [person.lawyer2.id]: [] });
            const run = await sweep({ fetchNotices: f.fetchNotices });
            expect(run.titulars.find((t) => t.userId === person.lawyer.id)).toMatchObject({ status: "failed", code: "quota" });
            const a = await lawAlertStatusFor(db, igualas.A.matter);
            expect(a).toMatchObject({ state: "unreviewed", titular_user_id: person.lawyer.id, last_failure: { code: "quota", label: "quota" }, paused_reason: null });
            expect(a.unreviewed_since).toBe(a.last_ok_day);
            expect(a.last_ok_day).not.toBeNull();
            // C has the same titular: same failure. B has another titular whose review came back.
            expect((await lawAlertStatusFor(db, igualas.C.matter)).state).toBe("unreviewed");
            expect(await lawAlertStatusFor(db, igualas.B.matter)).toMatchObject({ state: "ok", last_failure: null });
            // The failed sweep left its row, with the code and no notice.
            const rows = await admin.from("law_alert_sweeps").select("outcome, failure_code, notices_count").eq("user_id", person.lawyer.id).eq("outcome", "failed");
            expect(rows.data).toEqual([{ outcome: "failed", failure_code: "quota", notices_count: 0 }]);
        });

        it("off, or without a giro: no claim at all", async () => {
            expect(await lawAlertStatusFor(db, igualas.D.matter)).toMatchObject({ state: "off", last_failure: null });
            await admin.from("matter_law_alert_settings").upsert({ matter_id: igualas.D.matter, org_id: orgId, enabled: true, titular_user_id: person.lawyer.id, enabled_at: new Date().toISOString(), since_date: today });
            expect(await lawAlertStatusFor(db, igualas.D.matter)).toMatchObject({ state: "needs_profile" });
            const f = fetcher({ [person.lawyer.id]: [notice("dof:d", today)], [person.lawyer2.id]: [] });
            await sweep({ fetchNotices: f.fetchNotices });
            expect(await alertsOf("D")).toEqual([]);
            await admin.from("matter_law_alert_settings").update({ enabled: false }).eq("matter_id", igualas.D.matter);
        });

        it("a titular who leaves the firm is not asked again, and their iguala shows «pausado: sin cuenta que lo revise»", async () => {
            expect((await lawAlertStatusFor(db, igualas.B.matter)).state).toBe("ok");
            const gone = await removeMember(db, { actorId: person.owner.id, actorEmail: person.owner.email, orgId, targetUserId: person.lawyer2.id, assignTo: person.owner.id });
            expect(gone.ok).toBe(true);
            const f = fetcher({ [person.lawyer.id]: [], [person.lawyer2.id]: [notice("dof:b2", today)] });
            const run = await sweep({ fetchNotices: f.fetchNotices });
            expect(f.calls.map((c) => c.userId)).toEqual([person.lawyer.id]);
            expect(run.titulars.find((t) => t.userId === person.lawyer2.id)).toMatchObject({ status: "paused", reason: "not_member" });
            expect(await lawAlertStatusFor(db, igualas.B.matter)).toMatchObject({ state: "paused", paused_reason: "no_account_to_review", titular_user_id: person.lawyer2.id });
            // Nobody else's connection is borrowed: B has no alert for the notice the departed person's account could have fetched.
            expect((await alertsOf("B")).map((a) => a.law_alert_notices.event_key)).toEqual(["dof:a"]);
        });

        it("a titular who is now in training is paused too", async () => {
            // An org admin on C's team turns it on (the new titular). The services never let a firm admin become a
            // pupil, nor a Responsable who carries an asunto, so the state «titular now in training» (a stage or a
            // mentor assigned, the firm's one definition) is put in place with a probe row: the sweep must still hold.
            expect(await enableLawAlerts(db, as("orgadmin", "C"))).toMatchObject({ ok: true, data: { titular_user_id: person.orgadmin.id } });
            const probe = await admin.from("training_pupils").insert({ org_id: orgId, trainee_user_id: person.orgadmin.id, mentor_user_id: person.mentor.id });
            expect(probe.error).toBeNull();
            const f = fetcher({ [person.lawyer.id]: [notice("dof:t", today)], [person.orgadmin.id]: [notice("dof:t", today)] });
            const run = await sweep({ fetchNotices: f.fetchNotices });
            // Only A's titular (the Responsable) was asked; the trainee titular of C never is.
            expect(f.calls.map((c) => c.userId)).toEqual([person.lawyer.id]);
            expect(run.titulars).toEqual(expect.arrayContaining([expect.objectContaining({ userId: person.orgadmin.id, status: "paused", reason: "training" })]));
            expect(await lawAlertStatusFor(db, igualas.C.matter)).toMatchObject({ state: "paused", paused_reason: "no_account_to_review" });
            expect((await lawAlertStatusFor(db, igualas.A.matter)).state).toBe("ok");
        });
    });

    describe("what a lawyer does with an alert", () => {
        it("accepts or dismisses once, forward only; a trainee, a viewer and a stranger cannot", async () => {
            const [first, second] = await alertsOf("A");
            expect(await acceptLawAlert(db, { ...as("viewer", "A"), alertId: first.id })).toMatchObject({ ok: false, code: "matter_write_required" });
            expect(await acceptLawAlert(db, { ...as("pupil", "A"), alertId: first.id })).toMatchObject({ ok: false, code: "retainer_trainee" });
            expect(await acceptLawAlert(db, { ...as("bystander", "A"), alertId: first.id })).toMatchObject({ ok: false, kind: "not_found" });
            expect((await alertsOf("A")).every((a) => a.status === "pending")).toBe(true);

            expect(await dismissLawAlert(db, { ...as("editor", "A"), alertId: second.id })).toMatchObject({ ok: false, code: "law_alert_reason_required" });
            expect(await dismissLawAlert(db, { ...as("editor", "A"), alertId: second.id, reason: "  " })).toMatchObject({ ok: false, code: "law_alert_reason_required" });
            expect(await dismissLawAlert(db, { ...as("editor", "A"), alertId: second.id, reason: "x".repeat(501) })).toMatchObject({ ok: false, code: "law_alert_reason_required" });
            expect(await dismissLawAlert(db, { ...as("editor", "A"), alertId: second.id, reason: "No toca al cliente" })).toMatchObject({
                ok: true, data: { status: "dismissed", decided_by: person.editor.id, decision_reason: "No toca al cliente" },
            });
            expect(await acceptLawAlert(db, { ...as("editor", "A"), alertId: first.id })).toMatchObject({ ok: true, data: { status: "accepted", decision_reason: null } });
            // Once: no second decision, no way back.
            expect(await acceptLawAlert(db, { ...as("editor", "A"), alertId: second.id })).toMatchObject({ ok: false, code: "law_alert_not_pending" });
            expect(await dismissLawAlert(db, { ...as("lawyer", "A"), alertId: first.id, reason: "otra vez" })).toMatchObject({ ok: false, code: "law_alert_not_pending" });
            // An alert of another iguala is not found through this one.
            const [other] = await alertsOf("C");
            expect(await acceptLawAlert(db, { ...as("editor", "A"), alertId: other.id })).toMatchObject({ ok: false, kind: "not_found" });
            const decisions = [...(await audits("law_alerts.accepted")), ...(await audits("law_alerts.dismissed"))];
            expect(decisions).toHaveLength(2);
            expect(JSON.stringify(decisions)).not.toContain("No toca al cliente");
            expect(JSON.stringify(decisions)).not.toContain("Decreto");
        });

        it("never touches a request, an email or a client message", async () => {
            for (const table of ["matter_requests", "email_intake_messages"]) {
                const rows = await admin.from(table).select("id", { count: "exact", head: true }).eq(table === "matter_requests" ? "matter_id" : "org_id", table === "matter_requests" ? igualas.A.matter : orgId);
                expect(rows.error, table).toBeNull();
                expect(rows.count, table).toBe(0);
            }
        });
    });
});
