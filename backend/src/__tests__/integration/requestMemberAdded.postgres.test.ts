import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Adding a person to a private retainer matter (20261204_04_litt_request_member_added.sql):
// the migration re-runs, the event is insert-only, and the one matter_memberships
// row the service writes advances the authorization epoch and opens the project
// to the new editor; revoking the row closes it again. Opt in with
// MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes
// target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_member_added_${process.pid}_${Date.now()}`;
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

const OWNER = 1;
const NEWCOMER = 2;
const ORG = 10;
const WORKSPACE = 20;
const MATTER = 30;
const PROJECT = 40;
const TYPE = 70;
const REQUEST = 80;

describe.skipIf(!container)("a person added to a private matter, in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261204_04_litt_request_member_added.sql"), "utf8");
        psql(migration);
        psql(migration);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 2) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(NEWCOMER)}, 'member');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.projects(id, name, org_id, visibility) values (${q(PROJECT)}, 'P', ${q(ORG)}, 'private');
            insert into public.matters(id, workspace_id, name, is_retainer, visibility, project_id)
              values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true, 'private', ${q(PROJECT)});
            insert into public.matter_memberships(matter_id, user_id, role, status) values (${q(MATTER)}, ${q(OWNER)}, 'matter_owner', 'active');
            insert into public.matter_request_types(id, organization_id, seed_key) values (${q(TYPE)}, ${q(ORG)}, 'contracts_clients');
            insert into public.matter_requests(id, matter_id, type_id, title, complexity, created_by)
              values (${q(REQUEST)}, ${q(MATTER)}, ${q(TYPE)}, 'Contrato', 'standard', ${q(OWNER)});`);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    const epoch = () => Number(psql(`select authorization_epoch from public.organizations where id = ${q(ORG)}`));
    const override = () =>
        psql(`select role from public.project_org_access_overrides where project_id = ${q(PROJECT)} and user_id = ${q(NEWCOMER)}`);

    it("takes the member_added event and refuses to change or delete it", () => {
        psql(`insert into public.matter_request_events(request_id, matter_id, actor_user_id, action, detail)
            values (${q(REQUEST)}, ${q(MATTER)}, ${q(OWNER)}, 'member_added', '{"role":"editor"}')`);
        expect(failure(`update public.matter_request_events set action = 'created' where action = 'member_added'`)).toContain("insert-only");
        expect(failure(`delete from public.matter_request_events where action = 'member_added'`)).toContain("insert-only");
        expect(failure(`insert into public.matter_request_events(request_id, matter_id, action) values (${q(REQUEST)}, ${q(MATTER)}, 'member_removed')`)).toContain("check");
    });

    it("advances the epoch and opens the private project as editor, then closes it when the row is revoked", () => {
        const before = epoch();
        expect(override()).toBe("");
        psql(`insert into public.matter_memberships(matter_id, user_id, role, status) values (${q(MATTER)}, ${q(NEWCOMER)}, 'editor', 'active')`);
        expect(epoch()).toBeGreaterThan(before);
        expect(override()).toBe("editor");
        const afterAdd = epoch();
        psql(`update public.matter_memberships set status = 'revoked' where matter_id = ${q(MATTER)} and user_id = ${q(NEWCOMER)}`);
        expect(epoch()).toBeGreaterThan(afterAdd);
        expect(override()).toBe("");
    });
});
