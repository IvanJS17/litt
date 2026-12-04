import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTEXTLEX_URL,
  EXPRESSION,
  provisionPayload,
  mcpResult,
} from "../../__tests__/helpers/contextlexFixtures";

const sdk = vi.hoisted(() => ({
  calls: [] as { name: string; arguments: Record<string, unknown> }[],
  answer: (() => ({ content: [] })) as (name: string) => unknown,
}));
vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class {
    async connect() {}
    async close() {}
    async callTool(request: { name: string; arguments: Record<string, unknown> }) {
      sdk.calls.push(request);
      return sdk.answer(request.name);
    }
  },
}));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  validateRemoteMcpUrl: async () => undefined,
}));
vi.mock("../observability/report", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  reportError: () => null,
}));

import { buildUserMcpTools, classifyToolFailure, executeMcpToolCall, executeMcpToolOnServer } from "./servers";
import { MAX_MCP_RESULT_CHARS, type ConnectorRow, type Db, type ToolCacheRow } from "./types";

function connector(url: string): ConnectorRow {
  return {
    id: "connector-1",
    user_id: "user-1",
    name: "ContextLex MX",
    transport: "streamable_http",
    server_url: url,
    auth_type: "none",
    enabled: true,
    tool_policy: {},
    encrypted_auth_config: null,
    auth_config_iv: null,
    auth_config_tag: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}
function tool(name: string): ToolCacheRow {
  return {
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
  };
}
function makeDb(url: string, tools: string[], switchOn: boolean): Db {
  const rows = tools.map((name) => ({ ...tool(name), user_mcp_connectors: connector(url) }));
  const chain = (data: unknown) => {
    let wanted: string | null = null;
    const pick = () => {
      if (!Array.isArray(data) || !wanted) return data;
      return data.filter((row) => row.openai_tool_name === wanted);
    };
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
      if (table === "user_profiles" || table === "organizations") return chain({ legal_sources_enabled: switchOn });
      return chain(rows);
    },
  } as unknown as Db;
}
const owner = { userId: "user-1", orgId: null };
const names = (list: { function: { name: string } }[]) => list.map((entry) => entry.function.name).sort();

beforeEach(() => {
  sdk.calls.length = 0;
  vi.stubEnv("LITT_LEGAL_SOURCES", `contextlex-mx=${CONTEXTLEX_URL}`);
});
afterEach(() => vi.unstubAllEnvs());

