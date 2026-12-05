import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The cap of a retainer (20261204_10_litt_retainer_cap.sql): the range, the
// newest row in force, insert-only, private retainer matters only, row-level
// security (read by the matter's owner and editors only, no browser write), the
// backend role's insert-only grant and account erasure (no actor foreign key).
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all
// writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_cap_${process.pid}_${Date.now()}`;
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
/** One statement as a browser user: the `authenticated` role with `sub` set. */
const asUser = (user: number, statement: string) =>
    psql(`begin; set local role authenticated;
        select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
        ${statement};
        commit;`).split("\n").pop()!;

const OWNER = 1;
const EDITOR = 2;
const VIEWER = 3;
const ORG_ADMIN = 4;
const REVOKED = 5;
const OUTSIDER = 7;
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const MATTER = 30;
const PLAIN_MATTER = 31;
const PUBLIC_MATTER = 32;

const sql = (value: number | null | undefined) => (value == null ? "null" : String(value));
const insertCap = (extra: { matter?: number; cap?: number | null; previous?: number | null } = {}) =>
    `insert into public.matter_retainer_cap_events(matter_id, included_requests, previous_requests, actor_user_id)
     values (${q(extra.matter ?? MATTER)}, ${sql("cap" in extra ? extra.cap : 40)}, ${sql(extra.previous)}, ${q(OWNER)})`;

