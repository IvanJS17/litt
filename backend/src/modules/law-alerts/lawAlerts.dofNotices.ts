// The sweep's one call to ContextLex MX: list_dof_notices, run as a SYSTEM
// tool with the connection of the named person and no one else's.
//
// Each person authorizes with their own ContextLex MX account and each firm
// pays its own (docs/connectors.md); LiTT keeps no key of its own. So the
// call goes through executeMcpToolOnServer for that person's workspace
// connector only, and a member who has no connection of their own is a
// failure, not a reason to borrow a colleague's.
//
// Nothing is stored here but the run (lawAlerts.runs.ts); the notices are
// returned to the caller and are never sent to a model.

import { getOrgRole } from "../../lib/access";
import { CONTEXTLEX_ENTRY, CONTEXTLEX_SOURCE_ID, configuredLegalSources, legalSourceCallProblem, legalSourcesEnabledFor } from "../../lib/legalSources";
import { executeMcpToolOnServer } from "../../lib/mcpConnectors";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { listTrainingMemberIds } from "../../lib/training";
import { recordLawAlertRun } from "./lawAlerts.runs";
import {
  DOF_ANSWER_MAX_CHARS,
  DOF_PAGE_MAX,
  LAW_ALERT_FAILURE_LABEL,
  parseDofNoticesPage,
  type DofNotice,
  type DofNoticeQuery,
  type LawAlertFailureCode,
} from "./lawAlerts.shared";
import type { LegalSourceFailure } from "@mike/contracts";

const DOF_NOTICES_TOOL = "list_dof_notices";

export const LAW_ALERT_INVALID_QUERY_CODE = "law_alert_invalid_query";
export const LAW_ALERT_RUN_NOT_RECORDED_CODE = "law_alert_run_not_recorded";

export type FetchDofNoticesInput = {
  db: Db;
  /** The firm's organization (a team workspace). */
  orgId: string;
  /** The person whose own ContextLex MX connection runs the query: the titular. */
  userId: string;
  /** ISO date (YYYY-MM-DD): notices published on or after it. */
  since: string;
  limit?: number;
  offset?: number;
  work?: string | null;
  status?: DofNoticeQuery["status"];
};

export type DofNoticesRun =
  | {
      status: "ok";
      run_id: string;
      /** The query as sent, to show beside the result. */
      query: DofNoticeQuery;
      total: number;
      has_more: boolean;
      notices: DofNotice[];
    }
  | {
      status: "failed";
      run_id: string;
      query: DofNoticeQuery;
      code: LawAlertFailureCode;
      /** The kind of «no verificado: falla de ContextLex MX» line to show. */
      label: LegalSourceFailure;
    };

function queryOf(input: FetchDofNoticesInput): DofNoticeQuery {
  return {
    since: input.since,
    limit: input.limit ?? DOF_PAGE_MAX,
    offset: input.offset ?? 0,
    work: input.work ?? null,
    status: input.status ?? null,
  };
}

