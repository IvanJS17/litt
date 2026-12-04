import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The count of open requests per person (20261204_03_litt_person_open_load.sql):
// what counts, the three scopes and who may use each, the hidden "fewer than 3",
// the status, firm isolation, and that the answer holds nothing but numbers.
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>;
// all writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_person_load_${process.pid}_${Date.now()}`;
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

const OWNER = 1;
const ADMIN = 2;
const BUSY = 3; // four open requests, capacity 5
const LIGHT = 4; // two open requests, capacity 10
const NONE = 5; // none, no capacity
const OUTSIDER = 6; // another firm
const FEW = 7; // one open request (hidden to the whole-firm reader), capacity 1
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const OTHER_WORKSPACE = 21;
const MATTER = 30;
const OTHER_MATTER = 31;
const TYPE = 70;

let requestCounter = 100;
const request = (assignee: number | null, status = "received", matter = MATTER) => {
    requestCounter += 1;
    const closed = status === "closed" || status === "cancelled";
    return `insert into public.matter_requests(id, matter_id, type_id, title, complexity, status${assignee ? ", assignee_user_id, assignee_level" : ""}${closed ? ", closed_on" : ""})
        values (${q(requestCounter)}, ${q(matter)}, ${q(TYPE)}, 'SECRET TITLE', 'standard', '${status}'${assignee ? `, ${q(assignee)}, 'junior'` : ""}${closed ? ", current_date" : ""});`;
};
const load = (org: number, caller: number, scope: string, ids = "null") =>
    psql(`select user_id || '|' || coalesce(open_count::text, 'null') || '|' || count_hidden || '|' || coalesce(open_cap::text, 'null') || '|' || coalesce(status, 'null')
          from public.person_open_load(${q(org)}, ${q(caller)}, '${scope}', (${ids})::uuid[]) order by user_id`)
        .split("\n").filter(Boolean).map((line) => line.replace(/00000000-0000-4000-8000-0*/g, "u"));

describe.skipIf(!container)("open load per person in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261204_03_litt_person_open_load.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created)
            execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    beforeEach(() => {
        requestCounter = 100;
        psql(`set session_replication_role = replica;
            truncate public.matter_request_events, public.matter_requests, public.matter_request_types,
                public.person_capacity, public.person_capacity_history cascade;
            delete from public.matters; delete from public.workspaces;
            delete from public.org_members; delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 7) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(ADMIN)}, 'admin'), (${q(ORG)}, ${q(BUSY)}, 'member'),
              (${q(ORG)}, ${q(LIGHT)}, 'member'), (${q(ORG)}, ${q(NONE)}, 'member'), (${q(ORG)}, ${q(FEW)}, 'member'),
              (${q(OTHER_ORG)}, ${q(OUTSIDER)}, 'owner'), (${q(OTHER_ORG)}, ${q(BUSY)}, 'member');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W'), (${q(OTHER_WORKSPACE)}, ${q(OTHER_ORG)}, 'W2');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(OTHER_MATTER)}, ${q(OTHER_WORKSPACE)}, 'Otra iguala', true);
            insert into public.matter_request_types(id, organization_id, seed_key) values (${q(TYPE)}, ${q(ORG)}, 'contracts_clients');
            insert into public.person_capacity(org_id, user_id, open_cap) values
              (${q(ORG)}, ${q(BUSY)}, 5), (${q(ORG)}, ${q(LIGHT)}, 10), (${q(ORG)}, ${q(FEW)}, 1);`);
        psql([
            request(BUSY), request(BUSY, "in_review"), request(BUSY, "with_client"), request(BUSY, "with_counterparty"),
            request(BUSY, "closed"), request(BUSY, "cancelled"),
            request(LIGHT), request(LIGHT),
            request(FEW),
            request(null),
            // The same person's work in another firm never counts in this one.
            request(BUSY, "received", OTHER_MATTER),
        ].join("\n"));
    });

    it("counts a person's open requests only: not closed or cancelled, not unassigned, not another firm's", () => {
        expect(load(ORG, BUSY, "self")).toEqual(["u3|4|false|5|near"]);
        expect(load(ORG, LIGHT, "self")).toEqual(["u4|2|false|10|within"]);
        expect(load(ORG, NONE, "self")).toEqual(["u5|0|false|null|null"]);
    });

    it("gives a member only their own row in the self scope, whoever they name", () => {
        expect(load(ORG, BUSY, "self", `array[${q(LIGHT)}]`)).toEqual(["u3|4|false|5|near"]);
    });

    it("gives the whole firm, with 1 and 2 hidden, to an owner or admin only", () => {
        const expected = [
            "u1|0|false|null|null",
            "u2|0|false|null|null",
            "u3|4|false|5|near",
            "u4|null|true|10|within",
            "u5|0|false|null|null",
            "u7|null|true|1|near",
        ];
        expect(load(ORG, OWNER, "all")).toEqual(expected);
        expect(load(ORG, ADMIN, "all")).toEqual(expected);
        expect(failure(`select * from public.person_open_load(${q(ORG)}, ${q(BUSY)}, 'all')`)).toContain("only an owner or admin");
    });

    it("gives only the status, with no number and no capacity, of the people asked for in the status scope", () => {
        expect(load(ORG, LIGHT, "status", `array[${q(BUSY)}, ${q(LIGHT)}, ${q(NONE)}, ${q(OUTSIDER)}]`)).toEqual([
            "u3|null|false|null|near",
            "u4|null|false|null|within",
            "u5|null|false|null|null",
        ]);
        expect(load(ORG, LIGHT, "status")).toEqual([]);
    });

    it("answers nothing to somebody outside the firm, and keeps the firms apart", () => {
        expect(failure(`select * from public.person_open_load(${q(ORG)}, ${q(OUTSIDER)}, 'self')`)).toContain("not a member");
        expect(failure(`select * from public.person_open_load(${q(OTHER_ORG)}, ${q(OWNER)}, 'self')`)).toContain("not a member");
        expect(load(OTHER_ORG, OUTSIDER, "all")).toEqual(["u3|null|true|null|null", "u6|0|false|null|null"].map((line) => line));
        expect(failure(`select * from public.person_open_load(${q(ORG)}, ${q(OWNER)}, 'everybody')`)).toContain("invalid scope");
    });

    it("returns nothing but numbers, flags and a status: no text, no matter, no request", () => {
        const columns = psql(`select pg_get_function_result('public.person_open_load(uuid, uuid, text, uuid[])'::regprocedure)`);
        expect(columns).toBe("TABLE(user_id uuid, open_count integer, count_hidden boolean, open_cap integer, status text)");
        const everything = psql(`select * from public.person_open_load(${q(ORG)}, ${q(OWNER)}, 'all')`);
        expect(everything).not.toContain("SECRET");
        expect(everything).not.toContain(uid(MATTER));
        expect(everything).not.toContain(uid(101));
    });

    it("is for the service role only", () => {
        for (const role of ["anon", "authenticated"])
            expect(failure(`set role ${role}; select * from public.person_open_load(${q(ORG)}, ${q(OWNER)}, 'self')`)).toContain("permission denied");
    });
});
