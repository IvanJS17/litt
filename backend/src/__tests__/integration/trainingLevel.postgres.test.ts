import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// LiTT training, "Tu postura", in PostgreSQL: a pasante's level per practice
// area, against 20261205_11_litt_training_stage_level.sql. The assertions live
// in performance.litt-training-level.sql and run in CI with the
// performance.*.sql loop; this suite runs the same file locally and proves it
// depends on the rule: with the level check dropped it fails. Opt in with
// MIKE_TEST_POSTGRES_CONTAINER=<postgres container>; the suite owns a
// disposable database and never touches the application's.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_training_level_${process.pid}_${Date.now()}`;
const ASSERTIONS = "src/__tests__/sql/performance.litt-training-level.sql";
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

describe.skipIf(!container)("LiTT training levels in PostgreSQL", () => {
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

    it("starts at level 1, moves on its own columns and accepts nothing but 1 or 2", () => {
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);

    it("fails when the level check is dropped", () => {
        sql(`alter table public.training_stages drop constraint training_stages_level_check;`);
        expect(sqlError(read(ASSERTIONS))).toMatch(/expected training_stages_level_check to reject/);
        sql(`alter table public.training_stages add constraint training_stages_level_check check (level in (1, 2));`);
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);
});
