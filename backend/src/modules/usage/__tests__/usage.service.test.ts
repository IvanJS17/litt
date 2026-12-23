import { beforeEach, describe, expect, it, vi } from "vitest";
import { getApiKeyUsage, resolveUsageRange } from "../usage.service";

const { getOrgRole, isPersonalOrg } = vi.hoisted(() => ({
  getOrgRole: vi.fn(),
  isPersonalOrg: vi.fn(),
}));
vi.mock("../../../lib/access", () => ({
  getOrgRole: (...args: unknown[]) => getOrgRole(...args),
  isOrgAdmin: (role: string | null) => role === "owner" || role === "admin",
}));
vi.mock("../../../lib/personalOrgs", () => ({
  isPersonalOrg: (...args: unknown[]) => isPersonalOrg(...args),
}));


const ORG = "11111111-1111-4111-8111-111111111111";

type Filter = [string, string, unknown];

/** A fake client: usage rows filtered as PostgREST would, and profiles. */
function fakeDb(rows: Record<string, unknown>[], profiles: Record<string, unknown>[] = []) {
  const filters: Filter[][] = [];
  const db = {
    from(table: string) {
      const applied: Filter[] = [];
      filters.push(applied);
      const source = table === "api_key_usage_daily" ? rows : profiles;
      const matches = (row: Record<string, unknown>) =>
        applied.every(([op, column, value]) => {
          const actual = row[column] ?? null;
          if (op === "eq") return actual === value;
          if (op === "is") return actual === value;
          if (op === "gte") return String(actual) >= String(value);
          if (op === "lte") return String(actual) <= String(value);
          if (op === "gt") return Number(actual) > Number(value);
          if (op === "in") return (value as unknown[]).includes(actual);
          return true;
        });
      let limit = Infinity;
      const builder = {
        select: () => builder,
        eq: (c: string, v: unknown) => (applied.push(["eq", c, v]), builder),
        is: (c: string, v: unknown) => (applied.push(["is", c, v]), builder),
        gte: (c: string, v: unknown) => (applied.push(["gte", c, v]), builder),
        lte: (c: string, v: unknown) => (applied.push(["lte", c, v]), builder),
        gt: (c: string, v: unknown) => (applied.push(["gt", c, v]), builder),
        in: (c: string, v: unknown) => (applied.push(["in", c, v]), builder),
        order: () => builder,
        limit: (n: number) => ((limit = n), builder),
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: source.filter(matches).slice(0, limit), error: null }),
      };
      return builder;
    },
  };
  return { db: db as never, filters };
}

const row = (over: Record<string, unknown>) => ({
  id: 1,
  user_id: "user-1",
  org_id: ORG,
  day: "2026-12-02",
  model: "claude-sonnet-5-5",
  provider: "claude",
  key_source: "org",
  surface: "chat",
  requests: 2,
  input_tokens: 1_000,
  output_tokens: 100,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  ...over,
});

const ROWS = [
  row({ id: 1 }),
  row({ id: 2, user_id: "user-2", day: "2026-12-03", surface: "tabular_extract", requests: 1 }),
  row({ id: 3, user_id: "user-2", model: "ollama/qwen3.6", provider: "ollama", key_source: "env" }),
  row({ id: 4, org_id: null, user_id: "user-1" }),
  row({ id: 5, day: "2026-11-30" }),
];
const query = { org_id: ORG, from: "2026-12-01", to: "2027-01-01" };

beforeEach(() => {
  getOrgRole.mockReset();
  isPersonalOrg.mockReset().mockResolvedValue(false);
});

