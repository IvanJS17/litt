import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The firm's switch «Cuentas de cliente» and the identity of a client's account (20261213_05_litt_client_accounts.sql, docs/client-accounts.md):
// the shape of every row, the newest switch record in force, insert-only on every table (update, delete and truncate refused, the guard
// triggers named), an account hung from a person authorized in the SAME private retainer matter, the creation event written by the database
// itself, one account per person, one close, row-level security (no browser role reads or writes anything) and the backend role's
// insert-and-read-only grant. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes target a disposable
// database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_clientacc_${process.pid}_${Date.now()}`;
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
/** A statement as a browser role, with `sub` set when it is a signed-in user. */
const asBrowser = (role: "authenticated" | "anon", statement: string) =>
    `begin; set local role ${role};
        select set_config('request.jwt.claim.sub', ${q(1)}, true) \\g /dev/null
        ${statement};`;
const asBackend = (statement: string) => `begin; set local role service_role; ${statement}; commit;`;

const OWNER = 1;
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const MATTER = 30;
const PLAIN_MATTER = 31;
const OTHER_MATTER = 32;
const PUBLIC_MATTER = 33;
const ANA = 40;
const BETO = 41;
const FOREIGN = 42;
const HASH = "0123456789abcdef0123456789abcdef";

const addPerson = (person: number, matter = MATTER) =>
    `insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, actor_user_id)
     values (${q(matter)}, ${q(person)}, 'added', 'Persona ${person}', array['${HASH}'], '5678', ${q(OWNER)})`;
const insertAccount = (extra: { matter?: number; person?: number; email?: string } = {}) =>
    `insert into public.client_accounts(matter_id, person_id, email, created_by)
     values (${q(extra.matter ?? MATTER)}, ${q(extra.person ?? ANA)}, '${extra.email ?? "ana@cliente.example"}', ${q(OWNER)})`;
const insertAccountId = (extra: { matter?: number; person?: number; email?: string } = {}) =>
    `${insertAccount(extra)} returning id`;
const close = (account: string, reason: string | null = "lawyer", actor: number | null = OWNER, matter = MATTER) =>
    `insert into public.client_account_events(account_id, matter_id, action, reason, actor_user_id)
     values ('${account}', ${q(matter)}, 'closed', ${reason === null ? "null" : `'${reason}'`}, ${actor === null ? "null" : q(actor)})`;
const setSwitch = (enabled: boolean, org = ORG) =>
    `insert into public.org_client_accounts_events(organization_id, enabled, actor_user_id) values (${q(org)}, ${enabled}, ${q(OWNER)})`;
const count = (table: string) => psql(`select count(*) from public.${table}`);

