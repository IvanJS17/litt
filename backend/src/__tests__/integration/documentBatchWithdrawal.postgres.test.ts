import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shippedMigration } from "../helpers/shippedMigration";

// Taking a whole batch of edits back (20261225_04), on a real PostgreSQL: set
// MIKE_TEST_POSTGRES_CONTAINER to a throwaway container.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_batch_withdrawal_${process.pid}_${Date.now()}`;
const sql = (query: string, timeout = 60_000): string =>
  execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"],
    { input: query, encoding: "utf8", timeout, stdio: ["pipe", "pipe", "pipe"] }).trim();

// A document is named; "alfa" is the connection that proposes and withdraws, "beta" another one.
const FIXTURES = `
create schema probe;
create table probe.doc(name text primary key, id uuid not null);
create table probe.batch(name text primary key, id uuid not null);

create function probe.actor() returns uuid language sql as $$ select id from auth.users limit 1 $$;
create function probe.grant_of(p_client text) returns uuid language sql as $$
  select id from public.mcp_grants where client_id = 'client-' || p_client $$;
create function probe.doc_id(p_name text) returns uuid language sql as $$ select id from probe.doc where name = p_name $$;
create function probe.batch_id(p_name text) returns uuid language sql as $$ select id from probe.batch where name = p_name $$;

create function probe.new_doc(p_name text) returns void language plpgsql as $$
declare doc uuid := gen_random_uuid(); base uuid := gen_random_uuid();
begin
  insert into public.documents(id, user_id) values (doc, probe.actor());
  insert into public.document_versions(id, document_id, storage_path, version_number)
    values (base, doc, 'test/' || p_name || '/v1', 1);
  update public.documents set current_version_id = base where id = doc;
  insert into probe.doc values (p_name, doc);
end $$;

-- two pending changes per document, written by the batch writer itself
create function probe.new_batch(p_batch text, p_names text[]) returns void language plpgsql as $$
declare v_batch uuid := gen_random_uuid(); n text;
begin
  insert into probe.batch values (p_batch, v_batch);
  foreach n in array p_names loop perform probe.new_doc(n); end loop;
  perform public.commit_document_edit_batch(v_batch, (
    select jsonb_agg(jsonb_build_object(
      'document_id', d.id, 'base_version_id', x.current_version_id, 'base_storage_path', 'test/' || d.name || '/v1',
      'version', jsonb_build_object('id', gen_random_uuid(), 'storage_path', 'test/' || d.name || '/v2',
        'source', 'assistant_edit', 'filename', d.name || '.docx', 'file_type', 'docx', 'size_bytes', 10,
        'base_version_id', x.current_version_id),
      -- correlated with the document, so each one gets its own ids
      'edits', (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'change_id', c, 'deleted_text', 'Parte A',
        'inserted_text', 'Parte B', 'reason', d.name, 'origin_grant_id', probe.grant_of('alfa'))) from unnest(array['c1', 'c2']) as c)))
    from probe.doc d join public.documents x on x.id = d.id where d.name = any(p_names)));
end $$;

-- a pending change outside the batch, proposed by one connection
create function probe.loose(p_name text, p_client text) returns uuid language sql as $$
  insert into public.document_edits(document_id, version_id, change_id, origin_grant_id)
    select id, current_version_id, 'loose', probe.grant_of(p_client) from public.documents where id = probe.doc_id(p_name)
  returning id $$;

-- stable: inside an update it reads the statement's snapshot, not the rows the update already changed
create function probe.pending(p_batch text, p_name text) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from public.document_edits
  where batch_id = probe.batch_id(p_batch) and document_id = probe.doc_id(p_name)
    and origin_grant_id = probe.grant_of('alfa') and status = 'pending' $$;

create function probe.item(p_batch text, p_name text) returns jsonb language sql as $$
  select jsonb_build_object(
    'document_id', d.id, 'base_version_id', v.id, 'base_storage_path', v.storage_path,
    'version', jsonb_build_object('id', gen_random_uuid(), 'storage_path', 'test/' || p_name || '/back-' || gen_random_uuid(),
      'source', 'user_edit', 'filename', p_name || '.docx', 'file_type', 'docx', 'size_bytes', 10, 'base_version_id', v.id),
    'edit_ids', probe.pending(p_batch, p_name), 'closed_edit_ids', '[]'::jsonb)
  from public.documents d join public.document_versions v on v.id = d.current_version_id
  where d.id = probe.doc_id(p_name) $$;

create function probe.items(p_batch text, p_names text[]) returns jsonb language sql as $$
  select jsonb_agg(probe.item(p_batch, n.name) order by n.ord) from unnest(p_names) with ordinality as n(name, ord) $$;

-- versions / pending, withdrawn and person-decided rows, per document
create function probe.state(p_names text[]) returns text language sql as $$
  select string_agg(format('%s:%s/%s/%s/%s', d.name,
      (select count(*) from public.document_versions v where v.document_id = d.id),
      (select count(*) from public.document_edits e where e.document_id = d.id and e.status = 'pending'),
      (select count(*) from public.document_edits e where e.document_id = d.id and e.resolved_via = 'mcp_withdrawal'),
      (select count(*) from public.document_edits e where e.document_id = d.id and e.resolved_via = 'web')), ' ' order by d.name)
  from probe.doc d where d.name = any(p_names) $$;

-- the refusal of one call: SQLSTATE, message and the document it names
create function probe.refusal(p_batch text, p_items jsonb, p_client text default 'alfa') returns text language plpgsql as $$
declare v_state text; v_message text; v_detail text;
begin
  perform public.withdraw_document_edit_batch(probe.batch_id(p_batch), probe.grant_of(p_client), probe.actor(), p_items);
  return 'committed';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_message = message_text, v_detail = pg_exception_detail;
  return concat_ws(' ', v_state, v_message, (select name from probe.doc where id::text = v_detail));
end $$;
`;

