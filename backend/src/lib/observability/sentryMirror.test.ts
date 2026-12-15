import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The privacy boundary exists twice because the backend cannot import the
// packages tree at build time: here, and in packages/client/src for the web
// app and the Word add-in. One allowlist, two copies: they must stay equal.
const MIRRORED = ["diagnostics.ts", "sentryPrivacy.ts", "sentryVolume.ts"];

describe("the privacy boundary is the same in the backend and in @mike/client", () => {
  it.each(MIRRORED)("%s is byte for byte the same", (file) => {
    const backend = readFileSync(path.join(__dirname, file), "utf8");
    const client = readFileSync(
      path.join(__dirname, "..", "..", "..", "..", "packages", "client", "src", file),
      "utf8",
    );
    expect(client).toBe(backend);
  });
});
