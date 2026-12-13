import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// scripts/check-postgres-report.cjs decides the CI `postgres` job from vitest's JSON report. It is run here as CI runs it
// (`node script report.json` from a directory with a src/ tree), against small fixtures.
const script = path.resolve(__dirname, "../../scripts/check-postgres-report.cjs");
const roots: string[] = [];
type Test = { status: string };
const file = (root: string, relative: string, status: string, tests: Test[]) => ({
    name: path.join(root, relative), status, assertionResults: tests,
});
const ok = (n = 1): Test[] => Array.from({ length: n }, () => ({ status: "passed" }));

function run(relatives: string[], results: (root: string) => unknown[]) {
    const root = mkdtempSync(path.join(tmpdir(), "pgreport-"));
    roots.push(root);
    for (const r of relatives) {
        mkdirSync(path.dirname(path.join(root, r)), { recursive: true });
        writeFileSync(path.join(root, r), "");
    }
    writeFileSync(path.join(root, "report.json"), JSON.stringify({ numPassedTests: 0, numFailedTests: 0, numPendingTests: 0, testResults: results(root) }));
    const out = spawnSync(process.execPath, [script, "report.json"], { cwd: root, encoding: "utf8" });
    return { code: out.status, stdout: out.stdout, stderr: out.stderr };
}

const A = "src/a/__tests__/x.postgres.test.ts";
const B = "src/b/__tests__/x.postgres.test.ts"; // same basename as A

describe("check-postgres-report", () => {
    afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

    it("passes when every file ran and all its tests passed, and prints each file", () => {
        const r = run([A, B], (root) => [file(root, A, "passed", ok(3)), file(root, B, "passed", ok(1))]);
        expect(r.code).toBe(0);
        expect(r.stdout).toContain(`PASS ${A}  passed 3, failed 0, skipped 0`);
        expect(r.stdout).toContain(`PASS ${B}  passed 1, failed 0, skipped 0`);
        expect(r.stdout).toContain("MUST PASS, no exceptions (2 files)");
    });

    it("fails a file that ran 0 tests", () => {
        const r = run([A], (root) => [file(root, A, "passed", [])]);
        expect(r.code).toBe(1);
        expect(r.stderr).toContain("ran 0 tests");
    });

    it("fails a file whose tests were all skipped, for each way of not running", () => {
        for (const status of ["pending", "skipped", "todo", "disabled"]) {
            const r = run([A], (root) => [file(root, A, "passed", [{ status }, { status }])]);
            expect(r.code, status).toBe(1);
            expect(r.stderr, status).toContain("2 test(s) skipped or todo");
        }
    });

    it("fails a file with one skipped or todo test among passing ones", () => {
        for (const status of ["pending", "skipped", "todo"]) {
            const r = run([A], (root) => [file(root, A, "passed", [...ok(2), { status }])]);
            expect(r.code, status).toBe(1);
        }
    });

    it("fails a file with a failed test and a suite that failed before its tests", () => {
        expect(run([A], (root) => [file(root, A, "failed", [...ok(1), { status: "failed" }])]).stderr).toContain("1 test(s) failed");
        expect(run([A], (root) => [file(root, A, "failed", [])]).stderr).toContain("suite failed before its tests ran");
    });

    it("fails a file that is not in the report", () => {
        const r = run([A, B], (root) => [file(root, A, "passed", ok())]);
        expect(r.code).toBe(1);
        expect(r.stderr).toContain(`${B}: did not run`);
    });

    it("keys files by full relative path: a passing file cannot stand in for a same-named one", () => {
        const r = run([A, B], (root) => [file(root, A, "passed", ok()), file(root, A, "passed", ok())]);
        expect(r.code).toBe(1);
        expect(r.stderr).toContain(`${A} appears twice in the report`);
        expect(r.stderr).toContain(`${B}: did not run`);
    });

    it("fails a report entry for a postgres file that is not under src/", () => {
        const r = run([A], (root) => [file(root, A, "passed", ok()), file(root, "other/ghost.postgres.test.ts", "passed", ok())]);
        expect(r.code).toBe(1);
        expect(r.stderr).toContain("other/ghost.postgres.test.ts is in the report but is not a file under src/");
    });

    it("fails when there is no postgres file at all", () => {
        const r = run(["src/readme.txt"], () => []);
        expect(r.code).toBe(1);
        expect(r.stderr).toContain("no *.postgres.test.ts file found");
    });
});
