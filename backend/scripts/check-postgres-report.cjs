// Reads the vitest JSON report of the CI `postgres` job and decides the job (see .github/workflows/ci.yml).
// Run from backend/:  node scripts/check-postgres-report.cjs postgres-report.json
//
// The rule has no exceptions and no list: EVERY `*.postgres.test.ts` under src/ must have run and passed whole.
//   - it must be in the report, keyed by its full path relative to backend/ (never the basename, so two files with the
//     same name in different folders cannot stand in for one another);
//   - it must have at least one test that PASSED (a file that ran 0 tests, or only skipped ones, did not run);
//   - none of its tests may be failed, pending, skipped, todo or disabled;
//   - the file itself must have status "passed" (a suite that failed before its tests is a failure);
//   - a file the report names twice, or a report entry for a postgres file that is not on disk, is a problem too.
// Every file and its counts are printed, so the log shows what ran, what passed and what did not.
const fs = require("fs");
const path = require("path");

const STATUSES = ["passed", "failed", "pending", "skipped", "todo", "disabled"];
const rel = (cwd, f) => path.relative(cwd, path.resolve(cwd, f)).split(path.sep).join("/");
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

const counts = (r) => {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const a of r.assertionResults || []) out[STATUSES.includes(a.status) ? a.status : "failed"]++;
  return out;
};
const notRun = (c) => c.pending + c.skipped + c.todo + c.disabled;

// Why the file does not count as passed, or null when it does.
function verdict(r) {
  if (!r) return "did not run (not in the report)";
  const c = counts(r);
  const total = STATUSES.reduce((n, s) => n + c[s], 0);
  if (r.status !== "passed" && total === 0) return "suite failed before its tests ran";
  if (c.failed > 0) return `${c.failed} test(s) failed`;
  if (notRun(c) > 0) return `${notRun(c)} test(s) skipped or todo: every test must run and pass`;
  if (c.passed === 0) return "ran 0 tests: a file with no passing test did not run";
  if (r.status !== "passed") return `file status is "${r.status}"`;
  return null;
}

function check(report, files, cwd = process.cwd()) {
  const byFile = new Map();
  const problems = [];
  for (const r of report.testResults || []) {
    const key = rel(cwd, r.name);
    if (byFile.has(key)) problems.push(`${key} appears twice in the report`);
    byFile.set(key, r);
  }
  const expected = files.map((f) => rel(cwd, f));
  const lines = [];
  for (const f of expected) {
    const r = byFile.get(f);
    const c = r ? counts(r) : counts({});
    const why = verdict(r);
    lines.push(`  ${why ? "NOT " : "PASS"} ${f}  passed ${c.passed}, failed ${c.failed}, skipped ${notRun(c)}${why ? `  <- ${why}` : ""}`);
    if (why) problems.push(`${f}: ${why}`);
  }
  for (const key of byFile.keys()) {
    if (/\.postgres\.test\.ts$/.test(key) && !expected.includes(key)) problems.push(`${key} is in the report but is not a file under src/`);
  }
  return { problems, lines, expected };
}

function main() {
  const report = JSON.parse(fs.readFileSync(process.argv[2] || "postgres-report.json", "utf8"));
  const files = walk("src").filter((f) => f.endsWith(".postgres.test.ts"));
  const { problems, lines, expected } = check(report, files);
  if (expected.length === 0) problems.push("no *.postgres.test.ts file found under src/ (run this from backend/)");
  console.log(`\nMUST PASS, no exceptions (${expected.length} files):`);
  for (const l of lines) console.log(l);
  console.log(`\ntotals: ${report.numPassedTests} passed, ${report.numFailedTests} failed, ${(report.numPendingTests || 0) + (report.numTodoTests || 0)} skipped or todo, ${expected.length} files`);
  if (problems.length) {
    console.error("\nPROBLEMS:\n- " + problems.join("\n- "));
    process.exit(1);
  }
  console.log("\nOK: every *.postgres.test.ts ran and passed whole.");
}

if (require.main === module) main();
module.exports = { check, verdict, counts };