describe.skipIf(!container)("client accounts in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261213_05_litt_client_accounts.sql"), "utf8");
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
            truncate public.client_account_events, public.client_accounts, public.client_authorized_events,
              public.org_client_accounts_events cascade;
            delete from public.matter_memberships; delete from public.matters;
            delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 3) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(OWNER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false),
              (${q(OTHER_MATTER)}, ${q(WORKSPACE)}, 'Otra iguala', true);
            ${addPerson(ANA)}; ${addPerson(BETO)}; ${addPerson(FOREIGN, OTHER_MATTER)};`);
    });

    it("is created by the migration over the final schema without changing it (re-run twice in setup), with its triggers named", () => {
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261213_05_litt_client_accounts.sql'`)).toBe("1");
        const triggers = psql(`select string_agg(tgname, ',' order by tgname) from pg_trigger
            where tgrelid in ('public.org_client_accounts_events'::regclass, 'public.client_accounts'::regclass, 'public.client_account_events'::regclass)
              and not tgisinternal`);
        expect(triggers).toBe([
            "client_account_events_guard_trigger", "client_account_events_no_truncate_trigger", "client_accounts_created_event_trigger",
            "client_accounts_guard_trigger", "client_accounts_no_truncate_trigger",
            "org_client_accounts_events_guard_trigger", "org_client_accounts_events_no_truncate_trigger",
        ].join(","));
    });

    describe("the firm's switch", () => {
        it("has no record for a firm that never touched it, and the newest record is the one in force", () => {
            expect(count("org_client_accounts_events")).toBe("0");
            psql(setSwitch(true));
            psql(setSwitch(false));
            psql(setSwitch(true, OTHER_ORG));
            psql(setSwitch(true));
            expect(psql(`select enabled from public.org_client_accounts_events where organization_id = ${q(ORG)} order by seq desc limit 1`)).toBe("t");
            expect(psql(`select count(*) from public.org_client_accounts_events where organization_id = ${q(ORG)}`)).toBe("3");
        });

        it("is not for a personal organization, nor for an organization that does not exist", () => {
            // Creating a user creates its personal organization.
            const personal = psql(`select id from public.organizations where personal_user_id = ${q(2)}`);
            expect(personal).toMatch(/^[0-9a-f-]{36}$/);
            expect(failure(`insert into public.org_client_accounts_events(organization_id, enabled, actor_user_id) values ('${personal}', true, ${q(OWNER)})`)).toContain("not to a personal organization");
            expect(failure(setSwitch(true, 99))).toContain("not to a personal organization");
            expect(count("org_client_accounts_events")).toBe("0");
        });

        it("is insert-only: no update, no delete, no truncate", () => {
            psql(setSwitch(true));
            expect(failure("update public.org_client_accounts_events set enabled = false")).toContain("insert-only");
            expect(failure("delete from public.org_client_accounts_events")).toContain("insert-only");
            expect(failure("truncate public.org_client_accounts_events")).toContain("never truncated");
            expect(count("org_client_accounts_events")).toBe("1");
        });

        it("keeps the record when the person who changed it erases their account (no actor foreign key)", () => {
            psql(setSwitch(true));
            psql(`delete from auth.users where id = ${q(OWNER)}`);
            expect(psql("select actor_user_id from public.org_client_accounts_events")).toBe(uid(OWNER));
        });
    });

    describe("the identity of an account", () => {
        it("is written for a person authorized in the same private retainer matter, and the database writes the «created» event with its author", () => {
            const id = psql(insertAccountId());
            expect(psql(`select email, matter_id, person_id, created_by from public.client_accounts where id = '${id}'`)).toBe(`ana@cliente.example|${uid(MATTER)}|${uid(ANA)}|${uid(OWNER)}`);
            expect(psql(`select action || '|' || actor_user_id || '|' || matter_id || '|' || coalesce(reason, 'none') from public.client_account_events where account_id = '${id}'`)).toBe(`created|${uid(OWNER)}|${uid(MATTER)}|none`);
            expect(count("client_account_events")).toBe("1");
        });

        it("refuses a person who is not authorized in THIS matter: another matter's person, an unknown one", () => {
            expect(failure(insertAccount({ person: FOREIGN }))).toContain("names a person authorized in this matter");
            expect(failure(insertAccount({ person: 99 }))).toContain("names a person authorized in this matter");
            expect(count("client_accounts")).toBe("0");
            expect(count("client_account_events")).toBe("0");
        });

        it("refuses a matter that is not a private retainer matter", () => {
            expect(failure(insertAccount({ matter: PLAIN_MATTER }))).toContain("private retainer matter");
            psql(`insert into public.matters(id, workspace_id, name, is_retainer, visibility) values (${q(PUBLIC_MATTER)}, ${q(WORKSPACE)}, 'Pública', true, 'public')`);
            expect(failure(insertAccount({ matter: PUBLIC_MATTER }))).toContain("private retainer matter");
            expect(failure(insertAccount({ matter: 99 }))).toMatch(/private retainer|foreign key/);
        });

        it("is one per authorized person, ever", () => {
            psql(insertAccount());
            expect(failure(insertAccount({ email: "otra@cliente.example" }))).toContain("duplicate key");
            psql(insertAccount({ person: BETO, email: "beto@cliente.example" }));
            expect(count("client_accounts")).toBe("2");
        });

        it("keeps the email normalized: lower case, trimmed, one address, no control character", () => {
            for (const email of ["Ana@Cliente.example", " ana@cliente.example", "ana@cliente.example ", "ana", "ana@", "@cliente.example", "ana@cliente", "a b@cliente.example", "ana@@cliente.example", "ab", ""]) {
                expect(failure(insertAccount({ email })), JSON.stringify(email)).toContain("client_accounts_email_shape");
            }
            expect(failure(`insert into public.client_accounts(matter_id, person_id, email, created_by) values (${q(MATTER)}, ${q(ANA)}, 'ana@x.example' || chr(9), ${q(OWNER)})`)).toContain("client_accounts_email_shape");
            expect(failure(`insert into public.client_accounts(matter_id, person_id, email, created_by) values (${q(MATTER)}, ${q(ANA)}, null, ${q(OWNER)})`)).toContain("null value");
            expect(failure(`insert into public.client_accounts(matter_id, person_id, email, created_by) values (${q(MATTER)}, ${q(ANA)}, 'ana@cliente.example', null)`)).toContain("null value");
            expect(count("client_accounts")).toBe("0");
        });

        it("is never changed or deleted or truncated: the row is the record", () => {
            psql(insertAccount());
            expect(failure("update public.client_accounts set email = 'otro@cliente.example'")).toContain("insert-only");
            expect(failure("update public.client_accounts set person_id = gen_random_uuid()")).toContain("insert-only");
            expect(failure("delete from public.client_accounts")).toContain("insert-only");
            expect(failure("truncate public.client_accounts cascade")).toContain("never truncated");
            expect(count("client_accounts")).toBe("1");
        });

        it("blocks deleting the matter while it has accounts", () => {
            psql(insertAccount());
            expect(failure(`delete from public.matters where id = ${q(MATTER)}`)).toMatch(/foreign key|violates/);
        });

        it("is not a user: no row in auth.users, in the firm's members or in the matter's members, and no reference to any of them", () => {
            const seen = () => psql(`select (select count(*) from public.org_members) || '|' || (select count(*) from public.matter_memberships) || '|' || (select count(*) from auth.users) || '|' || (select count(*) from public.organizations)`);
            const before = seen();
            psql(insertAccount());
            expect(seen()).toBe(before);
            expect(
                psql(`select count(*) from pg_constraint c join pg_class t on t.oid = c.conrelid
                  where t.relname in ('client_accounts', 'client_account_events', 'org_client_accounts_events') and c.contype = 'f'
                    and c.confrelid::regclass::text not in ('matters', 'client_accounts', 'organizations', 'public.matters', 'public.client_accounts', 'public.organizations')`),
            ).toBe("0");
            expect(
                psql(`select count(*) from information_schema.columns where table_schema = 'public'
                  and table_name in ('client_accounts', 'client_account_events') and column_name ~* '(password|secret|token|session|hash|phone)'`),
            ).toBe("0");
        });

        it("keeps the account when the lawyer who created it erases their account (no actor foreign key)", () => {
            psql(insertAccount());
            psql(`delete from auth.users where id = ${q(OWNER)}`);
            expect(psql("select created_by from public.client_accounts")).toBe(uid(OWNER));
        });
    });

    describe("the events of an account", () => {
        it("closes once, by a lawyer (who is named) or by the system (nobody)", () => {
            const first = psql(insertAccountId());
            const second = psql(insertAccountId({ person: BETO, email: "beto@cliente.example" }));
            psql(close(first));
            psql(close(second, "system", null));
            expect(failure(close(first))).toContain("duplicate key");
            expect(psql(`select count(*) from public.client_account_events where action = 'closed'`)).toBe("2");
            expect(psql(`select reason || '|' || coalesce(actor_user_id::text, 'nobody') from public.client_account_events where account_id = '${second}' and action = 'closed'`)).toBe("system|nobody");
        });

        it("refuses a close that does not say why or who, a created event written by hand, and a reason it does not know", () => {
            const id = psql(insertAccountId());
            expect(failure(close(id, null, null))).toContain("client_account_events_shape");
            expect(failure(close(id, null))).toContain("client_account_events_shape");
            expect(failure(close(id, "lawyer", null))).toContain("client_account_events_shape");
            expect(failure(close(id, "other"))).toContain("check");
            expect(failure(`insert into public.client_account_events(account_id, matter_id, action, actor_user_id) values ('${id}', ${q(MATTER)}, 'created', ${q(OWNER)})`)).toContain("duplicate key");
            expect(failure(`insert into public.client_account_events(account_id, matter_id, action, actor_user_id) values ('${id}', ${q(MATTER)}, 'reopened', ${q(OWNER)})`)).toContain("check");
            expect(count("client_account_events")).toBe("1");
        });

        it("belongs to an account of the same matter, and to an account that exists", () => {
            const id = psql(insertAccountId());
            expect(failure(close(id, "lawyer", OWNER, OTHER_MATTER))).toContain("foreign key");
            expect(failure(close(uid(777)))).toContain("foreign key");
        });

        it("is insert-only: no update, no delete, no truncate", () => {
            const id = psql(insertAccountId());
            psql(close(id));
            expect(failure("update public.client_account_events set reason = 'system'")).toContain("insert-only");
            expect(failure("delete from public.client_account_events")).toContain("insert-only");
            expect(failure("truncate public.client_account_events")).toContain("never truncated");
            expect(count("client_account_events")).toBe("2");
        });
    });

    describe("who reads and writes them", () => {
        const TABLES = ["org_client_accounts_events", "client_accounts", "client_account_events"];

        it("gives the browser roles nothing at all: no read, no write, for a signed-in user or not, even the firm's owner", () => {
            psql(setSwitch(true));
            const id = psql(insertAccountId());
            psql(close(id));
            for (const role of ["authenticated", "anon"] as const) {
                for (const table of TABLES) {
                    expect(failure(asBrowser(role, `select count(*) from public.${table}`)), `${role} reads ${table}`).toContain("permission denied");
                    expect(failure(asBrowser(role, `delete from public.${table}`)), `${role} deletes ${table}`).toContain("permission denied");
                }
                expect(failure(asBrowser(role, insertAccount({ person: BETO })))).toContain("permission denied");
                expect(failure(asBrowser(role, setSwitch(true)))).toContain("permission denied");
                expect(failure(asBrowser(role, `update public.client_accounts set email = 'x@y.example'`))).toContain("permission denied");
            }
            expect(count("client_accounts")).toBe("1");
        });

        it("has row-level security on in all three tables, with no policy", () => {
            expect(psql(`select count(*) from pg_class where oid in ('public.org_client_accounts_events'::regclass, 'public.client_accounts'::regclass, 'public.client_account_events'::regclass) and relrowsecurity`)).toBe("3");
            expect(psql(`select count(*) from pg_policies where schemaname = 'public' and tablename in ('org_client_accounts_events', 'client_accounts', 'client_account_events')`)).toBe("0");
        });

        it("lets the backend role insert and read, and nothing else", () => {
            psql(asBackend(setSwitch(true)));
            const id = psql(asBackend(insertAccountId())).split("\n")[0];
            expect(id).toMatch(/^[0-9a-f-]{36}$/);
            psql(asBackend(close(id)));
            const expected: Record<string, string> = { org_client_accounts_events: "1", client_accounts: "1", client_account_events: "2" };
            for (const table of TABLES) expect(psql(asBackend(`select count(*) from public.${table}`)).split("\n")[0], table).toBe(expected[table]);
            for (const table of TABLES) {
                expect(failure(`begin; set local role service_role; update public.${table} set id = id;`), `update ${table}`).toContain("permission denied");
                expect(failure(`begin; set local role service_role; delete from public.${table};`), `delete ${table}`).toContain("permission denied");
                expect(failure(`begin; set local role service_role; truncate public.${table};`), `truncate ${table}`).toContain("permission denied");
            }
        });
    });
});
