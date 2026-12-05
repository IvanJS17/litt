import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The answer to the basis question (20261205_01_litt_training_foundation_answer.sql):
// the migration re-runs, the column's check holds the 10 to 2000 characters and
// the pair with its time, and the answer goes with the membership like the
// rest of the note. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a
// supabase/postgres container>; all writes target a disposable database
// dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_foundation_answer_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const psql = (query: string) =>
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"], {
        input: query,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
    }).trim();
const failure = (query: string): string => {
    try {
        psql(query);
    } catch (error) {
        return String((error as { stderr?: unknown }).stderr ?? error);
    }
    throw new Error("expected the statement to fail");
};

const PUPIL = 1;
const ORG = 10;
const CHAT = 20;
const NOTE = 30;

describe.skipIf(!container)("the answer to the basis question, in PostgreSQL", () => {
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
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261205_01_litt_training_foundation_answer.sql"), "utf8");
        psql(migration);
        psql(migration);
        psql(`insert into auth.users(id, email) values (${q(PUPIL)}, 'pupil@example.test');
            insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
            insert into public.org_members(org_id, user_id, role) values (${q(ORG)}, ${q(PUPIL)}, 'member');
            insert into public.chats(id, user_id) values (${q(CHAT)}, ${q(PUPIL)});
            insert into public.training_turn_notes(id, org_id, trainee_user_id, chat_id, message_id, attempt, foundation, foundation_question)
              values (${q(NOTE)}, ${q(ORG)}, ${q(PUPIL)}, ${q(CHAT)}, ${q(40)}, '${"x".repeat(60)}', 'weak', '¿En qué precepto te apoyas?');`);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    const answer = (value: string | null) =>
        `update public.training_turn_notes set foundation_answer = ${value === null ? "null" : `'${value}'`},
            foundation_answered_at = ${value === null ? "null" : "now()"} where id = ${q(NOTE)}`;
    const stored = () => psql(`select coalesce(char_length(foundation_answer), 0) from public.training_turn_notes where id = ${q(NOTE)}`);

    it("starts without an answer and without a time", () => {
        expect(psql(`select foundation_answer is null and foundation_answered_at is null from public.training_turn_notes where id = ${q(NOTE)}`)).toBe("t");
    });

    it("keeps an answer of 10 to 2000 characters and refuses one outside them", () => {
        psql(answer("x".repeat(10)));
        expect(stored()).toBe("10");
        psql(answer("x".repeat(2000)));
        expect(stored()).toBe("2000");
        expect(failure(answer("x".repeat(9)))).toContain("training_turn_notes_foundation_answer_check");
        expect(failure(answer("x".repeat(2001)))).toContain("training_turn_notes_foundation_answer_check");
        expect(stored()).toBe("2000");
    });

    it("takes the answer and its time together, or neither", () => {
        expect(failure(`update public.training_turn_notes set foundation_answer = '${"y".repeat(20)}', foundation_answered_at = null where id = ${q(NOTE)}`))
            .toContain("training_turn_notes_foundation_answer_check");
        expect(failure(`update public.training_turn_notes set foundation_answer = null, foundation_answered_at = now() where id = ${q(NOTE)}`))
            .toContain("training_turn_notes_foundation_answer_check");
        psql(answer(null));
        expect(stored()).toBe("0");
    });

    it("keeps the note private to the service: the browser roles have no grant on it", () => {
        expect(psql(`select has_table_privilege('authenticated', 'public.training_turn_notes', 'select')`)).toBe("f");
        expect(psql(`select has_table_privilege('anon', 'public.training_turn_notes', 'select')`)).toBe("f");
    });

    it("goes with the membership: removing the person removes the note and its answer", () => {
        psql(answer("z".repeat(30)));
        expect(psql(`select count(*) from public.training_turn_notes where id = ${q(NOTE)}`)).toBe("1");
        psql(`delete from public.org_members where org_id = ${q(ORG)} and user_id = ${q(PUPIL)}`);
        expect(psql(`select count(*) from public.training_turn_notes where id = ${q(NOTE)}`)).toBe("0");
    });
});