describe("a legal source's tools", () => {
  it("are offered only from the closed list and only where the workspace turned them on", async () => {
    const all = ["search_legislation", "get_provision", "review_foundations", "list_changes", "list_dof_notices"];
    expect(names(await buildUserMcpTools(owner, makeDb(CONTEXTLEX_URL, all, true)))).toEqual([
      "mcp_get_provision",
      "mcp_search_legislation",
    ]);
    expect(await buildUserMcpTools(owner, makeDb(CONTEXTLEX_URL, all, false))).toEqual([]);
    // A subagent's transcript is stored, so it is not offered a legal source.
    expect(await buildUserMcpTools(owner, makeDb(CONTEXTLEX_URL, all, true), { legalSources: false })).toEqual([]);
    // Any other server is not touched by the registry.
    expect(names(await buildUserMcpTools(owner, makeDb("https://mcp.example.com/mcp", all, false)))).toHaveLength(5);
  });

  it("do not run when the workspace has them off or the tool is outside the list", async () => {
    sdk.answer = () => mcpResult(provisionPayload());
    const off = await executeMcpToolCall(owner, "mcp_get_provision", { instrument: EXPRESSION, provision: "47" }, makeDb(CONTEXTLEX_URL, ["get_provision"], false));
    expect(off.event.status).toBe("error");
    const outside = await executeMcpToolCall(owner, "mcp_review_foundations", { text: "x" }, makeDb(CONTEXTLEX_URL, ["review_foundations"], true));
    expect(outside.event.status).toBe("error");
    expect(sdk.calls).toEqual([]);
  });

  it("runs a button's tool only for a person who pressed the button, never for the assistant", async () => {
    sdk.answer = () => mcpResult({ citations: [] });
    const db = makeDb(CONTEXTLEX_URL, ["review_foundations"], true);
    const request = { serverUrl: CONTEXTLEX_URL, toolName: "review_foundations", arguments: { text: "Art. 47" } };
    expect(await executeMcpToolOnServer(owner, request, db)).toBeNull();
    expect(sdk.calls).toEqual([]);
    const pressed = await executeMcpToolOnServer(owner, { ...request, userInitiated: true }, db);
    expect(pressed?.event.status).toBe("ok");
    expect(sdk.calls).toEqual([{ name: "review_foundations", arguments: { text: "Art. 47" } }]);
    // Off in the workspace: not even the button's tool runs.
    expect(await executeMcpToolOnServer(owner, { ...request, userInitiated: true }, makeDb(CONTEXTLEX_URL, ["review_foundations"], false))).toBeNull();
    // The button's tool takes the longest text ContextLex MX reviews and no more.
    const tooLong = await executeMcpToolOnServer(owner, { ...request, arguments: { text: "a".repeat(250_001) }, userInitiated: true }, db);
    expect(tooLong?.event.status).toBe("error");
    expect(sdk.calls).toHaveLength(1);
  });

  it("send an argument no longer than the server takes, and read a provision without its context", async () => {
    sdk.answer = () => mcpResult(provisionPayload());
    const db = makeDb(CONTEXTLEX_URL, ["get_provision", "search_legislation"], true);
    const tooLong = await executeMcpToolCall(owner, "mcp_search_legislation", { query: "a".repeat(501) }, db);
    expect(tooLong.event).toMatchObject({ status: "error", legal_source: "contextlex-mx" });
    expect(tooLong.event.failure).toBeUndefined();
    expect(sdk.calls).toEqual([]);
    await executeMcpToolCall(owner, "mcp_get_provision", { instrument: EXPRESSION, provision: "47", include_context: true }, db);
    expect(sdk.calls[0].arguments).toMatchObject({ include_context: false });
  });

  it("keep a long article whole: its result may exceed the general cap, other servers' may not", async () => {
    const article = "Texto del artículo. ".repeat(2_000);
    expect(article.length).toBeGreaterThan(30_000);
    sdk.answer = () => mcpResult(provisionPayload({ text: article, full_text: article }));
    const legal = await executeMcpToolCall(owner, "mcp_get_provision", { instrument: EXPRESSION, provision: "47" }, makeDb(CONTEXTLEX_URL, ["get_provision"], true));
    expect(legal.content.length).toBeGreaterThan(MAX_MCP_RESULT_CHARS);
    expect(legal.call?.truncated).toBe(false);
    expect(legal.event).toMatchObject({ status: "ok", legal_source: "contextlex-mx", searched: `${EXPRESSION} · 47` });
    const other = await executeMcpToolCall(owner, "mcp_get_provision", { instrument: EXPRESSION, provision: "47" }, makeDb("https://mcp.example.com/mcp", ["get_provision"], true));
    expect(other.content).toContain("[Truncated MCP result");
    expect(other.call?.truncated).toBe(true);
  });

  it("flag a result larger than the source's own cap as cut, so it cannot be cited", async () => {
    const huge = "x".repeat(210_000);
    sdk.answer = () => mcpResult(provisionPayload({ text: huge, full_text: huge }));
    const result = await executeMcpToolCall(owner, "mcp_get_provision", { instrument: EXPRESSION, provision: "47" }, makeDb(CONTEXTLEX_URL, ["get_provision"], true));
    expect(result.call?.truncated).toBe(true);
  });
});

describe("when ContextLex MX fails", () => {
  const run = (answer: () => unknown) => {
    sdk.answer = answer;
    return executeMcpToolCall(owner, "mcp_search_legislation", { query: "despido" }, makeDb(CONTEXTLEX_URL, ["search_legislation"], true));
  };

  it("marks the call as failed, with what was searched, set by the server", async () => {
    const result = await run(() => ({ isError: true, content: [{ type: "text", text: "502 Bad Gateway" }] }));
    expect(result.event).toMatchObject({ status: "error", legal_source: "contextlex-mx", searched: "despido", failure: "failed" });
  });

  it("does not call a request's own error a failure of the source", async () => {
    const result = await run(() => ({ isError: true, content: [{ type: "text", text: "provision_not_found: candidates art_46" }] }));
    expect(result.event.status).toBe("error");
    expect(result.event.failure).toBeUndefined();
    expect(classifyToolFailure("expression_not_observed_for_date")).toBeUndefined();
    expect(classifyToolFailure("429 Too Many Requests")).toBe("quota");
    expect(classifyToolFailure("503 Service Unavailable")).toBe("failed");
  });

  it("counts a transport error as a failure", async () => {
    const result = await run(() => {
      throw new Error("socket hang up");
    });
    expect(result.event).toMatchObject({ status: "error", failure: "failed" });
  });
});
