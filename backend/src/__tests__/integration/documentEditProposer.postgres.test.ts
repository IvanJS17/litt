import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";
import { shippedMigration } from "../helpers/shippedMigration";

// The connection that proposed a tracked change (20261225_02), on a real
// PostgreSQL: set MIKE_TEST_POSTGRES_CONTAINER to a throwaway container.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_proposer_${process.pid}_${Date.now()}`;
function sql(query: string) {
  execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Xq"], {
    input: query, encoding: "utf8", timeout: 60_000, stdio: ["pipe", "pipe", "pipe"],
  });
}

describe.skipIf(!container)("the connection that proposed a tracked change, in PostgreSQL", () => {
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

  it("records a withdrawal, refuses an unknown channel, and keeps the change when its connection is deleted", () => {
    // The migration over the schema that already has it, twice: it must stay re-runnable.
    const migration = shippedMigration("20261225_02_litt_document_edits_proposer.sql");
    sql(migration);
    sql(migration);
    sql(`
do $$
declare
  actor uuid := gen_random_uuid();
  doc uuid := gen_random_uuid();
  version uuid := gen_random_uuid();
  connection uuid := gen_random_uuid();
  change uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (actor, 'owner@firm.example');
  insert into public.mcp_oauth_clients(client_id, kind, client_name, redirect_uris)
    values ('client-alfa', 'dcr', 'Alfa', array['https://app.example/cb']);
  insert into public.mcp_grants(id, user_id, client_id, resource, scopes, workspaces, default_workspace, expires_at)
    values (connection, actor, 'client-alfa', 'https://litt.example/mcp', array['litt.write'], array['personal'], 'personal', now() - interval '31 days');
  insert into public.documents(id, user_id) values (doc, actor);
  insert into public.document_versions(id, document_id, storage_path, version_number) values (version, doc, 'test/v1', 1);
  insert into public.document_edits(id, document_id, version_id, change_id, origin_grant_id)
    values (change, doc, version, 'c1', connection);

  update public.document_edits set status = 'rejected', resolved_via = 'mcp_withdrawal' where id = change;
  begin
    update public.document_edits set resolved_via = 'somewhere_else' where id = change;
    raise exception 'an unknown channel was accepted';
  exception when check_violation then null;
  end;

  perform public.mcp_oauth_purge();
  assert not exists(select 1 from public.mcp_grants where id = connection), 'the old connection is purged';
  assert exists(select 1 from public.document_edits where id = change and origin_grant_id is null), 'the change stays, with no connection';
end $$;
`);
  }, 120_000);
});
