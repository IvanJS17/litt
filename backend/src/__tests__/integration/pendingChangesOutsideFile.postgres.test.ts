import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shippedMigration } from "../helpers/shippedMigration";

// The pending changes written with a file from outside (20261227_01), on a real
// PostgreSQL: set MIKE_TEST_POSTGRES_CONTAINER to a throwaway container.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_outside_file_${process.pid}_${Date.now()}`;
const sql = (query: string, timeout = 60_000): string =>
  execFileSync("docker", ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"],
    { input: query, encoding: "utf8", timeout, stdio: ["pipe", "pipe", "pipe"] }).trim();

// A document is named. It starts with the current version v1 and three pending changes, "uno", "dos" and "tres".
const FIXTURES = `
create schema probe;
create table probe.doc(name text primary key, id uuid not null, v1 uuid not null);

create function probe.actor() returns uuid language sql as $$ select id from auth.users limit 1 $$;
create function probe.id(p_name text) returns uuid language sql stable as $$ select id from probe.doc where name = p_name $$;
create function probe.edit(p_name text, p_change text) returns uuid language sql stable as $$
  select id from public.document_edits where document_id = probe.id(p_name) and change_id = p_change $$;

create function probe.new_doc(p_name text) returns void language plpgsql as $$
declare doc uuid := gen_random_uuid(); base uuid := gen_random_uuid();
begin
  insert into public.documents(id, user_id) values (doc, probe.actor());
  insert into public.document_versions(id, document_id, storage_path, version_number, file_type)
    values (base, doc, 'test/' || p_name || '/v1', 1, 'docx');
  update public.documents set current_version_id = base where id = doc;
  insert into probe.doc values (p_name, doc, base);
  insert into public.document_edits(document_id, version_id, change_id, del_w_id, ins_w_id)
    values (doc, base, 'uno', '1', '2'), (doc, base, 'dos', '3', null), (doc, base, 'tres', null, '4');
end $$;

-- an upload job held by the worker "alfa"
create function probe.job() returns uuid language plpgsql as $$
declare session uuid := gen_random_uuid(); file uuid := gen_random_uuid(); job uuid;
begin
  insert into public.upload_sessions(id, user_id, purpose, destination, expected_file_count, expected_total_bytes, expires_at)
    values (session, probe.actor(), 'document_version_create', '{}', 1, 10, now() + interval '1 hour');
  insert into public.upload_session_files(id, session_id, resource_id, client_id, filename, file_type, content_type,
      expected_size_bytes, staging_storage_path, sealed_storage_path)
    values (file, session, gen_random_uuid(), 'c', 'Alfa.docx', 'docx', 'x', 10, 'staging/' || file, 'sealed/' || file);
  insert into public.upload_processing_jobs(session_id, file_id, user_id, status, locked_by)
    values (session, file, probe.actor(), 'running', 'alfa') returning id into job;
  return job;
end $$;

-- what a search answered: "uno" is found under 11 and 12, the other two are not
create function probe.read(p_name text) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'current_version_id', d.current_version_id, 'current_storage_path', v.storage_path,
    'pending_ids', (select jsonb_agg(e.id) from public.document_edits e where e.document_id = d.id and e.status = 'pending'),
    'found', jsonb_build_array(jsonb_build_object('id', probe.edit(p_name, 'uno'), 'del_w_id', '11', 'ins_w_id', '12')),
    'gone', jsonb_build_array(probe.edit(p_name, 'dos'), probe.edit(p_name, 'tres')))
  from public.documents d join public.document_versions v on v.id = d.current_version_id
  where d.id = probe.id(p_name) $$;

create function probe.version(p_name text, p_id uuid) returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'storage_path', 'test/' || p_name || '/' || p_id, 'source', 'user_upload',
    'filename', p_name || '.docx', 'file_type', 'docx', 'size_bytes', 10) $$;

-- every row: its numbers, its status, who and what resolved it, and whether it still names v1
create function probe.rows(p_name text) returns text language sql as $$
  select string_agg(format('%s %s/%s %s by=%s via=%s at=%s in=%s v1=%s', e.change_id, coalesce(e.del_w_id, '-'),
      coalesce(e.ins_w_id, '-'), e.status, coalesce(e.resolved_by::text, '-'), coalesce(e.resolved_via, '-'),
      case when e.resolved_at is null then 'no' else 'yes' end,
      case when e.resolved_version_id is null then '-' when e.resolved_version_id = d.current_version_id then 'current' else 'other' end,
      e.version_id = x.v1), '; ' order by e.change_id)
  from public.document_edits e join public.documents d on d.id = e.document_id join probe.doc x on x.id = d.id
  where x.name = p_name $$;

-- versions, and which is current
create function probe.versions(p_name text) returns text language sql as $$
  select format('%s/%s', (select count(*) from public.document_versions v where v.document_id = d.id and v.deleted_at is null),
    case when d.current_version_id = x.v1 then 'v1' else 'other' end)
  from public.documents d join probe.doc x on x.id = d.id where x.name = p_name $$;

create function probe.replace_refusal(p_name text, p_version uuid, p_changes jsonb) returns text language plpgsql as $$
declare v_job uuid := probe.job(); v_state text; v_message text;
begin
  perform public.replace_document_version_over_pending_changes(v_job, 'alfa', probe.id(p_name), p_version,
    jsonb_build_object('storage_path', 'test/' || p_name || '/replaced'), '{}'::jsonb, p_changes);
  return 'committed';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
  return v_state || ' ' || v_message;
end $$;

create function probe.delete_refusal(p_name text, p_next uuid, p_changes jsonb) returns text language plpgsql as $$
declare v_state text; v_message text;
begin
  perform public.delete_document_version_over_pending_changes(probe.id(p_name),
    (select current_version_id from public.documents where id = probe.id(p_name)), probe.actor(),
    p_changes || jsonb_build_object('next_version_id', p_next, 'next_storage_path', 'test/' || p_name || '/v1'));
  return 'committed';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
  return v_state || ' ' || v_message;
end $$;

create function probe.refusal(p_name text, p_changes jsonb) returns text language plpgsql as $$
declare v_state text; v_message text;
begin
  perform public.create_document_version_over_pending_changes(probe.id(p_name), probe.version(p_name, gen_random_uuid()), p_changes);
  return 'committed';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
  return v_state || ' ' || v_message;
end $$;
`;

