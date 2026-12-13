/**
 * The group door of Donna's client assistant (docs/whatsapp.md, «Donna responde en este grupo»; docs/client-library.md).
 *
 * The WhatsApp module only used to receive. This is the one place it also SENDS, and only when ALL of these hold:
 *   - the matter bound to the group is an open private retainer and a lawyer turned the switch ON (off by default);
 *   - the message MENTIONS the linked account (its phone-number id or its LID, `contextInfo.mentionedJid`) or REPLIES to a
 *     message Donna sent in that group (the quoted id is one this door sent). Any other message follows W-3 as today;
 *   - the sender is a person the lawyers authorized (a LID is turned into the phone number through WhatsApp's own mapping;
 *     one that cannot be turned is not authorized), and the group is under its bound of replies for the hour.
 * Everything that decides whether the door may SEND is decided in `plan`, before anything is stored for it or queued: a sender who
 * is not authorized (or expired, or an unresolved LID) gets no reply of any kind and the message is W-3's exactly as before.
 * An authorized question runs `answerClientQuestion`, the very core of «Probar como cliente», as the person who assigned the
 * group. What goes back to the group is the answer with its citations, or the fixed phrase of a hand-over: never an
 * internal detail. A message the door handles is marked `donna_state = 'handled'`, so the batch does not also turn it into
 * a W-3 petition; one the door does not handle (not authorized, no access, nothing to do) is released and waits for W-3.
 *
 * The send happens here, in the worker process (the API never loads the library), AFTER the result is recorded. The reply is
 * kept in `whatsapp_donna_replies` (one row per message: at most one reply per message), a failed send is tried a bounded
 * number of times and recorded, and the model is never asked again for a retry.
 */

import { createHash } from "node:crypto";
import { AppError } from "../../lib/appError";
import { recordAudit } from "../../lib/audit";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { envInt } from "../../lib/runtimeConfig";
import { hashWhatsappSender } from "../../lib/whatsappSender";
import {
  answerClientQuestion,
  doorAnswerReply,
  escalationClientReply,
  escalateClientQuestion,
  isAuthorizedClientSender,
  isWhatsappDoorOn,
  type ReplyLocale,
} from "../client-library/client-library.service";
import { checkIntakeTarget } from "../requests/requests.service";
import { unwrap, type ParsedMessage } from "./whatsapp.message";
import { DOOR_SEND_ATTEMPTS, DOOR_SEND_BACKOFF_MS, type WaDoorTools, type WaIncoming } from "./whatsapp.shared";

const UNIQUE_VIOLATION = "23505";
const PN_SERVER = "@s.whatsapp.net";

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** A WhatsApp id without its device part (`5215500000001:12@s.whatsapp.net` → `5215500000001@s.whatsapp.net`). */
export function bareJid(jid: string | undefined | null): string {
  return (jid ?? "").replace(/:\d+(?=@)/, "");
}

// ─── Is the message for Donna? ─────────────────────────────────────────────

export type Addressing = { mention: boolean; quotedId: string | null };

/** The context of a message of any kind the door reads (text, caption, file, voice), looked for through the library's wrappers. */
function contextOf(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  const content = unwrap(raw.message);
  if (!content) return null;
  for (const key of ["extendedTextMessage", "imageMessage", "documentMessage", "audioMessage", "videoMessage"]) {
    const part = content[key];
    if (isRecord(part) && isRecord(part.contextInfo)) return part.contextInfo;
  }
  return null;
}

/**
 * Whether the message mentions one of the linked account's own ids, and which message it quotes. Pure: compares only the
 * `mentionedJid` list and the quoted id, with the device part removed. The quoted message must also be one the door sent
 * (checked against the sent replies by `plan`); the quoted author alone proves nothing, the firm's phone speaks as this number too.
 */
export function addressedTo(raw: unknown, ownIds: readonly string[]): Addressing {
  const context = contextOf(raw);
  if (!context) return { mention: false, quotedId: null };
  const own = new Set(ownIds.map(bareJid).filter((id) => id !== ""));
  const mentioned = Array.isArray(context.mentionedJid) ? context.mentionedJid : [];
  const mention = mentioned.some((jid) => typeof jid === "string" && own.has(bareJid(jid)));
  const quotedId = isRecord(context.quotedMessage) && str(context.stanzaId) ? str(context.stanzaId).slice(0, 128) : null;
  return { mention, quotedId };
}

