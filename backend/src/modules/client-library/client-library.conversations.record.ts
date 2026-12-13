/**
 * What became of the reply a door sent for a question of the client (docs/client-library.md, «Conversaciones con Donna»).
 *
 * The question's event (`client_assistant_events`) is written BEFORE the client is told anything, so the outcome of the send cannot be
 * on it: it is a second insert-only row (`client_assistant_deliveries`) that points at the event, never an update. It keeps the exact text
 * that was sent, or, when nothing was sent, the text that would have been and why (a check that no longer held, or a send that failed after
 * its tries). A reply with no such row (the process stopped between the send and this write) reads as «sin confirmar».
 *
 * The text is never logged. A row that cannot be written is reported without it and never stops the door: the client has been told
 * already, and the read says the outcome is not confirmed.
 */

import { AppError } from "../../lib/appError";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { recordedText } from "./client-library.assistant.shared";

export type DonnaDeliveryInput = {
  matterId: string;
  eventId: string;
  /** The outcome: sent, or not sent with the code of the reason. */
  outcome: { status: "sent" } | { status: "not_sent"; reason: string };
  /** The exact text that was sent, or that would have been. */
  text: string;
  now?: Date;
};

/** The reason a reply was not sent, as the record keeps it: lower-case letters and underscores, at most 64 (the column's own check). */
export function deliveryReasonCode(reason: string): string {
  let code = "";
  for (const ch of reason.toLowerCase().slice(0, 64)) {
    const letter = ch >= "a" && ch <= "z";
    if (letter) code += ch;
    else if (code !== "" && !code.endsWith("_")) code += "_";
  }
  code = code.endsWith("_") ? code.slice(0, -1) : code;
  return code === "" ? "unknown" : code;
}

/** Appends what became of a reply. Returns whether the row is written; never throws. */
export async function recordDonnaDelivery(db: Db, input: DonnaDeliveryInput): Promise<boolean> {
  try {
    const { error } = await db.from("client_assistant_deliveries").insert({
      matter_id: input.matterId,
      event_id: input.eventId,
      status: input.outcome.status,
      reason: input.outcome.status === "not_sent" ? deliveryReasonCode(input.outcome.reason) : null,
      reply_text: recordedText(input.text.slice(0, 2_000)),
      created_at: (input.now ?? new Date()).toISOString(),
    });
    if (error) throw error;
    return true;
  } catch (error) {
    reportError(new AppError("client_assistant.delivery_not_recorded", "[client-assistant] the outcome of a reply could not be recorded", { cause: error }), {
      tags: { operation: "client_assistant.delivery" },
    });
    return false;
  }
}
