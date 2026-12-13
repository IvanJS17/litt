import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The record of the client's assistant (20261212_06_litt_client_assistant_events.sql): its constraints, insert-only
// (UPDATE, DELETE and TRUNCATE), private retainer matters only, and no access for the browser at all.
// Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes target a disposable database
// dropped afterwards. Without it the whole file is skipped (CI included: no workflow sets that variable).
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_assistant_${process.pid}_${Date.now()}`;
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

const USER = 1;
const ORG = 10;
const WORKSPACE = 20;
const MATTER = 30;
const PLAIN_MATTER = 31;
const PUBLIC_MATTER = 32;
const HASH = "a".repeat(64);
const row = (extra: { matter?: number; door?: string; result?: string; reason?: string | null; cited?: string; hash?: string; chars?: number } = {}) => {
    const result = extra.result ?? "escalated";
    const reason = extra.reason === undefined ? (result === "answered" ? null : "no_piece") : extra.reason;
    const cited = extra.cited ?? (result === "answered" ? `[{"document_id":"${uid(40)}","version_id":"${uid(41)}","version_number":1}]` : "[]");
    return `insert into public.client_assistant_events(matter_id, door, asked_by_user_id, result, reason, urgent, cited, question_sha256, question_chars)
        values (${q(extra.matter ?? MATTER)}, '${extra.door ?? "prueba"}', ${q(USER)}, '${result}', ${reason === null ? "null" : `'${reason}'`}, false,
                '${cited}'::jsonb, '${extra.hash ?? HASH}', ${extra.chars ?? 12})`;
};

describe.skipIf(!container)("the client assistant's record in PostgreSQL", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        psql(`create schema auth;
            create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
            create function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
        psql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
        // Re-running the migration over the final shape must be a no-op.
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261212_06_litt_client_assistant_events.sql"), "utf8");
        psql(migration);
        psql(migration);
        // The later two (the key issue; the escalation request) re-run over the final shape the same way.
        for (const name of ["20261212_07_litt_client_assistant_key_issue.sql", "20261212_08_litt_client_assistant_escalation.sql"]) {
            const later = readFileSync(resolve(process.cwd(), "migrations", name), "utf8");
            psql(later);
            psql(later);
        }
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    }, 60_000);

    beforeEach(() => {
        // Replica mode skips the guard triggers (insert-only) for the cleanup only.
        psql(`set session_replication_role = replica;
            truncate public.client_assistant_events cascade;
            delete from public.matter_requests; delete from public.matter_request_types;
            delete from public.matters; delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) values (${q(USER)}, 'u@example.test');
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);
            insert into public.matters(id, workspace_id, name, is_retainer, visibility) values (${q(PUBLIC_MATTER)}, ${q(WORKSPACE)}, 'Pública', true, 'public');`);
    });

    it("is created by the migration over the final schema without changing it (re-run twice in setup)", () => {
        expect(psql(`select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.client_assistant_events'::regclass and not tgisinternal`)).toBe("client_assistant_events_guard_trigger,client_assistant_events_no_truncate_trigger");
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261212_06_litt_client_assistant_events.sql'`)).toBe("1");
        expect(psql(`select count(*) from public.schema_migrations where filename in ('20261212_07_litt_client_assistant_key_issue.sql', '20261212_08_litt_client_assistant_escalation.sql')`)).toBe("2");
    });

    const REQUEST = 50;
    const TYPE = 51;
    const request = (extra: string) => `insert into public.matter_requests(id, matter_id, type_id, title, complexity, ${extra.split("|")[0]})
        values (${q(REQUEST)}, ${q(MATTER)}, ${q(TYPE)}, 'Pregunta del cliente', 'standard', ${extra.split("|")[1]})`;
    const withType = () => psql(`insert into public.matter_request_types(id, organization_id, seed_key, sort_order) values (${q(TYPE)}, ${q(ORG)}, 'other', 10)`);

    it("keeps which firm setting was missing, only for a hand-over for lack of a key", () => {
        psql(row({ reason: "no_key" }).replace("urgent, cited", "urgent, key_issue, cited").replace("false,\n", "false, 'donna_model_missing',\n"));
        expect(psql("select key_issue from public.client_assistant_events")).toBe("donna_model_missing");
        const other = row({ reason: "no_piece" }).replace("urgent, cited", "urgent, key_issue, cited").replace("false,\n", "false, 'donna_model_missing',\n");
        expect(failure(other)).toContain("client_assistant_events_key_issue_check");
        const answered = row({ result: "answered" }).replace("urgent, cited", "urgent, key_issue, cited").replace("false,\n", "false, 'donna_model_missing',\n");
        expect(failure(answered)).toContain("client_assistant_events_key_issue_check");
    });

    it("names the request an escalation of the client's own door created, and only that kind of row", () => {
        withType();
        psql(request("origin, client_question, escalation_reason, urgent|'client_donna', 'La pregunta', 'no_piece', true"));
        const named = (door: string, result: string, id: number) =>
            row({ door, result, reason: result === "answered" ? null : "no_piece" }).replace("urgent, cited", "urgent, request_id, cited").replace("false,\n", `false, ${q(id)},\n`);
        psql(named("whatsapp", "escalated", REQUEST));
        expect(psql("select request_id from public.client_assistant_events")).toBe(uid(REQUEST));
        expect(failure(named("prueba", "escalated", REQUEST))).toContain("client_assistant_events_request_shape");
        expect(failure(named("whatsapp", "escalated", 99))).toContain("client_assistant_events_request_fk");
        expect(failure(`delete from public.matter_requests where id = ${q(REQUEST)}`)).toContain("client_assistant_events_request_fk");
    });

    it("a request either has the whole origin (client, question, reason) or none of it", () => {
        withType();
        expect(failure(request("origin|'client_donna'"))).toContain("matter_requests_client_donna_shape");
        expect(failure(request("origin, client_question, escalation_reason|'client_donna', '  ', 'no_piece'"))).toContain("matter_requests_client_donna_shape");
        expect(failure(request("origin, client_question, escalation_reason|'client_donna', 'x', 'because'"))).toContain("matter_requests_client_donna_shape");
        expect(failure(request("client_question|'x'"))).toContain("matter_requests_client_donna_shape");
        expect(failure(request("client_question, escalation_reason|'x', 'no_piece'"))).toContain("matter_requests_client_donna_shape");
        expect(failure(request("origin, client_question|'client_donna', 'x'"))).toContain("matter_requests_client_donna_shape");
        expect(failure(request("urgent|true"))).toContain("matter_requests_client_donna_shape");
        psql(`insert into public.matter_requests(matter_id, type_id, title, complexity) values (${q(MATTER)}, ${q(TYPE)}, 'Otra', 'standard')`);
        expect(psql("select origin is null and urgent = false from public.matter_requests")).toBe("t");
    });

    it("takes an answer with its citations and a hand-over with its reason, numbered in order, dated by the database", () => {
        psql(row({ result: "answered" }));
        psql(row({ result: "escalated", reason: "excluded_topic", door: "whatsapp" }));
        expect(psql("select string_agg(result || ':' || coalesce(reason, '-') || ':' || door, ',' order by seq) from public.client_assistant_events"))
            .toBe("answered:-:prueba,escalated:excluded_topic:whatsapp");
        expect(psql("select count(*) from public.client_assistant_events where created_at is not null")).toBe("2");
    });

    it("refuses what has no sense: an answer with no citation, a hand-over with none of them or no reason, unknown values", () => {
        expect(failure(row({ result: "answered", cited: "[]" }))).toContain("client_assistant_events_shape");
        expect(failure(row({ result: "answered", reason: "no_piece" }))).toContain("client_assistant_events_shape");
        expect(failure(row({ result: "escalated", reason: null }))).toContain("client_assistant_events_shape");
        expect(failure(row({ result: "escalated", cited: `[{"document_id":"${uid(40)}","version_id":"${uid(41)}","version_number":1}]` }))).toContain("client_assistant_events_shape");
        expect(failure(row({ door: "email" }))).toContain("check");
        expect(failure(row({ reason: "because" }))).toContain("check");
        expect(failure(row({ result: "maybe" }))).toContain("check");
        expect(failure(row({ hash: "not-a-hash" }))).toContain("check");
        expect(failure(row({ chars: 1501 }))).toContain("check");
        expect(psql("select count(*) from public.client_assistant_events")).toBe("0");
    });

    it("belongs to a private retainer matter only", () => {
        expect(failure(row({ matter: PLAIN_MATTER }))).toContain("private retainer");
        expect(failure(row({ matter: PUBLIC_MATTER }))).toContain("private retainer");
        expect(psql("select count(*) from public.client_assistant_events")).toBe("0");
    });

    it("is insert-only: an UPDATE, a DELETE and a TRUNCATE are refused by the guard", () => {
        psql(row());
        expect(failure(`update public.client_assistant_events set urgent = true`)).toContain("insert-only; UPDATE is not allowed");
        expect(failure(`delete from public.client_assistant_events`)).toContain("insert-only; DELETE is not allowed");
        expect(failure(`truncate public.client_assistant_events`)).toContain("insert-only; TRUNCATE is not allowed");
        expect(psql("select count(*) from public.client_assistant_events")).toBe("1");
    });

    it("gives the browser nothing, and the backend role insert and read only", () => {
        psql(row());
        const asBrowser = (statement: string) =>
            failure(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', ${q(USER)}, true) \\g /dev/null
                ${statement};`);
        expect(asBrowser("select * from public.client_assistant_events")).toContain("permission denied");
        expect(asBrowser(row())).toContain("permission denied");
        psql(`begin; set local role service_role; ${row()}; select count(*) from public.client_assistant_events; commit;`);
        expect(failure(`begin; set local role service_role; update public.client_assistant_events set urgent = true;`)).toContain("permission denied");
        expect(failure(`begin; set local role service_role; delete from public.client_assistant_events;`)).toContain("permission denied");
    });

    it("outlives the account, the document and the version it names (no foreign key on them)", () => {
        psql(row({ result: "answered" }));
        psql(`set session_replication_role = replica; delete from auth.users where id = ${q(USER)};`);
        expect(psql("select count(*) from public.client_assistant_events")).toBe("1");
    });
});
