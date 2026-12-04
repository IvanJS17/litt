// The check at the end of a turn on every provision a reply cites from a legal
// source: ContextLex MX's own `validate_citation`, run by the server for each
// distinct provision, whatever the model did or did not call. A provision that
// is repealed, that the source holds without text or that it does not find is
// marked on the citation. The source's own answer fills the law's name.
//
// It never throws: a check that cannot run leaves the citation `unchecked`, and
// a source that failed is reported so the answer carries the unverified label.

import type { McpToolEvent, SourceDocument } from "@mike/contracts";
import { CONTEXTLEX_SOURCE_ID, configuredLegalSources } from "../../../lib/legalSources";
import { executeMcpToolOnServer } from "../../../lib/mcpConnectors";
import { teamOrgIdOf } from "../../../lib/personalOrgs";
import type { Db } from "../../../lib/supabase";
import { parseContextLexDocumentId } from "../../source-documents/sourceDocuments.service";

/** Provisions checked in one turn; a reply with more keeps the rest unchecked. */
export const MAX_CHECKS_PER_TURN = 20;

type Check = NonNullable<NonNullable<SourceDocument["legal_source"]>["check"]>;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** What `validate_citation` answered, as the check the citation records. */
export function classifyValidation(payload: Record<string, unknown> | null): {
  check: Check;
  instrument?: string;
} | null {
  if (!payload) return null;
  const status = payload.status;
  if (status === "valid" || status === "observed") {
    return {
      check: "valid",
      ...(typeof payload.instrument === "string" && payload.instrument.trim()
        ? { instrument: payload.instrument.trim().slice(0, 300) }
        : {}),
    };
  }
  if (status !== "not_found") return null;
  const reason = payload.reason;
  if (reason === "provision_repealed" || reason === "instrument_repealed") return { check: "repealed" };
  if (reason === "provision_without_text") return { check: "without_text" };
  return { check: "not_found" };
}

function payloadOf(result: unknown): Record<string, unknown> | null {
  const root = record(result);
  const structured = record(root?.structuredContent);
  if (structured) return structured;
  for (const block of Array.isArray(root?.content) ? root.content : []) {
    const value = record(block);
    if (value?.type !== "text" || typeof value.text !== "string" || value.text.length > 200_000) continue;
    try {
      const parsed = record(JSON.parse(value.text));
      if (parsed) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function withCheck(citation: unknown, check: Check, instrument?: string): unknown {
  const annotation = record(citation);
  const document = record(annotation?.document);
  const info = record(document?.legal_source);
  if (!annotation || !document || !info) return citation;
  const label = typeof document.title === "string" ? document.title.split(" — ")[0] : "";
  const title = instrument && label ? `${label}, ${instrument}` : document.title;
  return {
    ...annotation,
    ...(instrument && typeof annotation.filename === "string" ? { filename: title } : {}),
    document: { ...document, title, legal_source: { ...info, check } },
  };
}

export async function checkLegalSourceCitations(args: {
  citations: unknown[];
  userId: string;
  /** The conversation's organization, if any. */
  orgId: string | null;
  db: Db;
  signal?: AbortSignal;
}): Promise<{ citations: unknown[]; failures: McpToolEvent[] }> {
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  const failures: McpToolEvent[] = [];
  if (!source) return { citations: args.citations, failures };

  // Only a turn that cited a legal source asks which workspace it is in.
  let owner: { userId: string; orgId: string | null } | null = null;
  const outcomes = new Map<string, { check: Check; instrument?: string }>();
  const checked: unknown[] = [];
  for (const citation of args.citations) {
    const document = record(record(citation)?.document);
    const info = record(document?.legal_source);
    if (document?.provider === undefined || info?.source !== CONTEXTLEX_SOURCE_ID || info.kind !== "provision") {
      checked.push(citation);
      continue;
    }
    const work = typeof info.work === "string" ? info.work : null;
    const eid = typeof info.eid === "string" ? info.eid : null;
    const asOf = typeof info.as_of === "string" ? info.as_of : undefined;
    if (!work || !eid || args.signal?.aborted) {
      checked.push(withCheck(citation, "unchecked"));
      continue;
    }
    const key = JSON.stringify([work, eid, asOf ?? null]);
    let outcome = outcomes.get(key);
    if (!outcome) {
      if (outcomes.size >= MAX_CHECKS_PER_TURN) {
        checked.push(withCheck(citation, "unchecked"));
        continue;
      }
      outcome = { check: "unchecked" };
      try {
        const connectorId = parseContextLexDocumentId(String(document.document_id))?.connectorId;
        owner ??= { userId: args.userId, orgId: await teamOrgIdOf(args.db, args.orgId) };
        const result = await executeMcpToolOnServer(
          owner,
          {
            serverUrl: source.url,
            toolName: "validate_citation",
            arguments: { instrument: work, provision: eid, ...(asOf ? { as_of: asOf } : {}) },
            preferConnectorId: connectorId,
          },
          args.db,
        );
        const answer =
          result && result.event.status === "ok"
            ? classifyValidation(payloadOf(result.call?.result))
            : null;
        if (answer) outcome = answer;
        else if (result?.event.failure) failures.push(result.event);
        else if (result) {
          failures.push({ ...result.event, status: "error", failure: "failed" });
        }
      } catch {
        // The check could not run; the citation stays unchecked.
      }
      outcomes.set(key, outcome);
    }
    checked.push(withCheck(citation, outcome.check, outcome.instrument));
  }
  return { citations: checked, failures };
}
