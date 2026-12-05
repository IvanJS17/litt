import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// LiTT training, "Tu postura", in PostgreSQL: the findings of a verification task
// against 20261205_12_litt_training_verification_findings.sql. The assertions live in
// performance.litt-training-findings.sql and run in CI with the performance.*.sql
// loop; this suite runs the same file locally and proves it depends on the
// rules: with the verification rule or the membership cascade dropped, it
// fails. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<postgres container>; the
// suite owns a disposable database and never touches the application's.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_training_findings_${process.pid}_${Date.now()}`;
const ASSERTIONS = "src/__tests__/sql/performance.litt-training-findings.sql";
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

describe.skipIf(!container)("LiTT training verification findings in PostgreSQL", () => {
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

    it("accepts the shapes the server writes, rejects the rest, and removes them with the turn, the chat and the membership", () => {
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);

    it("fails when a decision may lack its date", () => {
        sql(`alter table public.training_verification_findings drop constraint training_verification_findings_decision_check;`);
        expect(sqlError(read(ASSERTIONS))).toMatch(/expected training_verification_findings_decision_check to reject/);
        sql(`alter table public.training_verification_findings add constraint training_verification_findings_decision_check check (
            (decision is null) = (decided_at is null)
            and (decision is null or decision in ('correct', 'not_error', 'other'))
            and (note is null or (decision is not null and char_length(note) between 1 and 500)));`);
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);

    it("fails when a criterion turn may carry the mentor's review mark", () => {
        sql(`alter table public.training_turn_kinds drop constraint training_turn_kinds_reviewed_check;`);
        expect(sqlError(read(ASSERTIONS))).toMatch(/expected training_turn_kinds_reviewed_check to reject/);
        sql(`alter table public.training_turn_kinds add constraint training_turn_kinds_reviewed_check check (
            (mentor_reviewed_at is null and mentor_reviewed_by is null)
            or (mentor_reviewed_at is not null and kind = 'verification'));`);
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);

    it("fails when the findings lose their membership cascade", () => {
        sql(`alter table public.training_verification_findings drop constraint training_verification_findings_member_fkey;`);
        expect(sqlError(read(ASSERTIONS))).toMatch(/must go with the membership|violates|foreign key|training_verification_findings_member_fkey/);
        sql(`alter table public.training_verification_findings add constraint training_verification_findings_member_fkey
            foreign key (org_id, trainee_user_id) references public.org_members(org_id, user_id) on delete cascade;`);
        expect(sqlError(read(ASSERTIONS))).toBe("");
    }, 120_000);
});
