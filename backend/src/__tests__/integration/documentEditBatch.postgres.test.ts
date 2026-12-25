import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shippedMigration } from "../helpers/shippedMigration";

// A batch of tracked changes over several documents (20261225_03), on a real
// PostgreSQL: set MIKE_TEST_POSTGRES_CONTAINER to a throwaway container.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_edit_batch_${process.pid}_${Date.now()}`;
const psql = () => ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"];
const sql = (query: string): string =>
  execFileSync("docker", psql(), { input: query, encoding: "utf8", timeout: 60_000, stdio: ["pipe", "pipe", "pipe"] }).trim();

/** The same statements on their own connection, without blocking this process. */
function session(query: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((done) => {
    const child = execFile("docker", psql(), { encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) =>
      done({ ok: !error, output: `${stdout}${stderr}`.trim() }));
    child.stdin!.end(query);
  });
}
const sleep = (ms: number) => promisify(setTimeout)(ms);
async function waitFor(query: string, expected: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (sql(query) === expected) return;
    await sleep(100);
  }
  throw new Error(`never reached: ${query} = ${expected}`);
}

const FIXTURES = `
create schema probe;
create table probe.doc(name text primary key, id uuid not null, base uuid not null, connection uuid not null);

create function probe.new_doc(p_name text) returns uuid language plpgsql as $$
declare actor uuid; doc uuid := gen_random_uuid(); base uuid := gen_random_uuid();
begin
  select id into actor from auth.users limit 1;
  insert into public.documents(id, user_id) values (doc, actor);
  insert into public.document_versions(id, document_id, storage_path, version_number)
    values (base, doc, 'test/' || p_name || '/v1', 1);
  update public.documents set current_version_id = base where id = doc;
  insert into probe.doc select p_name, doc, base, id from public.mcp_grants limit 1;
  return doc;
end $$;

create function probe.item(p_name text) returns jsonb language sql as $$
  select jsonb_build_object(
    'document_id', d.id, 'base_version_id', d.base, 'base_storage_path', 'test/' || p_name || '/v1',
    'version', jsonb_build_object('id', gen_random_uuid(), 'storage_path', 'test/' || p_name || '/v2-' || gen_random_uuid(),
      'source', 'assistant_edit', 'filename', p_name || '.docx', 'file_type', 'docx', 'size_bytes', 10, 'base_version_id', d.base),
    'edits', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'change_id', 'c1', 'deleted_text', 'Parte A',
      'inserted_text', 'Parte B', 'reason', 'Alfa', 'origin_grant_id', d.connection)))
  from probe.doc d where d.name = p_name $$;

create function probe.items(p_names text[]) returns jsonb language sql as $$
  select jsonb_agg(probe.item(n.name) order by n.ord) from unnest(p_names) with ordinality as n(name, ord) $$;

-- versions / change rows / whether the base is still current, per document
create function probe.state(p_names text[]) returns text language sql as $$
  select string_agg(format('%s:%s/%s/%s', d.name,
      (select count(*) from public.document_versions v where v.document_id = d.id),
      (select count(*) from public.document_edits e where e.document_id = d.id),
      case when x.current_version_id = d.base then 'base' else 'new' end), ' ' order by d.name)
  from probe.doc d join public.documents x on x.id = d.id where d.name = any(p_names) $$;

-- the refusal of one call: SQLSTATE, message and the document it names
create function probe.refusal(p_items jsonb) returns text language plpgsql as $$
declare v_state text; v_message text; v_detail text;
begin
  perform public.commit_document_edit_batch(gen_random_uuid(), p_items);
  return 'committed';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_message = message_text, v_detail = pg_exception_detail;
  return concat_ws(' ', v_state, v_message, (select name from probe.doc where id::text = v_detail));
end $$;
`;

const names = (list: string[]) => `array[${list.map((n) => `'${n}'`).join(",")}]`;
const refusal = (list: string[]) => sql(`select probe.refusal(probe.items(${names(list)}))`);
const state = (list: string[]) => sql(`select probe.state(${names(list)})`);
const make = (list: string[]) => list.forEach((name) => sql(`select probe.new_doc('${name}')`));
const jobs = () => sql("select count(*) from public.db_jobs");

