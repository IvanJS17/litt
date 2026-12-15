import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shippedMigration } from "../helpers/shippedMigration";

// Nobody who carries an asunto (projects.user_id) or holds a matter_owner seat can
// be put in training (SQLSTATE LT005), in PostgreSQL: assigning a pupil and setting
// a first stage are both refused by the database itself, in the statement that would
// write the row, under the organization lock that carrier changes and departures
// take, so a check and a write cannot be torn apart by a concurrent handover.
// Once the asunto is handed to someone else the person can be put in training.
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_trainee_carries_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const args = () => ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"];
const psql = (query: string) => execFileSync("docker", args(), { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const failure = (query: string): string => {
    try {
        psql(query);
    } catch (error) {
        return String((error as { stderr?: unknown }).stderr ?? error);
    }
    throw new Error("expected the statement to fail");
};
const session = (query: string) =>
    new Promise<{ code: number | null; out: string; err: string }>((done) => {
        const child = spawn("docker", args());
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (err += d));
        child.on("close", (code) => done({ code, out, err }));
        child.stdin.end(query);
    });

const ADMIN = 3;
const PEDRITO = 1; // carries an asunto
const JUANITO = 2;
const ANA = 4; // holds a matter_owner seat, carries nothing
const BETO = 5; // carries nothing and holds nothing
const DORA = 7; // a pupil without a stage who is later handed an asunto
const CARLA = 6; // about to be handed an asunto while somebody tries to put her in training
const ORG = 10;
const WORKSPACE = 20;
const MATTER = 30;
const ASUNTO = 41;
const IGUALA_PROJECT = 42;
const RACE = 43;

const pupil = (user: number) => `insert into public.training_pupils(org_id, trainee_user_id, mentor_user_id) values (${q(ORG)}, ${q(user)}, ${q(ADMIN)})`;
const stage = (user: number) => `insert into public.training_stages(org_id, trainee_user_id, practice, stage) values (${q(ORG)}, ${q(user)}, null, 'pasante')`;
const pupils = (user: number) => psql(`select count(*) from public.training_pupils where trainee_user_id = ${q(user)}`);
const stages = (user: number) => psql(`select count(*) from public.training_stages where trainee_user_id = ${q(user)}`);

describe.skipIf(!container)("nobody who carries an asunto is put in training, in PostgreSQL", () => {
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
        for (const file of ["20261209_03_litt_change_project_carrier.sql", "20261209_04_litt_no_trainee_carrier.sql", "20261209_05_litt_trainee_carries_asunto.sql", "20261209_06_litt_trainee_project_mentor_carries.sql"]) {
            const sql = shippedMigration(file);
            psql(sql);
            psql(sql);
        }
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 7) n;
            insert into public.user_profiles(user_id, email) select id, email from auth.users on conflict do nothing;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(ADMIN)}, 'admin'), (${q(ORG)}, ${q(PEDRITO)}, 'member'), (${q(ORG)}, ${q(JUANITO)}, 'member'),
              (${q(ORG)}, ${q(ANA)}, 'member'), (${q(ORG)}, ${q(BETO)}, 'member'), (${q(ORG)}, ${q(CARLA)}, 'member'), (${q(ORG)}, ${q(DORA)}, 'member');
            insert into public.training_mentors(org_id, user_id) values (${q(ORG)}, ${q(ADMIN)});
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.projects(id, name, org_id, user_id, visibility) values
              (${q(ASUNTO)}, 'Asunto', ${q(ORG)}, ${q(PEDRITO)}, 'organization'),
              (${q(IGUALA_PROJECT)}, 'Iguala', ${q(ORG)}, ${q(JUANITO)}, 'private'),
              (${q(RACE)}, 'Asunto de Carla pendiente', ${q(ORG)}, ${q(JUANITO)}, 'organization'),
              (${q(RACE + 1)}, 'Asunto de Dora', ${q(ORG)}, ${q(JUANITO)}, 'organization');
            insert into public.matters(id, workspace_id, name, is_retainer, visibility, project_id)
              values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true, 'private', ${q(IGUALA_PROJECT)});
            insert into public.matter_memberships(matter_id, user_id, role, status) values
              (${q(MATTER)}, ${q(JUANITO)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(ANA)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(ADMIN)}, 'editor', 'active');`);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("refuses to make a pupil of someone who carries an asunto, and writes nothing", () => {
        expect(failure(pupil(PEDRITO))).toContain("carries");
        expect(pupils(PEDRITO)).toBe("0");
    });

    it("refuses a first stage for a pupil who was handed an asunto after being assigned", () => {
        psql(`${pupil(DORA)}; update public.projects set user_id = ${q(DORA)} where id = ${q(RACE + 1)};`);
        expect(failure(stage(DORA))).toContain("carries");
        expect(stages(DORA)).toBe("0");
        psql(`update public.projects set user_id = ${q(JUANITO)} where id = ${q(RACE + 1)}`);
        psql(stage(DORA));
        expect(stages(DORA)).toBe("1");
    });

    it("refuses someone who holds a matter_owner seat on an iguala, though they carry nothing", () => {
        expect(failure(pupil(ANA))).toContain("carries");
        expect(pupils(ANA)).toBe("0");
    });

    it("does not touch people who carry nothing", () => {
        psql(`${pupil(BETO)}; ${stage(BETO)};`);
        expect(pupils(BETO)).toBe("1");
        expect(stages(BETO)).toBe("1");
    });

    it("allows it after the asunto is handed to someone else (they stay a member, and an editor on a team)", () => {
        psql(`select public.change_project_carrier(${q(ADMIN)}, ${q(ASUNTO)}, ${q(JUANITO)})`);
        psql(`${pupil(PEDRITO)}; ${stage(PEDRITO)};`);
        expect(pupils(PEDRITO)).toBe("1");
        expect(stages(PEDRITO)).toBe("1");
    });

    it("an iguala seat is given up by handing the iguala over, after which the person can be put in training", () => {
        psql(`select public.change_project_carrier(${q(ADMIN)}, ${q(IGUALA_PROJECT)}, ${q(ADMIN)})`);
        // Ana still holds her own matter_owner seat: the iguala's team keeps her as owner until she is made an editor.
        expect(failure(pupil(ANA))).toContain("carries");
        psql(`update public.matter_memberships set role = 'editor' where matter_id = ${q(MATTER)} and user_id = ${q(ANA)}`);
        psql(`${pupil(ANA)}; ${stage(ANA)};`);
        expect(stages(ANA)).toBe("1");
    });

    it("is atomic against a concurrent handover: a handover that has taken the organization lock is seen by the check, never missed", async () => {
        // A hands the asunto to Carla and holds its transaction open; B tries to put Carla in training meanwhile.
        const handover = session(`begin; select public.change_project_carrier(${q(ADMIN)}, ${q(RACE)}, ${q(CARLA)}); select pg_sleep(2); commit;`);
        await new Promise((wait) => setTimeout(wait, 800));
        const putInTraining = await session(`${pupil(CARLA)};`);
        const done = await handover;
        expect(done.code).toBe(0);
        expect(psql(`select user_id from public.projects where id = ${q(RACE)}`)).toBe(uid(CARLA));
        expect(putInTraining.code).not.toBe(0);
        expect(putInTraining.err).toContain("carries");
        expect(pupils(CARLA)).toBe("0");
    }, 60_000);

    it("a pupil who creates a firm project does not carry it: the mentor does, and the pupil is an editor", () => {
        psql(`insert into public.projects(id, name, org_id, user_id, visibility) values (${q(60)}, 'Del pasante', ${q(ORG)}, ${q(BETO)}, 'private')`);
        expect(psql(`select user_id from public.projects where id = ${q(60)}`)).toBe(uid(ADMIN));
        expect(psql(`select role from public.project_org_access_overrides where project_id = ${q(60)} and user_id = ${q(BETO)}`)).toBe("editor");
        // A lawyer's own project, and a personal project of a pupil, stay as they are.
        psql(`insert into public.projects(id, name, org_id, user_id, visibility) values (${q(61)}, 'Del abogado', ${q(ORG)}, ${q(JUANITO)}, 'private'), (${q(62)}, 'Personal', null, ${q(BETO)}, 'private')`);
        expect(psql(`select user_id from public.projects where id = ${q(61)}`)).toBe(uid(JUANITO));
        expect(psql(`select user_id from public.projects where id = ${q(62)}`)).toBe(uid(BETO));
    });

    it("creating a project while being put in training cannot leave a pupil carrying it", async () => {
        // Eva is made a pupil in a session that holds the organization lock; her project insert waits for it.
        psql(`insert into auth.users(id, email) values (${q(8)}, 'u8@example.test'); insert into public.user_profiles(user_id, email) values (${q(8)}, 'u8@example.test') on conflict do nothing; insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(8)}, 'member');`);
        const training = session(`begin; ${pupil(8)}; ${stage(8)}; select pg_sleep(2); commit;`);
        await new Promise((wait) => setTimeout(wait, 800));
        const creating = await session(`insert into public.projects(id, name, org_id, user_id, visibility) values (${q(63)}, 'Carrera', ${q(ORG)}, ${q(8)}, 'private');`);
        expect((await training).code).toBe(0);
        expect(creating.code).toBe(0);
        expect(psql(`select user_id from public.projects where id = ${q(63)}`)).toBe(uid(ADMIN));
    }, 60_000);

    it("nobody in training is made a mentor, so a pupil's project never lands on a pupil", () => {
        // BETO has a stage by now; DORA too.
        expect(failure(`insert into public.training_mentors(org_id, user_id) values (${q(ORG)}, ${q(BETO)})`)).toContain("cannot be a mentor");
        expect(psql(`select count(*) from public.training_mentors where user_id = ${q(BETO)}`)).toBe("0");
        // A pupil without a stage is not in training yet: they may be named mentor, and then cannot be given a stage.
        const stageless = 9;
        psql(`insert into auth.users(id, email) values (${q(stageless)}, 'u9@example.test'); insert into public.user_profiles(user_id, email) values (${q(stageless)}, 'u9@example.test') on conflict do nothing;
            insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(stageless)}, 'member');
            insert into public.training_mentors(org_id, user_id) values (${q(ORG)}, ${q(stageless)});`);
        expect(failure(stage(stageless))).toContain("mentor");
        expect(failure(pupil(stageless))).toContain("mentor");
        expect(stages(stageless)).toBe("0");
    });
});
