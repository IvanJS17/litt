// Business logic for the usage module: the tokens of the model calls made on
// API keys, over a range of days, for «Mis llaves de IA» (a person's own use)
// and «Llaves del despacho» (a firm's use of its own keys, by member).
//
// Usage is recorded by lib/llm/usageRecorder as daily totals per person,
// workspace, model, provider, key source and feature (docs/ai-key-usage.md).
// Who sees what, decided here and nowhere else:
//
//   no organization asked     the caller's own usage, in every workspace
//                             they work in, on any key. Never anyone else's.
//   an organization, as owner only the usage on the FIRM'S keys, member by
//   or administrator          member. What a member spends on their own
//                             key is theirs: the firm does not see it.
//   an organization, as       refused: the member's own usage is the
//   plain member              no-organization read above.
//   not a member of it,       not found, as for any organization one is not
//   or a personal org         in.
//
// Costs are estimates at the providers' list prices (lib/llm/modelPrices):
// the key's provider bills the usage, not LiTT. The rows hold no text, no
// name of a client or matter and no key.

import type {
  ApiKeyUsage,
  ApiKeyUsageMemberRow,
  ApiKeyUsageRow,
} from "@mike/contracts";
import type { Db } from "../../lib/supabase";
import { getOrgRole, isOrgAdmin } from "../../lib/access";
import { isPersonalOrg } from "../../lib/personalOrgs";
import { selectAllByKey } from "../../lib/batchedQuery";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { listPriceCostMicros } from "../../lib/llm/modelPrices";
import { LANDINGAI_USD_MICROS_PER_CREDIT } from "../../lib/ocr/usage";
import {
  failure,
  internalFailure,
  ok,
  type ServiceResult,
} from "../../lib/serviceResult";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest range one read covers. */
export const MAX_USAGE_RANGE_DAYS = 366;

export type UsageRange = { from: Date; to: Date };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** A UTC midnight. */
function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** One end of a range: YYYY-MM-DD, or an ISO 8601 timestamp with its offset. */
export function parseUsageDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  )
    return null;
  const date = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The range a request asks for, widened to whole UTC days. Neither end given
 * is the current calendar month (UTC), days still to come included. Null when
 * the range is malformed, reversed or longer than MAX_USAGE_RANGE_DAYS.
 */
export function resolveUsageRange(
  query: { from?: unknown; to?: unknown },
  now: Date = new Date(),
): UsageRange | null {
  const given = (value: unknown) => value !== undefined && value !== null && value !== "";
  if (!given(query.from) && !given(query.to)) {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { from, to };
  }
  const to = given(query.to) ? parseUsageDate(query.to) : now;
  if (!to) return null;
  const from = given(query.from)
    ? parseUsageDate(query.from)
    : new Date(to.getTime() - 30 * DAY_MS);
  if (!from || from >= to) return null;
  const start = utcDayStart(from);
  // The end is exclusive: the day holding its last instant is the last day.
  const end = new Date(utcDayStart(new Date(to.getTime() - 1)).getTime() + DAY_MS);
  if (end.getTime() - start.getTime() > MAX_USAGE_RANGE_DAYS * DAY_MS) return null;
  return { from: start, to: end };
}

type StoredRow = {
  id: number;
  user_id: string;
  day: string;
  model: string;
  provider: string;
  key_source: string;
  surface: string;
  requests: number | string;
  input_tokens: number | string;
  output_tokens: number | string;
  cache_read_tokens: number | string;
  cache_write_tokens: number | string;
  credits?: number | string | null;
};

type Totals = {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  /** LandingAI's credits; 0 for a model. */
  credits: number;
  cost_micros: number | null;
  /** Some of it is on a model with no known price. */
  unpriced: boolean;
};

const emptyTotals = (): Totals => ({
  requests: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  credits: 0,
  cost_micros: null,
  unpriced: false,
});

/**
 * Totals as a row reports them: an amount that covers only the priced part
 * of its usage is marked partial, so the page does not pass it off as the
 * whole.
 */
const reported = ({ unpriced, ...totals }: Totals) => ({
  ...totals,
  // LandingAI counts in tenths; adding them must not leave binary dust.
  credits: Math.round(totals.credits * 10) / 10,
  cost_partial: unpriced && totals.cost_micros !== null,
});

function addInto(into: Totals, row: StoredRow): void {
  const tokens = {
    inputTokens: Number(row.input_tokens) || 0,
    outputTokens: Number(row.output_tokens) || 0,
    cacheReadTokens: Number(row.cache_read_tokens) || 0,
    cacheWriteTokens: Number(row.cache_write_tokens) || 0,
  };
  into.requests += Number(row.requests) || 0;
  into.input_tokens += tokens.inputTokens;
  into.output_tokens += tokens.outputTokens;
  into.cache_read_tokens += tokens.cacheReadTokens;
  into.cache_write_tokens += tokens.cacheWriteTokens;
  const credits = Number(row.credits) || 0;
  into.credits += credits;
  const cost =
    row.provider === "landingai"
      ? Math.round(credits * LANDINGAI_USD_MICROS_PER_CREDIT)
      : listPriceCostMicros(row.model, tokens);
  if (cost === null) into.unpriced = true;
  else into.cost_micros = (into.cost_micros ?? 0) + cost;
}

