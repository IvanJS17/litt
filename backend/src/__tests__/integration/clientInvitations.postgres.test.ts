import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The invitation of a client's person to their account (20261213_06_litt_client_invitations.sql, docs/client-accounts.md): the
// authorized person's shape (a number, an email, or both, never neither, no NULL hole), the invitation (only the hash of the token,
// the expiry bounds, an account of the same matter), the «invited» event written by the database itself, at most one open invitation
// per account, one end per invitation, insert-only on both tables (update, delete and truncate refused, the triggers named on a row),
// row-level security and the backend role's insert-and-read-only grant. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres
// container>; all writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_clientinv_${process.pid}_${Date.now()}`;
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
const WORKSPACE = 20;
const MATTER = 30;
const OTHER_MATTER = 32;
const ANA = 40;
const BETO = 41;
const CARLOS = 42;
const FOREIGN = 43;
const HASH = "0123456789abcdef0123456789abcdef";
const hash64 = (n: number) => n.toString(16).padStart(64, "0");

const person = (id: number, extra: { phone?: boolean; email?: string | null; matter?: number } = {}) => {
    const withPhone = extra.phone ?? true;
    const email = extra.email === undefined ? null : extra.email;
    return `insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, person_email, actor_user_id)
     values (${q(extra.matter ?? MATTER)}, ${q(id)}, 'added', 'Persona ${id}', ${withPhone ? `array['${HASH}']` : "null"}, ${withPhone ? "'5678'" : "null"}, ${email === null ? "null" : `'${email}'`}, ${q(OWNER)})`;
};
const insertAccountId = (personId = ANA, email = "ana@cliente.example", matter = MATTER) =>
    `insert into public.client_accounts(matter_id, person_id, email, created_by) values (${q(matter)}, ${q(personId)}, '${email}', ${q(OWNER)}) returning id`;
const invite = (
    account: string,
    extra: { hash?: string; expires?: string; createdAt?: string; matter?: number; by?: number | null } = {},
) =>
    `insert into public.client_account_invitations(account_id, matter_id, token_hash, expires_at, created_by${extra.createdAt ? ", created_at" : ""})
     values ('${account}', ${q(extra.matter ?? MATTER)}, '${extra.hash ?? hash64(1)}', ${extra.expires ?? "now() + interval '72 hours'"}, ${extra.by === null ? "null" : q(extra.by ?? OWNER)}${extra.createdAt ? `, ${extra.createdAt}` : ""})`;
const inviteId = (account: string, extra: Parameters<typeof invite>[1] = {}) => psql(`${invite(account, extra)} returning id`);
const endEvent = (invitation: string, account: string, action: string, reason: string | null = null, actor: number | null = null) =>
    `insert into public.client_account_invitation_events(invitation_id, account_id, action, reason, actor_user_id)
     values ('${invitation}', '${account}', '${action}', ${reason === null ? "null" : `'${reason}'`}, ${actor === null ? "null" : q(actor)})`;
const count = (table: string) => psql(`select count(*) from public.${table}`);

