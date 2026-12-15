import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The records of Donna's WhatsApp group door (20261212_09_litt_whatsapp_donna_door.sql): the switch is insert-only and
// belongs to a private retainer matter, a message can only be in a state the door knows, a reply is kept one per message
// and its text is gone once the send ends, the audit row names the sender only as a hash and only for the WhatsApp door,
// and the browser reads nothing. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes
// target a disposable database dropped afterwards. Without it the whole file is skipped (CI included: no workflow sets that variable).
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_whatsapp_door_${process.pid}_${Date.now()}`;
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
const PROJECT = 40;
const SWITCH_TRIGGERS = "client_whatsapp_door_events_guard_trigger,client_whatsapp_door_events_no_truncate_trigger";
const flip = (matter: number, enabled: boolean) =>
    `insert into public.client_whatsapp_door_events(matter_id, enabled, actor_user_id) values (${q(matter)}, ${enabled}, ${q(USER)})`;
const reply = (extra: string) =>
    `insert into public.whatsapp_donna_replies(org_id, group_jid, project_id, wa_message_id, ${extra.split("|")[0]}) values (${q(ORG)}, '1@g.us', ${q(PROJECT)}, 'M1', ${extra.split("|")[1]})`;

describe.skipIf(!container)("the WhatsApp group door's records in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261212_09_litt_whatsapp_donna_door.sql"), "utf8");
        psql(migration);
        psql(migration);
        // The reserves of C6-4 (the «Consulta del cliente» type and who asked) re-run over the final shape the same way.
        const reserves = readFileSync(resolve(process.cwd(), "migrations", "20261212_10_litt_client_query_type.sql"), "utf8");
        psql(reserves);
        psql(reserves);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    }, 60_000);

    beforeEach(() => {
        // Replica mode skips the guard triggers (insert-only) for the cleanup only.
        psql(`set session_replication_role = replica;
            truncate public.client_whatsapp_door_events, public.client_assistant_events cascade;
            delete from public.whatsapp_donna_replies;
            delete from public.matter_requests; delete from public.matter_request_types;
            delete from public.projects;
            delete from public.matters; delete from public.workspaces; delete from public.org_members;
            delete from public.organizations; delete from auth.users;`);
        psql(`insert into auth.users(id, email) values (${q(USER)}, 'u@example.test');
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.projects(id, name, org_id) values (${q(PROJECT)}, 'P', ${q(ORG)});
            insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
            insert into public.matters(id, workspace_id, name, is_retainer) values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);`);
    });

    it("the switch's record has exactly its two triggers, and the migration is in the ledger once", () => {
        expect(psql(`select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.client_whatsapp_door_events'::regclass and not tgisinternal`)).toBe(SWITCH_TRIGGERS);
        expect(psql(`select count(*) from public.schema_migrations where filename = '20261212_09_litt_whatsapp_donna_door.sql'`)).toBe("1");
    });

    it("takes a change of the switch for a private retainer matter, numbered in order, and nothing else", () => {
        psql(flip(MATTER, true));
        psql(flip(MATTER, false));
        expect(psql("select string_agg(enabled::text, ',' order by seq) from public.client_whatsapp_door_events")).toBe("true,false");
        expect(failure(flip(PLAIN_MATTER, true))).toContain("the WhatsApp door belongs to a private retainer matter");
        // A BEFORE INSERT row trigger runs before the NOT NULL check: a row with no matter is stopped by the guard (no matter is no private retainer),
        // and only a row that passes the guard reaches the NOT NULL of `enabled`.
        expect(failure("insert into public.client_whatsapp_door_events(matter_id, enabled) values (null, true)")).toContain("the WhatsApp door belongs to a private retainer matter");
        expect(failure(`insert into public.client_whatsapp_door_events(matter_id) values (${q(MATTER)})`)).toContain('null value in column "enabled"');
    });

    it("is insert-only: no update, no delete, no truncate (the guard says so)", () => {
        psql(flip(MATTER, true));
        expect(failure("update public.client_whatsapp_door_events set enabled = false")).toContain("insert-only");
        expect(failure("delete from public.client_whatsapp_door_events")).toContain("insert-only");
        expect(failure("truncate public.client_whatsapp_door_events")).toContain("insert-only");
        expect(psql("select enabled::text from public.client_whatsapp_door_events")).toBe("true");
    });

    it("keeps one reply per message of a group, with its text until the send ends", () => {
        psql(reply("status, reply_text|'pending', 'Respuesta'"));
        expect(failure(reply("status, reply_text|'pending', 'Otra'"))).toContain("whatsapp_donna_replies_message_once");
        expect(failure(reply("status|'pending'").replace("'M1'", "'M2'"))).toContain("whatsapp_donna_replies_text_shape");
        expect(failure(reply("status, reply_text|'failed', 'aún con texto'").replace("'M1'", "'M3'"))).toContain("whatsapp_donna_replies_text_shape");
        expect(failure(reply("status|'sent'").replace("'M1'", "'M4'"))).toContain("whatsapp_donna_replies_sent_shape");
        psql(reply("status, sent_wa_message_id|'sent', 'SENT1'").replace("'M1'", "'M5'"));
        expect(failure(reply("status|'sent'").replace("'M1'", "'M6'").replace("'sent'", "'weird'"))).toContain("whatsapp_donna_replies_status_check");
        expect(failure(reply("status, reply_text, attempts|'pending', 'x', 11").replace("'M1'", "'M7'"))).toContain("attempts");
        // The reply belongs to a project that exists (the foreign key; it is checked after the row, so only a row that passes everything else reaches it).
        expect(failure(reply("status, reply_text|'pending', 'x'").replace("'M1'", "'M8'").replace(q(PROJECT), q(99)))).toContain("whatsapp_donna_replies_project_id_fkey");
    });

    it("a message of the door is processing or handled, or nothing", () => {
        const definition = psql(`select pg_get_constraintdef(oid) from pg_constraint where conname = 'whatsapp_messages_donna_state_check'`);
        expect(definition).toContain("processing");
        expect(definition).toContain("handled");
        expect(psql(`select column_default is null and is_nullable = 'YES' from information_schema.columns where table_name = 'whatsapp_messages' and column_name = 'donna_state'`)).toBe("t");
    });

    it("the audit row names the sender only as a hash, and only for the WhatsApp door", () => {
        const event = (door: string, hash: string | null) =>
            `insert into public.client_assistant_events(matter_id, door, result, reason, question_sha256, question_chars, question_text, answer_text, sender_hash)
             values (${q(MATTER)}, '${door}', 'escalated', 'no_piece', '${"a".repeat(64)}', 3, 'abc', 'Respuesta', ${hash === null ? "null" : `'${hash}'`})`;
        psql(event("whatsapp", "b".repeat(32)));
        psql(event("prueba", null));
        expect(failure(event("prueba", "b".repeat(32)))).toContain("client_assistant_events_sender_shape");
        expect(failure(event("whatsapp", "+525512345678"))).toContain("client_assistant_events_sender_shape");
    });

    it("the browser reads nothing of these tables", () => {
        for (const table of ["client_whatsapp_door_events", "whatsapp_donna_replies"]) {
            expect(psql(`select rowsecurity::text from pg_tables where schemaname = 'public' and tablename = '${table}'`)).toBe("true");
            expect(psql(`select count(*) from information_schema.role_table_grants where table_schema = 'public' and table_name = '${table}' and grantee in ('anon', 'authenticated', 'PUBLIC')`)).toBe("0");
        }
    });

    describe("the reserves of C6-4 (20261212_10_litt_client_query_type.sql)", () => {
        const TYPE = 60;
        const REQUEST = 61;
        const type = (seed: string, n = TYPE) => `insert into public.matter_request_types(id, organization_id, seed_key, sort_order) values (${q(n)}, ${q(ORG)}, '${seed}', 10)`;
        const request = (extra: string) => `insert into public.matter_requests(id, matter_id, type_id, title, complexity, ${extra.split("|")[0]})
            values (${q(REQUEST)}, ${q(MATTER)}, ${q(TYPE)}, 'Pregunta', 'standard', ${extra.split("|")[1]})`;

        it("allows the seed 'client_query' once per firm and refuses an unknown seed", () => {
            psql(type("client_query"));
            expect(failure(type("client_query", 62))).toContain("matter_request_types_seed_once");
            expect(failure(type("surprise", 63))).toContain("matter_request_types_seed_key_check");
        });

        it("a request of the client carries the hash of who asked, or none; any other request carries none", () => {
            psql(type("client_query"));
            psql(request("origin, client_question, escalation_reason, client_sender_hash|'client_donna', 'La pregunta', 'no_piece', '" + "a".repeat(32) + "'"));
            expect(psql("select client_sender_hash from public.matter_requests")).toBe("a".repeat(32));
            expect(failure(request("origin, client_question, escalation_reason, client_sender_hash|'client_donna', 'La pregunta', 'no_piece', '+525512345678'"))).toContain("matter_requests_client_donna_shape");
            expect(failure(request("client_sender_hash|'" + "a".repeat(32) + "'"))).toContain("matter_requests_client_donna_shape");
        });
    });
});