describe.skipIf(!container)("a batch of edits over several documents, in PostgreSQL", () => {
  let created = false;
  beforeAll(() => {
    execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
    created = true;
    sql("create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now()); create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create function auth.role() returns text language sql stable as $$ select 'anon' $$; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;");
    sql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
    // The migration over the schema that already has it, twice: it must stay re-runnable.
    const migration = shippedMigration("20261225_03_litt_document_edit_batch.sql");
    sql(migration);
    sql(migration);
    sql(FIXTURES);
    sql(`
      insert into auth.users(id, email) values (gen_random_uuid(), 'owner@firm.example');
      insert into public.mcp_oauth_clients(client_id, kind, client_name, redirect_uris)
        values ('client-alfa', 'dcr', 'Alfa', array['https://app.example/cb']);
      insert into public.mcp_grants(user_id, client_id, resource, scopes, workspaces, default_workspace, expires_at)
        select id, 'client-alfa', 'https://litt.example/mcp', array['litt.write'], array['personal'], 'personal', now() + interval '1 day'
        from auth.users;
    `);
  }, 120_000);
  afterAll(() => {
    if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
  });

  it("writes every document's version, changes and activation together", () => {
    make(["a-Alfa", "a-Beta", "a-Gama"]);
    const batch = sql("select gen_random_uuid()");
    const answered = sql(`select jsonb_array_length(public.commit_document_edit_batch('${batch}', probe.items(${names(["a-Gama", "a-Alfa", "a-Beta"])})))`);
    expect(answered).toBe("3");
    expect(state(["a-Alfa", "a-Beta", "a-Gama"])).toBe("a-Alfa:2/1/new a-Beta:2/1/new a-Gama:2/1/new");
    expect(sql(`select count(*) from public.document_edits e join probe.doc d on d.id = e.document_id
      join public.documents x on x.id = d.id
      where e.batch_id = '${batch}' and e.origin_grant_id = d.connection and e.status = 'pending' and e.version_id = x.current_version_id`)).toBe("3");
  });

  it("writes nothing at all when the last document moved, and names it", () => {
    make(["b-Alfa", "b-Beta", "b-Gama"]);
    sql(`with v as (insert into public.document_versions(document_id, storage_path, version_number)
        select id, 'test/b-Gama/other', 2 from probe.doc where name = 'b-Gama' returning id, document_id)
      update public.documents d set current_version_id = v.id from v where d.id = v.document_id`);
    const before = jobs();
    expect(refusal(["b-Alfa", "b-Beta", "b-Gama"])).toBe("P0001 document_version_conflict b-Gama");
    expect(state(["b-Alfa", "b-Beta", "b-Gama"])).toBe("b-Alfa:1/0/base b-Beta:1/0/base b-Gama:2/0/new");
    expect(jobs()).toBe(before);
  });

  it("writes nothing when one change row is refused after other documents were written", () => {
    make(["c-Alfa", "c-Beta"]);
    const before = jobs();
    expect(sql(`select probe.refusal(jsonb_set(probe.items(${names(["c-Alfa", "c-Beta"])}), '{1,edits,0,change_id}', 'null'))`))
      .toContain("23502");
    expect(state(["c-Alfa", "c-Beta"])).toBe("c-Alfa:1/0/base c-Beta:1/0/base");
    expect(jobs()).toBe(before);
  });

  it("refuses a repeated document, one in the Papelera and a base rewritten in place", () => {
    make(["d-Alfa", "d-Beta", "d-Gama"]);
    expect(refusal(["d-Alfa", "d-Alfa"])).toBe("22023 duplicate_document");
    sql("update public.documents set trashed_at = now(), trashed_via = 'web' where id = (select id from probe.doc where name = 'd-Beta')");
    expect(refusal(["d-Alfa", "d-Beta"])).toBe("P0001 document_version_conflict d-Beta");
    // The same version id, holding another object than the one the changes were built from.
    sql("update public.document_versions set storage_path = 'test/d-Gama/rewritten' where id = (select base from probe.doc where name = 'd-Gama')");
    expect(refusal(["d-Alfa", "d-Gama"])).toBe("P0001 document_version_conflict d-Gama");
    expect(state(["d-Alfa", "d-Beta", "d-Gama"])).toBe("d-Alfa:1/0/base d-Beta:1/0/base d-Gama:1/0/base");
  });

  it("refuses an unknown key, a missing one and a list outside 1 to 20", () => {
    make(["e-Alfa"]);
    const one = `probe.items(array['e-Alfa'])`;
    for (const items of [
      `jsonb_set(${one}, '{0,resolve}', '{}')`,
      `jsonb_set(${one}, '{0,edits,0,status}', '"accepted"')`,
      `jsonb_build_array((${one}->0) - 'base_storage_path')`,
      `'[]'::jsonb`,
      `(select jsonb_agg(${one}->0) from generate_series(1, 21))`,
    ]) expect(sql(`select probe.refusal(${items})`)).toBe("22023 invalid_edit_batch");
    expect(state(["e-Alfa"])).toBe("e-Alfa:1/0/base");
  });

  it("lets one of two overlapping batches in opposite order through whole, without a deadlock", async () => {
    make(["f-Alfa", "f-Beta"]);
    const [low, high] = sql("select name from probe.doc where name like 'f-%' order by id").split("\n");
    const deadlocks = () => sql(`select deadlocks from pg_stat_database where datname = '${database}'`);
    const before = deadlocks();
    const waiting = "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'";
    // A third session holds one of the two rows until both batches are queued behind it.
    const holder = session(`set application_name = 'holder'; begin;
      select 1 from public.documents where id = (select id from probe.doc where name = '${low}') for update;
      select pg_sleep(6); commit;`);
    await waitFor("select count(*) from pg_stat_activity where datname = current_database() and application_name = 'holder' and wait_event = 'PgSleep'", "1");
    const first = session(`select probe.refusal(probe.items(${names([low, high])}))`);
    await waitFor(waiting, "1");
    const second = session(`select probe.refusal(probe.items(${names([high, low])}))`);
    await waitFor(waiting, "2");
    const answers = [(await first).output, (await second).output];
    await holder;
    expect(answers.filter((a) => a === "committed")).toHaveLength(1);
    expect(answers.filter((a) => a.startsWith("P0001 document_version_conflict"))).toHaveLength(1);
    expect(state(["f-Alfa", "f-Beta"])).toBe("f-Alfa:2/1/new f-Beta:2/1/new");
    await sleep(1_500); // the statistics view is flushed after the sessions end
    expect(deadlocks()).toBe(before);
  }, 60_000);

  it("is a definer function only the service role may run", () => {
    expect(sql(`select p.prosecdef, p.proconfig = array['search_path=""'],
        has_function_privilege('service_role', p.oid, 'execute'),
        has_function_privilege('authenticated', p.oid, 'execute'),
        has_function_privilege('anon', p.oid, 'execute')
      from pg_proc p where p.oid = 'public.commit_document_edit_batch(uuid, jsonb)'::regprocedure`)).toBe("t|t|t|f|f");
  });
});
