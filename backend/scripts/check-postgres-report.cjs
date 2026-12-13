// Reads the vitest JSON report of the CI `postgres` job and decides the job (see .github/workflows/ci.yml).
//   - every *.postgres.test.ts under src/ must be in the report;
//   - a file NOT in POSTGRES_KNOWN_FAILING must pass whole: no failed test, none skipped;
//   - a file IN the list must still fail: if it passes, the job fails and tells the reader to remove it from the list.
// Both lists are printed with the counts of each file, so the log shows what ran, what failed and why it is allowed to.
const fs = require("fs");
const path = require("path");

const report = JSON.parse(fs.readFileSync(process.argv[2] || "postgres-report.json", "utf8"));
const known = (process.env.POSTGRES_KNOWN_FAILING || "").split(/\s+/).filter(Boolean);
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const files = walk("src").filter((f) => f.endsWith(".postgres.test.ts")).map((f) => path.resolve(f));
const byFile = new Map(report.testResults.map((r) => [r.name, r]));
const count = (r, status) => r.assertionResults.filter((a) => a.status === status).length;
const passesWhole = (r) => r.status === "passed" && r.assertionResults.length > 0 && r.assertionResults.every((a) => a.status === "passed");

const problems = [];
const line = (f, r) =>
  `${path.relative(process.cwd(), f)}  passed ${r ? count(r, "passed") : 0}, failed ${r ? count(r, "failed") : 0}, skipped ${r ? count(r, "pending") : 0}${r && r.status !== "passed" && r.assertionResults.length === 0 ? " (suite failed before its tests)" : ""}`;
const mustPass = [];
const allowed = [];
for (const f of files) {
  const r = byFile.get(f);
  const isKnown = known.includes(path.basename(f));
  (isKnown ? allowed : mustPass).push([f, r]);
  if (!r) problems.push(`${path.relative(process.cwd(), f)} did not run`);
  else if (isKnown && passesWhole(r)) problems.push(`${path.basename(f)} is in POSTGRES_KNOWN_FAILING but now PASSES: remove it from the list in .github/workflows/ci.yml`);
  else if (!isKnown && !passesWhole(r)) problems.push(`${path.relative(process.cwd(), f)} failed or was skipped and is not in POSTGRES_KNOWN_FAILING`);
}
for (const name of known) if (!files.some((f) => path.basename(f) === name)) problems.push(`${name} is in POSTGRES_KNOWN_FAILING but no such file exists: remove it from the list`);

console.log(`\nMUST PASS (${mustPass.length} files):`);
for (const [f, r] of mustPass) console.log(`  ${passesWhole(r || { status: "", assertionResults: [] }) ? "PASS" : "NOT "} ${line(f, r)}`);
console.log(`\nKNOWN FAILING, allowed to fail (${allowed.length} files):`);
for (const [f, r] of allowed) console.log(`  ${r && passesWhole(r) ? "PASS" : "fail"} ${line(f, r)}`);
console.log(`\ntotals: ${report.numPassedTests} passed, ${report.numFailedTests} failed, ${report.numPendingTests} skipped, ${files.length} files`);
if (problems.length) {
  console.error("\nPROBLEMS:\n- " + problems.join("\n- "));
  process.exit(1);
}
console.log("\nOK: every file outside the list passed whole, every file in the list still fails.");
