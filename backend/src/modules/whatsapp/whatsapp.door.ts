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
 * The one other thing sent through this path is the answer a lawyer approved in a «Consulta del cliente» request
 * (`deliverApproved`, driven by `whatsapp.answers.ts`): the API only queues it, and `deliver` does the rest, with the same re-checks.
 *
 * The send happens here, in the worker process (the API never loads the library), AFTER the result is recorded. The reply is
 * kept in `whatsapp_donna_replies` (one row per message: at most one reply per message), a failed send is tried a bounded
 * number of times and recorded, and the model is never asked again for a retry.
 * What became of each reply of the assistant (sent, or not sent and why, with the exact text) is a second insert-only row of the
 * question's record (`client_assistant_deliveries`, docs/client-library.md, «Conversaciones con Donna»); the outbox row above only holds the text while it is sent.
 *
 * The group's bound of replies an hour is exact: `plan` takes the reply's row ('reserved') in ONE database step that counts the
 * hour under a per-group lock (`reserve_whatsapp_donna_reply`), so a burst of messages cannot pass it; the row is filled in when
 * the reply is kept and given back ('released') when nothing is sent. And nothing is sent on what was true when `plan` decided:
 * the model can take a minute, so right before the reply is kept and right before every send the door asks again whether the
 * matter is still open, the switch still on and the sender still authorized (not removed, not expired). If not, nothing is sent,
 * an audit row says so, and the message is W-3's if it had not been handed to the lawyer yet, or stays as that request.
 */

import { createHash, randomUUID } from "node:crypto";
import { AppError } from "../../lib/appError";
import { recordAudit } from "../../lib/audit";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { envInt } from "../../lib/runtimeConfig";
import { hashWhatsappSender } from "../../lib/whatsappSender";
import {
  answerClientQuestion,
  answerSendBlocker,
  doorAnswerReply,
  escalationClientReply,
  escalateClientQuestion,
  isAuthorizedClientSender,
  isWhatsappDoorOn,
  recordDonnaDelivery,
  recordedText,
  type ReplyLocale,
} from "../client-library/client-library.service";
import { checkIntakeTarget } from "../requests/requests.service";
import { unwrap, type ParsedMessage } from "./whatsapp.message";
import { DOOR_SEND_ATTEMPTS, DOOR_SEND_BACKOFF_MS, type WaDoorTools, type WaIncoming } from "./whatsapp.shared";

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

/** What became of one reply `deliver` was given. `blocked`: a check no longer held, so nothing was sent. `lost`: the reply's row was not this door's to send. */
export type DeliverOutcome =
  | { status: "sent"; sentId: string }
  | { status: "blocked"; reason: string; stage: "before_enqueue" | "before_send" }
  | { status: "failed" }
  | { status: "lost" };

