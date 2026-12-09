import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  CONTEXTLEX_ENTRY,
  legalSourceCallProblem,
  legalSourceToolAllowed,
} from "./legalSources";

// A system tool is run by LiTT's own sweep with a person's connection. No
// surface that talks to a person or a model may offer it: not the chat, not a
// subagent, not the connected-applications (MCP-out) catalog, not the Word
// add-in (which uses the chat's tool list).

const SYSTEM_TOOL = "list_dof_notices";

describe("the registry's system tools", () => {
  it("names list_dof_notices and leaves the other lists as they were", () => {
    expect(CONTEXTLEX_ENTRY.systemTools).toEqual([SYSTEM_TOOL, "list_coverage"]);
    expect([...CONTEXTLEX_ENTRY.allowedTools]).toEqual([
      "resolve_instrument",
      "search_legislation",
      "get_provision",
      "list_provisions",
      "list_coverage",
      "validate_citation",
      "compare_versions",
      "search_jurisprudence",
      "get_jurisprudence",
    ]);
    expect([...CONTEXTLEX_ENTRY.userTools]).toEqual(["review_foundations"]);
  });

  it("is on no other list", () => {
    expect(CONTEXTLEX_ENTRY.allowedTools).not.toContain(SYSTEM_TOOL);
    expect(CONTEXTLEX_ENTRY.userTools).not.toContain(SYSTEM_TOOL);
  });

  it("runs only for the system, never for the assistant or a button", () => {
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, SYSTEM_TOOL, false)).toBe(false);
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, SYSTEM_TOOL, true)).toBe(false);
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, SYSTEM_TOOL, "system")).toBe(true);
    // The system's reach is its own tools only (the sweep's notices and the coverage list for the materia):
    // nothing else of the closed list, and no button's tool.
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, "review_foundations", "system")).toBe(false);
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, "get_provision", "system")).toBe(false);
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, "search_legislation", "system")).toBe(false);
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, "list_coverage", "system")).toBe(true);
    // The assistant keeps list_coverage on the closed list, with its own (looser) arguments.
    expect(legalSourceToolAllowed(CONTEXTLEX_ENTRY, "list_coverage", false)).toBe(true);
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "list_coverage", { query: "ley", extra: 1 }, false)).toBeNull();
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "list_coverage", { query: "ley", extra: 1 }, "system")).not.toBeNull();
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "list_coverage", { query: "x".repeat(121) }, "system")).not.toBeNull();
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, "list_coverage", { query: "ley" }, "system")).toBeNull();
  });

  it("limits its arguments", () => {
    const problem = (args: Record<string, unknown>) =>
      legalSourceCallProblem(CONTEXTLEX_ENTRY, SYSTEM_TOOL, args, "system");
    expect(problem({ since: "2026-12-08", limit: 100, offset: 0 })).toBeNull();
    expect(problem({ since: "2026-12-08", work: "/akn/mx/act/ley/1970-04-01/lft", status: "reconciled" })).toBeNull();
    expect(problem({ since: "yesterday" })).not.toBeNull();
    expect(problem({ since: "2026-02-31" })).not.toBeNull();
    expect(problem({ work: "x".repeat(301) })).not.toBeNull();
    expect(problem({ status: "other" })).not.toBeNull();
    expect(problem({ limit: 101 })).not.toBeNull();
    expect(problem({ limit: 0 })).not.toBeNull();
    expect(problem({ limit: 1.5 })).not.toBeNull();
    expect(problem({ offset: 10_001 })).not.toBeNull();
    expect(problem({ offset: -1 })).not.toBeNull();
    expect(problem({ unknown: 1 })).not.toBeNull();
    // Not callable as the assistant's.
    expect(legalSourceCallProblem(CONTEXTLEX_ENTRY, SYSTEM_TOOL, {}, false)).not.toBeNull();
  });
});

// ---- no surface offers it ---------------------------------------------------

const sdk = vi.hoisted(() => ({
  calls: [] as { name: string; arguments: Record<string, unknown> }[],
}));
vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class {
    async connect() {}
    async close() {}
    async callTool(request: { name: string; arguments: Record<string, unknown> }) {
      sdk.calls.push(request);
      return { content: [] };
    }
  },
}));
vi.mock("./mcp/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mcp/client")>()),
  validateRemoteMcpUrl: async () => undefined,
}));
vi.mock("./observability/report", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  reportError: () => null,
}));

import { buildUserMcpTools, executeMcpToolCall } from "./mcp/servers";
import type { ConnectorRow, Db, ToolCacheRow } from "./mcp/types";