describe("getApiKeyUsage", () => {
  it("shows a person only their own usage, never another person's", async () => {
    const { db, filters } = fakeDb(ROWS);

    const result = await getApiKeyUsage(db, {
      userId: "user-1",
      query: { from: "2026-12-01", to: "2027-01-01" },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.scope).toBe("own");
    // user-1's rows 1 and 4 count (two requests each, Personal included);
    // user-2's rows and the one before the range do not.
    expect(result.data.totals.requests).toBe(4);
    expect(result.data.by_member).toEqual([]);
    expect(filters.flat()).toContainEqual(["eq", "user_id", "user-1"]);
    expect(getOrgRole).not.toHaveBeenCalled();
  });

  it("refuses a plain member the firm's usage, which is the owners' and administrators'", async () => {
    getOrgRole.mockResolvedValue("member");
    const { db, filters } = fakeDb(ROWS);

    const result = await getApiKeyUsage(db, { userId: "user-2", query });

    expect(result).toMatchObject({ ok: false, kind: "forbidden" });
    // Nothing was read for them.
    expect(filters).toEqual([]);
  });

  it("shows an owner or administrator the use of the firm's keys by member, and not the members' own keys", async () => {
    getOrgRole.mockResolvedValue("admin");
    const { db, filters } = fakeDb(
      [...ROWS, row({ id: 6, user_id: "user-3", key_source: "user", requests: 7 })],
      [{ user_id: "user-1", email: "ada@example.com", display_name: "Ada" }],
    );

    const result = await getApiKeyUsage(db, { userId: "user-1", query });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const usage = result.data;
    expect(usage.scope).toBe("firm_keys");
    expect(filters.flat()).toContainEqual(["in", "key_source", ["org"]]);
    // Rows 1 and 2 (the firm's key, in range). The Ollama row (deployment
    // key), user-3's own key and the Personal row are out.
    expect(usage.totals).toMatchObject({ requests: 3, input_tokens: 2_000, output_tokens: 200 });
    // Equal tokens: the larger first, then by id.
    expect(usage.by_member).toEqual([
      expect.objectContaining({ user_id: "user-1", name: "Ada", email: "ada@example.com", requests: 2 }),
      expect.objectContaining({ user_id: "user-2", name: null, email: null, requests: 1 }),
    ]);
    expect(usage.by_key_source.map((k) => k.key)).toEqual(["org"]);
    expect(usage.by_member.some((m) => m.user_id === "user-3")).toBe(false);
  });

  it("adds LandingAI's credits, at USD 0.01 each, to the person's own totals and the firm's", async () => {
    getOrgRole.mockResolvedValue("admin");
    const landing = (id: number, over: Record<string, unknown>) =>
      row({
        id, provider: "landingai", model: "dpt-3-pro-20261111", surface: "scan_reading",
        requests: 1, input_tokens: 0, output_tokens: 0, credits: "3.5", ...over,
      });
    const rows = [landing(1, {}), landing(2, { user_id: "user-2", surface: "deed_extract", credits: "1.2" })];

    const own = await getApiKeyUsage(fakeDb(rows).db, { userId: "user-1", query: { from: query.from, to: query.to } });
    const firm = await getApiKeyUsage(fakeDb(rows).db, { userId: "user-1", query });

    expect(own.ok && own.data.totals).toMatchObject({ credits: 3.5, cost_micros: 35_000, cost_partial: false });
    expect(firm.ok && firm.data.totals).toMatchObject({ credits: 4.7, cost_micros: 47_000, cost_partial: false });
    expect(firm.ok && firm.data.by_feature.map((f) => [f.key, f.credits])).toEqual([
      ["scan_reading", 3.5],
      ["deed_extract", 1.2],
    ]);
    // A member asking for the others' use is refused, LandingAI's as any other.
    getOrgRole.mockResolvedValue("member");
    expect(await getApiKeyUsage(fakeDb(rows).db, { userId: "user-2", query })).toMatchObject({ ok: false, kind: "forbidden" });
  });

  it("estimates the cost at list price, marking an amount that leaves unpriced models out", async () => {
    const { db } = fakeDb([
      row({ id: 1, user_id: "user-1", key_source: "user", org_id: null }),
      row({ id: 2, user_id: "user-1", key_source: "env", org_id: null, model: "ollama/qwen3.6", provider: "ollama" }),
    ]);

    const result = await getApiKeyUsage(db, {
      userId: "user-1",
      query: { from: "2026-12-01", to: "2027-01-01" },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // claude-sonnet-5-5: $2 per million in, $10 per million out.
    expect(result.data.totals.cost_micros).toBe(2 * 1_000 + 10 * 100);
    expect(result.data.totals.cost_partial).toBe(true);
    expect(result.data.by_model.map((m) => [m.key, m.cost_partial])).toEqual([
      ["claude-sonnet-5-5", false],
      ["ollama/qwen3.6", false],
    ]);
  });

  it("says nothing about an organization the caller is not in, or a personal one", async () => {
    getOrgRole.mockResolvedValue(null);
    const outsider = fakeDb(ROWS);
    expect(await getApiKeyUsage(outsider.db, { userId: "user-9", query })).toMatchObject({
      ok: false,
      kind: "not_found",
    });
    expect(outsider.filters).toEqual([]);

    getOrgRole.mockResolvedValue("owner");
    isPersonalOrg.mockResolvedValue(true);
    expect(await getApiKeyUsage(fakeDb(ROWS).db, { userId: "user-1", query })).toMatchObject({
      ok: false,
      kind: "not_found",
    });
  });

  it("refuses a malformed range", async () => {
    const { db } = fakeDb(ROWS);
    const result = await getApiKeyUsage(db, {
      userId: "user-1",
      query: { from: "2027-01-01", to: "2026-12-01" },
    });
    expect(result).toMatchObject({ ok: false, kind: "validation" });
  });
});

describe("resolveUsageRange", () => {
  const now = new Date("2026-12-09T15:30:00Z");

  it("defaults to the current calendar month, days to come included", () => {
    expect(resolveUsageRange({}, now)).toEqual({
      from: new Date("2026-12-01T00:00:00Z"),
      to: new Date("2027-01-01T00:00:00Z"),
    });
  });

  it("widens a range to the whole UTC days it touches", () => {
    expect(
      resolveUsageRange({ from: "2026-12-02T08:00:00Z", to: "2026-12-09T15:30:00Z" }, now),
    ).toEqual({
      from: new Date("2026-12-02T00:00:00Z"),
      to: new Date("2026-12-10T00:00:00Z"),
    });
  });

  it.each([
    [{ from: "2026-02-30" }],
    [{ from: "yesterday" }],
    [{ from: "2024-01-01", to: "2026-01-01" }],
  ])("refuses %j", (range) => {
    expect(resolveUsageRange(range, now)).toBeNull();
  });
});
