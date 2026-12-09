import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The giro and materias of an iguala (20261209_10_litt_client_line_of_business.sql).
// This is a test of the database itself (constraints, a trigger, row-level
// security, a migration run twice), so it writes the rows it tests with SQL in
// a disposable database (docs/safe-local-testing.md); the application's own
// path is covered by clientLineOfBusiness.supabase.test.ts. Opt in with
// MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; the database
// is dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_line_of_business_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const psql = (query: string) =>
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"], {
        input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
    }).trim();
const failure = (query: string): string => {
    try {
        psql(query);
    } catch (error) {
        return String((error as { stderr?: unknown }).stderr ?? error);
    }
    throw new Error("expected the statement to fail");
};
const asUser = (user: number, statement: string) =>
    psql(`begin; set local role authenticated;
        select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
        ${statement};
        commit;`).split("\n").pop()!;

const OWNER = 1;
const VIEWER = 2;
const LEFT_FIRM = 3;
const OUTSIDER = 4;
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const MATTER = 30;
const PLAIN_MATTER = 31;
const put = (matter: number, giro: string, materias: string) =>
    `insert into public.matter_client_line_of_business(matter_id, giro, materias, updated_by)
     values (${q(matter)}, ${giro === "null" ? "null" : `'${giro}'`}, ${materias}::text[], ${q(OWNER)})
     on conflict (matter_id) do update set giro = excluded.giro, materias = excluded.materias`;

describe.skipIf(!container)("giro and materias in PostgreSQL", () => {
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
        // Re-running the migration over the final shape must be a no-op.
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261209_10_litt_client_line_of_business.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    beforeEach(() => {
        psql(`set session_replication_role = replica;
            truncate public.matter_client_line_of_business cascade;
            delete from public.matter_memberships; delete from public.matters;
            delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 4) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(VIEWER)}, 'member'), (${q(OTHER_ORG)}, ${q(OUTSIDER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);
            insert into public.matter_memberships(matter_id, user_id, role, status) values
              (${q(MATTER)}, ${q(OWNER)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(VIEWER)}, 'viewer', 'active'),
              (${q(MATTER)}, ${q(LEFT_FIRM)}, 'editor', 'active');`);
    });

    it("takes a row only for a private retainer matter, and replaces it in place", () => {
        expect(failure(put(PLAIN_MATTER, "x", "'{civil}'"))).toContain("private retainer matter");
        psql(put(MATTER, "distribución de herramienta", "'{fiscal,mercantil}'"));
        psql(put(MATTER, "restaurantes", "'{salud}'"));
        expect(psql("select giro || ' ' || materias::text from public.matter_client_line_of_business")).toBe("restaurantes {salud}");
        psql(`update public.matters set visibility = 'public' where id = ${q(MATTER)}`);
        expect(failure(put(MATTER, "y", "'{civil}'"))).toContain("private retainer matter");
    });

    it("holds the closed list of eleven materias and the bound of 120 characters", () => {
        psql(put(MATTER, "x", "'{penal,civil,mercantil,fiscal,laboral,administrativo,electoral,constitucional,ambiental,salud,educacion}'"));
        expect(failure(put(MATTER, "x", "'{agrario}'"))).toContain("materias_closed");
        expect(failure(put(MATTER, "x", "'{educación}'"))).toContain("materias_closed");
        expect(failure(put(MATTER, "a".repeat(121), "'{civil}'"))).toContain("check");
        expect(failure(put(MATTER, "   ", "'{civil}'"))).toContain("check");
        psql(put(MATTER, "a".repeat(120), "'{}'"));
        psql(put(MATTER, "null", "'{}'"));
    });

    it("is never deleted and never moves to another matter", () => {
        psql(put(MATTER, "x", "'{civil}'"));
        expect(failure(`delete from public.matter_client_line_of_business`)).toContain("never deleted");
        expect(failure(`update public.matter_client_line_of_business set matter_id = ${q(PLAIN_MATTER)}`)).toContain("does not change");
    });

    it("is read by the active roster of the matter only, and no browser writes", () => {
        psql(put(MATTER, "x", "'{civil}'"));
        const count = (user: number) => asUser(user, "select count(*) from public.matter_client_line_of_business");
        expect(count(OWNER)).toBe("1");
        expect(count(VIEWER)).toBe("1");
        // A member of the matter who left the firm, and a stranger, see nothing.
        expect(count(LEFT_FIRM)).toBe("0");
        expect(count(OUTSIDER)).toBe("0");
        const denied = (user: number, statement: string) =>
            failure(`begin; set local role authenticated;
                select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
                ${statement}; commit;`);
        expect(denied(OWNER, `insert into public.matter_client_line_of_business(matter_id, giro) values (${q(PLAIN_MATTER)}, 'x')`)).toContain("permission denied");
        expect(denied(OWNER, `update public.matter_client_line_of_business set giro = 'otro'`)).toContain("permission denied");
        expect(denied(OWNER, `delete from public.matter_client_line_of_business`)).toContain("permission denied");
    });
});