describe.skipIf(!container)("client invitations in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261213_06_litt_client_invitations.sql"), "utf8");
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
            truncate public.client_account_invitation_events, public.client_account_invitations, public.client_account_events,
              public.client_accounts, public.client_authorized_events, public.org_client_accounts_events cascade;
            delete from public.matter_memberships; delete from public.matters;
            delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 3) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(OWNER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(OTHER_MATTER)}, ${q(WORKSPACE)}, 'Otra iguala', true);
            ${person(ANA, { email: "ana@cliente.example" })}; ${person(BETO)}; ${person(FOREIGN, { matter: OTHER_MATTER })};`);
    });

    it("is created by the migration over the final schema without changing it (re-run twice in setup), with its triggers named", () => {
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261213_06_litt_client_invitations.sql'`)).toBe("1");
        const triggers = psql(`select tgname from pg_trigger
            where tgrelid in ('public.client_account_invitations'::regclass, 'public.client_account_invitation_events'::regclass)
              and not tgisinternal`).split("\n").sort();
        expect(triggers).toEqual([
            "client_account_invitation_events_guard_trigger", "client_account_invitation_events_no_truncate_trigger",
            "client_account_invitations_guard_trigger", "client_account_invitations_invited_event_trigger", "client_account_invitations_no_truncate_trigger",
        ].sort());
    });

    describe("the authorized person: a number, an email, or both", () => {
        it("keeps a number only (as every row written before), an email only, and both", () => {
            expect(psql(`select count(*) from public.client_authorized_events where person_id = ${q(BETO)} and person_email is null and phone_hashes is not null`)).toBe("1");
            psql(person(CARLOS, { phone: false, email: "carlos@cliente.example" }));
            expect(psql(`select phone_hashes is null, phone_last4 is null, person_email from public.client_authorized_events where person_id = ${q(CARLOS)}`)).toBe("t|t|carlos@cliente.example");
            expect(psql(`select cardinality(phone_hashes), phone_last4, person_email from public.client_authorized_events where person_id = ${q(ANA)}`)).toBe("1|5678|ana@cliente.example");
        });

        it("refuses neither: no number and no email", () => {
            expect(failure(person(CARLOS, { phone: false, email: null }))).toContain("client_authorized_events_shape");
            expect(count("client_authorized_events")).toBe("3");
        });

        it("refuses half a number: the hashes without the last four digits, and the last four digits without the hashes", () => {
            expect(failure(`insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, person_email, actor_user_id)
                values (${q(MATTER)}, ${q(CARLOS)}, 'added', 'X', array['${HASH}'], null, 'x@cliente.example', ${q(OWNER)})`)).toContain("client_authorized_events_shape");
            expect(failure(`insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, person_email, actor_user_id)
                values (${q(MATTER)}, ${q(CARLOS)}, 'added', 'X', null, '5678', 'x@cliente.example', ${q(OWNER)})`)).toContain("client_authorized_events_shape");
            expect(failure(`insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, actor_user_id)
                values (${q(MATTER)}, ${q(CARLOS)}, 'added', 'X', array['nothex'], '5678', ${q(OWNER)})`)).toContain("client_authorized_events_shape");
        });

        it("keeps the email normalized: lower case, trimmed, one address, no control character", () => {
            for (const email of ["Ana@Cliente.example", " ana@cliente.example", "ana@cliente.example ", "ana", "ana@", "@cliente.example", "ana@cliente", "a b@cliente.example", "ana@@cliente.example", "ab", ""]) {
                expect(failure(person(CARLOS, { phone: false, email })), JSON.stringify(email)).toContain("client_authorized_events_shape");
            }
            expect(failure(`insert into public.client_authorized_events(matter_id, person_id, action, person_name, person_email, actor_user_id)
                values (${q(MATTER)}, ${q(CARLOS)}, 'added', 'X', 'x@cliente.example' || chr(9), ${q(OWNER)})`)).toContain("client_authorized_events_shape");
        });

        it("lets only an «added» row carry an email, and a removal or a reconfirmation carries nothing", () => {
            expect(failure(`insert into public.client_authorized_events(matter_id, person_id, action, person_email, actor_user_id)
                values (${q(MATTER)}, ${q(ANA)}, 'removed', 'ana@cliente.example', ${q(OWNER)})`)).toContain("client_authorized_events_shape");
            psql(`insert into public.client_authorized_events(matter_id, person_id, action, actor_user_id) values (${q(MATTER)}, ${q(ANA)}, 'removed', ${q(OWNER)})`);
            expect(count("client_authorized_events")).toBe("4");
        });
    });

    describe("the invitation", () => {
        it("is written for an account of the same matter, and the database writes the «invited» event with its author", () => {
            const account = psql(insertAccountId());
            const invitation = inviteId(account);
            expect(psql(`select account_id || '|' || matter_id || '|' || created_by from public.client_account_invitations where id = '${invitation}'`)).toBe(`${account}|${uid(MATTER)}|${uid(OWNER)}`);
            expect(psql(`select action || '|' || actor_user_id || '|' || account_id || '|' || coalesce(reason, 'none') from public.client_account_invitation_events where invitation_id = '${invitation}'`)).toBe(`invited|${uid(OWNER)}|${account}|none`);
            expect(count("client_account_invitation_events")).toBe("1");
        });

        it("keeps only the hash of the token: a column for the hash and none for the token, the hash in its one shape and unique", () => {
            expect(psql(`select string_agg(column_name, ',' order by column_name) from information_schema.columns
                where table_schema = 'public' and table_name in ('client_account_invitations', 'client_account_invitation_events') and column_name ~* '(token|secret|password|session)'`)).toBe("token_hash");
            const account = psql(insertAccountId());
            for (const bad of ["", "abc", hash64(1).toUpperCase(), "g".repeat(64), `${hash64(1)}0`])
                expect(failure(invite(account, { hash: bad })), JSON.stringify(bad)).toContain("client_account_invitations_hash_shape");
            expect(failure(`${invite(account)}`.replace(`'${hash64(1)}'`, "null"))).toContain("null value");
            psql(invite(account));
            const other = psql(insertAccountId(BETO, "beto@cliente.example"));
            expect(failure(invite(other))).toContain("client_account_invitations_token_hash_unique");
        });

        it("bounds the expiry: after the moment it is sent, and at most 30 days later", () => {
            const account = psql(insertAccountId());
            expect(failure(invite(account, { expires: "now() - interval '1 hour'" }))).toContain("client_account_invitations_expiry");
            expect(failure(invite(account, { expires: "now() + interval '31 days'" }))).toContain("client_account_invitations_expiry");
            expect(failure(invite(account, { expires: "null" }))).toContain("null value");
            expect(count("client_account_invitations")).toBe("0");
            psql(invite(account, { expires: "now() + interval '30 days'" }));
        });

        it("refuses an account of another matter, and one that does not exist", () => {
            const account = psql(insertAccountId());
            expect(failure(invite(account, { matter: OTHER_MATTER }))).toContain("foreign key");
            expect(failure(invite(uid(777)))).toContain("foreign key");
        });

        it("is at most one open per account: a second is refused until the first ends or runs out; another account is independent", () => {
            const account = psql(insertAccountId());
            const first = inviteId(account);
            expect(failure(invite(account, { hash: hash64(2) }))).toContain("already has an open invitation");
            const other = psql(insertAccountId(BETO, "beto@cliente.example"));
            psql(invite(other, { hash: hash64(3) }));
            psql(endEvent(first, account, "revoked", "replaced", OWNER));
            const second = inviteId(account, { hash: hash64(2) });
            expect(failure(invite(account, { hash: hash64(4) }))).toContain("already has an open invitation");
            psql(endEvent(second, account, "used"));
            psql(invite(account, { hash: hash64(4) }));
            expect(count("client_account_invitations")).toBe("4");
        });

        it("counts one past its expiry as no longer open, with no record needed", () => {
            const account = psql(insertAccountId());
            psql(invite(account, { createdAt: "now() - interval '2 hours'", expires: "now() - interval '1 hour'" }));
            psql(invite(account, { hash: hash64(2) }));
            expect(count("client_account_invitations")).toBe("2");
        });

        it("is never changed, deleted or truncated: the row is the record", () => {
            const account = psql(insertAccountId());
            inviteId(account);
            expect(failure("update public.client_account_invitations set expires_at = now() + interval '1 day'")).toContain("insert-only");
            expect(failure("update public.client_account_invitations set token_hash = repeat('a', 64)")).toContain("insert-only");
            expect(failure("delete from public.client_account_invitations")).toContain("insert-only");
            expect(failure("truncate public.client_account_invitations cascade")).toContain("never truncated");
            expect(count("client_account_invitations")).toBe("1");
        });

        it("blocks deleting the account's matter while it has invitations, and references no user", () => {
            const account = psql(insertAccountId());
            inviteId(account);
            expect(failure(`delete from public.matters where id = ${q(MATTER)}`)).toMatch(/foreign key|violates/);
            expect(psql(`select count(*) from pg_constraint c join pg_class t on t.oid = c.conrelid
                where t.relname in ('client_account_invitations', 'client_account_invitation_events') and c.contype = 'f'
                  and c.confrelid::regclass::text not in ('client_accounts', 'public.client_accounts', 'client_account_invitations', 'public.client_account_invitations')`)).toBe("0");
            psql(`delete from auth.users where id = ${q(OWNER)}`);
            expect(psql("select created_by from public.client_account_invitations")).toBe(uid(OWNER));
        });
    });

    describe("the events of an invitation", () => {
        it("ends once: revoked with its reason, expired, or used; a second end is refused", () => {
            const account = psql(insertAccountId());
            const one = inviteId(account);
            psql(endEvent(one, account, "revoked", "person_removed", OWNER));
            expect(failure(endEvent(one, account, "expired"))).toContain("duplicate key");
            expect(failure(endEvent(one, account, "used"))).toContain("duplicate key");
            const two = inviteId(account, { hash: hash64(2) });
            psql(endEvent(two, account, "expired"));
            expect(psql(`select action || '|' || coalesce(reason, 'none') || '|' || coalesce(actor_user_id::text, 'nobody') from public.client_account_invitation_events where invitation_id = '${two}' and action <> 'invited'`)).toBe("expired|none|nobody");
        });

        it("refuses a revocation that does not say why, an «expired» or «used» that does, a «used» with an author, and a reason it does not know", () => {
            const account = psql(insertAccountId());
            const id = inviteId(account);
            expect(failure(endEvent(id, account, "revoked", null, OWNER))).toContain("client_account_invitation_events_shape");
            expect(failure(endEvent(id, account, "expired", "replaced"))).toContain("client_account_invitation_events_shape");
            expect(failure(endEvent(id, account, "used", "replaced"))).toContain("client_account_invitation_events_shape");
            expect(failure(endEvent(id, account, "used", null, OWNER))).toContain("client_account_invitation_events_shape");
            expect(failure(endEvent(id, account, "revoked", "other", OWNER))).toContain("check");
            expect(failure(endEvent(id, account, "reopened"))).toContain("check");
            expect(count("client_account_invitation_events")).toBe("1");
        });

        it("has one «invited» per invitation, written by the database: one by hand is refused", () => {
            const account = psql(insertAccountId());
            const id = inviteId(account);
            expect(failure(`insert into public.client_account_invitation_events(invitation_id, account_id, action, actor_user_id) values ('${id}', '${account}', 'invited', ${q(OWNER)})`)).toContain("duplicate key");
        });

        it("belongs to an invitation of that same account, and to one that exists", () => {
            const account = psql(insertAccountId());
            const other = psql(insertAccountId(BETO, "beto@cliente.example"));
            const id = inviteId(account);
            expect(failure(endEvent(id, other, "expired"))).toContain("foreign key");
            expect(failure(endEvent(uid(777), account, "expired"))).toContain("foreign key");
        });

        it("is insert-only: no update, no delete, no truncate; and carries neither the token nor its hash", () => {
            const account = psql(insertAccountId());
            const id = inviteId(account);
            psql(endEvent(id, account, "expired"));
            expect(failure("update public.client_account_invitation_events set reason = 'replaced'")).toContain("insert-only");
            expect(failure("delete from public.client_account_invitation_events")).toContain("insert-only");
            expect(failure("truncate public.client_account_invitation_events")).toContain("never truncated");
            expect(count("client_account_invitation_events")).toBe("2");
            expect(psql(`select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'client_account_invitation_events' and column_name ~* '(token|hash)'`)).toBe("0");
        });
    });

    describe("who reads and writes them", () => {
        const TABLES = ["client_account_invitations", "client_account_invitation_events"];

        it("gives the browser roles nothing at all: no read, no write, for a signed-in user or not", () => {
            const account = psql(insertAccountId());
            inviteId(account);
            for (const role of ["authenticated", "anon"] as const) {
                for (const table of TABLES) {
                    expect(failure(asBrowser(role, `select count(*) from public.${table}`)), `${role} reads ${table}`).toContain("permission denied");
                    expect(failure(asBrowser(role, `delete from public.${table}`)), `${role} deletes ${table}`).toContain("permission denied");
                }
                expect(failure(asBrowser(role, invite(account, { hash: hash64(9) })))).toContain("permission denied");
            }
            expect(count("client_account_invitations")).toBe("1");
        });

        it("has row-level security on in both tables, with no policy", () => {
            expect(psql(`select count(*) from pg_class where oid in ('public.client_account_invitations'::regclass, 'public.client_account_invitation_events'::regclass) and relrowsecurity`)).toBe("2");
            expect(psql(`select count(*) from pg_policies where schemaname = 'public' and tablename in ('client_account_invitations', 'client_account_invitation_events')`)).toBe("0");
        });

        it("lets the backend role insert and read, and nothing else", () => {
            const account = psql(insertAccountId());
            psql(asBackend(invite(account)));
            expect(psql(asBackend("select count(*) from public.client_account_invitations")).split("\n")[0]).toBe("1");
            expect(psql(asBackend("select count(*) from public.client_account_invitation_events")).split("\n")[0]).toBe("1");
            for (const table of TABLES) {
                expect(failure(`begin; set local role service_role; update public.${table} set id = id;`), `update ${table}`).toContain("permission denied");
                expect(failure(`begin; set local role service_role; delete from public.${table};`), `delete ${table}`).toContain("permission denied");
                expect(failure(`begin; set local role service_role; truncate public.${table};`), `truncate ${table}`).toContain("permission denied");
            }
        });
    });
});