const totalTokens = (
  row: Pick<Totals, "input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_write_tokens">,
) =>
  row.input_tokens + row.output_tokens + row.cache_read_tokens + row.cache_write_tokens;

function grouped(
  rows: StoredRow[],
  keyOf: (row: StoredRow) => string,
  order: "key" | "size",
): ApiKeyUsageRow[] {
  const groups = new Map<string, Totals>();
  for (const row of rows) {
    const key = keyOf(row);
    let totals = groups.get(key);
    if (!totals) groups.set(key, (totals = emptyTotals()));
    addInto(totals, row);
  }
  const out = [...groups].map(([key, totals]) => ({ key, ...reported(totals) }));
  return order === "key"
    ? out.sort((a, b) => a.key.localeCompare(b.key))
    : out.sort(
        (a, b) =>
          totalTokens(b) - totalTokens(a) ||
          (b.cost_micros ?? 0) - (a.cost_micros ?? 0) ||
          a.key.localeCompare(b.key),
      );
}

/** The key sources a firm's owners and administrators see: only the firm's own keys. */
const FIRM_VIEW_KEY_SOURCES = ["org"] as const;

/** What an organization's usage read is allowed to cover, or why it is not. */
async function firmScope(
  db: Db,
  userId: string,
  orgId: string,
): Promise<ServiceResult<{ orgId: string }>> {
  if (!UUID_PATTERN.test(orgId)) return failure("validation", "Invalid organization.");
  // Someone outside the organization, and a person's own (personal)
  // organization, are told nothing about it.
  const role = await getOrgRole(userId, orgId, db);
  if (!role || (await isPersonalOrg(db, orgId)))
    return failure("not_found", "Organization not found.");
  if (!isOrgAdmin(role))
    return failure("forbidden", "Only the firm's owners and administrators can see how its keys are used.");
  return ok({ orgId });
}

/** GET /usage: the caller's view of API key usage over a range of days. */
export async function getApiKeyUsage(
  db: Db,
  args: { userId: string; query: Record<string, unknown> },
): Promise<ServiceResult<ApiKeyUsage>> {
  const rawOrgId = args.query.org_id;
  if (rawOrgId !== undefined && typeof rawOrgId !== "string")
    return failure("validation", "Invalid organization.");
  const range = resolveUsageRange(args.query);
  if (!range)
    return failure(
      "validation",
      `Choose a range of at most ${MAX_USAGE_RANGE_DAYS} days, with its start before its end.`,
    );
  try {
    let firm: string | null = null;
    if (rawOrgId) {
      const scope = await firmScope(db, args.userId, rawOrgId);
      if (!scope.ok) return scope;
      firm = scope.data.orgId;
    }
    const firstDay = range.from.toISOString().slice(0, 10);
    const lastDay = new Date(range.to.getTime() - 1).toISOString().slice(0, 10);
    const rows = await selectAllByKey<StoredRow>("usage rows", () => {
      let query = db
        .from("api_key_usage_daily")
        .select(
          "id, user_id, day, model, provider, key_source, surface, requests, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, credits",
        )
        .gte("day", firstDay)
        .lte("day", lastDay);
      // The firm's view is that firm's rows on the firm's keys; the person's
      // is their own rows, whatever the workspace or key.
      query = firm
        ? query.eq("org_id", firm).in("key_source", [...FIRM_VIEW_KEY_SOURCES])
        : query.eq("user_id", args.userId);
      return query;
    });

    const total = emptyTotals();
    for (const row of rows) addInto(total, row);
    const identities = firm
      ? await loadCreatorProfiles(db, rows.map((row) => ({ user_id: row.user_id })))
      : new Map<string, { display_name: string | null; email: string | null }>();
    const byMember: ApiKeyUsageMemberRow[] = firm
      ? grouped(rows, (row) => row.user_id, "size").map((row) => ({
          ...row,
          user_id: row.key,
          name: identities.get(row.key)?.display_name ?? null,
          email: identities.get(row.key)?.email ?? null,
        }))
      : [];

    return ok({
      org_id: firm,
      scope: firm ? "firm_keys" : "own",
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      totals: { key: "total", ...reported(total) },
      by_day: grouped(rows, (row) => row.day, "key"),
      by_model: grouped(rows, (row) => row.model, "size"),
      by_provider: grouped(rows, (row) => row.provider, "size"),
      by_key_source: grouped(rows, (row) => row.key_source, "size"),
      by_feature: grouped(rows, (row) => row.surface, "size"),
      by_member: byMember,
    });
  } catch (error) {
    return internalFailure(error);
  }
}
