import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";

// Opt in with MIKE_TEST_POSTGRES_CONTAINER=supabase_db_backend. The existing
// application database is never touched: this suite owns a disposable DB.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_private_access_${process.pid}_${Date.now()}`;
function sql(query: string) {
    execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Xq"], {
        input: query, encoding: "utf8", timeout: 60_000, stdio: ["pipe", "pipe", "pipe"],
    });
}
describe.skipIf(!container)("private organization content in PostgreSQL", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        sql("create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());");
        sql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
    }, 60_000);
    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });
    it("keeps owners and admins without standing access to private content, whatever flag is set", () => {
        // Upstream's opening, listing and audit fixtures (orgs.auditPrivateContent.sql, orgs.auditPagination.sql) assert a feature LiTT
        // removed on purpose (C2, 20261023_10) and were deleted; docs/UPSTREAM_COMPATIBILITY_LEDGER.md §22.3. The final schema.sql is
        // checked as it is: no migration is replayed over it.
        const assertions = readFileSync(resolve(process.cwd(), "src/modules/orgs/__tests__/orgs.privateContent.sql"), "utf8");
        sql(assertions);
    }, 60_000);
});
