// «Revisar fundamentos»: the person asks ContextLex MX to check the legal
// citations of one document. It is a button, never a tool of the assistant.
//
// The whole text of the document goes to ContextLex MX (and counts against the
// firm's own ContextLex MX quota), so nothing is sent until the request says
// the person saw that notice (`confirmed: true`). The call uses the person's
// own connection. The answer goes back to the client and is not stored; what
// is kept is a record in the person's activity that a document was sent, with
// its size and no content. A citation carries no article text: it carries the
// id the document panel opens it with (see sourceDocuments.contextlex.ts).

import type { LegalSourceFailure, ReviewFoundationsResult, ReviewedFoundation } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import {
  CONTEXTLEX_ENTRY,
  CONTEXTLEX_SOURCE_ID,
  configuredLegalSources,
  legalSourcesEnabledFor,
} from "../../lib/legalSources";
import { executeMcpToolOnServer } from "../../lib/mcpConnectors";
import { teamOrgIdOf } from "../../lib/personalOrgs";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { readStoredDocumentText } from "../documents/documents.service";
import { contextLexDocumentId } from "./sourceDocuments.contextlex";

export const REVIEW_FOUNDATIONS_TOOL = "review_foundations";
/** The longest text ContextLex MX's review accepts; a longer document is refused, never cut. */
export const REVIEW_MAX_CHARS = CONTEXTLEX_ENTRY.argumentLimits[REVIEW_FOUNDATIONS_TOOL].text;
export const REVIEW_NOT_CONFIRMED_CODE = "review_not_confirmed";
export const REVIEW_TOO_LARGE_CODE = "review_text_too_large";
export const REVIEW_TEXT_UNAVAILABLE_CODE = "review_text_unavailable";
export const REVIEW_TOO_MANY_CITATIONS_CODE = "review_too_many_citations";

const MAX_CITATIONS_SHOWN = 500;
const STATUSES = new Set(["verified", "misattributed", "not_found", "ambiguous", "not_in_corpus"]);
const VERDICTS = new Set(["yes", "no", "doubtful"]);

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : null;
}
function short(value: unknown, max: number): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text.length <= max ? text : null;
}

