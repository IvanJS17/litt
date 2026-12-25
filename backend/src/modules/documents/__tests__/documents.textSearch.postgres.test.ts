import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";
import { shippedMigration } from "../../../__tests__/helpers/shippedMigration";

// Uses the same disposable-database convention as organization lifecycle tests.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_document_text_${process.pid}_${Date.now()}`;
function sql(query: string) {
  execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Xq"], {
    input: query, encoding: "utf8", timeout: 60_000, stdio: ["pipe", "pipe", "pipe"],
  });
}
describe.skipIf(!container)("document text lifecycle in PostgreSQL", () => {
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
  it("keeps backfill, revision publication, scopes, and permissions correct after migration replay", () => {
    // psql reads the file from stdin inside the container, so its `\ir <relative path>` lines would resolve against the container's
    // directory and not be found. Each one is replaced by the contents of that file, resolved from this repository whatever the cwd.
    const assertionsPath = resolve(__dirname, "documents.textSearch.sql");
    const assertions = readFileSync(assertionsPath, "utf8").replace(/^\\ir\s+(\S+)\s*$/gm, (_line, relative: string) =>
      readFileSync(resolve(dirname(assertionsPath), relative), "utf8"));
    if (/^\\i/m.test(assertions)) throw new Error("documents.textSearch.sql still has a psql include");
    const migration = shippedMigration("20261015_01_document_text_search.sql");
    // The later migration redefines the same functions (bounded slices, piecewise search): replaying the
    // first one puts the old definitions back, so the later one is replayed after it, twice.
    const bounded = shippedMigration("20261126_70_litt_document_text_bounded_reads.sql");
    // The folder filter changes the signature of find_document_text: it goes last, so only its function is left.
    const folders = shippedMigration("20261224_04_litt_search_folder_filter.sql");
    sql(assertions); sql(migration); sql(migration); sql(bounded); sql(bounded); sql(folders); sql(folders); sql(assertions);
  }, 60_000);
});
