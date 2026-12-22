import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A scan reading is paid for by the second: claim_db_jobs must not take a running
// document.ocr row back as abandoned while it can still be running (a reading may last
// 600 s + 1 s per MiB), or the runner would send the file again by itself
// (20261222_03_litt_ocr_stale_floor.sql). Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a
// supabase/postgres container>; all writes target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_ocr_stale_${process.pid}_${Date.now()}`;
const psql = (query: string) =>
    execFileSync("docker", [
        "exec", "-i", container!, "psql", "-U", "postgres", "-d", database,
        "-v", "ON_ERROR_STOP=1", "-XqAt",
    ], { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();

const running = (kind: string, ageSeconds: number, attempts: number) =>
    `insert into public.db_jobs (kind, status, attempts, max_attempts, claimed_at)
     values ('${kind}', 'running', ${attempts}, 2, now() - interval '${ageSeconds} seconds')`;
// What the runner asks for: five rows, stale after STALE_SECONDS (600), parser slots free.
const claim = () => psql(`select kind || ':' || status || ':' || attempts from public.claim_db_jobs(10, 600, null, 5) order by kind`);

describe.skipIf(!container)("claim_db_jobs and a running scan reading", () => {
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
        // Re-running the migration over the final shape must be a no-op, twice.
        const migration = readFileSync(resolve(process.cwd(), "migrations", "20261222_03_litt_ocr_stale_floor.sql"), "utf8");
        psql(migration);
        psql(migration);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("does not claim a document.ocr row 601 s after its claim, while another kind is claimed again", () => {
        psql(`delete from public.db_jobs; ${running("document.ocr", 601, 1)}; ${running("test.other", 601, 1)}`);
        expect(claim()).toBe("test.other:running:2");
        expect(psql(`select status || ':' || attempts from public.db_jobs where kind = 'document.ocr'`)).toBe("running:1");
    });

    it("still takes back a document.ocr row whose worker died long ago, and fails it once its attempts are spent", () => {
        psql(`delete from public.db_jobs; ${running("document.ocr", 1801, 1)}; ${running("document.ocr", 1801, 2)}`);
        expect(claim()).toBe("document.ocr:running:2");
        expect(psql(`select status from public.db_jobs where attempts = 2 and max_attempts = 2 and last_error is not null`)).toBe("failed");
        // ...but not at 601 s: attempts spent, still inside the reading's life.
        psql(`delete from public.db_jobs; ${running("document.ocr", 601, 2)}`);
        claim();
        expect(psql(`select status from public.db_jobs`)).toBe("running");
    });
});