export type DonnaDoor = {
  /** Null when the message is not the door's (not addressed, switch off, matter not open…): W-3 handles it exactly as before. */
  plan(target: { orgId: string; groupJid: string; projectId: string }, incoming: WaIncoming, message: ParsedMessage): Promise<DoorPlan | null>;
  /** Handles a planned message after the sink stored it. Never throws. */
  run(plan: DoorPlan, incoming: WaIncoming, message: ParsedMessage): Promise<void>;
  /**
   * Sends the text a lawyer approved, through the very same path as the door's own replies (`deliver`): the reply's reserved row
   * is filled in, every check is asked again right before it is kept and right before every send, a failed send is tried a
   * bounded number of times, and the outcome is recorded on the row. The plan names the outbox key (`answer:<id>`) as its message
   * id. Nothing here asks a model. Never throws.
   */
  deliverApproved(plan: DoorPlan, tools: Pick<WaDoorTools, "reply">, text: string): Promise<DeliverOutcome>;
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

      // A bound on what one group can be sent in an hour (failed ones count: they were tried). The count and the reply's row are ONE
      // step under a per-group lock, so a burst cannot pass the bound. Over it, or a message that already has its row: no reply, W-3 as today.
      const limit = envInt("WHATSAPP_DOOR_REPLIES_PER_HOUR", DEFAULT_DOOR_REPLIES_PER_HOUR);
      const at = now();
      const { data: reserved, error: reserveError } = await deps.db.rpc("reserve_whatsapp_donna_reply", {
        p_org_id: target.orgId,
        p_group_jid: target.groupJid,
        p_project_id: target.projectId,
        p_wa_message_id: message.waMessageId,
        p_since: new Date(at.getTime() - HOUR_MS).toISOString(),
        p_limit: limit,
        p_now: at.toISOString(),
      });
      if (reserveError) throw reserveError;
      if (reserved !== true) return null;

      return { ...target, matterId: matter.id, askedBy: group.assigned_by, senderHash, waMessageId: message.waMessageId };
    } catch (error) {
      // Fails closed: the door does nothing, W-3 goes on as before.
      reportError(new AppError("whatsapp.door_plan_failed", "[whatsapp] the group door could not decide", { cause: error }), { tags: { operation: "whatsapp.door.plan" } });
      return null;
    }
  }

  const setState = async (p: DoorPlan, state: "handled" | null, from: "processing" | "handled" = "processing") => {
    const { error } = await deps.db
      .from("whatsapp_messages")
      .update({ donna_state: state })
      .eq("org_id", p.orgId)
      .eq("group_jid", p.groupJid)
      .eq("wa_message_id", p.waMessageId)
      .eq("donna_state", from);
    if (error) throw error;
  };

  /** The reply's own row, in the state given, moved to another one; the rows touched. Never throws. */
  async function moveReply(p: DoorPlan, from: "reserved" | "pending", patch: Record<string, unknown>): Promise<number> {
    try {
      const { data, error } = await deps.db
        .from("whatsapp_donna_replies")
        .update({ ...patch, updated_at: now().toISOString() })
        .eq("org_id", p.orgId)
        .eq("group_jid", p.groupJid)
        .eq("wa_message_id", p.waMessageId)
        .eq("status", from)
        .select("id");
      if (error) throw error;
      return ((data ?? []) as unknown[]).length;
    } catch (error) {
      reportError(new AppError("whatsapp.door_reply_not_kept", "[whatsapp] a reply row could not be updated", { cause: error }), { tags: { operation: "whatsapp.door.keep" } });
      return 0;
    }
  }

  /**
   * Why the door may NOT reply now, or null when it still may: the matter open, the switch on, the group still the matter's, the
   * sender still authorized (not removed, not expired). A check that cannot be made says no. The question is the library's own
   * (`answerSendBlocker`), the same one asked when a lawyer approves an answer.
   */
  async function whyNot(p: DoorPlan): Promise<string | null> {
    return answerSendBlocker(
      deps.db,
      { matterId: p.matterId, projectId: p.projectId, orgId: p.orgId, groupJid: p.groupJid, senderHash: p.senderHash },
      now(),
      authorized,
    );
  }

  /** The audit row of a reply that was not sent because it was no longer allowed: ids and a code, never the text. */
  async function auditBlocked(p: DoorPlan, kind: string, reason: string, stage: string): Promise<void> {
    await recordAudit(deps.db, {
      userId: p.askedBy,
      orgId: p.orgId,
      action: "whatsapp.donna_reply_blocked",
      surface: "organization",
      projectId: p.projectId,
      detail: { org_id: p.orgId, project_id: p.projectId, matter_id: p.matterId, kind, reason, stage },
    });
  }

  /**
   * Keeps the reply in its reserved row, then sends it, a few times at most. Nothing here asks the model. Never throws.
   * `handedOver`: the message already became a request for the lawyers, so a reply that is not sent leaves it as that request;
   * otherwise it goes back to W-3.
   */
  async function deliver(p: DoorPlan, tools: Pick<WaDoorTools, "reply">, kind: string, text: string, handedOver: boolean, eventId?: string): Promise<DeliverOutcome> {
    const outcome = await attempt(p, tools, kind, text, handedOver);
    // What became of the reply is the record's own second row (insert-only), written after the outcome is known: the exact text, and sent or not (and why).
    // The reply of a lawyer's approved answer has its own record (client_answer_events) and no event of the assistant, so it writes none here.
    if (eventId)
      await recordDonnaDelivery(deps.db, {
        matterId: p.matterId,
        eventId,
        outcome: outcome.status === "sent" ? { status: "sent" } : { status: "not_sent", reason: outcome.status === "blocked" ? outcome.reason : outcome.status === "failed" ? "send_failed" : "reply_not_held" },
        text,
        now: now(),
      });
    return outcome;
  }

  async function attempt(p: DoorPlan, tools: Pick<WaDoorTools, "reply">, kind: string, text: string, handedOver: boolean): Promise<DeliverOutcome> {
    const stop = async (reason: string, stage: string) => {
      await moveReply(p, "pending", { status: "failed", reply_text: null });
      await auditBlocked(p, kind, reason, stage);
      if (!handedOver) await setState(p, null, "handled").catch(() => undefined);
    };
    // Right before the reply is kept: only the row this door reserved for the message can hold it (one reply per message).
    const first = await whyNot(p);
    if (first) {
      await moveReply(p, "reserved", { status: "released" });
      await auditBlocked(p, kind, first, "before_enqueue");
      if (!handedOver) await setState(p, null, "handled").catch(() => undefined);
      return { status: "blocked", reason: first, stage: "before_enqueue" };
    }
    if ((await moveReply(p, "reserved", { status: "pending", reply_text: text, attempts: 0 })) === 0) return { status: "lost" };

    let sentId: string | null = null;
    let attempts = 0;
    let delivered = false;
    while (attempts < DOOR_SEND_ATTEMPTS && !delivered) {
      // Right before every send, not only the first: a retry waits, and what was true then may not be now.
      const why = await whyNot(p);
      if (why) {
        await stop(why, "before_send");
        return { status: "blocked", reason: why, stage: "before_send" };
      }
      attempts += 1;
      try {
        sentId = await tools.reply(text);
        delivered = true;
      } catch {
        await moveReply(p, "pending", { attempts });
        if (attempts < DOOR_SEND_ATTEMPTS) await sleep(DOOR_SEND_BACKOFF_MS * attempts);
      }
    }
    const sentWaId = sentId ?? `sent:${p.waMessageId}`;
    try {
      await moveReply(
        p,
        "pending",
        delivered
          ? { status: "sent", reply_text: null, attempts, sent_wa_message_id: sentWaId }
          : { status: "failed", reply_text: null, attempts },
      );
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
    return delivered ? { status: "sent", sentId: sentWaId } : { status: "failed" };
  }

  async function run(p: DoorPlan, incoming: WaIncoming, message: ParsedMessage): Promise<void> {
    const tools = incoming.door;
    if (!tools) return;
    const locale = localeOf(p);
    // The door runs a message once: only the one that holds the reply's reserved row. A second run of the same message (a process
    // that restarted) finds none and does nothing, so the model is not asked twice for it.
    try {
      const { data: held, error: heldError } = await deps.db
        .from("whatsapp_donna_replies")
        .select("id")
        .eq("org_id", p.orgId)
        .eq("group_jid", p.groupJid)
        .eq("wa_message_id", p.waMessageId)
        .eq("status", "reserved")
        .limit(1);
      if (heldError) throw heldError;
      if (((held ?? []) as unknown[]).length === 0) return;
    } catch (error) {
      reportError(new AppError("whatsapp.door_failed", "[whatsapp] the group door failed on a message", { cause: error }), { tags: { operation: "whatsapp.door.run" } });
      return;
    }
    const release = async () => {
      try {
        await moveReply(p, "reserved", { status: "released" });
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
        // Still allowed? (Nothing is handed over for a sender removed, a switch turned off or a matter closed since the plan.)
        const why = await whyNot(p);
        if (why) {
          await auditBlocked(p, "escalated_no_text", why, "before_request");
          await release();
          return;
        }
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
          groupJid: p.groupJid,
          locale,
          now: now(),
        });
        // The record of the result, as the core writes it for a question: recorded before the client is told.
        const eventId = randomUUID();
        const { error: eventError } = await deps.db.from("client_assistant_events").insert({
          id: eventId,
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
          // The texts, as for any question: what the client wrote (a label for what is not text) and the fixed phrase.
          recorded_texts: true,
          question_text: recordedText(text),
          answer_text: recordedText(handed.reply),
          sender_hash: p.senderHash,
          created_at: now().toISOString(),
        });
        if (eventError) throw new Error("Client assistant record failed", { cause: eventError });
        await setState(p, "handled");
        await deliver(p, tools, "escalated_no_text", handed.reply, true, eventId);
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
        groupJid: p.groupJid,
        now: now(),
      });
      // The scope was lost between the checks: nothing was made and nothing is said. W-3 goes on as it would have.
      if (result.kind === "escalated" && !result.requestId) {
        await release();
        return;
      }
      // Handled from here: the answer is recorded (or the one request made), so the batch must not make a second one.
      await setState(p, "handled");
      if (result.kind === "answered") await deliver(p, tools, "answered", doorAnswerReply(result.text, result.citations, locale), false, result.eventId);
      else await deliver(p, tools, "escalated", escalationClientReply(locale), true, result.eventId);
    } catch (error) {
      reportError(new AppError("whatsapp.door_failed", "[whatsapp] the group door failed on a message", { cause: error }), { tags: { operation: "whatsapp.door.run" } });
      // Not handled: the message keeps its W-3 course. (If the core already made the request, a failure here left it handled above.)
      await release();
    }
  }

  return { plan, run, deliverApproved: (p, tools, text) => deliver(p, tools, "lawyer_answer", text, true) };
}
