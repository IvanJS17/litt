import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// A person's capacity and practice areas (20261204_02_litt_person_capacity.sql):
// the bounds, the single write function, the insert-only history and the
// removal of both with the membership. Opt in with
// MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes
// target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_person_capacity_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const psql = (query: string) =>
    execFileSync("docker", [
        "exec", "-i", container!, "psql", "-U", "postgres", "-d", database,
        "-v", "ON_ERROR_STOP=1", "-XqAt",
    ], { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const failure = (query: string): string => {
    try {
        psql(query);
    } catch (error) {
        return String((error as { stderr?: unknown }).stderr ?? error);
    }
    throw new Error("expected the statement to fail");
};

const ORG = 10;
const OWNER = 1;
const PERSON = 2;
const STRANGER = 3;
const set = (user: number, cap: string, areas: string, by = OWNER) =>
    psql(`select public.set_person_capacity(${q(ORG)}, ${q(user)}, ${cap}, ${areas}, ${q(by)})`);

describe.skipIf(!container)("person capacity in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261204_02_litt_person_capacity.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created)
            execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    beforeEach(() => {
        psql(`set session_replication_role = replica;
            truncate public.person_capacity, public.person_capacity_history;
            delete from public.org_members; delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 3) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(PERSON)}, 'member');`);
    });

    it("has no column for hours, rates or ratings", () => {
        expect(
            psql(`select count(*) from information_schema.columns where table_schema = 'public'
              and table_name like 'person_capacity%' and column_name ~* '(hour|minute|rate|fee|rating|score|estimate)'`),
        ).toBe("0");
    });

    it("keeps the capacity between 1 and 50 and at most five areas", () => {
        expect(failure(`select public.set_person_capacity(${q(ORG)}, ${q(PERSON)}, 0, '{}', ${q(OWNER)})`)).toContain("check");
        expect(failure(`select public.set_person_capacity(${q(ORG)}, ${q(PERSON)}, 51, '{}', ${q(OWNER)})`)).toContain("check");
        expect(failure(`select public.set_person_capacity(${q(ORG)}, ${q(PERSON)}, 5, array['a','b','c','d','e','f'], ${q(OWNER)})`)).toContain("check");
        expect(psql(`select count(*) from public.person_capacity_history`)).toBe("0");
        set(PERSON, "50", "array['a','b','c','d','e']");
        set(PERSON, "1", "'{}'");
        set(PERSON, "null", "'{}'");
    });

    it("changes the row and writes the history in one call, and nothing when nothing changed", () => {
        expect(set(PERSON, "6", "array['mercantil']")).toBe("t");
        expect(set(PERSON, "6", "array['mercantil']")).toBe("f");
        expect(set(PERSON, "8", "array['mercantil']", PERSON)).toBe("t");
        expect(psql(`select open_cap, practice_areas, updated_by from public.person_capacity where user_id = ${q(PERSON)}`))
            .toBe(`8|{mercantil}|${uid(PERSON)}`);
        expect(psql(`select open_cap || ':' || changed_by from public.person_capacity_history order by changed_at, id`))
            .toBe(`6:${uid(OWNER)}\n8:${uid(PERSON)}`);
    });

    it("refuses a person who is not in the firm", () => {
        expect(failure(`select public.set_person_capacity(${q(ORG)}, ${q(STRANGER)}, 5, '{}', ${q(OWNER)})`)).toContain("not a member");
    });

    it("never updates or deletes the history while the person is a member", () => {
        set(PERSON, "6", "'{}'");
        expect(failure(`update public.person_capacity_history set open_cap = 9`)).toContain("insert-only");
        expect(failure(`delete from public.person_capacity_history`)).toContain("insert-only");
    });

    it("removes the values and the history with the membership", () => {
        set(PERSON, "6", "'{}'");
        psql(`delete from public.org_members where org_id = ${q(ORG)} and user_id = ${q(PERSON)}`);
        expect(psql(`select count(*) from public.person_capacity`)).toBe("0");
        expect(psql(`select count(*) from public.person_capacity_history`)).toBe("0");
    });

    it("gives the browser roles no access", () => {
        set(PERSON, "6", "'{}'");
        for (const role of ["anon", "authenticated"]) {
            expect(failure(`set role ${role}; select * from public.person_capacity`)).toContain("permission denied");
            expect(failure(`set role ${role}; select * from public.person_capacity_history`)).toContain("permission denied");
            expect(failure(`set role ${role}; select public.set_person_capacity(${q(ORG)}, ${q(PERSON)}, 1, '{}', ${q(PERSON)})`)).toContain("permission denied");
        }
    });
});