const names = (list: string[]) => `array[${list.map((n) => `'${n}'`).join(",")}]`;
const items = (batch: string, list: string[]) => `probe.items('${batch}', ${names(list)})`;
const refusal = (batch: string, payload: string, client = "alfa") => sql(`select probe.refusal('${batch}', ${payload}, '${client}')`);
const state = (list: string[]) => sql(`select probe.state(${names(list)})`);
const make = (batch: string, list: string[]) => sql(`select probe.new_batch('${batch}', ${names(list)})`);
const jobs = () => sql("select count(*) from public.db_jobs");
const listed = (path: string, ids: string) => `jsonb_set(p, '${path}', ${ids})`;
/** A person's decision on one change of the batch, as the web leaves the row. */
const decide = (batch: string, name: string, status: "accepted" | "rejected") =>
  sql(`update public.document_edits set status = '${status}', resolved_at = now(), resolved_by = probe.actor(), resolved_via = 'web'
    where id = (probe.pending('${batch}', '${name}')->>0)::uuid`);

describe.skipIf(!container)("taking a whole batch of edits back, in PostgreSQL", () => {
  let created = false;
  beforeAll(() => {
    execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
    created = true;
    sql("create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now()); create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create function auth.role() returns text language sql stable as $$ select 'anon' $$; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;");
    // The whole schema: slow on a loaded machine.
    sql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"), 240_000);
    // The migration over the schema that already has it, twice: it must stay re-runnable.
    const migration = shippedMigration("20261225_04_litt_document_batch_withdrawal.sql");
    sql(migration);
    sql(migration);
    sql(FIXTURES);
    sql(`
      insert into auth.users(id, email) values (gen_random_uuid(), 'owner@firm.example');
      insert into public.mcp_oauth_clients(client_id, kind, client_name, redirect_uris)
        select 'client-' || n, 'dcr', n, array['https://app.example/cb'] from unnest(array['alfa', 'beta']) as n;
      insert into public.mcp_grants(user_id, client_id, resource, scopes, workspaces, default_workspace, expires_at)
        select u.id, c.client_id, 'https://litt.example/mcp', array['litt.write'], array['personal'], 'personal', now() + interval '1 day'
        from auth.users u, public.mcp_oauth_clients c;
    `);
  }, 300_000);
  afterAll(() => {
    if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
  });

  it("writes every document's version, closes its changes as the connection's withdrawal and activates it", () => {
    const docs = ["a-Alfa", "a-Beta", "a-Gama"];
    make("a", docs);
    const answered = sql(`select jsonb_array_length(public.withdraw_document_edit_batch(probe.batch_id('a'), probe.grant_of('alfa'), probe.actor(),
      ${items("a", ["a-Gama", "a-Alfa", "a-Beta"])}))`);
    expect(answered).toBe("3");
    expect(state(docs)).toBe("a-Alfa:3/0/2/0 a-Beta:3/0/2/0 a-Gama:3/0/2/0");
    expect(sql(`select count(*) from public.document_edits e join public.documents d on d.id = e.document_id
      join public.document_versions v on v.id = d.current_version_id
      where e.batch_id = probe.batch_id('a') and e.status = 'rejected' and e.resolved_via = 'mcp_withdrawal'
        and e.resolved_by = probe.actor() and e.resolved_at is not null and e.resolved_version_id = d.current_version_id
        and v.version_number = 3 and v.source = 'user_edit'`)).toBe("6");
  });

  it("writes nothing at all when the last document moved, and names it", () => {
    const docs = ["b-Alfa", "b-Beta", "b-Gama"];
    make("b", docs);
    const before = jobs();
    sql(`create table probe.stale as select ${items("b", docs)} as p`);
    sql(`with v as (insert into public.document_versions(document_id, storage_path, version_number)
        values (probe.doc_id('b-Gama'), 'test/b-Gama/other', 3) returning id, document_id)
      update public.documents d set current_version_id = v.id from v where d.id = v.document_id`);
    const moved = jobs();
    expect(refusal("b", "(select p from probe.stale)")).toBe("P0001 document_version_conflict b-Gama");
    expect(state(docs)).toBe("b-Alfa:2/2/0/0 b-Beta:2/2/0/0 b-Gama:3/2/0/0");
    expect(jobs()).toBe(moved);
    expect(Number(moved)).toBeGreaterThanOrEqual(Number(before));
  });

  it("refuses the whole batch once a person accepted or rejected one of its changes, in any document", () => {
    for (const [batch, status] of [["c", "accepted"], ["d", "rejected"]] as const) {
      const docs = [`${batch}-Alfa`, `${batch}-Beta`];
      make(batch, docs);
      decide(batch, `${batch}-Beta`, status);
      const before = jobs();
      expect(refusal(batch, items(batch, docs))).toBe(`P0001 batch_partly_decided ${batch}-Beta`);
      // Leaving that document out of the call does not get the rest through.
      expect(refusal(batch, items(batch, [`${batch}-Alfa`]))).toBe(`P0001 batch_partly_decided ${batch}-Beta`);
      expect(state(docs)).toBe(`${batch}-Alfa:2/2/0/0 ${batch}-Beta:2/1/0/1`);
      expect(jobs()).toBe(before);
    }
  });

  it("skips what the connection already withdrew and takes the rest back", () => {
    make("e", ["e-Alfa", "e-Beta"]);
    sql(`select public.withdraw_document_edit_batch(probe.batch_id('e'), probe.grant_of('alfa'), probe.actor(),
      jsonb_set(${items("e", ["e-Alfa", "e-Beta"])}, '{1}', probe.item('e', 'e-Beta')))`);
    make("f", ["f-Alfa", "f-Beta"]);
    sql(`update public.document_edits set status = 'rejected', resolved_via = 'mcp_withdrawal'
      where batch_id = probe.batch_id('f') and document_id = probe.doc_id('f-Alfa')`);
    expect(refusal("f", items("f", ["f-Beta"]))).toBe("committed");
    expect(state(["f-Alfa", "f-Beta"])).toBe("f-Alfa:2/0/2/0 f-Beta:3/0/2/0");
  });

  it("refuses a call that leaves a pending change of the batch out, in a document or a whole document", () => {
    const docs = ["g-Alfa", "g-Beta"];
    make("g", docs);
    expect(refusal("g", items("g", ["g-Alfa"]))).toBe("P0001 batch_changed g-Beta");
    expect(refusal("g", `(select ${listed("{1,edit_ids}", "(probe.pending('g', 'g-Beta') - 0)")} from (select ${items("g", docs)} as p) s)`))
      .toBe("P0001 batch_changed g-Beta");
    expect(state(docs)).toBe("g-Alfa:2/2/0/0 g-Beta:2/2/0/0");
  });

  it("takes only this connection's changes of the batch as edit_ids, and its own others only as closed", () => {
    const docs = ["h-Alfa", "h-Beta"];
    make("h", docs);
    const own = sql("select probe.loose('h-Beta', 'alfa')");
    const theirs = sql("select probe.loose('h-Beta', 'beta')");
    const withIds = (path: string, ids: string) => `(select ${listed(path, ids)} from (select ${items("h", docs)} as p) s)`;
    const added = (id: string) => `(probe.pending('h', 'h-Beta') || to_jsonb('${id}'::text))`;
    // Another connection's change, and one of its own outside the batch, are not the batch's.
    expect(refusal("h", withIds("{1,edit_ids}", added(theirs)))).toBe("P0001 changes_changed h-Beta");
    expect(refusal("h", withIds("{1,edit_ids}", added(own)))).toBe("P0001 changes_changed h-Beta");
    expect(refusal("h", withIds("{1,closed_edit_ids}", `jsonb_build_array('${theirs}')`))).toBe("P0001 changes_changed h-Beta");
    // A change of another document is not this one's.
    expect(refusal("h", withIds("{0,closed_edit_ids}", `jsonb_build_array('${own}')`))).toBe("P0001 changes_changed h-Alfa");
    // Another connection asking: the batch has no pending change of its own.
    expect(refusal("h", items("h", docs), "beta")).toBe("P0001 changes_changed h-Alfa");
    expect(state(docs)).toBe("h-Alfa:2/2/0/0 h-Beta:2/4/0/0");
    expect(refusal("h", withIds("{1,closed_edit_ids}", `jsonb_build_array('${own}')`))).toBe("committed");
    expect(state(docs)).toBe("h-Alfa:3/0/2/0 h-Beta:3/1/3/0");
    expect(sql(`select status from public.document_edits where id = '${theirs}'`)).toBe("pending");
  });

  it("refuses a base rewritten in place and a document in the Papelera", () => {
    const docs = ["i-Alfa", "i-Beta", "i-Gama"];
    make("i", docs);
    sql(`create table probe.asked as select ${items("i", docs)} as p`);
    // The same version id, holding another object than the one the result was built from.
    sql(`update public.document_versions set storage_path = 'test/i-Beta/rewritten'
      where id = (select current_version_id from public.documents where id = probe.doc_id('i-Beta'))`);
    expect(refusal("i", "(select p from probe.asked)")).toBe("P0001 document_version_conflict i-Beta");
    sql("update public.documents set trashed_at = now(), trashed_via = 'web' where id = probe.doc_id('i-Gama')");
    expect(refusal("i", items("i", docs))).toBe("P0001 document_version_conflict i-Gama");
    expect(state(docs)).toBe("i-Alfa:2/2/0/0 i-Beta:2/2/0/0 i-Gama:2/2/0/0");
  });

  it("refuses an unknown key, a missing one, a repeated document, lists that are not ids and sizes outside 1 to 20", () => {
    make("j", ["j-Alfa"]);
    const one = items("j", ["j-Alfa"]);
    for (const payload of [
      `jsonb_set(${one}, '{0,status}', '"accepted"')`,
      `jsonb_build_array((${one}->0) - 'closed_edit_ids')`,
      `jsonb_set(${one}, '{0,edit_ids}', '["c1"]')`,
      `jsonb_set(${one}, '{0,edit_ids}', '[]')`,
      `jsonb_set(${one}, '{0,closed_edit_ids}', '{}')`,
      `'[]'::jsonb`,
      `(select jsonb_agg(${one}->0) from generate_series(1, 21))`,
    ]) expect(refusal("j", payload)).toBe("22023 invalid_edit_batch");
    expect(refusal("j", `(select jsonb_agg(${one}->0) from generate_series(1, 2))`)).toBe("22023 duplicate_document");
    expect(state(["j-Alfa"])).toBe("j-Alfa:2/2/0/0");
  });

  it("is a definer function only the service role may run", () => {
    expect(sql(`select p.prosecdef, p.proconfig = array['search_path=""'],
        has_function_privilege('service_role', p.oid, 'execute'),
        has_function_privilege('authenticated', p.oid, 'execute'),
        has_function_privilege('anon', p.oid, 'execute')
      from pg_proc p where p.oid = 'public.withdraw_document_edit_batch(uuid, uuid, uuid, jsonb)'::regprocedure`)).toBe("t|t|t|f|f");
  });
});
