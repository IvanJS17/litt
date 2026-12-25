import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";
import { shippedMigration } from "../../../__tests__/helpers/shippedMigration";

// Uses the same disposable-database convention as the document text lifecycle test:
// set MIKE_TEST_POSTGRES_CONTAINER to a throwaway PostgreSQL container.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_trash_${process.pid}_${Date.now()}`;
function sql(query: string) {
  execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Xq"], {
    input: query, encoding: "utf8", timeout: 60_000, stdio: ["pipe", "pipe", "pipe"],
  });
}
describe.skipIf(!container)("the matter's Papelera in PostgreSQL", () => {
  let created = false;
  beforeAll(() => {
    execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
    created = true;
    sql("create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now()); create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create function auth.role() returns text language sql stable as $$ select 'anon' $$; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;");
    sql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
  }, 120_000);
  afterAll(() => {
    if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
  });
  it("leaves what is in the Papelera out of text search, reads, directory search and counts, replays, and keeps its bytes", () => {
    const assertions = readFileSync(resolve(process.cwd(), "src/modules/documents/__tests__/documents.trash.sql"), "utf8");
    const migration = shippedMigration("20261206_10_litt_matter_papelera.sql");
    sql(assertions);
    // The migration is safe to run again and the assertions still hold. It brings back the former signature of
    // find_document_text, so the folder filter migration, which comes after it, is run again too.
    sql(migration);
    sql(shippedMigration("20261224_04_litt_search_folder_filter.sql"));
    sql(assertions);
  }, 120_000);
});
