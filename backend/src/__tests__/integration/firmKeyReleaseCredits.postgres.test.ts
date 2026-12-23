import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 20261222_05 (a job's place in the member's month given back), 20261222_06
// (credits in the daily totals of AI use) and 20261222_07 (a release never
// takes the place of a job that also started elsewhere). Opt in with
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
        for (const file of ["20261222_05_litt_firm_key_job_release.sql", "20261222_06_litt_api_key_usage_credits.sql", "20261222_07_litt_firm_key_job_release_lock.sql"])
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

    // The enqueuer lost the queue's answer and releases, while the job was
    // queued all the same and its worker takes the place it is going to use.
    it("waits for the take in progress, and never gives back a place a second start took", async () => {
        psql(`update public.org_members set firm_key_monthly_limit = null where org_id = '${org}'`);
        const job = randomUUID();
        const before = Number(counted());
        expect(reserve(job)).toBe("ok");
        const session = () =>
            spawn("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"]);
        const worker = session();
        const workerDone = once(worker, "close");
        let answered = "";
        worker.stdout.on("data", (chunk) => (answered += chunk));
        worker.stdin.write(`begin; select public.reserve_firm_key_job('${org}','${user}','chat','${job}', ${window});\n`);
        await vi.waitFor(() => expect(answered).toContain("ok"), { timeout: 20_000 });
        const enqueuer = session();
        const released = once(enqueuer, "close");
        enqueuer.stdin.end(`select public.release_firm_key_job('${user}','${job}');\n`);
        const waiting = `select count(*) from pg_locks where locktype = 'advisory' and not granted
            and database = (select oid from pg_database where datname = current_database())`;
        await vi.waitFor(() => expect(psql(waiting) !== "0" || enqueuer.exitCode !== null).toBe(true), { timeout: 20_000 });
        const endedWithoutWaiting = enqueuer.exitCode !== null;
        worker.stdin.end("commit;\n");
        await Promise.all([workerDone, released]);
        expect([worker.exitCode, enqueuer.exitCode, endedWithoutWaiting]).toEqual([0, 0, false]);
        expect(Number(counted())).toBe(before + 1);
    }, 60_000);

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