function toolArguments(query: DofNoticeQuery): Record<string, unknown> {
  return {
    since: query.since,
    limit: query.limit,
    ...(query.offset ? { offset: query.offset } : {}),
    ...(query.work ? { work: query.work } : {}),
    ...(query.status ? { status: query.status } : {}),
  };
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : null;

/** The structured payload of a tool result, or null. (Exported for its test.) */
export function payloadOf(result: unknown): unknown {
  const root = record(result);
  const structured = record(root?.structuredContent);
  if (structured) return structured;
  for (const block of Array.isArray(root?.content) ? root.content : []) {
    const value = record(block);
    if (value?.type !== "text" || typeof value.text !== "string") continue;
    // Bound the text BEFORE parsing it: an oversized answer is refused, never parsed.
    if (value.text.length > DOF_ANSWER_MAX_CHARS) return null;
    try {
      return JSON.parse(value.text);
    } catch {
      return null;
    }
  }
  return null;
}

/** Why the person may not run it, or null. A failed read throws. */
async function refusal(db: Db, orgId: string, userId: string): Promise<LawAlertFailureCode | null> {
  // An active member of the firm, and never a person in training: deciding
  // what a law change means for a client is a lawyer's judgment.
  if ((await getOrgRole(userId, orgId, db)) === null) return "not_allowed";
  // In training in any practice area (the firm's one definition), not only the general stage.
  if ((await listTrainingMemberIds(db, orgId, [userId])).has(userId)) return "not_allowed";
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  if (!source || !(await legalSourcesEnabledFor(db, userId, orgId))) return "switch_off";
  return null;
}

async function ask(
  db: Db,
  input: FetchDofNoticesInput,
  query: DofNoticeQuery,
): Promise<{ code: LawAlertFailureCode } | { page: NonNullable<ReturnType<typeof parseDofNoticesPage>> }> {
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  if (!source) return { code: "switch_off" };
  let sent: Awaited<ReturnType<typeof executeMcpToolOnServer>>;
  try {
    sent = await executeMcpToolOnServer(
      { userId: input.userId, orgId: input.orgId },
      { serverUrl: source.url, toolName: DOF_NOTICES_TOOL, arguments: toolArguments(query), systemInitiated: true },
      db,
    );
  } catch {
    return { code: "service_down" };
  }
  if (!sent) return { code: "no_connection" };
  const failed = sent.event.failure;
  if (failed === "not_connected") return { code: "revoked" };
  if (failed === "quota") return { code: "quota" };
  if (failed === "failed") return { code: "service_down" };
  // The service answered and refused the request itself: not its fault, not ours to retry.
  if (sent.event.status !== "ok" || !sent.call) return { code: "invalid_response" };
  if (sent.call.truncated) return { code: "invalid_response" };
  const payload = payloadOf(sent.call.result);
  if (payload === null || JSON.stringify(payload).length > DOF_ANSWER_MAX_CHARS) return { code: "invalid_response" };
  const page = parseDofNoticesPage(payload, query.limit);
  return page ? { page } : { code: "invalid_response" };
}

/**
 * Runs list_dof_notices with `userId`'s own ContextLex MX connection, only
 * when the firm's switch is on and the person is an active member who is not
 * in training. Every run, ok or failed, leaves one insert-only row; a failure
 * carries a static code and the label kind to show, never provider text.
 */
export async function fetchDofNotices(input: FetchDofNoticesInput): Promise<ServiceResult<DofNoticesRun>> {
  const query = queryOf(input);
  const problem = legalSourceCallProblem(CONTEXTLEX_ENTRY, DOF_NOTICES_TOOL, toolArguments(query), "system");
  if (problem) return failure("validation", problem, LAW_ALERT_INVALID_QUERY_CODE);
  const startedAt = new Date();
  let outcome: Awaited<ReturnType<typeof ask>> | { code: LawAlertFailureCode };
  try {
    const refused = await refusal(input.db, input.orgId, input.userId);
    outcome = refused ? { code: refused } : await ask(input.db, input, query);
  } catch (error) {
    return internalFailure(error);
  }
  const code = "code" in outcome ? outcome.code : null;
  const noticesCount = "page" in outcome ? outcome.page.notices.length : 0;
  const runId = await recordLawAlertRun(input.db, {
    orgId: input.orgId,
    userId: input.userId,
    startedAt,
    query,
    noticesCount,
    failureCode: code,
  });
  if (runId === null) {
    return failure("unavailable", "The run could not be recorded.", LAW_ALERT_RUN_NOT_RECORDED_CODE);
  }
  if ("code" in outcome) {
    return ok({ status: "failed", run_id: runId, query, code: outcome.code, label: LAW_ALERT_FAILURE_LABEL[outcome.code] });
  }
  return ok({
    status: "ok",
    run_id: runId,
    query,
    total: outcome.page.total,
    has_more: outcome.page.has_more,
    notices: outcome.page.notices,
  });
}