/**
 * The phone-number id of the person who wrote, hashed the way the authorized list is. A sender delivered as a LID is turned
 * into its phone number: first from the message's own alternate id, then through the library's LID mapping. Null when it
 * cannot be (then the person is not authorized).
 */
export async function senderPhoneJid(raw: unknown, tools: Pick<WaDoorTools, "resolvePn">): Promise<string | null> {
  if (!isRecord(raw) || !isRecord(raw.key)) return null;
  const participant = str(raw.key.participant) || str(raw.participant);
  if (participant.endsWith(PN_SERVER)) return bareJid(participant);
  if (!participant.endsWith("@lid")) return null;
  const alt = bareJid(str(raw.key.participantAlt));
  if (alt.endsWith(PN_SERVER)) return alt;
  try {
    const mapped = bareJid(await tools.resolvePn(participant));
    return mapped.endsWith(PN_SERVER) ? mapped : null;
  } catch {
    return null;
  }
}

/** The question as the client wrote it: our own mention (`@<digits>`) taken out, whitespace folded. */
export function questionOf(text: string, ownIds: readonly string[]): string {
  let out = text;
  for (const id of ownIds) {
    const user = bareJid(id).split("@")[0] ?? "";
    if (user) out = out.split(`@${user}`).join(" ");
  }
  return out.replace(/\s+/g, " ").trim();
}

// ─── The door ──────────────────────────────────────────────────────────────

export type DoorPlan = {
  orgId: string;
  groupJid: string;
  projectId: string;
  matterId: string;
  /** The member everything runs for: the one who assigned the group (the same person W-3 acts for). */
  askedBy: string;
  /** The W-3 hash of the authorized person who wrote (the phone number's hash, never the number). */
  senderHash: string;
  waMessageId: string;
};

/** The most replies the door sends to one group in an hour: an authorized person cannot drive unbounded sends. Over it, the message is W-3's. */
export const DEFAULT_DOOR_REPLIES_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

export type DoorDeps = {
  db: Db;
  answer?: typeof answerClientQuestion;
  authorized?: typeof isAuthorizedClientSender;
  /** The language of what the client is told. The firm has no such setting yet, so it is Spanish (docs/client-library.md). */
  locale?: (target: { orgId: string; projectId: string }) => ReplyLocale;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
};

export type DonnaDoor = {
  /** Null when the message is not the door's (not addressed, switch off, matter not open…): W-3 handles it exactly as before. */
  plan(target: { orgId: string; groupJid: string; projectId: string }, incoming: WaIncoming, message: ParsedMessage): Promise<DoorPlan | null>;
  /** Handles a planned message after the sink stored it. Never throws. */
  run(plan: DoorPlan, incoming: WaIncoming, message: ParsedMessage): Promise<void>;
};

