import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Real PostgreSQL semantics in a disposable database. PGlite is an optional
// local alternative, not an application dependency; CI can use the same
// Docker/Postgres container as the departure-retention suite.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const pgliteModule = process.env.MIKE_TEST_PGLITE_MODULE;
const database = `mike_lifecycle_${process.pid}_${Date.now()}`;
const uid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
let embedded:
    | {
          exec: (s: string) => Promise<unknown>;
          query: (s: string) => Promise<{ rows: Record<string, unknown>[] }>;
          close: () => Promise<void>;
      }
    | undefined;
const dockerSql = (s: string) =>
    execFileSync(
        "docker",
        [
            "exec",
            "-i",
            container!,
            "psql",
            "-U",
            "postgres",
            "-d",
            database,
            "-v",
            "ON_ERROR_STOP=1",
            "-XqAt",
        ],
        { input: s, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    ).trim();
const execute = async (s: string) => {
    if (embedded) await embedded.exec(s);
    else dockerSql(s);
};
const value = async (s: string) =>
    embedded
        ? String(Object.values((await embedded.query(s)).rows[0])[0])
        : dockerSql(s);
const remove = (actor = 1) =>
    execute(`select public.soft_delete_organization(${q(10)},${q(actor)})`);
const restore = (actor = 1) =>
    execute(`select public.restore_organization(${q(10)},${q(actor)})`);

describe.skipIf(!container && !pgliteModule)(
    "organization audit and lifecycle in PostgreSQL",
    () => {
        let created = false;
        beforeAll(async () => {
            if (pgliteModule) {
                const { PGlite } = await import(pgliteModule);
                const { pgcrypto } = await import(
                    new URL("./contrib/pgcrypto.js", pgliteModule).href
                );
                const { pg_trgm } = await import(
                    new URL("./contrib/pg_trgm.js", pgliteModule).href
                );
                embedded = new PGlite({ extensions: { pgcrypto, pg_trgm } });
                await execute(
                    "create role anon; create role authenticated; create role service_role bypassrls;",
                );
            } else {
                execFileSync("docker", [
                    "exec",
                    container!,
                    "createdb",
                    "-U",
                    "postgres",
                    database,
                ]);
                created = true;
            }
            await execute(
                "create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());",
            );
            await execute(readFileSync(resolve("schema.sql"), "utf8"));
            // schema.sql is the FINAL shape. The 20261014_* migrations are NOT replayed over it: they would put back the working
            // soft_delete_organization / purge_expired_organizations that 20261023_12 replaced with a refusal (TD-008: no organization
            // deletion until retention is approved), and the audit_events foreign key that 20261024_51 dropped (account erasure keeps
            // insert-only audit rows). Replaying them tested behaviour the product removed.
        }, 60_000);
        afterAll(async () => {
            if (embedded) await embedded.close();
            if (created)
                execFileSync("docker", [
                    "exec",
                    container!,
                    "dropdb",
                    "-U",
                    "postgres",
                    "--force",
                    database,
                ]);
        });
        beforeEach(async () => {
            await execute(`set session_replication_role = replica; truncate auth.users,public.organizations,public.audit_events,public.db_jobs cascade; set session_replication_role = origin;
          insert into auth.users(id,email) values (${q(1)},'owner@example.test'),(${q(2)},'member@example.test'),(${q(3)},'admin@example.test'),(${q(4)},'outsider@example.test');
          insert into public.organizations(id,name,created_by) values (${q(10)},'Synthetic Firm',${q(1)}),(${q(11)},'Other Firm',${q(4)});
          insert into public.org_members(org_id,user_id,role) values (${q(10)},${q(1)},'owner'),(${q(10)},${q(2)},'member'),(${q(10)},${q(3)},'admin'),(${q(11)},${q(4)},'owner');
          insert into public.projects(id,org_id,user_id,name) values (${q(20)},${q(10)},${q(2)},'Private matter');
          insert into public.chats(id,org_id,user_id,title) values (${q(30)},${q(10)},${q(2)},'Private chat');
          insert into public.tabular_reviews(id,org_id,user_id,title) values (${q(40)},${q(10)},${q(2)},'Private review');
          insert into public.documents(id,org_id,user_id,library_kind) values (${q(50)},${q(10)},${q(2)},'file');`);
        });
        it("requires both deletion timestamps and a positive recovery period", async () => {
            await expect(execute(`update public.organizations set deleted_at=now() where id=${q(10)}`)).rejects.toThrow();
            await expect(execute(`update public.organizations set purge_after=now() where id=${q(10)}`)).rejects.toThrow();
            await expect(execute(`update public.organizations set deleted_at=now(),purge_after=now() where id=${q(10)}`)).rejects.toThrow();
        });
        // The product can no longer put an organization in the deleted state (soft_delete_organization refuses). The guards that
        // read deleted_at stay in the schema as defence in depth, so these tests set the state directly.
        const markDeleted = (id = 10) =>
            execute(`update public.organizations set deleted_at=now(),purge_after=now()+interval '30 days' where id=${q(id)}`);
        it("refuses to delete an organization for every actor, and changes nothing", async () => {
            for (const actor of [1, 2, 3, 4])
                await expect(remove(actor)).rejects.toThrow(/Organization deletion is not available/);
            expect(await value(`select deleted_at is null and purge_after is null from public.organizations where id=${q(10)}`)).toMatch(/^(true|t)$/);
            expect(await value(`select count(*) from public.projects where org_id=${q(10)}`)).toBe("1");
            expect(await value(`select count(*) from public.active_org_members where org_id=${q(10)}`)).toBe("3");
            expect(await value("select count(*) from public.audit_events where action='org.deleted'")).toBe("0");
        });
        it("purges nothing, even an organization whose recovery period is over, and refuses a direct DELETE of a team organization", async () => {
            await execute(`update public.organizations set deleted_at=now()-interval '31 days',purge_after=now() where id=${q(10)}`);
            expect(await value("select public.purge_expired_organizations(10)")).toBe("0");
            expect(await value(`select count(*) from public.organizations where id=${q(10)}`)).toBe("1");
            expect(await value(`select count(*) from public.projects where org_id=${q(10)}`)).toBe("1");
            await expect(execute(`delete from public.organizations where id=${q(10)}`)).rejects.toThrow(/Organization deletion is not available/);
            expect(await value(`select count(*) from public.organizations where id=${q(10)}`)).toBe("1");
        });
        it("blocks creator, grant and unscoped SQL access while the deleted state is set", async () => {
            await markDeleted();
            for (const expr of [
                `public.project_access_role(${q(20)},${q(2)},${q(10)},'${uid(2)}','member@example.test')`,
                `public.chat_access_role(${q(30)},${q(2)},null,${q(10)},'${uid(2)}','member@example.test')`,
                `public.review_access_role(${q(40)},${q(2)},null,${q(10)},'${uid(2)}','member@example.test')`,
            ])
                expect(await value(`select (${expr}) is null`)).toMatch(/^(true|t)$/);
            await expect(execute(`update public.chats set org_id=null where id=${q(30)}`)).rejects.toThrow();
            expect(await value(`select count(*) from public.ensure_user_memory_file(${q(2)},${q(10)})`)).toBe("0");
            await expect(execute(`insert into public.chats(org_id,user_id,title) values (${q(10)},${q(2)},'Late create')`)).rejects.toThrow();
            await expect(execute(`insert into public.org_members(org_id,user_id,role) values (${q(10)},${q(4)},'member')`)).rejects.toThrow();
        });
        it("preserves attribution after a resource is deleted and backfills only known scopes", async () => {
            await execute(`insert into public.audit_events(user_id,action,project_id,title) values (${q(2)},'chat.message',${q(20)},'Sensitive prompt');
            insert into public.audit_events(user_id,action) values (${q(2)},'export.account');`);
            expect(
                await value(
                    "select org_id from public.audit_events where action='chat.message'",
                ),
            ).toBe(uid(10));
            expect(
                await value(
                    "select org_id is null from public.audit_events where action='export.account'",
                ),
            ).toMatch(/^(true|t)$/);
            await execute(`delete from public.projects where id=${q(20)}`);
            expect(
                await value(
                    "select org_id from public.audit_events where action='chat.message'",
                ),
            ).toBe(uid(10));
        });
        it("redacts private content before organization search and denies foreign/member audit access", async () => {
            await execute(`insert into public.audit_events(user_id,action,project_id,title,detail) values (${q(2)},'chat.message',${q(20)},'Secret merger','{"prompt":"Secret merger"}');
            insert into public.audit_events(user_id,org_id,action,title) values (${q(1)},${q(10)},'org.created','Synthetic Firm'),(${q(4)},${q(11)},'org.created','Other Firm');`);
            const feed = (actor: number) =>
                `public.organization_audit_events(${q(10)},${q(actor)},'actor@example.test')`;
            for (const actor of [3]) {
                expect(await value(`select count(*) from ${feed(actor)}`)).toBe(
                    "2",
                );
                expect(
                    await value(
                        `select count(*) from ${feed(actor)} where title ilike '%Secret%'`,
                    ),
                ).toBe("0");
                expect(
                    await value(
                        `select detail is null and project_id is null from ${feed(actor)} where action='chat.message'`,
                    ),
                ).toMatch(/^(true|t)$/);
            }
            // LiTT (C2): no standing owner access to private content, so an owner's feed redacts the private title like an admin's
            // (upstream's owners could discover it and open it; that feature was removed on purpose).
            expect(await value(`select count(*) from ${feed(1)} where title ilike '%Secret%'`)).toBe("0");
            expect(await value(`select public.org_private_access_role(${q(10)},'project',${q(20)},'${uid(1)}') is null`)).toMatch(/^(true|t)$/);
            for (const actor of [2, 4])
                expect(await value(`select count(*) from ${feed(actor)}`)).toBe(
                    "0",
                );
        });
        it("does not unarchive previously departed content when the org is restored", async () => {
            await execute(
                `update public.projects set archived_at=now() where id=${q(20)}`,
            );
            await markDeleted();
            await restore();
            expect(
                await value(
                    `select archived_at is not null from public.projects where id=${q(20)}`,
                ),
            ).toMatch(/^(true|t)$/);
        });
        it("permits account deletion and keeps the audit rows, whose actor is no longer a foreign key", async () => {
            await execute(`insert into public.audit_events(user_id,action,project_id,title) values (${q(2)},'chat.message',${q(20)},'Kept prompt')`);
            await execute(`select public.prepare_account_org_departures(${q(2)}); delete from auth.users where id=${q(2)};`);
            expect(await value(`select count(*) from public.projects where org_id=${q(10)}`)).toBe("1");
            // 20261024_51: insert-only rows are never updated or deleted by the erasure; the actor stays as written.
            expect(await value("select user_id from public.audit_events where action='chat.message'")).toBe(uid(2));
        });
    },
);