function payloadOf(result: unknown): RecordValue | null {
  const root = record(result);
  const structured = record(root?.structuredContent);
  if (structured) return structured;
  for (const block of Array.isArray(root?.content) ? root.content : []) {
    const value = record(block);
    if (value?.type !== "text" || typeof value.text !== "string") continue;
    try {
      const parsed = record(JSON.parse(value.text));
      if (parsed) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function reviewedCitation(raw: unknown, index: number, connectorId: string): ReviewedFoundation {
  const item = record(raw) ?? {};
  const written = record(item.citation);
  const supports = record(item.supports);
  const provision = record(item.provision);
  const version = record(item.version);
  const status = STATUSES.has(String(item.status))
    ? (item.status as ReviewedFoundation["status"])
    : "ambiguous";
  const verdict = VERDICTS.has(String(supports?.verdict))
    ? (supports?.verdict as ReviewedFoundation["verdict"])
    : "not_checked";
  const confidence = typeof supports?.confidence === "number" ? supports.confidence : null;
  const eid = short(provision?.eid, 500);
  const uri = short(provision?.uri, 2_048);
  const suffix = eid ? `/~${eid}` : null;
  // A provision's uri is `{expression}/~{eid}`; the panel reads it by both.
  const expression = uri && suffix && uri.endsWith(suffix) ? uri.slice(0, -suffix.length) : null;
  return {
    id: typeof item.id === "number" && Number.isInteger(item.id) ? item.id : index + 1,
    citation: short(written?.text, 500) ?? "",
    status,
    law: short(record(item.law)?.official_title, 300),
    article: short(written?.article, 80),
    version: version
      ? {
          effective_from: short(version.effective_from, 40),
          differs_from_current: version.differs_from_current === true,
        }
      : null,
    verdict,
    confidence,
    // A person reads what ContextLex MX flags, and anything it did not confirm.
    review: item.review !== false || status !== "verified" || verdict !== "yes" || !!record(item.mark),
    document_id:
      expression && eid && expression.length > 0
        ? contextLexDocumentId(connectorId, expression, eid)
        : null,
  };
}

function unavailable(failureKind: LegalSourceFailure): ServiceResult<ReviewFoundationsResult> {
  return ok({ status: "unavailable", failure: failureKind });
}

/** Whether the workspace may offer the button: a source named by the deployment and switched on. */
export async function reviewFoundationsOffered(
  db: Db,
  userId: string,
  teamOrgId: string | null,
): Promise<boolean> {
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  return !!source && (await legalSourcesEnabledFor(db, userId, teamOrgId));
}

type SendArgs = {
  userId: string;
  userEmail?: string | null;
  teamOrgId: string | null;
  text: string;
  surface: "document" | "word";
  documentId?: string;
};

async function sendForReview(db: Db, args: SendArgs): Promise<ServiceResult<ReviewFoundationsResult>> {
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  if (!source) return failure("not_found", "Legal source not available");
  const characters = args.text.length;
  let sent: Awaited<ReturnType<typeof executeMcpToolOnServer>>;
  try {
    sent = await executeMcpToolOnServer(
      { userId: args.userId, orgId: args.teamOrgId },
      {
        serverUrl: source.url,
        toolName: REVIEW_FOUNDATIONS_TOOL,
        arguments: { text: args.text },
        userInitiated: true,
      },
      db,
    );
  } catch {
    return unavailable("failed");
  }
  if (!sent || sent.event.failure === "not_connected") return unavailable("not_connected");

  // The text left LiTT: record that it did, with its size and never its content.
  await recordAudit(db, {
    userId: args.userId,
    userEmail: args.userEmail ?? null,
    orgId: args.teamOrgId,
    action: "document.foundations_review_sent",
    status: sent.event.status === "ok" ? "completed" : "failed",
    surface: args.surface,
    documentId: args.documentId ?? null,
    detail: { source: CONTEXTLEX_SOURCE_ID, characters },
  });

  if (sent.event.status !== "ok" || !sent.call) {
    if (sent.event.failure) return unavailable(sent.event.failure);
    // The service said no to this request itself (not a fault of the service).
    if (/too_many_citations/.test(sent.event.error ?? "")) {
      return failure(
        "unprocessable",
        "The document has more citations than ContextLex MX reviews at once.",
        REVIEW_TOO_MANY_CITATIONS_CODE,
      );
    }
    return unavailable("failed");
  }
  const payload = payloadOf(sent.call.result);
  const citations = Array.isArray(payload?.citations) ? payload.citations : null;
  if (!payload || !citations) return unavailable("failed");
  const reviewed = citations
    .slice(0, MAX_CITATIONS_SHOWN)
    .map((raw, index) => reviewedCitation(raw, index, sent.call!.connectorId));
  return ok({
    status: "reviewed",
    characters,
    needs_review: reviewed.filter((item) => item.review).length,
    partial: Array.isArray(payload.degraded) && payload.degraded.length > 0,
    citations: reviewed,
  });
}

function refuseUnlessConfirmed(confirmed: unknown): ServiceResult<never> | null {
  return confirmed === true
    ? null
    : failure(
        "validation",
        "Confirm that the whole text is sent to ContextLex MX before it is reviewed.",
        REVIEW_NOT_CONFIRMED_CODE,
      );
}

function refuseTooLarge(length: number): ServiceResult<never> | null {
  return length > REVIEW_MAX_CHARS
    ? failure(
        "unprocessable",
        `The text is longer than the ${REVIEW_MAX_CHARS} characters ContextLex MX reviews.`,
        REVIEW_TOO_LARGE_CODE,
      )
    : null;
}

/** The text of the document the Word add-in has open (personal workspace, as its chat). */
export async function reviewWordText(
  db: Db,
  args: { userId: string; userEmail?: string | null; text: unknown; confirmed: unknown },
): Promise<ServiceResult<ReviewFoundationsResult>> {
  const unconfirmed = refuseUnlessConfirmed(args.confirmed);
  if (unconfirmed) return unconfirmed;
  if (typeof args.text !== "string" || !args.text.trim()) {
    return failure("validation", "The document has no text to review.");
  }
  const tooLarge = refuseTooLarge(args.text.length);
  if (tooLarge) return tooLarge;
  if (!(await reviewFoundationsOffered(db, args.userId, null))) {
    return failure("not_found", "Legal source not available");
  }
  return sendForReview(db, { ...args, text: args.text, teamOrgId: null, surface: "word" });
}

/** The workspace a stored document belongs to, or null when it is not readable now. */
async function readableDocument(
  db: Db,
  args: { userId: string; userEmail?: string | null; documentId: string },
): Promise<
  | { ok: true; teamOrgId: string | null; versionId: string }
  | { ok: false; error?: unknown }
> {
  const { data, error } = await db
    .from("documents")
    .select("id, org_id, current_version_id, archived_at, trashed_at")
    .eq("id", args.documentId)
    .maybeSingle();
  if (error) return { ok: false, error };
  const row = data as { org_id: string | null; current_version_id: string | null; archived_at: string | null; trashed_at: string | null } | null;
  if (!row || row.archived_at || row.trashed_at || !row.current_version_id) return { ok: false };
  return { ok: true, teamOrgId: await teamOrgIdOf(db, row.org_id), versionId: row.current_version_id };
}

/** Whether the button is offered on this document: readable by the person now, and the source is on in its workspace. */
export async function documentReviewOffered(
  db: Db,
  args: { userId: string; userEmail?: string | null; documentId: string },
): Promise<ServiceResult<{ available: boolean }>> {
  const document = await readableDocument(db, args);
  if (!document.ok) return document.error ? internalFailure(document.error) : failure("not_found", "Document not found");
  return ok({ available: await reviewFoundationsOffered(db, args.userId, document.teamOrgId) });
}

/** A stored document, read with the person's own access at the moment they press the button. */
export async function reviewDocumentFoundations(
  db: Db,
  args: { userId: string; userEmail?: string | null; documentId: string; confirmed: unknown },
): Promise<ServiceResult<ReviewFoundationsResult>> {
  const unconfirmed = refuseUnlessConfirmed(args.confirmed);
  if (unconfirmed) return unconfirmed;
  const document = await readableDocument(db, args);
  if (!document.ok) return document.error ? internalFailure(document.error) : failure("not_found", "Document not found");
  if (!(await reviewFoundationsOffered(db, args.userId, document.teamOrgId))) {
    return failure("not_found", "Legal source not available");
  }
  let stored: Awaited<ReturnType<typeof readStoredDocumentText>>;
  try {
    // The read asks the database whether this person may open the document now.
    stored = await readStoredDocumentText(db, {
      userId: args.userId,
      userEmail: args.userEmail,
      documentId: args.documentId,
      versionId: document.versionId,
      offset: 0,
      maxChars: REVIEW_MAX_CHARS,
    });
  } catch (error) {
    return internalFailure(error);
  }
  if (!stored) return failure("not_found", "Document not found");
  const tooLarge = refuseTooLarge(stored.text_length ?? 0);
  if (tooLarge) return tooLarge;
  if (stored.status !== "ready" || !stored.text?.trim()) {
    return failure(
      "conflict",
      "The text of this document is not ready to review.",
      REVIEW_TEXT_UNAVAILABLE_CODE,
    );
  }
  return sendForReview(db, {
    userId: args.userId,
    userEmail: args.userEmail,
    teamOrgId: document.teamOrgId,
    text: stored.text,
    surface: "document",
    documentId: args.documentId,
  });
}
