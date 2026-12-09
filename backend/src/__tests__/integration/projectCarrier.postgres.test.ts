import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Changing who carries an asunto (20261209_03_litt_change_project_carrier.sql), in
// PostgreSQL: the migration re-runs; a firm owner or admin hands an asunto from
// Pedrito to Juanito while Pedrito stays in the firm; on an iguala (a matter with a
// team) Juanito ends as matter_owner and Pedrito as editor; on any other asunto
// Pedrito keeps the access he had (an editor grant when the asunto is private and he
// had none); the function refuses everyone else; one audit row is written.
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all
// writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_project_carrier_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const psql = (query: string) =>
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"], {
        input: query,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
    }).trim();
const failure = (query: string): string => {
    try {
        psql(query);
    } catch (error) {
        return String((error as { stderr?: unknown }).stderr ?? error);
    }
    throw new Error("expected the statement to fail");
};

const PEDRITO = 1;
const JUANITO = 2;
const ADMIN = 3;
const OWNER = 4;
const LAWYER = 5;
const FOREIGN = 6;
const LEAVING = 7;
const PUPIL = 8;
const LEAVER = 9;
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const MATTER = 30;
const PRIVATE_PROJECT = 41; // private asunto, no explicit grants
const PUBLIC_PROJECT = 42; // visible to the firm
const GRANTED_PROJECT = 43; // private asunto where Pedrito also holds an explicit owner grant
const IGUALA = 44; // an iguala: a private matter with a team
const ARCHIVED = 45;
const LEAVER_PROJECT = 46; // open to the firm, carried by a member who is about to leave
const LEAVER_WORKFLOW = 47;

const change = (actor: number, project: number, target: number) =>
    psql(`select public.change_project_carrier(${q(actor)}, ${q(project)}, ${q(target)})`);
const carrier = (project: number) => psql(`select user_id from public.projects where id = ${q(project)}`);
const grant = (project: number, user: number) =>
    psql(`select role from public.project_org_access_overrides where project_id = ${q(project)} and user_id = ${q(user)}`);
const team = (user: number) =>
    psql(`select role || '/' || status from public.matter_memberships where matter_id = ${q(MATTER)} and user_id = ${q(user)}`);
const stillMember = (user: number) => psql(`select count(*) from public.org_members where org_id = ${q(ORG)} and user_id = ${q(user)}`);

