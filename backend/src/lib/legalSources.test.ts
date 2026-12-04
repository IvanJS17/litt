import { afterEach, describe, expect, it } from "vitest";
import {
  CONTEXTLEX_ENTRY,
  configuredLegalSources,
  isCanonicalSourceUrl,
  legalSourceCallArguments,
  legalSourceCallProblem,
  legalSourceForServerUrl,
  takeLegalSourceCall,
} from "./legalSources";

const URL_OK = "https://contextlex.test/mcp";
const env = { LITT_LEGAL_SOURCES: `contextlex-mx=${URL_OK}` };

afterEach(() => {
  delete process.env.LITT_LEGAL_SOURCES;
});

describe("legal source registry", () => {
  it("offers no source until the deployment names one, and never hardcodes an address", () => {
    expect(configuredLegalSources({})).toEqual([]);
    expect(configuredLegalSources({ LITT_LEGAL_SOURCES: "" })).toEqual([]);
    expect(configuredLegalSources({ LITT_LEGAL_SOURCES: "contextlex-mx=http://evil.example/mcp" })).toEqual([]);
    expect(configuredLegalSources({ LITT_LEGAL_SOURCES: "legal-data-hunter=https://x.test/mcp" })).toEqual([]);
    expect(configuredLegalSources(env).map((s) => [s.id, s.url])).toEqual([["contextlex-mx", URL_OK]]);
  });

  it("treats only the configured address as the source", () => {
    expect(isCanonicalSourceUrl("https://contextlex.test/mcp/", URL_OK)).toBe(true);
    for (const other of [
      "https://contextlex.test/other",
      "https://other.test/mcp",
      "https://user:pw@contextlex.test/mcp",
      "https://contextlex.test/mcp?x=1",
      "not a url",
    ]) {
      expect(isCanonicalSourceUrl(other, URL_OK)).toBe(false);
    }
    expect(legalSourceForServerUrl(URL_OK, env)?.id).toBe("contextlex-mx");
    expect(legalSourceForServerUrl("https://other.test/mcp", env)).toBeNull();
  });

  it("keeps the closed, read-only tool list and the argument limits", () => {
    expect([...CONTEXTLEX_ENTRY.allowedTools].sort()).toEqual(
      [
        "compare_versions",
        "get_jurisprudence",
        "get_provision",
        "list_coverage",
        "list_provisions",
        "resolve_instrument",
        "search_jurisprudence",
        "search_legislation",
        "validate_citation",
      ].sort(),
    );
    for (const outside of ["review_foundations", "list_changes", "list_dof_notices", "delete_everything"]) {
      expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, outside, {})).toContain("does not offer");
    }
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "search_legislation", { query: "a".repeat(500) })).toBeNull();
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "search_legislation", { query: "a".repeat(501) })).toContain("500");
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "get_provision", { instrument: "a".repeat(301), provision: "1" })).toContain("300");
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "get_provision", { instrument: "x", provision: "b".repeat(501) })).toContain("500");
  });

  it("keeps the review button's tool apart from the assistant's list", () => {
    expect(CONTEXTLEX_ENTRY.userTools).toEqual(["review_foundations"]);
    expect(CONTEXTLEX_ENTRY.allowedTools).not.toContain("review_foundations");
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "review_foundations", { text: "a" }, true)).toBeNull();
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "review_foundations", { text: "a".repeat(250_000) }, true)).toBeNull();
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "review_foundations", { text: "a".repeat(250_001) }, true)).toContain("250000");
    // Pressing the button never opens the rest of the tools outside the list.
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "list_changes", {}, true)).toContain("does not offer");
  });

  it("reads a provision without its neighbours", () => {
    expect(legalSourceCallArguments("get_provision", { instrument: "x", provision: "1", include_context: true })).toEqual({
      instrument: "x",
      provision: "1",
      include_context: false,
    });
    expect(legalSourceCallArguments("search_legislation", { query: "q" })).toEqual({ query: "q" });
  });

  it("allows 60 calls a minute per person and connector, then waits", () => {
    const key = "user-1:connector-1";
    for (let i = 0; i < 60; i++) expect(takeLegalSourceCall(key, CONTEXTLEX_ENTRY, 1_000_000 + i)).toBe(true);
    expect(takeLegalSourceCall(key, CONTEXTLEX_ENTRY, 1_000_100)).toBe(false);
    expect(takeLegalSourceCall("user-2:connector-2", CONTEXTLEX_ENTRY, 1_000_100)).toBe(true);
    expect(takeLegalSourceCall(key, CONTEXTLEX_ENTRY, 1_061_000)).toBe(true);
  });
});
