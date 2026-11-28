import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

// docker/db-init/adopt-ledger.sh:40 decides whether a failed migration must
// stop the adoption by checking the migration's name against $fail_closed.
// The old form piped a `printf` of that list into `grep -Fqx "$name"`: -q
// makes grep quit (and close its end of the pipe) as soon as it finds the
// match, and if that happens while printf is still writing the rest of the
// list, printf dies of SIGPIPE. Under `set -uo pipefail` the pipeline then
// reports that SIGPIPE exit (141), not grep's successful match, so the `if`
// is false and a fail-closed failure is swallowed as if the name were not
// in the list.
//
// In production $fail_closed is small (17 names) and fits in one pipe
// write, so this only misfires about 3 times in 6000 runs: printf has to
// still be mid-write when grep closes the pipe, and a single small write()
// is nearly always done before grep even starts reading. A stub `printf`
// that always pauses between the first line (the match) and the rest turns
// that rare scheduling accident into something that happens every run,
// without changing the shape of either form under test.
const repoRoot = path.resolve(__dirname, "../../..");
const script = readFileSync(
  path.join(repoRoot, "docker/db-init/adopt-ledger.sh"),
  "utf8",
);

const failClosed = [
  "20260921_02_google_drive_integration.sql",
  "20260928_01_x.sql",
  "20261009_02_user_api_key_enabled.sql",
].join("\n");
const name = failClosed.split("\n")[0]; // the name that races: it matches on the first line printf writes

// Runs one form of the check RUNS times and counts how often it fails to
// report a real match (exit != 0 means "not detected": in the production
// `if`, that is the swallow).
const runs = 25;
const countMisses = (body: string): number => {
  const script = `
set -uo pipefail
fail_closed=$'${failClosed.replace(/'/g, "'\\''")}'
name='${name}'

# Stand-in for /usr/bin/printf used only by the form under test: writes the
# first line (the match), pauses, then writes the rest -- forcing the writer
# to still be "sending" when a quit-on-first-match reader has already closed
# its end, the same ordering that makes the real pipeline die of SIGPIPE.
printf() {
  if [ "$1" = '%s\\n' ] && [ "$2" = "$fail_closed" ]; then
    command printf '%s\\n' "\${fail_closed%%$'\\n'*}"
    sleep 0.05
    command printf '%s\\n' "\${fail_closed#*$'\\n'}"
  else
    command printf "$@"
  fi
}

misses=0
for i in $(seq 1 ${runs}); do
  (
${body}
  )
  if [ $? -ne 0 ]; then misses=$((misses+1)); fi
done
echo "$misses"
`;
  const out = execFileSync("bash", ["-c", script], { encoding: "utf8" });
  return Number(out.trim());
};

describe("adopt-ledger.sh fail-closed check under a stalled writer", () => {
  it("the old printf|grep -q form swallows a real match every run", () => {
    const misses = countMisses(
      '    printf \'%s\\n\' "$fail_closed" | grep -Fqx "$name"',
    );
    expect(misses).toBe(runs);
  });

  it("the fixed case form detects the same match every run", () => {
    const misses = countMisses(`
    case $'\\n'"$fail_closed"$'\\n' in
      *$'\\n'"$name"$'\\n'*) exit 0 ;;
      *) exit 1 ;;
    esac`);
    expect(misses).toBe(0);
  });

  it("no longer pipes into grep at docker/db-init/adopt-ledger.sh:40", () => {
    expect(script).not.toMatch(/printf[^\n]*\|\s*grep/);
    expect(script).toContain('case $\'\\n\'"$fail_closed"$\'\\n\' in');
  });
});
