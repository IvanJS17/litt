import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

// docker/db-init/adopt-ledger.sh replays the migrations once, then records
// them as applied. A failed migration from 20260921_02 on must stop the
// adoption before the baseline is recorded; an earlier one is ignored, as
// db-init always did. The decision is made without a pipeline (a reader that
// stops at the first match can make its writer die of SIGPIPE under
// `pipefail` and turn a match into "not found"), so it does not depend on
// the size of the list or on timing.
//
// These tests run the real script with a stub `psql` and a stub baseline
// command in a temporary directory: no database, no containers. The stub
// `psql` fails for the migration names listed in FAILING_FILES.
const repoRoot = path.resolve(__dirname, "../../..");
const realScript = path.join(repoRoot, "docker/db-init/adopt-ledger.sh");

const ignoredEarly = "20260823_01_first.sql";
const ignoredLate = "20260921_01_before_the_range.sql";
const closed = [
  "20260921_02_google_drive_integration.sql",
  "20260928_01_x.sql",
  "20261009_02_user_api_key_enabled.sql",
];

describe("adopt-ledger.sh decision on a failed migration", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "adopt-ledger-"));
    mkdirSync(path.join(dir, "migrations"));
    mkdirSync(path.join(dir, "bin"));
    for (const name of [ignoredEarly, ignoredLate, ...closed]) {
      writeFileSync(path.join(dir, "migrations", name), "select 1;\n");
    }
    writeFileSync(
      path.join(dir, "bin/psql"),
      `#!/usr/bin/env bash
file=""
prev=""
for arg in "$@"; do
  [ "$prev" = "-f" ] && file="$(basename "$arg")"
  prev="$arg"
done
[ -n "$file" ] || exit 0
for failing in $FAILING_FILES; do
  [ "$failing" = "$file" ] && exit 3
done
exit 0
`,
    );
    writeFileSync(
      path.join(dir, "migrate.sh"),
      `echo "$@" > "${path.join(dir, "baseline-called")}"\n`,
    );
    chmodSync(path.join(dir, "bin/psql"), 0o755);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (failing: string[]) =>
    spawnSync("bash", [realScript], {
      encoding: "utf8",
      env: {
        PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
        DB: "stub",
        MIGRATIONS_DIR: path.join(dir, "migrations"),
        MIGRATE_SH: path.join(dir, "migrate.sh"),
        FAILING_FILES: failing.join(" "),
      },
    });
  const baselineCalled = () => existsSync(path.join(dir, "baseline-called"));

  it("records the baseline when every migration succeeds", () => {
    const result = run([]);
    expect(result.status).toBe(0);
    expect(baselineCalled()).toBe(true);
    expect(
      readFileSync(path.join(dir, "baseline-called"), "utf8").trim(),
    ).toBe("baseline 20261009_02_user_api_key_enabled.sql");
  });

  it.each(closed)(
    "stops before the baseline when %s fails",
    (name) => {
      const result = run([name]);
      expect(result.status).not.toBe(0);
      expect(baselineCalled()).toBe(false);
    },
  );

  it.each([ignoredEarly, ignoredLate])(
    "ignores a failure of %s, which is outside the fail-closed range",
    (name) => {
      const result = run([name]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Ignoring the failure");
      expect(baselineCalled()).toBe(true);
    },
  );
});