export function createDonnaDoor(deps: DoorDeps): DonnaDoor {
  const answer = deps.answer ?? answerClientQuestion;
  const authorized = deps.authorized ?? isAuthorizedClientSender;
  const localeOf = deps.locale ?? (() => "es-MX" as const);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => new Date());

  async function plan(target: { orgId: string; groupJid: string; projectId: string }, incoming: WaIncoming, message: ParsedMessage): Promise<DoorPlan | null> {
    try {
      if (message.fromMe || !incoming.door) return null;
      const addressing = addressedTo(incoming.raw, incoming.door.ownIds);
      if (!addressing.mention && !addressing.quotedId) return null;

      const { data: groupData, error: groupError } = await deps.db
        .from("whatsapp_groups")
        .select("assigned_by, project_id")
        .eq("org_id", target.orgId)
        .eq("group_jid", target.groupJid)
        .maybeSingle();
      if (groupError) throw groupError;
      const group = groupData as { assigned_by: string | null; project_id: string | null } | null;
      if (!group?.assigned_by || group.project_id !== target.projectId) return null;

      const { data: matterData, error: matterError } = await deps.db.from("matters").select("id, is_retainer, visibility, status").eq("project_id", target.projectId).maybeSingle();
      if (matterError) throw matterError;
      const matter = matterData as { id: string; is_retainer: boolean | null; visibility: string | null; status: string | null } | null;
      // An archived or closed matter is silent: W-3 treats it as it always did.
      if (!matter || matter.is_retainer !== true || matter.visibility !== "private" || matter.status !== "open") return null;
      if (!(await isWhatsappDoorOn(deps.db, matter.id))) return null;

      if (!addressing.mention) {
        // A reply counts only when it quotes a message this door sent in this group.
        const { data: sent, error: sentError } = await deps.db
          .from("whatsapp_donna_replies")
          .select("id")
          .eq("org_id", target.orgId)
          .eq("group_jid", target.groupJid)
          .eq("sent_wa_message_id", addressing.quotedId!)
          .eq("status", "sent")
          .limit(1);
        if (sentError) throw sentError;
        if (((sent ?? []) as unknown[]).length === 0) return null;
      }

      // Who wrote: only a person the lawyers authorized (not removed, not expired) is ever answered. Not listed, expired or a LID
      // that cannot be turned into a number: the door does nothing at all (no reply, no row, no state) and W-3 keeps the message.
      const phone = await senderPhoneJid(incoming.raw, incoming.door);
      if (!phone) return null;
      const senderHash = hashWhatsappSender(target.orgId, phone);
      if (!(await authorized(deps.db, target.projectId, senderHash, now()))) return null;

      // A bound on what one group can be sent in an hour (failed ones count: they were tried). Over it, no reply: W-3 as today.
      const since = new Date(now().getTime() - HOUR_MS).toISOString();
      const { data: recent, error: recentError } = await deps.db
        .from("whatsapp_donna_replies")
        .select("id")
        .eq("org_id", target.orgId)
        .eq("group_jid", target.groupJid)
        .gte("created_at", since)
        .limit(envInt("WHATSAPP_DOOR_REPLIES_PER_HOUR", DEFAULT_DOOR_REPLIES_PER_HOUR));
      if (recentError) throw recentError;
      if (((recent ?? []) as unknown[]).length >= envInt("WHATSAPP_DOOR_REPLIES_PER_HOUR", DEFAULT_DOOR_REPLIES_PER_HOUR)) return null;

      return { ...target, matterId: matter.id, askedBy: group.assigned_by, senderHash, waMessageId: message.waMessageId };
    } catch (error) {
      // Fails closed: the door does nothing, W-3 goes on as before.
      reportError(new AppError("whatsapp.door_plan_failed", "[whatsapp] the group door could not decide", { cause: error }), { tags: { operation: "whatsapp.door.plan" } });
      return null;
    }
  }

  const setState = async (p: DoorPlan, state: "handled" | null) => {
    const { error } = await deps.db
      .from("whatsapp_messages")
      .update({ donna_state: state })
      .eq("org_id", p.orgId)
      .eq("group_jid", p.groupJid)
      .eq("wa_message_id", p.waMessageId)
      .eq("donna_state", "processing");
    if (error) throw error;
  };

  /** Keeps the reply, then sends it, a few times at most. Nothing here asks the model. Never throws. */
  async function deliver(p: DoorPlan, tools: WaDoorTools, kind: string, text: string): Promise<void> {
    let rowId: string | null = null;
    try {
      const { data, error } = await deps.db
        .from("whatsapp_donna_replies")
        .insert({ org_id: p.orgId, group_jid: p.groupJid, project_id: p.projectId, wa_message_id: p.waMessageId, status: "pending", reply_text: text, attempts: 0, created_at: now().toISOString() })
        .select("id")
        .single();
      // One reply per message: a message that already has one gets no second.
      if (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) return;
        throw error;
      }
      rowId = (data as { id: string }).id;
    } catch (error) {
      reportError(new AppError("whatsapp.door_reply_not_kept", "[whatsapp] a reply could not be kept, so it was not sent", { cause: error }), { tags: { operation: "whatsapp.door.keep" } });
      return;
    }

    let sentId: string | null = null;
    let attempts = 0;
    let delivered = false;
    while (attempts < DOOR_SEND_ATTEMPTS && !delivered) {
      attempts += 1;
      try {
        sentId = await tools.reply(text);
        delivered = true;
      } catch {
        await deps.db.from("whatsapp_donna_replies").update({ attempts, updated_at: now().toISOString() }).eq("id", rowId);
        if (attempts < DOOR_SEND_ATTEMPTS) await sleep(DOOR_SEND_BACKOFF_MS * attempts);
      }
    }
    try {
      await deps.db
        .from("whatsapp_donna_replies")
        .update(
          delivered
            ? { status: "sent", reply_text: null, attempts, sent_wa_message_id: sentId ?? `sent:${rowId}`, updated_at: now().toISOString() }
            : { status: "failed", reply_text: null, attempts, updated_at: now().toISOString() },
        )
        .eq("id", rowId)
        .eq("status", "pending");
      if (!delivered)
        reportError(new AppError("whatsapp.door_send_failed", "[whatsapp] a reply to the group could not be sent"), { tags: { operation: "whatsapp.door.send" } });
      await recordAudit(deps.db, {
        userId: p.askedBy,
        orgId: p.orgId,
        action: "whatsapp.donna_replied",
        surface: "organization",
        projectId: p.projectId,
        detail: { org_id: p.orgId, project_id: p.projectId, kind, outcome: delivered ? "sent" : "failed", attempts },
      });
    } catch (error) {
      reportError(new AppError("whatsapp.door_reply_not_recorded", "[whatsapp] the outcome of a reply could not be recorded", { cause: error }), { tags: { operation: "whatsapp.door.record" } });
    }
  }

  async function run(p: DoorPlan, incoming: WaIncoming, message: ParsedMessage): Promise<void> {
    const tools = incoming.door;
    if (!tools) return;
    const locale = localeOf(p);
    const release = async () => {
      try {
        await setState(p, null);
      } catch (error) {
        reportError(new AppError("whatsapp.door_release_failed", "[whatsapp] a message of the group door could not be released", { cause: error }), { tags: { operation: "whatsapp.door.release" } });
      }
    };
    try {
      // 1. The member the work is done for must still be able to write in the matter: if not, nothing is answered and W-3 waits as today.
      const access = await checkIntakeTarget(deps.db, { matterId: p.matterId, projectId: p.projectId, userId: p.askedBy });
      if (!access.ok) {
        if (access.kind === "error") throw access.error;
        await release();
        return;
      }

      // 2. Only text is read. A picture, a voice note, a file, or a mention with no question is handed to the lawyer like any
      //    question the pieces cannot answer: ONE request (a retried message makes no second), the fixed phrase, and no model.
      const question = message.kind === "text" ? questionOf(message.text, tools.ownIds) : "";
      if (question === "") {
        const noun = message.kind === "image" ? "imagen" : message.kind === "voice" ? "nota de voz" : message.kind === "file" ? "archivo" : "mención sin pregunta";
        const text = `[${noun}]${message.kind !== "text" && message.text ? ` ${message.text}` : ""}`.slice(0, 1_500);
        const handed = await escalateClientQuestion({
          db: deps.db,
          projectId: p.projectId,
          question: text,
          reason: "no_piece",
          urgent: false,
          door: "whatsapp",
          sender: { userId: p.askedBy },
          messageId: p.waMessageId,
          senderHash: p.senderHash,
          locale,
          now: now(),
        });
        // The record of the result, as the core writes it for a question: recorded before the client is told.
        const { error: eventError } = await deps.db.from("client_assistant_events").insert({
          matter_id: p.matterId,
          door: "whatsapp",
          asked_by_user_id: p.askedBy,
          result: "escalated",
          reason: "no_piece",
          urgent: false,
          cited: [],
          request_id: handed.requestId,
          question_sha256: createHash("sha256").update(text, "utf8").digest("hex"),
          question_chars: [...text].length,
          sender_hash: p.senderHash,
          created_at: now().toISOString(),
        });
        if (eventError) throw new Error("Client assistant record failed", { cause: eventError });
        await setState(p, "handled");
        await deliver(p, tools, "escalated_no_text", handed.reply);
        return;
      }

      // 4. The core, the same as «Probar como cliente», from this door.
      const result = await answer({
        db: deps.db,
        projectId: p.projectId,
        question,
        door: "whatsapp",
        askedBy: { userId: p.askedBy },
        messageId: p.waMessageId,
        senderHash: p.senderHash,
        now: now(),
      });
      // The scope was lost between the checks: nothing was made and nothing is said. W-3 goes on as it would have.
      if (result.kind === "escalated" && !result.requestId) {
        await release();
        return;
      }
      // Handled from here: the answer is recorded (or the one request made), so the batch must not make a second one.
      await setState(p, "handled");
      if (result.kind === "answered") await deliver(p, tools, "answered", doorAnswerReply(result.text, result.citations, locale));
      else await deliver(p, tools, "escalated", escalationClientReply(result.urgent, locale));
    } catch (error) {
      reportError(new AppError("whatsapp.door_failed", "[whatsapp] the group door failed on a message", { cause: error }), { tags: { operation: "whatsapp.door.run" } });
      // Not handled: the message keeps its W-3 course. (If the core already made the request, a failure here left it handled above.)
      await release();
    }
  }

  return { plan, run };
}
