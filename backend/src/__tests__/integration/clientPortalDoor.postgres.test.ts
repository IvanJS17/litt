import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The portal as a door of the client's assistant (20261213_09_litt_client_portal_door.sql, docs/client-accounts.md, C7-5): the record
// accepts `portal`, names the ACCOUNT that asked (required for that door, forbidden for the others, and an account of the SAME matter),
// lets a portal hand-over name its request or none (the «unavailable» of a lawyer who lost the matter), and the matter's monthly cap
// takes the portal's place like WhatsApp's. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes
// target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_portaldoor_${process.pid}_${Date.now()}`;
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
const OTHER_MATTER = 31;
const PERSON = 40;
const OTHER_PERSON = 41;
const ACCOUNT = 50;
const OTHER_ACCOUNT = 51;
const REQUEST = 60;
const TYPE = 61;
const HASH = "a".repeat(64);

const event = (extra: { door?: string; account?: number | null; matter?: number; result?: string; reason?: string | null; request?: number; message?: string } = {}) => {
    const result = extra.result ?? "escalated";
    const reason = extra.reason === undefined ? (result === "answered" ? null : "no_piece") : extra.reason;
    const cited = result === "answered" ? `[{"document_id":"${uid(70)}","version_id":"${uid(71)}","version_number":1}]` : "[]";
    const door = extra.door ?? "portal";
    const account = extra.account === undefined ? (door === "portal" ? ACCOUNT : null) : extra.account;
    return `insert into public.client_assistant_events(matter_id, door, client_account_id, client_message_id, asked_by_user_id, result, reason, urgent, cited, request_id, question_sha256, question_chars, question_text, answer_text)
        values (${q(extra.matter ?? MATTER)}, '${door}', ${account === null ? "null" : q(account)}, ${extra.message ? `'${extra.message}'` : "null"}, ${q(USER)}, '${result}', ${reason === null ? "null" : `'${reason}'`}, false,
                '${cited}'::jsonb, ${extra.request === undefined ? "null" : q(extra.request)}, '${HASH}', 8, 'Pregunta', 'Respuesta')`;
};