describe.skipIf(!container)("who carries an asunto, in PostgreSQL", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        psql(`create schema auth;
            create table auth.users (id uuid primary key, email text,
                raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
            create function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
        psql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261209_03_litt_change_project_carrier.sql"), "utf8");
        psql(migration);
        psql(migration);
        const noTrainee = readFileSync(resolve(process.cwd(), "migrations", "20261209_04_litt_no_trainee_carrier.sql"), "utf8");
        psql(noTrainee);
        psql(noTrainee);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 9) n;
            insert into public.user_profiles(user_id, email) select id, email from auth.users on conflict do nothing;
            update public.user_profiles set account_deletion_requested_at = now() where user_id = ${q(LEAVING)};
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(PEDRITO)}, 'member'), (${q(ORG)}, ${q(JUANITO)}, 'member'), (${q(ORG)}, ${q(ADMIN)}, 'admin'),
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(LAWYER)}, 'member'), (${q(ORG)}, ${q(LEAVING)}, 'member'), (${q(ORG)}, ${q(PUPIL)}, 'member'), (${q(ORG)}, ${q(LEAVER)}, 'member'),
              (${q(OTHER_ORG)}, ${q(FOREIGN)}, 'owner');
            insert into public.training_mentors(org_id, user_id) values (${q(ORG)}, ${q(ADMIN)});
            insert into public.training_pupils(org_id, trainee_user_id, mentor_user_id) values (${q(ORG)}, ${q(PUPIL)}, ${q(ADMIN)});
            insert into public.training_stages(org_id, trainee_user_id, practice, stage) values (${q(ORG)}, ${q(PUPIL)}, 'penal', 'pasante');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.projects(id, name, org_id, user_id, visibility) values
              (${q(PRIVATE_PROJECT)}, 'Privado', ${q(ORG)}, ${q(PEDRITO)}, 'private'),
              (${q(PUBLIC_PROJECT)}, 'Abierto', ${q(ORG)}, ${q(PEDRITO)}, 'organization'),
              (${q(GRANTED_PROJECT)}, 'Con permiso', ${q(ORG)}, ${q(PEDRITO)}, 'private'),
              (${q(IGUALA)}, 'Iguala', ${q(ORG)}, ${q(PEDRITO)}, 'private'),
              (${q(LEAVER_PROJECT)}, 'Del saliente', ${q(ORG)}, ${q(LEAVER)}, 'organization');
            insert into public.workflows(id, user_id, org_id, title, visibility, type)
              values (${q(LEAVER_WORKFLOW)}, ${q(LEAVER)}, ${q(ORG)}, 'Flujo', 'organization', 'assistant');
            insert into public.projects(id, name, org_id, user_id, visibility, archived_at)
              values (${q(ARCHIVED)}, 'Archivado', ${q(ORG)}, ${q(PEDRITO)}, 'private', now());
            insert into public.project_org_access_overrides(project_id, org_id, user_id, role)
              values (${q(GRANTED_PROJECT)}, ${q(ORG)}, ${q(LAWYER)}, 'viewer'), (${q(GRANTED_PROJECT)}, ${q(ORG)}, ${q(ADMIN)}, 'editor'), (${q(PRIVATE_PROJECT)}, ${q(ORG)}, ${q(ADMIN)}, 'editor');
            insert into public.projects(id, name, org_id, user_id, visibility) values (${q(49)}, 'Cerrado al admin', ${q(ORG)}, ${q(PEDRITO)}, 'private');
            insert into public.matters(id, workspace_id, name, is_retainer, visibility, project_id)
              values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true, 'private', ${q(IGUALA)});
            insert into public.matter_memberships(matter_id, user_id, role, status) values (${q(MATTER)}, ${q(PEDRITO)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(ADMIN)}, 'editor', 'active');`);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("refuses a lawyer, a stranger, a member of another firm as target, a person leaving, the same person, an archived and an unknown asunto", () => {
        expect(failure(`select public.change_project_carrier(${q(LAWYER)}, ${q(PRIVATE_PROJECT)}, ${q(JUANITO)})`)).toContain("owner or admin");
        expect(failure(`select public.change_project_carrier(${q(PEDRITO)}, ${q(PRIVATE_PROJECT)}, ${q(JUANITO)})`)).toContain("owner or admin");
        expect(failure(`select public.change_project_carrier(${q(FOREIGN)}, ${q(PRIVATE_PROJECT)}, ${q(JUANITO)})`)).toContain("Not found");
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(PRIVATE_PROJECT)}, ${q(FOREIGN)})`)).toContain("current member");
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(PRIVATE_PROJECT)}, ${q(LEAVING)})`)).toContain("current member");
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(PRIVATE_PROJECT)}, ${q(PEDRITO)})`)).toContain("current member");
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(ARCHIVED)}, ${q(JUANITO)})`)).toContain("Not found");
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(99)}, ${q(JUANITO)})`)).toContain("Not found");
        expect(carrier(PRIVATE_PROJECT)).toBe(uid(PEDRITO));
        expect(psql(`select count(*) from public.audit_events where action = 'project.owner_changed'`)).toBe("0");
    });

    it("refuses an actor who cannot open the asunto (a private one is not opened by a role alone)", () => {
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(49)}, ${q(JUANITO)})`)).toContain("Not found");
        expect(failure(`select public.change_project_carrier(${q(OWNER)}, ${q(IGUALA)}, ${q(JUANITO)})`)).toContain("Not found");
        expect(carrier(49)).toBe(uid(PEDRITO));
    });

    it("an admin who can open a private asunto hands it from Pedrito to Juanito; Pedrito stays in the firm with editor access, and one audit row records who and whom", () => {
        change(ADMIN, PRIVATE_PROJECT, JUANITO);
        expect(carrier(PRIVATE_PROJECT)).toBe(uid(JUANITO));
        expect(stillMember(PEDRITO)).toBe("1");
        expect(grant(PRIVATE_PROJECT, PEDRITO)).toBe("editor");
        expect(grant(PRIVATE_PROJECT, JUANITO)).toBe("");
        const audit = JSON.parse(psql(`select row_to_json(a) from public.audit_events a where action = 'project.owner_changed' and project_id = ${q(PRIVATE_PROJECT)}`));
        expect(audit).toMatchObject({ user_id: uid(ADMIN), org_id: uid(ORG), surface: "project" });
        expect(audit.detail).toEqual({ org_id: uid(ORG), project_id: uid(PRIVATE_PROJECT), matter_id: null, previous_user_id: uid(PEDRITO), target_user_id: uid(JUANITO) });
    });

    it("the firm owner does it too, and an asunto open to the firm gets no new grant for the previous carrier", () => {
        change(OWNER, PUBLIC_PROJECT, JUANITO);
        expect(carrier(PUBLIC_PROJECT)).toBe(uid(JUANITO));
        expect(grant(PUBLIC_PROJECT, PEDRITO)).toBe("");
    });

    it("keeps everyone else's grants, and the new carrier's own grant is dropped as redundant", () => {
        psql(`insert into public.project_org_access_overrides(project_id, org_id, user_id, role) values (${q(GRANTED_PROJECT)}, ${q(ORG)}, ${q(JUANITO)}, 'viewer')`);
        change(ADMIN, GRANTED_PROJECT, JUANITO);
        expect(carrier(GRANTED_PROJECT)).toBe(uid(JUANITO));
        // The new carrier is the creator: a grant of his own is redundant and gone.
        expect(grant(GRANTED_PROJECT, JUANITO)).toBe("");
        expect(grant(GRANTED_PROJECT, LAWYER)).toBe("viewer");
        expect(grant(GRANTED_PROJECT, PEDRITO)).toBe("editor");
        // Handing it on again keeps Pedrito's grant as it is, not as owner.
        change(ADMIN, GRANTED_PROJECT, PEDRITO);
        expect(carrier(GRANTED_PROJECT)).toBe(uid(PEDRITO));
        expect(grant(GRANTED_PROJECT, PEDRITO)).toBe("");
        expect(grant(GRANTED_PROJECT, JUANITO)).toBe("editor");
    });

    it("on an iguala Juanito is added as matter_owner and Pedrito becomes editor, and the team's project access follows", () => {
        const epoch = () => Number(psql(`select authorization_epoch from public.organizations where id = ${q(ORG)}`));
        const before = epoch();
        expect(team(JUANITO)).toBe("");
        change(ADMIN, IGUALA, JUANITO);
        expect(carrier(IGUALA)).toBe(uid(JUANITO));
        expect(team(JUANITO)).toBe("matter_owner/active");
        expect(team(PEDRITO)).toBe("editor/active");
        expect(stillMember(PEDRITO)).toBe("1");
        // Through the matter's own triggers: the project is reachable only by the team, with those roles.
        expect(grant(IGUALA, PEDRITO)).toBe("editor");
        expect(epoch()).toBeGreaterThan(before);
        // Nobody else was put on the team.
        expect(psql(`select count(*) from public.matter_memberships where matter_id = ${q(MATTER)}`)).toBe("3");
        const audit = JSON.parse(psql(`select detail from public.audit_events where action = 'project.owner_changed' and project_id = ${q(IGUALA)}`));
        expect(audit).toMatchObject({ matter_id: uid(MATTER), previous_user_id: uid(PEDRITO), target_user_id: uid(JUANITO) });
    });

    it("an iguala handed to someone already on its team (a viewer) makes that person owner and leaves a revoked member revoked", () => {
        psql(`update public.matter_memberships set status = 'revoked' where matter_id = ${q(MATTER)} and user_id = ${q(PEDRITO)}`);
        psql(`insert into public.matter_memberships(matter_id, user_id, role, status) values (${q(MATTER)}, ${q(LAWYER)}, 'viewer', 'active')`);
        change(ADMIN, IGUALA, LAWYER);
        expect(team(LAWYER)).toBe("matter_owner/active");
        expect(team(JUANITO)).toBe("editor/active");
        expect(team(PEDRITO)).toBe("editor/revoked");
    });

    it("refuses a person in training as the new carrier, in any practice area, and writes nothing", () => {
        expect(failure(`select public.change_project_carrier(${q(ADMIN)}, ${q(PUBLIC_PROJECT)}, ${q(PUPIL)})`)).toContain("in training");
        expect(carrier(PUBLIC_PROJECT)).toBe(uid(JUANITO));
        expect(psql(`select count(*) from public.audit_events where action = 'project.owner_changed' and project_id = ${q(PUBLIC_PROJECT)}`)).toBe("1");
    });

    it("the handover function refuses an asunto for a person in training and still hands over the rest", () => {
        expect(failure(`select public.assign_org_departure_item(${q(ORG)}, 'project', ${q(LEAVER_PROJECT)}, ${q(PUPIL)}, ${q(OWNER)})`)).toContain("in training");
        psql(`select public.assign_org_departure_item(${q(ORG)}, 'workflow', ${q(LEAVER_WORKFLOW)}, ${q(PUPIL)}, ${q(OWNER)})`);
        expect(psql(`select role from public.workflow_org_access_overrides where workflow_id = ${q(LEAVER_WORKFLOW)} and user_id = ${q(PUPIL)}`)).toBe("owner");
        expect(psql(`select count(*) from public.project_org_access_overrides where project_id = ${q(LEAVER_PROJECT)} and user_id = ${q(PUPIL)}`)).toBe("0");
    });

    it("a departure that names a person in training for an asunto is refused whole: the member is still in the firm", () => {
        expect(failure(`select public.remove_org_member(${q(ORG)}, ${q(LEAVER)}, ${q(OWNER)}, ${q(PUPIL)})`)).toContain("in training");
        expect(psql(`select count(*) from public.org_members where org_id = ${q(ORG)} and user_id = ${q(LEAVER)}`)).toBe("1");
        psql(`select public.remove_org_member(${q(ORG)}, ${q(LEAVER)}, ${q(OWNER)}, ${q(JUANITO)})`);
        expect(psql(`select count(*) from public.org_members where org_id = ${q(ORG)} and user_id = ${q(LEAVER)}`)).toBe("0");
    });

    it("recovering an archived asunto with assign_to a person in training is refused, a lawyer is accepted", () => {
        psql(`insert into public.projects(id, name, org_id, visibility, archived_at) values (${q(48)}, 'Archivado del saliente', ${q(ORG)}, 'private', now());
            insert into public.org_departure_archives(org_id, kind, item_id, title, expires_at) values (${q(ORG)}, 'project', ${q(48)}, 'x', now() + interval '10 days');`);
        const archive = psql(`select id from public.org_departure_archives where item_id = ${q(48)}`);
        expect(failure(`select public.resolve_org_departure_archive(${q(ORG)}, '${archive}', ${q(OWNER)}, ${q(PUPIL)}, false)`)).toContain("in training");
        expect(psql(`select count(*) from public.org_departure_archives where id = '${archive}'`)).toBe("1");
        psql(`select public.resolve_org_departure_archive(${q(ORG)}, '${archive}', ${q(OWNER)}, ${q(JUANITO)}, false)`);
        expect(psql(`select count(*) from public.org_departure_archives where id = '${archive}'`)).toBe("0");
    });
});
