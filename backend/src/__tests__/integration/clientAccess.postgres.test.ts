import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// A client's access (20261213_08_litt_client_access.sql, docs/client-accounts.md, C7-4): the secret of the second factor of an
// invitation, the credentials (insert-only; the newest row is in force) whose insert uses the invitation up and ends the account's
// sessions in the same statement, the acceptance of the client terms, the sessions (only last_seen_at moves, forward) and their
// revocations (insert-only), row-level security, and the backend role's narrow grants. Opt in with
// MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_clientaccess_${process.pid}_${Date.now()}`;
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
const asBrowser = (role: "authenticated" | "anon", statement: string) =>
    `begin; set local role ${role};
        select set_config('request.jwt.claim.sub', ${q(1)}, true) \\g /dev/null
        ${statement};`;
const asBackend = (statement: string) => `begin; set local role service_role; ${statement}; commit;`;

const OWNER = 1;
const ORG = 10;
const WORKSPACE = 20;
const MATTER = 30;
const ANA = 40;
const HASH = "0123456789abcdef0123456789abcdef";
const hash64 = (n: number) => n.toString(16).padStart(64, "0");
const PASSWORD_HASH = `scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$${"a".repeat(86)}`;
const count = (table: string) => psql(`select count(*) from public.${table}`);

const account = () =>
    psql(`insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, person_email, actor_user_id)
            values (${q(MATTER)}, ${q(ANA)}, 'added', 'Ana', array['${HASH}'], '5678', 'ana@cliente.example', ${q(OWNER)});
          insert into public.client_accounts(matter_id, person_id, email, created_by) values (${q(MATTER)}, ${q(ANA)}, 'ana@cliente.example', ${q(OWNER)}) returning id`).split("\n")[0];
const invitation = (accountId: string, extra: { hash?: string; createdAt?: string; expires?: string } = {}) =>
    psql(`insert into public.client_account_invitations(account_id, matter_id, token_hash, expires_at, created_by${extra.createdAt ? ", created_at" : ""})
          values ('${accountId}', ${q(MATTER)}, '${extra.hash ?? hash64(1)}', ${extra.expires ?? "now() + interval '72 hours'"}, ${q(OWNER)}${extra.createdAt ? `, ${extra.createdAt}` : ""}) returning id`).split("\n")[0];
const credentials = (accountId: string, invitationId: string, hash = PASSWORD_HASH) =>
    `insert into public.client_account_credentials(account_id, invitation_id, password_hash, secret_encrypted, secret_iv, secret_tag)
     values ('${accountId}', '${invitationId}', '${hash}', 'ct', 'iv', 'tag')`;