const UNTOUCHED =
  "dos 3/- pending by=- via=- at=no in=- v1=t; tres -/4 pending by=- via=- at=no in=- v1=t; uno 1/2 pending by=- via=- at=no in=- v1=t";
const WRITTEN =
  "dos 3/- gone by=- via=- at=yes in=current v1=t; tres -/4 gone by=- via=- at=yes in=current v1=t; uno 11/12 pending by=- via=- at=no in=- v1=t";
const make = (name: string) => sql(`select probe.new_doc('${name}')`);
const rows = (name: string) => sql(`select probe.rows('${name}')`);
const versions = (name: string) => sql(`select probe.versions('${name}')`);

describe.skipIf(!container)("pending changes written with a file from outside, in PostgreSQL", () => {
  let created = false;
  beforeAll(() => {
    execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
    created = true;
    sql("create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now()); create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create function auth.role() returns text language sql stable as $$ select 'anon' $$; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;");
    // The whole schema: slow on a loaded machine.
    sql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"), 240_000);
    // The migration over the schema that already has it, twice: it must stay re-runnable.
    const migration = shippedMigration("20261227_01_litt_pending_changes_after_outside_file.sql");
    sql(migration);
    sql(migration);
    sql(FIXTURES);
    sql("insert into auth.users(id, email) values (gen_random_uuid(), 'owner@firm.example')");
  }, 300_000);
  afterAll(() => {
    if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
  });

  // Protects: the file becomes current and every pending row is brought to it in one call; a worker's retry
  // of that call writes nothing over what happened since.
  it("writes a new version with the found numbers and the others gone, once", () => {
    make("Alfa");
    const job = sql("select probe.job()");
    const id = sql("select gen_random_uuid()");
    const changes = sql("select probe.read('Alfa')");
    const call = `select public.create_document_version_over_pending_changes(
      probe.id('Alfa'), probe.version('Alfa', '${id}'), '${changes}'::jsonb, '${job}', 'alfa')`;

    expect(JSON.parse(sql(call))).toMatchObject({ version: { id }, changes_found: 1, changes_gone: 2 });
    expect(versions("Alfa")).toBe("2/other");
    expect(rows("Alfa")).toBe(WRITTEN);

    sql("update public.document_edits set del_w_id = '99' where id = probe.edit('Alfa', 'uno')");
    const again = JSON.parse(sql(call));
    expect(Object.keys(again)).toEqual(["version"]);
    expect(again.version.id).toBe(id);
    expect(rows("Alfa")).toBe(WRITTEN.replace("uno 11/12", "uno 99/12"));
    expect(
      sql(`select has_function_privilege('service_role', f, 'execute') || ' ' || has_function_privilege('anon', f, 'execute')
        from unnest(array[
          'public.create_document_version_over_pending_changes(uuid,jsonb,jsonb,uuid,text)',
          'public.replace_document_version_over_pending_changes(uuid,text,uuid,uuid,jsonb,jsonb,jsonb)',
          'public.delete_document_version_over_pending_changes(uuid,uuid,uuid,jsonb)',
          'public.write_pending_changes_outcome(uuid,uuid,jsonb)']) as f`).split("\n"),
    ).toEqual(["true false", "true false", "true false", "false false"]);
  });

  // Protects: a search made against something that is no longer so is never written.
  it("writes nothing when the current version, its file or the pending changes are others", () => {
    make("Beta");
    const read = "probe.read('Beta')";
    const moved = "P0001 pending_changes_moved";
    expect(sql(`select probe.refusal('Beta', jsonb_set(${read}, '{current_version_id}', to_jsonb(gen_random_uuid())))`)).toBe(moved);
    expect(sql(`select probe.refusal('Beta', jsonb_set(${read}, '{current_storage_path}', '"test/Beta/replaced"'))`)).toBe(moved);
    // A change recorded after the search read them.
    const before = sql(`select ${read}`);
    sql("insert into public.document_edits(document_id, version_id, change_id) select id, v1, 'z' from probe.doc where name = 'Beta'");
    expect(sql(`select probe.refusal('Beta', '${before}'::jsonb)`)).toBe(moved);
    sql("delete from public.document_edits where id = probe.edit('Beta', 'z')");
    // A key the function does not write is refused, not dropped.
    expect(sql(`select probe.refusal('Beta', ${read} || '{"extra": 1}')`)).toBe("22023 invalid_pending_changes");

    expect(versions("Beta")).toBe("1/v1");
    expect(rows("Beta")).toBe(UNTOUCHED);
  });

  // Protects: the other two ways a file becomes current keep the same rule.
  it("brings the rows up to date when the current file is replaced and when the current version is deleted", () => {
    make("Gama");
    const job = sql("select probe.job()");
    const replaced = JSON.parse(sql(`select public.replace_document_version_over_pending_changes(
      '${job}', 'alfa', probe.id('Gama'), (select v1 from probe.doc where name = 'Gama'),
      '{"storage_path": "test/Gama/replaced"}', '{}', probe.read('Gama'))`));
    expect(replaced).toMatchObject({ changes_found: 1, changes_gone: 2 });
    expect(versions("Gama")).toBe("1/v1");
    expect(rows("Gama")).toBe(WRITTEN);

    make("Delta");
    sql(`select public.create_document_version(probe.id('Delta'), probe.version('Delta', gen_random_uuid()), true)`);
    const deleted = JSON.parse(sql(`select public.delete_document_version_over_pending_changes(
      probe.id('Delta'), (select current_version_id from public.documents where id = probe.id('Delta')), probe.actor(),
      probe.read('Delta') || jsonb_build_object(
        'next_version_id', (select v1 from probe.doc where name = 'Delta'), 'next_storage_path', 'test/Delta/v1'))`));
    expect(deleted).toMatchObject({ changes_found: 1, changes_gone: 2 });
    expect(versions("Delta")).toBe("1/v1");
    expect(rows("Delta")).toBe(WRITTEN);
  });

  // Protects: a replacement and a deletion read against another file are refused too, and write nothing.
  it("refuses a replacement or a deletion the search was not made against", () => {
    const moved = "P0001 pending_changes_moved";
    make("Epsilon");
    expect(sql(`select probe.replace_refusal('Epsilon', (select v1 from probe.doc where name = 'Epsilon'),
      jsonb_set(probe.read('Epsilon'), '{current_storage_path}', '"test/Epsilon/other"'))`)).toBe(moved);
    expect(versions("Epsilon")).toBe("1/v1");
    expect(rows("Epsilon")).toBe(UNTOUCHED);

    make("Zeta");
    sql(`select public.create_document_version(probe.id('Zeta'), probe.version('Zeta', gen_random_uuid()), true)`);
    expect(sql(`select probe.delete_refusal('Zeta', '${sql("select gen_random_uuid()")}', probe.read('Zeta'))`)).toBe(moved);
    expect(versions("Zeta")).toBe("2/other");
    expect(rows("Zeta")).toBe(UNTOUCHED);
  });
});
