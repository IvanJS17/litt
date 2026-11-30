import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// Under `set -o pipefail`, a pipeline whose reader stops at the first match
// (`grep -q`, `grep -m`) can end with its writer killed by SIGPIPE, and the
// pipeline then reports failure although the reader found what it wanted. An
// `if` or `||` built on it takes the wrong branch. Scripts must read the
// whole input before they answer (`grep ... >/dev/null`, a `case`, a variable
// captured first).
//
// This is a text scan. It cannot see pipelines assembled in variables or
// `eval`ed strings built at run time, readers stopping early through other
// commands (`sed q`, `awk '{exit}'`), `set -o pipefail` enabled in another
// file, or workflow `run:` blocks (none uses these shapes today).
const repoRoot = path.resolve(__dirname, "../../..");

const shellFiles = (relativeDir: string, recursive: boolean): string[] => {
  const dir = path.join(repoRoot, relativeDir);
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(relativeDir, entry);
    if (statSync(path.join(repoRoot, full)).isDirectory()) {
      return recursive ? shellFiles(full, true) : [];
    }
    return entry.endsWith(".sh") ? [full] : [];
  });
};

const files = [
  ...shellFiles("backend/scripts", false),
  ...shellFiles("docker", true),
  ...shellFiles("deploy/prod", false),
  ...shellFiles("scripts", false),
];

const enablesPipefail = (text: string): boolean =>
  /^\s*set\s+-[A-Za-z]*o\s+pipefail\b|^\s*set\s+-o\s+pipefail\b/m.test(text);

// Logical lines: comments dropped, lines ending in `|` or `\` joined.
const logicalLines = (text: string): string[] => {
  const out: string[] = [];
  let carry = "";
  for (const raw of text.split("\n")) {
    if (/^\s*#/.test(raw)) continue;
    const line = carry + raw.trim();
    if (/(\||\\)$/.test(line) && !/\|\|$/.test(line)) {
      carry = line.replace(/\\$/, "") + " ";
    } else {
      out.push(line);
      carry = "";
    }
  }
  if (carry) out.push(carry);
  return out;
};

// grep stages whose options include -q / -m (in any cluster) or the long forms.
const earlyGrep =
  /(?<!\|)\|(?!\|)\s*(?:\w+=\S+\s+)*(?:command\s+)?grep\s+(?:[^|;&]*\s)?(?:-[A-Za-z]*[qm][A-Za-z0-9]*|--quiet|--silent|--max-count\b)(?=[\s=]|$)/;
// head feeding another deciding reader.
const earlyHead = /\|\s*head\b[^|]*\|\s*(?:grep|read)\b/;

const earlyReaders = (text: string): string[] =>
  enablesPipefail(text)
    ? logicalLines(text).filter((l) => earlyGrep.test(l) || earlyHead.test(l))
    : [];

describe("shell scripts decide on a whole listing", () => {
  it("scans the script directories", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files).toContain("docker/db-init/adopt-ledger.sh");
    expect(files).toContain("scripts/stack.sh");
  });

  it("has no pipe into a reader that stops early in a pipefail script", () => {
    const found = files.flatMap((file) =>
      earlyReaders(readFileSync(path.join(repoRoot, file), "utf8")).map(
        (line) => `${file}: ${line}`,
      ),
    );
    expect(found).toEqual([]);
  });

  const header = "set -uo pipefail\n";
  it.each([
    "printf '%s\\n' \"$list\" | grep -Fqx \"$name\"",
    "psql \"$DB\" -tAc \"select 1\" | grep -q memory_files",
    "head -5 \"$1\" | grep -q 'x'",
    "cmd | grep -m1 x",
    "cmd | grep -m 1 x",
    "cmd | grep --max-count=1 x",
    "cmd | grep --quiet x",
    "cmd | LC_ALL=C grep -qE 'x'",
    "cmd |\n  grep -q x",
    "cmd | head -n 3 | grep x",
  ])("refuses %j", (sample) => {
    expect(earlyReaders(header + sample + "\n")).toHaveLength(1);
  });

  it.each([
    "cmd | grep x >/dev/null",
    "cmd | grep -Fx -- \"$1\" >/dev/null",
    "grep -q x file",
    "cmd | grep -E 'a|b' >/dev/null",
    "cmd | grep -e q x >/dev/null",
    "cmd | head -1 | cut -d= -f2-",
    "# cmd | grep -q x",
    "cmd | grep -Fv -- x",
    "cmd || grep -q x file",
  ])("accepts %j", (sample) => {
    expect(earlyReaders(header + sample + "\n")).toEqual([]);
  });

  it("ignores a script that does not enable pipefail", () => {
    expect(earlyReaders("cmd | grep -q x\n")).toEqual([]);
  });

  // Each line that was changed to read its whole input is put back here.
  it.each([
    [
      "docker/db-init/adopt-ledger.sh",
      "| grep memory_files >/dev/null; then",
      "| grep -q memory_files; then",
    ],
    [
      "scripts/stack.sh",
      "grep 'MikeOSS' >/dev/null;",
      "grep -q 'MikeOSS';",
    ],
    [
      "deploy/prod/litt-deploy.test.sh",
      'grep "exec -T litt-word .*https://word.example.test/taskpane.html" >/dev/null',
      'grep -q "exec -T litt-word .*https://word.example.test/taskpane.html"',
    ],
    [
      "backend/scripts/migrate.sh",
      'grep -Fx -- "$1" >/dev/null',
      'grep -Fqx -- "$1"',
    ],
  ])("refuses %s with its old line put back", (file, fixed, old) => {
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    expect(text).toContain(fixed);
    expect(earlyReaders(text.replace(fixed, old))).toHaveLength(1);
  });
});
