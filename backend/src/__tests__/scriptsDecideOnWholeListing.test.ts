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
// This is a text scan. It recognises `pipefail` set with `set` (in any
// spelling of its options, also several on one line), `shopt -so` and a
// shebang option, and the readers `grep`, `egrep` and `fgrep` with `-q`/`-m`,
// and `head` feeding a deciding reader. A file in `scripts/lib` is scanned
// whether or not it sets `pipefail` itself, because the scripts that source
// it do. It cannot see pipelines assembled in variables or `eval`ed strings
// built at run time, readers stopping early through other commands (`read` of
// a first line, `while read ... break`, `sed q`, `awk '{exit}'`), the shape
// inside a quoted string or after code in a trailing comment (reported as
// found), `pipefail` enabled in a file that is not scanned, non-`.sh` shell
// (the inline commands of compose files) or workflow `run:` blocks (none uses
// these shapes today). It does not recognise `pipefail` enabled by a `set`
// that follows `then`, `{` or `do` on the same line, by `builtin set`, or by
// option letters written without a space before the name (`-euopipefail`).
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
  ...shellFiles("scripts/lib", false),
  ...shellFiles("word-addin/scripts", false),
];
// Sourced by scripts that enable `pipefail`.
const sourcedFiles = (file: string): boolean => file.startsWith("scripts/lib/");

// `set` with any mix of option clusters and `-o name` pairs that ends in
// `-o pipefail` (`-eo pipefail`, `-e -o pipefail`, `-o errexit -o pipefail`),
// `shopt -so pipefail`, or a shebang option. Looked for on logical lines, so
// a comment never counts.
const setPipefail =
  /(?:^|[;&])\s*set\s+(?:(?:-[A-Za-z]*o\s+\w+|-[A-Za-z]+)\s+)*-[A-Za-z]*o\s+pipefail\b/;
const shoptPipefail =
  /(?:^|[;&])\s*shopt\s+(?:-(?:so|os)|-s\s+-o|-o\s+-s)\s+pipefail\b/;
const shebangPipefail = /^#![^\n]*\s-[A-Za-z]*o\s+pipefail\b/;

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

const enablesPipefail = (text: string): boolean =>
  shebangPipefail.test(text) ||
  logicalLines(text).some((l) => setPipefail.test(l) || shoptPipefail.test(l));

// grep stages whose options include -q / -m (in any cluster) or the long forms.
const earlyGrep =
  /(?<!\|)\|(?!\|)\s*(?:\w+=\S+\s+)*(?:command\s+)?[ef]?grep\s+(?:[^|;&]*\s)?(?:-[A-Za-z]*[qm][A-Za-z0-9]*|--quiet|--silent|--max-count\b)(?=[\s=]|$)/;
// head feeding another deciding reader.
const earlyHead = /\|\s*head\b[^|]*\|\s*(?:[ef]?grep|read)\b/;

const earlyReaders = (text: string, sourced = false): string[] =>
  sourced || enablesPipefail(text)
    ? logicalLines(text).filter((l) => earlyGrep.test(l) || earlyHead.test(l))
    : [];

describe("shell scripts decide on a whole listing", () => {
  it("scans the script directories", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files).toContain("docker/db-init/adopt-ledger.sh");
    expect(files).toContain("scripts/stack.sh");
    expect(files).toContain("scripts/lib/local-secrets.sh");
    expect(files).toContain("word-addin/scripts/dev.sh");
  });

  it("has no pipe into a reader that stops early in a pipefail script", () => {
    const found = files.flatMap((file) =>
      earlyReaders(
        readFileSync(path.join(repoRoot, file), "utf8"),
        sourcedFiles(file),
      ).map(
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
    "cmd | head -n 3 | egrep x",
    "cmd | head -n 3 | fgrep x",
    "cmd | egrep -q 'x|y'",
    "cmd | fgrep -q x",
    "cmd | egrep -m1 x",
    "cmd | fgrep -m 1 x",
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
    expect(earlyReaders("# set -o pipefail\ncmd | grep -q x\n")).toEqual([]);
    expect(earlyReaders("set -e -o nounset\ncmd | grep -q x\n")).toEqual([]);
  });

  it.each([
    "set -e -o pipefail",
    "set -u -o pipefail",
    "set -euo pipefail",
    "set -o errexit -o pipefail",
    "set -o pipefail -o nounset",
    "set -e; set -o pipefail",
    "if true; then\n  set -o pipefail\nfi",
    "shopt -so pipefail",
    "shopt -s -o pipefail",
  ])("recognises pipefail enabled by %j", (setting) => {
    expect(enablesPipefail(`#!/usr/bin/env bash\n${setting}\n`)).toBe(true);
    expect(earlyReaders(`${setting}\ncmd | grep -q x\n`)).toHaveLength(1);
  });

  it.each(["#!/bin/bash -o pipefail", "#!/usr/bin/env -S bash -eo pipefail"])(
    "recognises pipefail enabled by the shebang %j",
    (shebang) => {
      expect(earlyReaders(`${shebang}\ncmd | grep -q x\n`)).toHaveLength(1);
    },
  );

  it("scans a sourced file whether or not it sets pipefail", () => {
    expect(earlyReaders("cmd | grep -q x\n", true)).toHaveLength(1);
    expect(earlyReaders("cmd | grep x >/dev/null\n", true)).toEqual([]);
    expect(sourcedFiles("scripts/lib/local-secrets.sh")).toBe(true);
    expect(sourcedFiles("scripts/stack.sh")).toBe(false);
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