const URL_OF_SOURCE = "https://contextlex.test/mcp";
const connector = (): ConnectorRow => ({
  id: "connector-1",
  user_id: "user-1",
  name: "ContextLex MX",
  transport: "streamable_http",
  server_url: URL_OF_SOURCE,
  auth_type: "none",
  enabled: true,
  tool_policy: {},
  encrypted_auth_config: null,
  auth_config_iv: null,
  auth_config_tag: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});
const tool = (name: string): ToolCacheRow => ({
  id: `tool-${name}`,
  connector_id: "connector-1",
  tool_name: name,
  openai_tool_name: `mcp_${name}`,
  title: name,
  description: `${name}.`,
  input_schema: {},
  output_schema: null,
  annotations: { readOnlyHint: true },
  enabled: true,
  requires_confirmation: false,
  last_seen_at: "2026-01-01T00:00:00Z",
});
function makeDb(tools: string[]): Db {
  const rows = tools.map((name) => ({ ...tool(name), user_mcp_connectors: connector() }));
  const chain = (data: unknown) => {
    let wanted: string | null = null;
    const pick = () => (Array.isArray(data) && wanted ? data.filter((r) => r.openai_tool_name === wanted) : data);
    const self: Record<string, unknown> = {
      select: () => self,
      eq: (column: string, value: string) => {
        if (column === "openai_tool_name") wanted = value;
        return self;
      },
      filter: () => self,
      single: () => {
        const picked = pick();
        const row = Array.isArray(picked) ? picked[0] : picked;
        return Promise.resolve(row ? { data: row, error: null } : { data: null, error: { message: "none" } });
      },
      maybeSingle: () => Promise.resolve({ data, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: pick(), error: null }).then(resolve),
    };
    return self;
  };
  return {
    from(table: string) {
      if (table === "user_mcp_tool_audit_logs") return { insert: () => Promise.resolve({ error: null }) };
      if (table === "user_profiles" || table === "organizations") return chain({ legal_sources_enabled: true });
      return chain(rows);
    },
  } as unknown as Db;
}

describe("a system tool is not offered or runnable by the assistant", () => {
  beforeEach(() => {
    sdk.calls.length = 0;
    vi.stubEnv("LITT_LEGAL_SOURCES", `contextlex-mx=${URL_OF_SOURCE}`);
  });
  afterEach(() => vi.unstubAllEnvs());

  const owner = { userId: "user-1", orgId: null };

  it("is absent from the chat's tools, even when the person's connector has it", async () => {
    const offered = await buildUserMcpTools(owner, makeDb(["get_provision", SYSTEM_TOOL, "review_foundations"]));
    expect(offered.map((entry) => entry.function.name)).toEqual(["mcp_get_provision"]);
  });

  it("is absent from a subagent's tools", async () => {
    const offered = await buildUserMcpTools(owner, makeDb([SYSTEM_TOOL, "get_provision"]), { legalSources: false });
    expect(offered).toEqual([]);
  });

  it("cannot be called by name through the chat's executor", async () => {
    const result = await executeMcpToolCall(owner, `mcp_${SYSTEM_TOOL}`, { since: "2026-12-08" }, makeDb([SYSTEM_TOOL]));
    expect(sdk.calls).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/"status":"ok"/);
  });
});

// ---- the catalogs that name tools: LiTT's own MCP, the Word add-in ----------

const SRC = resolve(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("the system tool belongs to one place", () => {
  it("is named by no catalog of LiTT's MCP server, chat engine or Word add-in code", () => {
    const named = [...files(SRC), ...files(resolve(SRC, "../../word-addin/src"))]
      .filter((file) => readFileSync(file, "utf8").includes(SYSTEM_TOOL))
      .map((file) => relative(resolve(SRC, "../.."), file).split("\\").join("/"));
    // The registry, and the law-alerts module that runs it. Nothing that
    // builds a tool list for a person or a model.
    expect(named.sort()).toEqual([
      "backend/src/lib/legalSources.ts",
      "backend/src/modules/law-alerts/lawAlerts.dofNotices.ts",
    ]);
  });

  it("reads `systemTools` only in the registry (the one gate every connector call goes through)", () => {
    const readers = files(SRC)
      .filter((file) => /\.systemTools\b|\bsystemTools\b/.test(readFileSync(file, "utf8")))
      .map((file) => relative(resolve(SRC, ".."), file).split("\\").join("/"));
    expect(readers.sort()).toEqual(["src/lib/legalSources.ts"]);
  });
});