describe.skipIf(!container)("retainer cap events in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261204_10_litt_retainer_cap.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created)
            execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    }, 60_000);

    beforeEach(() => {
        // Replica mode skips the guard triggers (insert-only) for the cleanup only.
        psql(`set session_replication_role = replica;
            truncate public.matter_retainer_cap_events cascade;
            delete from public.matter_memberships; delete from public.matters;
            delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 7) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(EDITOR)}, 'member'), (${q(ORG)}, ${q(VIEWER)}, 'member'),
              (${q(ORG)}, ${q(ORG_ADMIN)}, 'admin'), (${q(ORG)}, ${q(REVOKED)}, 'member'),
              (${q(OTHER_ORG)}, ${q(OUTSIDER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);
            insert into public.matters(id, workspace_id, name, is_retainer, visibility) values
              (${q(PUBLIC_MATTER)}, ${q(WORKSPACE)}, 'Pública', true, 'public');
            insert into public.matter_memberships(matter_id, user_id, role, status) values
              (${q(MATTER)}, ${q(OWNER)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(EDITOR)}, 'editor', 'active'),
              (${q(MATTER)}, ${q(VIEWER)}, 'viewer', 'active'), (${q(MATTER)}, ${q(REVOKED)}, 'editor', 'revoked');`);
    });

    it("has a column for no hours, minutes or estimates", () => {
        expect(
            psql(`select count(*) from information_schema.columns where table_schema = 'public'
              and table_name = 'matter_retainer_cap_events' and column_name ~* '(hour|minute|estimate|duration|time_spent)'`),
        ).toBe("0");
    });

    it("is created by the migration over the final schema without changing it (re-run twice in setup)", () => {
        expect(psql(`select count(*) from pg_trigger where tgrelid = 'public.matter_retainer_cap_events'::regclass and not tgisinternal`)).toBe("1");
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261204_10_litt_retainer_cap.sql'`)).toBe("1");
    });

    it("accepts a cap from 1 to 500 and a cleared cap, and refuses the rest", () => {
        psql(insertCap({ cap: 1 }));
        psql(insertCap({ cap: 500, previous: 1 }));
        psql(insertCap({ cap: null, previous: 500 }));
        expect(psql("select count(*) from public.matter_retainer_cap_events")).toBe("3");
        for (const cap of [0, 501, -1]) expect(failure(insertCap({ cap })), String(cap)).toContain("check");
        expect(failure(insertCap({ cap: 10, previous: 501 }))).toContain("check");
        expect(psql("select count(*) from public.matter_retainer_cap_events")).toBe("3");
    });

    it("numbers the events in order, so the newest is the one in force", () => {
        psql(insertCap({ cap: 40 }));
        psql(insertCap({ cap: 60, previous: 40 }));
        psql(insertCap({ cap: null, previous: 60 }));
        expect(psql("select coalesce(included_requests::text, 'none') from public.matter_retainer_cap_events order by seq desc limit 1")).toBe("none");
        expect(psql("select string_agg(seq::text, ',' order by seq) from public.matter_retainer_cap_events")).toMatch(/^\d+,\d+,\d+$/);
    });

    it("belongs to a private retainer matter only", () => {
        expect(failure(insertCap({ matter: PLAIN_MATTER }))).toContain("private retainer");
        expect(failure(insertCap({ matter: PUBLIC_MATTER }))).toContain("private retainer");
        expect(failure(insertCap({ matter: 99 }))).toMatch(/private retainer|foreign key/);
    });

    it("is insert-only: no change is made without its event", () => {
        psql(insertCap());
        expect(failure(`update public.matter_retainer_cap_events set included_requests = 99`)).toContain("insert-only");
        expect(failure(`delete from public.matter_retainer_cap_events`)).toContain("insert-only");
        expect(psql("select count(*) from public.matter_retainer_cap_events")).toBe("1");
    });

    it("shows the cap to the matter's owner and editors only, not to a viewer, the firm's admin or anybody else", () => {
        psql(insertCap());
        const count = (user: number) => asUser(user, "select count(*) from public.matter_retainer_cap_events");
        for (const user of [OWNER, EDITOR]) expect(count(user), String(user)).toBe("1");
        for (const user of [VIEWER, ORG_ADMIN, REVOKED, OUTSIDER]) expect(count(user), String(user)).toBe("0");
        psql(`update public.matter_memberships set role = 'viewer' where user_id = ${q(EDITOR)}`);
        expect(count(EDITOR)).toBe("0");
    });

    it("gives the browser no write at all, and the backend role insert and read only", () => {
        psql(insertCap());
        const denied = (statement: string, user = OWNER) =>
            expect(failure(`begin; set local role authenticated;
                select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
                ${statement};`)).toContain("permission denied");
        denied(insertCap());
        denied(`update public.matter_retainer_cap_events set included_requests = 99`);
        denied(`delete from public.matter_retainer_cap_events`);
        psql(`begin; set local role service_role; ${insertCap()}; select count(*) from public.matter_retainer_cap_events; commit;`);
        expect(failure(`begin; set local role service_role; update public.matter_retainer_cap_events set included_requests = 99;`)).toContain("permission denied");
        expect(failure(`begin; set local role service_role; delete from public.matter_retainer_cap_events;`)).toContain("permission denied");
    });

    it("lets the owner who set it delete their account, and keeps the record", () => {
        psql(insertCap());
        psql(`delete from auth.users where id = ${q(OWNER)}`);
        expect(psql(`select actor_user_id from public.matter_retainer_cap_events`)).toBe(uid(OWNER));
        expect(
            psql(`select count(*) from pg_constraint c join pg_class t on t.oid = c.conrelid
              where t.relname = 'matter_retainer_cap_events' and c.contype = 'f' and c.confrelid = 'auth.users'::regclass`),
        ).toBe("0");
    });

    it("erases an account whose personal organization holds a retainer matter with cap events", () => {
        const PERSONAL_WORKSPACE = 21, PERSONAL_MATTER = 33;
        // Creating the user already creates its personal organization.
        psql(`insert into public.workspaces(id, organization_id, name)
              select ${q(PERSONAL_WORKSPACE)}, id, 'P' from public.organizations where personal_user_id = ${q(VIEWER)};
            insert into public.matters(id, workspace_id, name, is_retainer) values (${q(PERSONAL_MATTER)}, ${q(PERSONAL_WORKSPACE)}, 'Mi iguala', true);`);
        psql(insertCap({ matter: PERSONAL_MATTER, cap: 10 }));
        psql(insertCap({ matter: PERSONAL_MATTER, cap: 20, previous: 10 }));
        psql(insertCap());
        psql(`delete from auth.users where id = ${q(VIEWER)}`);
        expect(psql(`select count(*) from public.matters where id = ${q(PERSONAL_MATTER)}`)).toBe("0");
        expect(psql(`select count(*) from public.matter_retainer_cap_events where matter_id = ${q(PERSONAL_MATTER)}`)).toBe("0");
        expect(psql(`select count(*) from public.matter_retainer_cap_events where matter_id = ${q(MATTER)}`)).toBe("1");
    });

    it("takes the events with the matter, but never one event while the matter exists", () => {
        psql(insertCap());
        expect(failure(`delete from public.matter_retainer_cap_events`)).toContain("insert-only");
        expect(psql("select count(*) from public.matter_retainer_cap_events")).toBe("1");
        psql(`delete from public.matters where id = ${q(MATTER)}`);
        expect(psql("select count(*) from public.matter_retainer_cap_events")).toBe("0");
    });
});
