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
const scopedMemory = "20260905_01_scoped_memory_files.sql";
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
    for (const name of [ignoredEarly, scopedMemory, ignoredLate, ...closed]) {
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
case " $* " in
  *" -tAc "*)
    case "$TABLE_ANSWER" in
      present) echo memory_files ;;
      # About 1.3 MB, more than any pipe holds, so a reader that stops at the
      # first match leaves this writer still writing whatever the pipe size.
      long) exec awk 'BEGIN { print "memory_files"; for (i = 0; i < 100000; i++) print "padding line" }' ;;
    esac
    exit 0 ;;
esac
[ -n "$file" ] || exit 0
echo "$file" >> "${path.join(dir, "replayed")}"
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

  const run = (failing: string[], tableAnswer = "") =>
    spawnSync("bash", [realScript], {
      encoding: "utf8",
      env: {
        PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
        DB: "stub",
        MIGRATIONS_DIR: path.join(dir, "migrations"),
        MIGRATE_SH: path.join(dir, "migrate.sh"),
        FAILING_FILES: failing.join(" "),
        TABLE_ANSWER: tableAnswer,
      },
    });
  const baselineCalled = () => existsSync(path.join(dir, "baseline-called"));

  const replayed = () =>
    readFileSync(path.join(dir, "replayed"), "utf8").trim().split("\n");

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

  // The scoped-memory migration is skipped only for a database that already
  // has the memory_files table.
  it("replays the scoped-memory migration when the table is absent", () => {
    const result = run([], "");
    expect(result.status).toBe(0);
    expect(replayed()).toContain(scopedMemory);
  });

  it.each([
    ["the table name alone", "present"],
    ["the table name followed by a long output", "long"],
  ])("skips the scoped-memory migration when %s is printed", (_label, mode) => {
    const result = run([], mode);
    expect(result.status).toBe(0);
    expect(replayed()).not.toContain(scopedMemory);
    expect(replayed()).toContain(ignoredLate);
    expect(baselineCalled()).toBe(true);
  });
});