const session = (accountId: string, extra: { hash?: string; expires?: string } = {}) =>
    psql(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${accountId}', '${extra.hash ?? hash64(10)}', ${extra.expires ?? "now() + interval '7 days'"}) returning id`).split("\n")[0];

const TABLES = ["client_account_totp_setups", "client_account_credentials", "client_terms_acceptances", "client_sessions", "client_session_revocations", "client_account_totp_uses"];

describe.skipIf(!container)("client access in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261213_08_litt_client_access.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    }, 60_000);

    beforeEach(() => {
        // Replica mode skips the guard triggers (insert-only) for the cleanup only.
        psql(`set session_replication_role = replica;
            truncate public.client_account_totp_uses, public.client_session_revocations, public.client_sessions, public.client_terms_acceptances, public.client_account_credentials,
              public.client_account_totp_setups, public.client_account_invitation_events, public.client_account_invitations,
              public.client_account_events, public.client_accounts, public.client_authorized_events, public.org_client_accounts_events cascade;
            delete from public.matters; delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 3) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(OWNER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true);`);
    });

    it("is in the ledger once, and has its triggers named", () => {
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261213_08_litt_client_access.sql'`)).toBe("1");
        const triggers = psql(`select tgname from pg_trigger
            where tgrelid in (${TABLES.map((table) => `'public.${table}'::regclass`).join(", ")}) and not tgisinternal`).split("\n").sort();
        expect(triggers).toEqual([
            "client_account_credentials_guard_trigger", "client_account_credentials_no_truncate_trigger",
            "client_account_credentials_revoke_sessions_trigger", "client_account_credentials_used_event_trigger",
            "client_account_totp_setups_guard_trigger", "client_account_totp_setups_no_truncate_trigger",
            "client_account_totp_uses_guard_trigger", "client_account_totp_uses_no_truncate_trigger",
            "client_session_revocations_guard_trigger", "client_session_revocations_no_truncate_trigger",
            "client_sessions_guard_trigger", "client_sessions_no_truncate_trigger",
            "client_terms_acceptances_guard_trigger", "client_terms_acceptances_no_truncate_trigger",
        ].sort());
    });

    describe("the secret of the second factor of an invitation", () => {
        const setup = (accountId: string, invitationId: string) =>
            `insert into public.client_account_totp_setups(invitation_id, account_id, secret_encrypted, secret_iv, secret_tag) values ('${invitationId}', '${accountId}', 'ct', 'iv', 'tag')`;

        it("is one per invitation, of the invitation's own account, and never changed or deleted", () => {
            const a = account();
            const i = invitation(a);
            psql(setup(a, i));
            expect(failure(setup(a, i))).toContain("client_account_totp_setups_invitation_unique");
            // A secret for an invitation of another account (a second invitation, once the first has ended): the pair must exist together.
            psql(`insert into public.client_account_invitation_events(invitation_id, account_id, action, reason, actor_user_id) values ('${i}', '${a}', 'revoked', 'replaced', ${q(OWNER)})`);
            const second = invitation(a, { hash: hash64(2) });
            expect(failure(setup(uid(777), second))).toContain("foreign key");
            expect(failure("update public.client_account_totp_setups set secret_tag = 'x'")).toContain("insert-only");
            expect(failure("delete from public.client_account_totp_setups")).toContain("insert-only");
            expect(failure("truncate public.client_account_totp_setups")).toContain("never truncated");
            expect(failure(`insert into public.client_account_totp_setups(invitation_id, account_id, secret_encrypted, secret_iv, secret_tag) values ('${i}', '${a}', '', 'iv', 'tag')`)).toMatch(/duplicate key|secret_shape/);
        });

        it("keeps only encrypted pieces: no column for a plain secret", () => {
            expect(psql(`select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'client_account_totp_setups' and column_name ~* '(secret|totp|code|password)'`)).toBe("secret_encrypted,secret_iv,secret_tag");
        });
    });

    describe("the credentials", () => {
        it("writes the «used» event of the invitation in the same statement, with no author and no reason", () => {
            const a = account();
            const i = invitation(a);
            psql(credentials(a, i));
            expect(psql(`select action || '|' || coalesce(reason, 'none') || '|' || coalesce(actor_user_id::text, 'nobody') from public.client_account_invitation_events where invitation_id = '${i}' and action <> 'invited'`)).toBe("used|none|nobody");
        });

        it("is one row per invitation: a second completion of the same invitation is refused, and so is one of an invitation already ended", () => {
            const a = account();
            const i = invitation(a);
            psql(credentials(a, i));
            expect(failure(credentials(a, i))).toContain("client_account_credentials_invitation_unique");
            const revoked = invitation(a, { hash: hash64(2) });
            psql(`insert into public.client_account_invitation_events(invitation_id, account_id, action, reason, actor_user_id) values ('${revoked}', '${a}', 'revoked', 'replaced', ${q(OWNER)})`);
            expect(failure(credentials(a, revoked))).toContain("duplicate key");
            expect(count("client_account_credentials")).toBe("1");
        });

        it("is refused for an invitation past its expiry, and for one that does not belong to the account", () => {
            const a = account();
            const late = invitation(a, { createdAt: "now() - interval '2 hours'", expires: "now() - interval '1 hour'" });
            expect(failure(credentials(a, late))).toContain("past its expiry");
            const i = invitation(a, { hash: hash64(2) });
            expect(failure(credentials(uid(777), i))).toMatch(/not open for this account|foreign key/);
            expect(count("client_account_credentials")).toBe("0");
            expect(psql(`select count(*) from public.client_account_invitation_events where action = 'used'`)).toBe("0");
        });

        it("keeps a hash in its one shape (scrypt with its parameters), never a bare password", () => {
            const a = account();
            const i = invitation(a);
            for (const bad of ["", "correct horse battery", "scrypt$1$2$3$a$b", "bcrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$bbbb", `scrypt$32768$8$1$AAAA AAAA$${"a".repeat(86)}`])
                expect(failure(credentials(a, i, bad)), JSON.stringify(bad)).toContain("client_account_credentials_hash_shape");
            expect(count("client_account_credentials")).toBe("0");
            expect(psql(`select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'client_account_credentials' and column_name ~* '(password|secret)'`)).toBe("password_hash,secret_encrypted,secret_iv,secret_tag");
        });

        it("replaces the credentials of the account: a new invitation completed adds a row (the newest is in force) and revokes the open sessions", () => {
            const a = account();
            const first = invitation(a);
            psql(credentials(a, first));
            const s1 = session(a, { hash: hash64(10) });
            const s2 = session(a, { hash: hash64(11) });
            psql(`insert into public.client_session_revocations(session_id, account_id, reason) values ('${s2}', '${a}', 'signed_out')`);
            const second = invitation(a, { hash: hash64(2) });
            psql(credentials(a, second));
            expect(count("client_account_credentials")).toBe("2");
            expect(psql(`select invitation_id from public.client_account_credentials where account_id = '${a}' order by seq desc limit 1`)).toBe(second);
            expect(psql(`select session_id || '|' || reason from public.client_session_revocations order by seq`).split("\n")).toEqual([`${s2}|signed_out`, `${s1}|credentials_reset`]);
            // A session that starts after the new credentials is not revoked by them.
            session(a, { hash: hash64(12) });
            expect(count("client_session_revocations")).toBe("2");
        });

        it("is insert-only: no update, no delete, no truncate", () => {
            const a = account();
            psql(credentials(a, invitation(a)));
            expect(failure("update public.client_account_credentials set password_hash = password_hash")).toContain("insert-only");
            expect(failure("delete from public.client_account_credentials")).toContain("insert-only");
            expect(failure("truncate public.client_account_credentials cascade")).toContain("never truncated");
        });
    });

    describe("the acceptance of the client terms", () => {
        const accept = (accountId: string, version: string) => `insert into public.client_terms_acceptances(account_id, version) values ('${accountId}', '${version}')`;

        it("records a version once per account, never «pending», never a version with spaces or empty or longer than 40", () => {
            const a = account();
            psql(accept(a, "2026-12-20"));
            expect(failure(accept(a, "2026-12-20"))).toContain("client_terms_acceptances_once");
            psql(accept(a, "2027-01-15"));
            for (const bad of ["pending", "", " 2026-12-20", "2026-12-20 ", "x".repeat(41)]) expect(failure(accept(a, bad)), JSON.stringify(bad)).toContain("client_terms_acceptances_version_shape");
            expect(failure(accept(uid(777), "2026-12-20"))).toContain("foreign key");
            expect(count("client_terms_acceptances")).toBe("2");
        });

        it("can name the invitation it came with, of the same account, and is insert-only", () => {
            const a = account();
            const i = invitation(a);
            psql(`insert into public.client_terms_acceptances(account_id, version, invitation_id) values ('${a}', '2026-12-20', '${i}')`);
            expect(failure(`insert into public.client_terms_acceptances(account_id, version, invitation_id) values ('${a}', '2027-01-01', '${uid(555)}')`)).toContain("foreign key");
            expect(failure("update public.client_terms_acceptances set version = '2030-01-01'")).toContain("insert-only");
            expect(failure("delete from public.client_terms_acceptances")).toContain("insert-only");
            expect(failure("truncate public.client_terms_acceptances")).toContain("never truncated");
        });
    });

    describe("the sessions", () => {
        it("keep only the hash of the token, in its one shape and unique", () => {
            const a = account();
            for (const bad of ["", "abc", "A".repeat(64), "g".repeat(64), `${hash64(1)}0`]) expect(failure(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${a}', '${bad}', now() + interval '1 day')`), JSON.stringify(bad)).toContain("client_sessions_hash_shape");
            session(a);
            expect(failure(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${a}', '${hash64(10)}', now() + interval '1 day')`)).toContain("client_sessions_token_hash_unique");
            expect(psql(`select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'client_sessions' and column_name ~* '(token|secret|password)'`)).toBe("token_hash");
        });

        it("last at most 7 days, and belong to an account that exists", () => {
            const a = account();
            expect(failure(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${a}', '${hash64(20)}', now() + interval '8 days')`)).toContain("client_sessions_life");
            expect(failure(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${a}', '${hash64(21)}', now() - interval '1 minute')`)).toContain("client_sessions_life");
            expect(failure(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${uid(777)}', '${hash64(22)}', now() + interval '1 day')`)).toContain("foreign key");
            expect(failure(`insert into public.client_sessions(account_id, token_hash, expires_at) values ('${a}', '${hash64(23)}', null)`)).toContain("null value");
            session(a, { expires: "now() + interval '7 days'" });
        });

        it("change only last_seen_at, and only forward; never deleted or truncated", () => {
            const a = account();
            const s = session(a);
            psql(`update public.client_sessions set last_seen_at = last_seen_at + interval '1 minute' where id = '${s}'`);
            expect(failure(`update public.client_sessions set last_seen_at = last_seen_at - interval '1 hour' where id = '${s}'`)).toContain("never goes back");
            for (const set of ["expires_at = expires_at + interval '1 hour'", `token_hash = '${hash64(99)}'`, `account_id = '${uid(777)}'`, "created_at = created_at - interval '1 day'", `id = '${uid(888)}'`])
                expect(failure(`update public.client_sessions set ${set} where id = '${s}'`), set).toMatch(/only last_seen_at|foreign key|check/);
            expect(failure("delete from public.client_sessions")).toContain("never deleted");
            expect(failure("truncate public.client_sessions cascade")).toContain("never truncated");
            expect(count("client_sessions")).toBe("1");
        });
    });

    describe("the used codes of the second factor", () => {
        it("are one per account and step, of an account that exists, and insert-only", () => {
            const a = account();
            const use = (accountId: string, step: number | string) => `insert into public.client_account_totp_uses(account_id, step) values ('${accountId}', ${step})`;
            psql(use(a, 59_000_000));
            psql(use(a, 59_000_001));
            expect(failure(use(a, 59_000_000))).toContain("client_account_totp_uses_step_unique");
            expect(psql(`select max(step) from public.client_account_totp_uses where account_id = '${a}'`)).toBe("59000001");
            const b = account();
            psql(use(b, 59_000_000));
            expect(failure(use(uid(777), 1))).toContain("foreign key");
            expect(failure(use(a, -1))).toContain("check");
            expect(failure("update public.client_account_totp_uses set step = 1")).toContain("insert-only");
            expect(failure("delete from public.client_account_totp_uses")).toContain("insert-only");
            expect(failure("truncate public.client_account_totp_uses")).toContain("never truncated");
            expect(count("client_account_totp_uses")).toBe("3");
        });
    });

    describe("the revocations", () => {
        it("end a session once, with a reason it knows, and are insert-only", () => {
            const a = account();
            const s = session(a);
            psql(`insert into public.client_session_revocations(session_id, account_id, reason) values ('${s}', '${a}', 'signed_out')`);
            expect(failure(`insert into public.client_session_revocations(session_id, account_id, reason) values ('${s}', '${a}', 'account_unusable')`)).toContain("client_session_revocations_session_unique");
            const other = session(a, { hash: hash64(11) });
            expect(failure(`insert into public.client_session_revocations(session_id, account_id, reason) values ('${other}', '${a}', 'because')`)).toContain("check");
            expect(failure(`insert into public.client_session_revocations(session_id, account_id, reason) values ('${uid(777)}', '${a}', 'signed_out')`)).toContain("foreign key");
            expect(failure("update public.client_session_revocations set reason = 'signed_out'")).toContain("insert-only");
            expect(failure("delete from public.client_session_revocations")).toContain("insert-only");
            expect(failure("truncate public.client_session_revocations")).toContain("never truncated");
        });
    });

    describe("a client account is not a firm user", () => {
        it("references no user, no member and no profile from any of the new tables", () => {
            expect(psql(`select count(*) from pg_constraint c join pg_class t on t.oid = c.conrelid
                where t.relname = any(array[${TABLES.map((t) => `'${t}'`).join(", ")}]) and c.contype = 'f'
                  and c.confrelid::regclass::text not in ('client_accounts', 'public.client_accounts', 'client_account_invitations', 'public.client_account_invitations', 'client_sessions', 'public.client_sessions')`)).toBe("0");
        });
    });

    describe("who reads and writes them", () => {
        it("gives the browser roles nothing at all", () => {
            const a = account();
            session(a);
            for (const role of ["authenticated", "anon"] as const)
                for (const table of TABLES) {
                    expect(failure(asBrowser(role, `select count(*) from public.${table}`)), `${role} reads ${table}`).toContain("permission denied");
                    expect(failure(asBrowser(role, `delete from public.${table}`)), `${role} deletes ${table}`).toContain("permission denied");
                }
        });

        it("has row-level security on in all five tables, with no policy", () => {
            expect(psql(`select count(*) from pg_class where oid in (${TABLES.map((t) => `'public.${t}'::regclass`).join(", ")}) and relrowsecurity`)).toBe("5");
            expect(psql(`select count(*) from pg_policies where schemaname = 'public' and tablename = any(array[${TABLES.map((t) => `'${t}'`).join(", ")}])`)).toBe("0");
        });

        it("lets the backend role insert and read, update only last_seen_at of a session, and nothing else", () => {
            const a = account();
            const i = invitation(a);
            psql(asBackend(credentials(a, i)));
            const s = session(a);
            psql(asBackend(`update public.client_sessions set last_seen_at = now() + interval '1 minute' where id = '${s}'`));
            expect(psql(asBackend("select count(*) from public.client_account_credentials")).split("\n")[0]).toBe("1");
            expect(failure(`begin; set local role service_role; update public.client_sessions set expires_at = expires_at where id = '${s}';`)).toContain("permission denied");
            expect(failure(`begin; set local role service_role; update public.client_sessions set token_hash = token_hash where id = '${s}';`)).toContain("permission denied");
            for (const table of TABLES) {
                if (table !== "client_sessions") expect(failure(`begin; set local role service_role; update public.${table} set id = id;`), `update ${table}`).toContain("permission denied");
                expect(failure(`begin; set local role service_role; delete from public.${table};`), `delete ${table}`).toContain("permission denied");
                expect(failure(`begin; set local role service_role; truncate public.${table};`), `truncate ${table}`).toContain("permission denied");
            }
        });
    });
});