describe.skipIf(!container)("the portal door of the client assistant's record in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261213_09_litt_client_portal_door.sql"), "utf8");
        psql(migration);
        psql(migration);
        const sendId = readFileSync(resolve(process.cwd(), "migrations", "20261214_01_litt_portal_send_id.sql"), "utf8");
        psql(sendId);
        psql(sendId);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    }, 60_000);

    beforeEach(() => {
        // Replica mode skips the guard triggers (insert-only) for the cleanup only.
        psql(`set session_replication_role = replica;
            truncate public.client_assistant_events, public.client_assistant_reservations cascade;
            delete from public.client_account_events; delete from public.client_accounts; delete from public.client_authorized_events;
            delete from public.matter_requests; delete from public.matter_request_types;
            delete from public.matters; delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) values (${q(USER)}, 'u@example.test');
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(OTHER_MATTER)}, ${q(WORKSPACE)}, 'Otra iguala', true);
            insert into public.matter_request_types(id, organization_id, seed_key, sort_order) values (${q(TYPE)}, ${q(ORG)}, 'other', 10);
            insert into public.client_authorized_events(matter_id, person_id, action, person_name, phone_hashes, phone_last4, person_email, actor_user_id) values
              (${q(MATTER)}, ${q(PERSON)}, 'added', 'Ana', array['0123456789abcdef0123456789abcdef'], '5678', 'ana@cliente.example', ${q(USER)}),
              (${q(OTHER_MATTER)}, ${q(OTHER_PERSON)}, 'added', 'Otra', array['fedcba9876543210fedcba9876543210'], '1234', 'otra@cliente.example', ${q(USER)});
            insert into public.client_accounts(id, matter_id, person_id, email, created_by) values
              (${q(ACCOUNT)}, ${q(MATTER)}, ${q(PERSON)}, 'ana@cliente.example', ${q(USER)}),
              (${q(OTHER_ACCOUNT)}, ${q(OTHER_MATTER)}, ${q(OTHER_PERSON)}, 'otra@cliente.example', ${q(USER)})`);
    });

    it("is in the ledger once, and re-running it twice (setup) changed nothing", () => {
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261213_09_litt_client_portal_door.sql'`)).toBe("1");
        expect(psql(`select count(*) from pg_constraint where conrelid = 'public.client_assistant_events'::regclass and conname in ('client_assistant_events_door_check', 'client_assistant_events_account_fk', 'client_assistant_events_account_shape', 'client_assistant_events_request_shape')`)).toBe("4");
    });

    it("C7-5b: a portal send keeps the browser's message id, once per account; no other door may carry one", () => {
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261214_01_litt_portal_send_id.sql'`)).toBe("1");
        const one = "11111111-1111-4111-8111-111111111111";
        psql(event({ door: "portal", message: one }));
        expect(failure(event({ door: "portal", message: one }))).toContain("client_assistant_events_send_once");
        // Another account of another matter may use the same id; a record with no id (an older one) conflicts with nothing.
        psql(event({ door: "portal", matter: OTHER_MATTER, account: OTHER_ACCOUNT, message: one }));
        psql(event({ door: "portal" }));
        psql(event({ door: "portal" }));
        expect(failure(event({ door: "whatsapp", message: one }))).toContain("client_assistant_events_message_shape");
        expect(failure(event({ door: "prueba", message: one }))).toContain("client_assistant_events_message_shape");
    });

    it("keeps the account of a portal question; the account is required for that door and forbidden for every other", () => {
        psql(event({ door: "portal" }));
        expect(psql("select door || ':' || client_account_id from public.client_assistant_events")).toBe(`portal:${uid(ACCOUNT)}`);
        // The check of the account, by door (the invariant: a portal row is always somebody's own).
        expect(failure(event({ door: "portal", account: null }))).toContain("client_assistant_events_account_shape");
        expect(failure(event({ door: "whatsapp", account: ACCOUNT }))).toContain("client_assistant_events_account_shape");
        expect(failure(event({ door: "prueba", account: ACCOUNT }))).toContain("client_assistant_events_account_shape");
        psql(event({ door: "whatsapp" }));
        psql(event({ door: "prueba" }));
        expect(failure(event({ door: "email", account: null }))).toContain("client_assistant_events_door_check");
    });

    it("the account is the matter's own: another matter's account cannot be named", () => {
        expect(failure(event({ door: "portal", matter: MATTER, account: OTHER_ACCOUNT }))).toContain("client_assistant_events_account_fk");
        psql(event({ door: "portal", matter: OTHER_MATTER, account: OTHER_ACCOUNT }));
    });

    it("the history of one account is an index lookup and never holds another's rows", () => {
        psql(event({ door: "portal" }));
        psql(event({ door: "portal", matter: OTHER_MATTER, account: OTHER_ACCOUNT }));
        expect(psql(`select count(*) from public.client_assistant_events where door = 'portal' and client_account_id = ${q(ACCOUNT)}`)).toBe("1");
        expect(psql(`select count(*) from pg_indexes where indexname = 'client_assistant_events_account_idx'`)).toBe("1");
    });

    it("a portal hand-over may name its request; the lawyer's test still may not; an «unavailable» portal hand-over names none", () => {
        psql(`insert into public.matter_requests(id, matter_id, type_id, title, complexity, origin, client_question, escalation_reason, urgent)
              values (${q(REQUEST)}, ${q(MATTER)}, ${q(TYPE)}, 'Pregunta del cliente', 'standard', 'client_donna', 'La pregunta', 'no_piece', false)`);
        psql(event({ door: "portal", request: REQUEST }));
        expect(failure(event({ door: "prueba", request: REQUEST }))).toContain("client_assistant_events_request_shape");
        expect(failure(event({ door: "portal", result: "answered", request: REQUEST }))).toContain("client_assistant_events_request_shape");
        psql(event({ door: "portal", reason: "unavailable" }));
        expect(psql(`select count(*) from public.client_assistant_events where reason = 'unavailable' and request_id is null and door = 'portal'`)).toBe("1");
    });

    it("stays insert-only", () => {
        psql(event({ door: "portal" }));
        expect(failure("update public.client_assistant_events set urgent = true")).toContain("insert-only");
        expect(failure("delete from public.client_assistant_events")).toContain("insert-only");
    });

    it("the portal takes its place in the SAME monthly cap WhatsApp uses", () => {
        const take = (door: string) =>
            psql(`select o_allowed || ':' || o_used || ':' || o_cap from public.reserve_client_assistant_answer(${q(MATTER)}, '${door}', now() - interval '1 day', now() + interval '1 day', now(), 2, 300, true)`);
        expect(take("whatsapp")).toBe("true:1:2");
        expect(take("portal")).toBe("true:2:2");
        expect(take("portal")).toBe("false:2:2");
        expect(take("whatsapp")).toBe("false:2:2");
        expect(psql("select string_agg(door, ',' order by seq) from public.client_assistant_reservations")).toBe("whatsapp,portal");
        expect(failure(`insert into public.client_assistant_reservations(matter_id, door) values (${q(MATTER)}, 'email')`)).toContain("client_assistant_reservations_door_check");
    });
});
