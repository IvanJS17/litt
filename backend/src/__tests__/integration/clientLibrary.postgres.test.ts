import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The client library's record (20261212_02_litt_client_library.sql): the
// constraints, insert-only, private retainer matters only, row-level security
// (read by the matter's active roster only, no browser write), the backend
// role's insert-only grant, account erasure (no actor foreign key) and a
// record that outlives its document and version (no foreign key on them).
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all
// writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_library_${process.pid}_${Date.now()}`;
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
const TRAINEE = 4;
const REVOKED = 5;
const LEFT_FIRM = 6;
const OUTSIDER = 7;
const ORG = 10;
const OTHER_ORG = 11;
const WORKSPACE = 20;
const MATTER = 30;
const PLAIN_MATTER = 31;
const PUBLIC_MATTER = 32;
const DOCUMENT = 40;
const VERSION = 41;

const insertEvent = (extra: { matter?: number; action?: string; document?: number; version?: number } = {}) =>
    `insert into public.client_library_events(matter_id, document_id, version_id, action, actor_user_id)
     values (${q(extra.matter ?? MATTER)}, ${q(extra.document ?? DOCUMENT)}, ${q(extra.version ?? VERSION)}, '${extra.action ?? "marked"}', ${q(EDITOR)})`;

describe.skipIf(!container)("client library records in PostgreSQL", () => {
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
        for (const file of ["20261212_02_litt_client_library.sql", "20261212_03_litt_client_library_reserves.sql", "20261212_05_litt_client_library_no_truncate.sql"]) {
            const migration = readFileSync(resolve(process.cwd(), "migrations", file), "utf8");
            psql(migration);
            psql(migration);
        }
    }, 180_000);

    afterAll(() => {
        if (created)
            execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    }, 60_000);

    beforeEach(() => {
        // Replica mode skips the guard triggers (insert-only) for the cleanup only.
        psql(`set session_replication_role = replica;
            truncate public.client_library_events, public.client_authorized_events cascade;
            delete from public.training_stages; delete from public.training_pupils; delete from public.training_mentors;
            delete from public.document_versions; delete from public.documents; delete from public.projects;
            delete from public.matter_memberships; delete from public.matters;
            delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'u' || n || '@example.test' from generate_series(1, 7) n;
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team'), (${q(OTHER_ORG)}, 'Other', 'team');
            insert into public.org_members(org_id, user_id, role) values
              (${q(ORG)}, ${q(OWNER)}, 'owner'), (${q(ORG)}, ${q(EDITOR)}, 'member'), (${q(ORG)}, ${q(VIEWER)}, 'member'),
              (${q(ORG)}, ${q(REVOKED)}, 'member'), (${q(ORG)}, ${q(TRAINEE)}, 'member'),
              (${q(OTHER_ORG)}, ${q(OUTSIDER)}, 'owner');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values
              (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);
            insert into public.matters(id, workspace_id, name, is_retainer, visibility) values
              (${q(PUBLIC_MATTER)}, ${q(WORKSPACE)}, 'Pública', true, 'public');
            insert into public.matter_memberships(matter_id, user_id, role, status) values
              (${q(MATTER)}, ${q(OWNER)}, 'matter_owner', 'active'), (${q(MATTER)}, ${q(EDITOR)}, 'editor', 'active'),
              (${q(MATTER)}, ${q(VIEWER)}, 'viewer', 'active'), (${q(MATTER)}, ${q(REVOKED)}, 'editor', 'revoked'),
              (${q(MATTER)}, ${q(LEFT_FIRM)}, 'editor', 'active'), (${q(MATTER)}, ${q(TRAINEE)}, 'editor', 'active');
            insert into public.training_mentors(org_id, user_id) values (${q(ORG)}, ${q(EDITOR)});
            insert into public.training_pupils(org_id, trainee_user_id, mentor_user_id) values (${q(ORG)}, ${q(TRAINEE)}, ${q(EDITOR)});`);
    });

    it("is created by the migration over the final schema without changing it (re-run twice in setup)", () => {
        expect(psql(`select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.client_library_events'::regclass and not tgisinternal`)).toBe("client_library_events_guard_trigger,client_library_events_no_truncate_trigger");
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261212_02_litt_client_library.sql'`)).toBe("1");
    });

    it("takes a mark and an unmark, and numbers them in the order they were written", () => {
        psql(insertEvent());
        psql(insertEvent({ action: "unmarked" }));
        expect(psql("select string_agg(action, ',' order by seq) from public.client_library_events")).toBe("marked,unmarked");
        expect(failure(insertEvent({ action: "removed" }))).toContain("check");
        // Who and when are written by the database itself.
        expect(psql("select count(*) from public.client_library_events where created_at is not null and actor_user_id is not null")).toBe("2");
    });

    it("belongs to a private retainer matter only", () => {
        expect(failure(insertEvent({ matter: PLAIN_MATTER }))).toContain("private retainer");
        expect(failure(insertEvent({ matter: PUBLIC_MATTER }))).toContain("private retainer");
        expect(failure(insertEvent({ matter: 99 }))).toMatch(/private retainer|foreign key/);
        expect(psql("select count(*) from public.client_library_events")).toBe("0");
    });

    it("is insert-only", () => {
        psql(insertEvent());
        expect(failure(`update public.client_library_events set action = 'unmarked'`)).toContain("insert-only");
        expect(failure(`delete from public.client_library_events`)).toContain("insert-only");
        expect(psql("select count(*) from public.client_library_events")).toBe("1");
    });

    it("shows records to the matter's active roster only", () => {
        psql(insertEvent());
        const count = (user: number) => asUser(user, "select count(*) from public.client_library_events");
        for (const user of [OWNER, EDITOR, VIEWER]) expect(count(user), String(user)).toBe("1");
        for (const user of [REVOKED, LEFT_FIRM, OUTSIDER]) expect(count(user), String(user)).toBe("0");
    });

    it("refuses a person in training the records, as the API does, although they are on the matter's roster", () => {
        psql(insertEvent());
        expect(asUser(TRAINEE, "select count(*) from public.client_library_events")).toBe("0");
        expect(asUser(EDITOR, "select count(*) from public.client_library_events")).toBe("1");
        // The definition the policy asks (the SQL mirror of the API's).
        expect(psql(`select public.matter_member_in_training(${q(ORG)}, ${q(TRAINEE)})`)).toBe("t");
    });

    it("records the bytes a mark was made for, and a version's revision changes with its file", () => {
        psql(`insert into public.client_library_events(matter_id, document_id, version_id, version_revision, action, actor_user_id)
              values (${q(MATTER)}, ${q(DOCUMENT)}, ${q(VERSION)}, ${q(77)}, 'marked', ${q(EDITOR)})`);
        expect(psql("select version_revision from public.client_library_events")).toBe(uid(77));
    });

    it("renews a version's text_revision when its file is replaced, and not when it is only renamed (the UPDATE runs)", () => {
        psql(`insert into public.projects(id, name, org_id) values (${q(60)}, 'P', ${q(ORG)});
              insert into public.documents(id, project_id) values (${q(DOCUMENT)}, ${q(60)});
              insert into public.document_versions(id, document_id, version_number, storage_path, content_sha256, file_type, filename)
                values (${q(VERSION)}, ${q(DOCUMENT)}, 1, 'p/a-1.docx', 'aa', 'docx', 'a.docx')`);
        const revision = () => psql(`select text_revision from public.document_versions where id = ${q(VERSION)}`);
        const first = revision();
        expect(first).toMatch(/^[0-9a-f-]{36}$/);
        psql(`update public.document_versions set filename = 'renamed.docx' where id = ${q(VERSION)}`);
        expect(revision()).toBe(first);
        psql(`update public.document_versions set storage_path = 'p/a-1-replaced.docx' where id = ${q(VERSION)}`);
        const second = revision();
        expect(second).not.toBe(first);
        psql(`update public.document_versions set content_sha256 = 'bb' where id = ${q(VERSION)}`);
        expect(revision()).not.toBe(second);
    });

    it("refuses an UPDATE, a DELETE and a TRUNCATE of the record, with the guard's own message", () => {
        psql(insertEvent());
        expect(failure(`update public.client_library_events set action = 'unmarked'`)).toContain("insert-only; UPDATE is not allowed");
        expect(failure(`delete from public.client_library_events`)).toContain("insert-only; DELETE is not allowed");
        expect(failure(`truncate public.client_library_events`)).toContain("insert-only; TRUNCATE is not allowed");
        expect(psql("select count(*) from public.client_library_events")).toBe("1");
    });

    it("does the same for the authorized people's record", () => {
        psql(`insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, actor_user_id)
              values (${q(MATTER)}, ${q(70)}, 'added', 'Ana', array['${"a".repeat(32)}'], '5678', ${q(EDITOR)})`);
        expect(failure(`update public.client_authorized_events set person_name = 'X'`)).toContain("insert-only; UPDATE is not allowed");
        expect(failure(`delete from public.client_authorized_events`)).toContain("insert-only; DELETE is not allowed");
        expect(failure(`truncate public.client_authorized_events`)).toContain("insert-only; TRUNCATE is not allowed");
        expect(psql("select count(*) from public.client_authorized_events")).toBe("1");
    });

    it("gives the browser no write at all, and the backend role insert and read only", () => {
        psql(insertEvent());
        const denied = (statement: string, user = OWNER) =>
            expect(failure(`begin; set local role authenticated;
                select set_config('request.jwt.claim.sub', ${q(user)}, true) \\g /dev/null
                ${statement};`)).toContain("permission denied");
        denied(insertEvent());
        denied(`update public.client_library_events set action = 'unmarked'`);
        denied(`delete from public.client_library_events`);
        psql(`begin; set local role service_role; ${insertEvent()}; select count(*) from public.client_library_events; commit;`);
        expect(failure(`begin; set local role service_role; update public.client_library_events set action = 'unmarked';`)).toContain("permission denied");
        expect(failure(`begin; set local role service_role; delete from public.client_library_events;`)).toContain("permission denied");
    });

    it("keeps the record when the person, the document or the version no longer exists", () => {
        psql(insertEvent());
        psql(`delete from auth.users where id = ${q(EDITOR)}`);
        expect(psql(`select actor_user_id from public.client_library_events`)).toBe(uid(EDITOR));
        expect(
            psql(`select count(*) from pg_constraint c join pg_class t on t.oid = c.conrelid
              where t.relname = 'client_library_events' and c.contype = 'f' and c.confrelid <> 'public.matters'::regclass`),
        ).toBe("0");
    });

    it("never lets a matter with records be deleted", () => {
        psql(insertEvent());
        expect(failure(`delete from public.matters where id = ${q(MATTER)}`)).toMatch(/foreign key|restrict|violates/);
    });
});
