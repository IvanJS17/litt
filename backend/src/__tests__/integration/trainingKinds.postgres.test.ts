import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// LiTT training, "Tu postura", in PostgreSQL: the kind of a pasante's turn
// against 20261205_10_litt_training_turn_kinds.sql. The assertions live in
// performance.litt-training-kinds.sql and run in CI with the performance.*.sql
// loop; this suite runs the same file locally and proves it depends on the
// rules: with the verification rule or the membership cascade dropped, it
// fails. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<postgres container>; the
// suite owns a disposable database and never touches the application's.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_training_kinds_${process.pid}_${Date.now()}`;
const ASSERTIONS = "src/__tests__/sql/performance.litt-training-kinds.sql";
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
function sql(query: string) {
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Xq"], {
        input: query, encoding: "utf8", timeout: 120_000, stdio: ["pipe", "pipe", "pipe"],
    });
}
function sqlError(query: string): string {
    try {
        sql(query);
    } catch (error) {
        return String((error as { stderr?: string }).stderr ?? error);
    }
    return "";
}

describe.skipIf(!container)("LiTT training turn kinds in PostgreSQL", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        sql(`create schema auth;
            create table auth.users (id uuid primary key, email text,
                raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
            create function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
        // schema.sql carries the migration's final shape.
        sql(read("schema.sql"));
    }, 120_000);
    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("accepts the shapes the server writes, rejects the rest, and removes them with the chat and the membership", () => {
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);

    it("fails when a verification task may owe an approach", () => {
        sql(`alter table public.training_turn_kinds drop constraint training_turn_kinds_attempt_check;`);
        expect(sqlError(read(ASSERTIONS))).toMatch(/expected training_turn_kinds_attempt_check to reject/);
        sql(`alter table public.training_turn_kinds add constraint training_turn_kinds_attempt_check check (
            kind = 'criterion' or (not attempt_owed and not attempt_given));`);
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);

    it("fails when the rows lose their membership cascade", () => {
        sql(`alter table public.training_turn_kinds drop constraint training_turn_kinds_member_fkey;`);
        expect(sqlError(read(ASSERTIONS))).toMatch(/must go with the membership|violates|foreign key|training_turn_kinds_member_fkey/);
        sql(`alter table public.training_turn_kinds add constraint training_turn_kinds_member_fkey
            foreign key (org_id, trainee_user_id) references public.org_members(org_id, user_id) on delete cascade;`);
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);
});
