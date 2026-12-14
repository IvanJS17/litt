/**
 * What the client's own MCP (`/client-mcp`, C7-6; docs/client-accounts.md, docs/mcp-server.md) asks of the client library. The MCP is a
 * fourth door of the SAME assistant core (door `mcp`), acting for the lawyer who created the client's account exactly as the portal does:
 * the pieces, the monthly cap shared with the portal and WhatsApp, the escalation, the record and the «unavailable» path are not written
 * again here. What is the MCP's own:
 *
 *   - the standing of the connection's account NOW (`getClientMcpStanding`): usable (not removed, not past 12 months, not closed, the firm's
 *     switch on, the matter not archived) and the current client terms accepted. Asked of the database on every call, never remembered;
 *   - one question a day: the AI client cannot be asked for a message id, so the id is made from the question itself. The same question
 *     (normalized) from the same account on the same day (Mexico City) is the same send: it finds the record the first one made and
 *     answers from it, with no second model call, no second place of the cap and no second request.
 */

import crypto from "node:crypto";
import type { ClientPortalAnswer } from "@mike/contracts";
import { failure, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isClientAccountUsable } from "./client-library.accounts";
import { askDonnaAsClient } from "./client-library.portal.ask";
import { hasAccountAcceptedCurrentTerms } from "./client-library.sessions";
import type { AssistantDeps } from "./client-library.assistant";
import { CLIENT_QUESTION_REQUIRED_CODE } from "./client-library.assistant.shared";

export type ClientMcpStanding =
  | { usable: false }
  | { usable: true; accountId: string; matterId: string; projectId: string; organizationId: string; termsAccepted: boolean };

/** Whether the account may use its connection now, and whether it accepted the current client terms. THROWS on a failed read (the caller fails closed). */
export async function getClientMcpStanding(db: Db, accountId: string, now: Date = new Date()): Promise<ClientMcpStanding> {
  const usable = await isClientAccountUsable(db, accountId, now);
  if (!usable.usable) return { usable: false };
  return {
    usable: true,
    accountId,
    matterId: usable.matterId,
    projectId: usable.projectId,
    organizationId: usable.organizationId,
    termsAccepted: await hasAccountAcceptedCurrentTerms(db, accountId),
  };
}

/** The question as it is compared for «the same question»: compatibility form, lower case, one space between words. */
export function normalizedQuestion(question: string): string {
  return question.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The day, in Mexico City, an instant falls in (the firm's own calendar day). */
export function mexicoCityDay(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
}

/**
 * The send key of a question: `<accountId>:<sha256(normalized question)>:<day>`, made into a UUID (version 4 shaped) so it is the
 * record's own `client_message_id` and the account's unique index makes a repeat find the first.
 */
export function mcpQuestionMessageId(accountId: string, question: string, now: Date): string {
  const key = `${accountId}:${crypto.createHash("sha256").update(normalizedQuestion(question), "utf8").digest("hex")}:${mexicoCityDay(now)}`;
  const bytes = crypto.createHash("sha256").update(key, "utf8").digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The client asks Donna through their own AI (door `mcp`). The same answer shape as the portal: text and pieces, never a reason or a request. */
export async function askDonnaViaMcp(
  db: Db,
  input: { accountId: string; question: unknown; locale?: unknown; now?: Date },
  deps: AssistantDeps = {},
): Promise<ServiceResult<ClientPortalAnswer>> {
  const now = input.now ?? new Date();
  if (typeof input.question !== "string" || input.question.trim() === "")
    return failure("validation", "Write the question to ask.", CLIENT_QUESTION_REQUIRED_CODE);
  return askDonnaAsClient(
    db,
    { accountId: input.accountId, question: input.question, clientMessageId: mcpQuestionMessageId(input.accountId, input.question, now), locale: input.locale, now, door: "mcp" },
    deps,
  );
}
