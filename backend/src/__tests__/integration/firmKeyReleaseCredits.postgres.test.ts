import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// 20261222_05 (a job's place in the member's month given back) and 20261222_06
// (credits in the daily totals of AI use). Opt in with
// MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes
// target a disposable database dropped afterwards.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_firm_release_${process.pid}_${Date.now()}`;
const psql = (query: string) =>
    execFileSync("docker", [
        "exec", "-i", container!, "psql", "-U", "postgres", "-d", database,
        "-v", "ON_ERROR_STOP=1", "-XqAt",
    ], { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();

describe.skipIf(!container)("places given back and credits in PostgreSQL", () => {
    let created = false;
    const user = randomUUID();
    const org = randomUUID();
    const window = `now() - interval '1 hour', now() + interval '1 hour'`;
    const reserve = (job: string) => psql(`select public.reserve_firm_key_job('${org}','${user}','chat','${job}', ${window})`);
    const release = (job: string) => psql(`select public.release_firm_key_job('${user}','${job}')`);
    const counted = () => psql(`select coalesce(sum(jobs), 0) from public.firm_key_job_counts('${org}', ${window})`);

    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        psql(`create schema auth;
            create table auth.users (id uuid primary key, email text,
                raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
            create function auth.uid() returns uuid language sql stable as
                $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
        psql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
        // Re-running the migrations over the final shape must be a no-op.
        for (const file of ["20261222_05_litt_firm_key_job_release.sql", "20261222_06_litt_api_key_usage_credits.sql"])
            psql(readFileSync(resolve(process.cwd(), "migrations", file), "utf8"));
        psql(`insert into auth.users(id,email) values ('${user}','m@example.test');
            insert into public.organizations(id,name,created_by) values ('${org}','Firm','${user}');
            insert into public.org_members(org_id,user_id,role,firm_key_monthly_limit) values ('${org}','${user}','owner',1)
              on conflict (org_id,user_id) do update set firm_key_monthly_limit = 1;`);
    }, 180_000);

    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("counts a retry after a given-back place once, and gives no free place away", () => {
        const [first, second] = [randomUUID(), randomUUID()];
        expect(reserve(first)).toBe("ok");
        expect(reserve(second)).toBe("limit");
        release(first);
        expect(counted()).toBe("0");
        expect(reserve(second)).toBe("ok");
        // The place given back is taken again only within the limit.
        expect(reserve(first)).toBe("limit");
        expect(counted()).toBe("1");
        release(second);
        expect(reserve(first)).toBe("ok");
        expect(counted()).toBe("1");
    });

    it("adds credits to the day's total, and none for a batch that sends none", () => {
        const record = (surface: string, credits: string) =>
            psql(`select public.record_api_key_usage('${randomUUID()}', '[{"user_id":"${user}","day":"2026-12-22",
                "model":"m","provider":"landingai","key_source":"user","surface":"${surface}","requests":1${credits}}]'::jsonb)`);
        record("scan_reading", `,"credits":1.5`);
        record("scan_reading", `,"credits":2`);
        record("chat", "");
        expect(psql(`select string_agg(surface || '=' || credits, ',' order by surface) from public.api_key_usage_daily`))
            .toBe("chat=0,scan_reading=3.5");
    });
});
