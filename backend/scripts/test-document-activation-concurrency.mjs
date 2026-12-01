// Disposable local PostgreSQL only. Requires psql and an applied schema.
// Activating a document version names the version the caller started from.
// Two overlapping activations on one base: exactly one becomes current and
// the other is refused with document_version_conflict, losing nothing; a
// sequential pair, each on the version the previous one made current, both
// succeed. Two overlapping in-place rewrites of the current version: only the
// first one applies. The data this script creates is removed at the end.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";

const url = new URL(process.env.SUPABASE_TEST_DB_URL ?? "postgres://invalid");
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
  throw new Error("SUPABASE_TEST_DB_URL must name a disposable loopback database");
}
const env = {
  ...process.env,
  PGCONNECT_TIMEOUT: "10",
  PGOPTIONS: "-c statement_timeout=30000 -c lock_timeout=10000",
  PGHOST: url.hostname.replace(/[\[\]]/g, ""),
  PGPORT: url.port || "5432",
  PGDATABASE: url.pathname.slice(1),
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
};
// Resolves { out, err, ok }; a refusal is data here, not an exception.
function run(sql, onOutput = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1"], { env });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      onOutput(out);
    });
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ out: out.trim(), err, ok: code === 0 }));
    child.stdin.end(sql);
  });
}
async function query(sql) {
  const result = await run(sql);
  if (!result.ok) throw new Error(result.err);
  return result.out;
}
const doc = randomUUID();
const [v1, v2a, v2b, v3, v4] = [1, 2, 3, 4, 5].map(() => randomUUID());
const otherDoc = randomUUID();
const otherVersion = randomUUID();
const create = (id, n) =>
  `select public.create_document_version('${doc}', '${JSON.stringify({ id, source: "user_upload", storage_path: `test/${id}`, version_number: n })}'::jsonb, false);`;
const activate = (id, base) =>
  `select public.activate_document_version('${doc}', '${id}', ${base ? `'${base}'` : "null"}::uuid);`;
const current = () => query(`select current_version_id from public.documents where id = '${doc}';`);
try {
  await query(`insert into public.documents(id) values('${doc}'), ('${otherDoc}');`);
  await query(`select public.create_document_version('${otherDoc}', '${JSON.stringify({ id: otherVersion, source: "user_upload", storage_path: `test/${otherVersion}`, version_number: 1 })}'::jsonb, false);`);
  for (const [id, n] of [[v1, 1], [v2a, 2], [v2b, 3], [v3, 4], [v4, 5]]) await query(create(id, n));
  assert.equal(await current(), "", "created without activating");

  // The first version: no version yet, named explicitly.
  assert.equal(await query(activate(v1, null)), "t");
  assert.equal(await current(), v1);

  // Overlap: the first holds the document lock, the second waits for it.
  let locked;
  const lockReady = new Promise((resolve) => (locked = resolve));
  const first = run(
    `begin;\n${activate(v2a, v1)}\n\\echo ACTIVATION_LOCKED\nselect pg_sleep(0.5);\ncommit;`,
    (output) => output.includes("ACTIVATION_LOCKED") && locked(),
  );
  await Promise.race([lockReady, first.then(() => { throw new Error("lock marker missing"); })]);
  const second = await run(activate(v2b, v1));
  const won = await first;
  assert.ok(won.ok, won.err);
  assert.ok(!second.ok, "the later overlapping activation is refused");
  assert.match(second.err, /document_version_conflict/);
  assert.equal(await current(), v2a, "exactly the first activation won");
  assert.equal(
    await query(`select count(*) from public.document_versions where id = '${v2b}' and deleted_at is null;`),
    "1",
    "the refused version is kept, not lost",
  );

  // A stale base, and a missing base when a version exists, are refused too.
  assert.match((await run(activate(v3, v1))).err, /document_version_conflict/);
  assert.match((await run(activate(v3, null))).err, /document_version_conflict/);
  assert.equal(await current(), v2a);

  // Sequential: each activation names what the previous one made current.
  assert.equal(await query(activate(v3, v2a)), "t");
  assert.equal(await query(activate(v4, v3)), "t");
  assert.equal(await current(), v4);

  // Rewriting the current version in place (the same-turn edit path) is a
  // compare-and-set on the stored object: of two overlapping rewrites that
  // both read the same object, the first replaces it and the second matches
  // no row, so it neither replaces the first one's object nor is told it won.
  const rewrite = (to, from) =>
    `update public.document_versions set storage_path = '${to}' where id = '${v4}' and document_id = '${doc}' and deleted_at is null and storage_path = '${from}' returning storage_path;`;
  const before = await query(`select storage_path from public.document_versions where id = '${v4}';`);
  let rewriting;
  const rewriteReady = new Promise((resolve) => (rewriting = resolve));
  const rewriteFirst = run(
    `begin;\n${rewrite("test/first", before)}\n\\echo REWRITE_LOCKED\nselect pg_sleep(0.5);\ncommit;`,
    (output) => output.includes("REWRITE_LOCKED") && rewriting(),
  );
  await Promise.race([rewriteReady, rewriteFirst.then(() => { throw new Error("rewrite marker missing"); })]);
  const rewriteSecond = await run(rewrite("test/second", before));
  const rewriteWon = await rewriteFirst;
  assert.ok(rewriteWon.ok, rewriteWon.err);
  assert.match(rewriteWon.out, /test\/first/, "the first rewrite replaced the object");
  assert.ok(rewriteSecond.ok, rewriteSecond.err);
  assert.equal(rewriteSecond.out, "", "the second rewrite matched no row");
  assert.equal(
    await query(`select storage_path from public.document_versions where id = '${v4}';`),
    "test/first",
    "the first rewrite's object is still the stored one",
  );

  // Another document's version is not activated.
  assert.equal(await query(`select public.activate_document_version('${doc}', '${otherVersion}', '${v4}'::uuid);`), "f");
  assert.equal(await current(), v4);
  console.log("Overlapping document activations: exactly one wins; sequential ones succeed.");
} finally {
  await query(`delete from public.documents where id in ('${doc}', '${otherDoc}');
delete from public.db_jobs where kind = 'document.cleanup' and payload->>'versionId' in ('${[v1, v2a, v2b, v3, v4, otherVersion].join("','")}');`);
}
