import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The retainer's cap and report count REQUESTS (C4-4). The client assistant's answers are not requests (owner decision O24):
// they have their own cap (C6-6). Nothing the report or the cap reads may touch the assistant's records, so an answer can never
// be counted as a request by accident.
const dir = join(__dirname, "../modules/retainer-report");

describe("the retainer report and cap never read the client assistant's records", () => {
  const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));

  it("finds the module's sources", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(files)("%s", (name) => {
    const text = readFileSync(join(dir, name), "utf8");
    expect(text).not.toMatch(/client_assistant_(events|cap_events|reservations)/);
  });
});
