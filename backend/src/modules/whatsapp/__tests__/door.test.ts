import { beforeEach, describe, expect, it, vi } from "vitest";

// Donna's group door (docs/whatsapp.md, «Donna responde en este grupo»), with a fake socket and a fake core: when she is
// mentioned or replied to, who she answers, what is sent, that a message she handles is not also a W-3 petition, and that
// with the switch off or without a mention the messages are stored exactly as before.
const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[], reported: [] as unknown[] }));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
}));
vi.mock("../../../lib/observability/report", () => ({ reportError: (error: unknown) => void h.reported.push(error) }));
vi.mock("../../../lib/aiCallUsage", () => ({ recordAiCallUsage: vi.fn(async () => {}), estimateCostUsd: () => null, meteredCompletion: vi.fn() }));

import { hashWhatsappSender } from "../../../lib/whatsappSender";
import { loadClientQuestions } from "../../requests/requests.intake";
import { escalateClientQuestion } from "../../client-library/client-library.assistant.escalate";
import { ESCALATION_CLIENT_REPLIES } from "../../client-library/client-library.assistant.shared";
import { setWhatsappDoorSwitch } from "../../client-library/client-library.whatsapp";
import type { AnswerClientQuestionInput } from "../../client-library/client-library.assistant";
import type { AssistantResult } from "../../client-library/client-library.assistant.shared";
import { addressedTo, createDonnaDoor, questionOf, senderPhoneJid } from "../whatsapp.door";
import { createBatchRunner, isHandledAtDoor } from "../whatsapp.batch";
import { createWhatsappSink } from "../whatsapp.sink";
import { BATCH_QUIET_MS, DOOR_SEND_ATTEMPTS, type WaDoorTools, type WaIncoming } from "../whatsapp.shared";
import { ADMIN, LAWYER, ORG, OWNER, seedProjects, world } from "./world";

const GROUP = "120363111@g.us";
const OWN = ["5215512345678@s.whatsapp.net", "99887766@lid"];
const CLIENT_PN = "5215500000001@s.whatsapp.net";
const CLIENT_LID = "7770001@lid";
const NOW = Date.parse("2026-12-12T18:00:00Z");

let db: ReturnType<typeof world>;
let P: Awaited<ReturnType<typeof seedProjects>>["P"];
let M: Awaited<ReturnType<typeof seedProjects>>["M"];
let wallClock = NOW;

const answer = vi.fn<(input: AnswerClientQuestionInput) => Promise<AssistantResult>>();
const sleeps: number[] = [];
const doorOf = (extra: Record<string, unknown> = {}) =>
  createDonnaDoor({ db: db.db, answer: answer as never, sleep: async (ms) => void sleeps.push(ms), now: () => new Date(wallClock), ...extra });
const sinkOf = (door?: ReturnType<typeof doorOf>) => createWhatsappSink({ db: db.db, now: () => wallClock, storage: () => true, ...(door ? { door } : {}) });
const target = () => ({ orgId: ORG, groupJid: GROUP, projectId: P.team });

type Tools = WaDoorTools & { replies: string[]; failures: number };
const toolsOf = (map: Record<string, string> = {}): Tools => {
  const tools: Tools = {
    replies: [],
    failures: 0,
    ownIds: OWN,
    resolvePn: vi.fn(async (lid: string) => map[lid] ?? null),
    reply: vi.fn(async (text: string) => {
      if (tools.failures > 0) {
        tools.failures -= 1;
        throw new Error("not sent");
      }
      tools.replies.push(text);
      return `SENT${tools.replies.length}`;
    }),
  };
  return tools;
};

type Opts = { id: string; text?: string; participant?: string; alt?: string; mention?: boolean | string[]; quoted?: string; kind?: "text" | "image"; tools?: Tools };
function incoming(opts: Opts): WaIncoming {
  const context = {
    ...(opts.mention ? { mentionedJid: Array.isArray(opts.mention) ? opts.mention : [OWN[1]] } : {}),
    ...(opts.quoted ? { stanzaId: opts.quoted, participant: OWN[0], quotedMessage: { conversation: "antes" } } : {}),
  };
  const message =
    opts.kind === "image"
      ? { imageMessage: { caption: "", contextInfo: context } }
      : { extendedTextMessage: { text: opts.text ?? "@99887766 ¿Qué incluye mi iguala?", contextInfo: context } };
  return {
    chatJid: GROUP,
    fromMe: false,
    raw: {
      key: { remoteJid: GROUP, id: opts.id, fromMe: false, participant: opts.participant ?? CLIENT_PN, ...(opts.alt ? { participantAlt: opts.alt } : {}) },
      pushName: "Cliente",
      messageTimestamp: Math.floor(wallClock / 1000),
      message,
    },
    ...(opts.tools ? { door: opts.tools } : {}),
  };
}

const states = () => (db.tables.whatsapp_messages ?? []).map((row) => [row.wa_message_id, row.donna_state ?? null]);
const outbox = () => db.tables.whatsapp_donna_replies ?? [];
const requests = () => db.tables.matter_requests ?? [];
const authorize = (createdAt = new Date(NOW - 86_400_000).toISOString()) =>
  (db.tables.client_authorized_events ??= []).push({
    id: crypto.randomUUID(),
    seq: (db.tables.client_authorized_events?.length ?? 0) + 1,
    matter_id: M.team,
    person_id: "00000000-0000-4000-8000-000000000999",
    action: "added",
    person_name: "Ana Cliente",
    role_title: null,
    phone_hashes: [hashWhatsappSender(ORG, CLIENT_PN)],
    phone_last4: "0001",
    actor_user_id: OWNER,
    created_at: createdAt,
  });
const switchOn = async (enabled = true) => {
  const done = await setWhatsappDoorSwitch(db.db, { userId: OWNER, userEmail: null, projectId: P.team, body: { enabled } });
  expect(done.ok).toBe(true);
};
const ANSWERED: AssistantResult = {
  kind: "answered",
  text: "Tu iguala incluye la revisión de contratos con proveedores.",
  citations: [{ documentId: "d1", versionId: "v1", title: "Contrato de iguala", versionNumber: 2 }],
  urgent: false,
};

beforeEach(async () => {
  process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret-for-the-door-suite";
  h.audits = [];
  h.reported = [];
  sleeps.length = 0;
  wallClock = NOW;
  answer.mockReset().mockResolvedValue(ANSWERED);
  db = world({ whatsapp_groups: [], whatsapp_messages: [], whatsapp_days: [], documents: [], client_authorized_events: [] });
  ({ P, M } = await seedProjects(db));
  db.tables.whatsapp_groups!.push({ org_id: ORG, group_jid: GROUP, subject: "Acme", project_id: P.team, matter_id: M.team, assigned_by: OWNER, assigned_at: "2026-12-01T00:00:00Z" });
  authorize();
});

describe("is the message for Donna", () => {
  it("a mention of the phone-number id or of the LID counts, whatever the device; a mention of someone else does not", () => {
    expect(addressedTo(incoming({ id: "a", mention: ["5215512345678:9@s.whatsapp.net"] }).raw, OWN).mention).toBe(true);
    expect(addressedTo(incoming({ id: "b", mention: ["99887766:2@lid"] }).raw, OWN).mention).toBe(true);
    expect(addressedTo(incoming({ id: "c", mention: ["5215599999999@s.whatsapp.net"] }).raw, OWN)).toEqual({ mention: false, quotedId: null });
    expect(addressedTo(incoming({ id: "d" }).raw, OWN)).toEqual({ mention: false, quotedId: null });
  });

  it("names the message a reply quotes", () => {
    expect(addressedTo(incoming({ id: "e", quoted: "SENT1" }).raw, OWN)).toEqual({ mention: false, quotedId: "SENT1" });
  });

  it("the sender: a phone-number id as is; a LID through the message's alternate id or the library's mapping; otherwise nobody", async () => {
    const tools = toolsOf({ [CLIENT_LID]: "5215500000001:7@s.whatsapp.net" });
    expect(await senderPhoneJid(incoming({ id: "f", participant: "5215500000001:4@s.whatsapp.net" }).raw, tools)).toBe(CLIENT_PN);
    expect(await senderPhoneJid(incoming({ id: "g", participant: CLIENT_LID, alt: CLIENT_PN }).raw, tools)).toBe(CLIENT_PN);
    expect(await senderPhoneJid(incoming({ id: "h", participant: CLIENT_LID }).raw, tools)).toBe(CLIENT_PN);
    expect(await senderPhoneJid(incoming({ id: "i", participant: "9999@lid" }).raw, tools)).toBeNull();
    const failing = { resolvePn: async () => Promise.reject(new Error("mapping down")) };
    expect(await senderPhoneJid(incoming({ id: "j", participant: CLIENT_LID }).raw, failing)).toBeNull();
  });

  it("the question is what was written without Donna's own mention", () => {
    expect(questionOf("@99887766 ¿Qué incluye   mi iguala?", OWN)).toBe("¿Qué incluye mi iguala?");
    expect(questionOf("@5215512345678 hola @99887766", OWN)).toBe("hola");
  });
});

describe("a mention in a group whose switch is on", () => {
  it("is answered in the group, with its citations, as the member who assigned the group; the message is handled, not a petition", async () => {
    await switchOn();
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "M1", mention: true, tools }));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer.mock.calls[0]![0]).toMatchObject({
      projectId: P.team,
      question: "¿Qué incluye mi iguala?",
      door: "whatsapp",
      messageId: "M1",
      askedBy: { userId: OWNER },
      senderHash: hashWhatsappSender(ORG, CLIENT_PN),
    });
    expect(tools.replies).toEqual([`${ANSWERED.kind === "answered" ? ANSWERED.text : ""}\n\nFuente: Contrato de iguala (versión 2)`]);
    expect(states()).toEqual([["M1", "handled"]]);
    expect(outbox()).toMatchObject([{ wa_message_id: "M1", status: "sent", sent_wa_message_id: "SENT1", reply_text: null, attempts: 1 }]);
    expect(h.audits.find((event) => event.action === "whatsapp.donna_replied")).toMatchObject({ userId: OWNER, detail: { kind: "answered", outcome: "sent", attempts: 1 } });
    // The audit row never carries the question, the answer or a number.
    expect(JSON.stringify(h.audits)).not.toContain("iguala?");
  });

  it("a reply to a message Donna sent triggers her too; a reply to anyone else's message does not", async () => {
    await switchOn();
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "M1", mention: true, tools }));
    answer.mockClear();
    await sinkOf(doorOf())(target(), incoming({ id: "M2", text: "¿Y el costo?", quoted: "SENT1", tools }));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer.mock.calls[0]![0].question).toBe("¿Y el costo?");
    answer.mockClear();
    await sinkOf(doorOf())(target(), incoming({ id: "M3", text: "ok gracias", quoted: "SOMEONE-ELSES", tools }));
    expect(answer).not.toHaveBeenCalled();
    expect(Object.fromEntries(states())).toEqual({ M1: "handled", M2: "handled", M3: null });
  });

  it("a sender that is not authorized, is expired, or is a LID that cannot be turned into a number gets no reply, no model, and W-3 keeps the message", async () => {
    await switchOn();
    for (const [id, participant, map] of [
      ["U1", "5215599990000@s.whatsapp.net", {}],
      ["U3", "8888@lid", {}],
    ] as const) {
      const tools = toolsOf(map);
      await sinkOf(doorOf())(target(), incoming({ id, participant, mention: true, tools }));
      expect(tools.replies).toEqual([]);
    }
    // Expired: the authorization is over 12 months old.
    db.tables.client_authorized_events!.length = 0;
    authorize(new Date(NOW - 400 * 86_400_000).toISOString());
    const expired = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "U2", mention: true, tools: expired }));
    expect(expired.replies).toEqual([]);
    expect(answer).not.toHaveBeenCalled();
    expect(requests()).toHaveLength(0);
    expect(Object.fromEntries(states())).toEqual({ U1: null, U3: null, U2: null });
    expect(outbox()).toHaveLength(0);
  });

  it("a LID sender that the library maps to an authorized number is answered", async () => {
    await switchOn();
    const tools = toolsOf({ [CLIENT_LID]: "5215500000001:7@s.whatsapp.net" });
    await sinkOf(doorOf())(target(), incoming({ id: "L1", participant: CLIENT_LID, mention: true, tools }));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer.mock.calls[0]![0].senderHash).toBe(hashWhatsappSender(ORG, CLIENT_PN));
    expect(tools.replies).toHaveLength(1);
  });

  it("an escalation makes exactly one request, the client gets the fixed phrase, and a redelivery makes no second request or reply", async () => {
    await switchOn();
    answer.mockImplementation(async (input) => {
      const handed = await escalateClientQuestion({ db: input.db, projectId: input.projectId, question: input.question, reason: "no_piece", urgent: false, door: "whatsapp", sender: input.askedBy, messageId: input.messageId, senderHash: input.senderHash });
      return { kind: "escalated", reason: "no_piece", urgent: false, requestId: handed.requestId! };
    });
    const tools = toolsOf();
    const sink = sinkOf(doorOf());
    await sink(target(), incoming({ id: "E1", mention: true, text: "@99887766 ¿Me conviene renovar?", tools }));
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ origin: "client_donna", client_question: "¿Me conviene renovar?", created_by: OWNER, client_sender_hash: hashWhatsappSender(ORG, CLIENT_PN) });
    // Filed under «Consulta del cliente»; the member who assigned the group stays the creator; the detail says who asked, as the last digits.
    expect(db.tables.matter_request_types!.find((type) => type.id === requests()[0]!.type_id)).toMatchObject({ seed_key: "client_query" });
    expect((await loadClientQuestions(db.db, [String(requests()[0]!.id)])).get(String(requests()[0]!.id))).toEqual({ text: "¿Me conviene renovar?", reason: "no_piece", urgent: false, asked_by_last4: "0001" });
    expect(tools.replies).toEqual([ESCALATION_CLIENT_REPLIES["es-MX"]]);
    expect(states()).toEqual([["E1", "handled"]]);
    // The library delivers the same message again: stored once, nothing is run again.
    await sink(target(), incoming({ id: "E1", mention: true, text: "@99887766 ¿Me conviene renovar?", tools }));
    expect(requests()).toHaveLength(1);
    expect(tools.replies).toHaveLength(1);
    expect(answer).toHaveBeenCalledTimes(1);
    // And even a second run of the door for the same message (a process that restarted) makes no second request or reply.
    const plan = { orgId: ORG, groupJid: GROUP, projectId: P.team, matterId: M.team, askedBy: OWNER, senderHash: hashWhatsappSender(ORG, CLIENT_PN), waMessageId: "E1" };
    await doorOf().run(plan, incoming({ id: "E1", mention: true, text: "@99887766 ¿Me conviene renovar?", tools }), { kind: "text", text: "@99887766 ¿Me conviene renovar?", waMessageId: "E1", fromMe: false } as never);
    expect(requests()).toHaveLength(1);
    expect(tools.replies).toHaveLength(1);
    expect(outbox()).toHaveLength(1);
  });

  it("a firm that archived «Consulta del cliente» gets the request under «Otro», still one", async () => {
    await switchOn();
    answer.mockImplementation(async (input) => {
      const handed = await escalateClientQuestion({ db: input.db, projectId: input.projectId, question: input.question, reason: "no_piece", urgent: false, door: "whatsapp", sender: input.askedBy, messageId: input.messageId });
      return { kind: "escalated", reason: "no_piece", urgent: false, requestId: handed.requestId! };
    });
    await sinkOf(doorOf())(target(), incoming({ id: "E0", mention: true, text: "@99887766 ¿Algo?", tools: toolsOf() }));
    await db.tables.matter_requests!.splice(0);
    for (const type of db.tables.matter_request_types!) if (type.seed_key === "client_query") type.archived_at = "2026-12-01T00:00:00Z";
    await sinkOf(doorOf())(target(), incoming({ id: "E00", mention: true, text: "@99887766 ¿Algo más?", tools: toolsOf() }));
    expect(requests()).toHaveLength(1);
    expect(db.tables.matter_request_types!.find((type) => type.id === requests()[0]!.type_id)).toMatchObject({ seed_key: "other" });
  });

  it("an authorized picture, voice note or empty mention ESCALATES: one request, the fixed hand-over phrase, no model, and a retry makes no second", async () => {
    await switchOn();
    const tools = toolsOf();
    const sink = sinkOf(doorOf());
    await sink(target(), incoming({ id: "I1", kind: "image", mention: true, tools }));
    await sink(target(), incoming({ id: "T1", text: "@99887766", mention: true, tools }));
    await sink(target(), incoming({ id: "T1", text: "@99887766", mention: true, tools }));
    expect(tools.replies).toEqual([ESCALATION_CLIENT_REPLIES["es-MX"], ESCALATION_CLIENT_REPLIES["es-MX"]]);
    expect(answer).not.toHaveBeenCalled();
    expect(requests().map((row) => [row.origin, row.client_question, row.escalation_reason, row.client_sender_hash])).toEqual([
      ["client_donna", "[imagen]", "no_piece", hashWhatsappSender(ORG, CLIENT_PN)],
      ["client_donna", "[mención sin pregunta]", "no_piece", hashWhatsappSender(ORG, CLIENT_PN)],
    ]);
    expect(db.tables.client_assistant_events).toMatchObject([
      { door: "whatsapp", result: "escalated", reason: "no_piece", request_id: requests()[0]!.id, sender_hash: hashWhatsappSender(ORG, CLIENT_PN) },
      { door: "whatsapp", result: "escalated", reason: "no_piece", request_id: requests()[1]!.id },
    ]);
    expect(Object.fromEntries(states())).toEqual({ I1: "handled", T1: "handled" });
    // The record keeps what the client sent (a label for what is not text) and the fixed phrase, and what became of the send.
    const phrase = ESCALATION_CLIENT_REPLIES["es-MX"];
    expect(db.tables.client_assistant_events).toMatchObject([
      { recorded_texts: true, question_text: "[imagen]", answer_text: phrase },
      { recorded_texts: true, question_text: "[mención sin pregunta]", answer_text: phrase },
    ]);
    expect(db.tables.client_assistant_deliveries).toMatchObject([
      { event_id: db.tables.client_assistant_events![0]!.id, matter_id: M.team, status: "sent", reason: null, reply_text: phrase },
      { event_id: db.tables.client_assistant_events![1]!.id, matter_id: M.team, status: "sent", reason: null, reply_text: phrase },
    ]);
  });

  it("nothing is ever enqueued or sent unless the sender is authorized and the door is on, open and in scope: no reply row, no send, no audit", async () => {
    // Switch off.
    const off = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "Z0", mention: true, tools: off }));
    await switchOn();
    // Not listed, an unresolved LID, expired.
    const stranger = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "Z1", participant: "5215599990000@s.whatsapp.net", mention: true, tools: stranger }));
    await sinkOf(doorOf())(target(), incoming({ id: "Z2", participant: "8888@lid", mention: true, tools: stranger }));
    await sinkOf(doorOf())(target(), incoming({ id: "Z3", participant: "8888@lid", text: "@99887766", mention: true, tools: stranger }));
    db.tables.client_authorized_events!.length = 0;
    authorize(new Date(NOW - 400 * 86_400_000).toISOString());
    await sinkOf(doorOf())(target(), incoming({ id: "Z4", mention: true, tools: stranger }));
    // Archived.
    db.tables.client_authorized_events!.length = 0;
    authorize();
    db.tables.matters!.find((row) => row.id === M.team)!.status = "archived";
    await sinkOf(doorOf())(target(), incoming({ id: "Z5", mention: true, tools: stranger }));
    db.tables.matters!.find((row) => row.id === M.team)!.status = "open";
    // Scope lost between the checks.
    answer.mockResolvedValue({ kind: "escalated", reason: "unavailable", urgent: false });
    await sinkOf(doorOf())(target(), incoming({ id: "Z6", mention: true, tools: stranger }));
    // Only the scope-lost message got as far as a reserved row, and it was given back unsent; nothing else made one.
    expect(outbox().map((row) => [row.wa_message_id, row.status, row.reply_text])).toEqual([["Z6", "released", null]]);
    expect(off.reply).not.toHaveBeenCalled();
    expect(stranger.reply).not.toHaveBeenCalled();
    expect(h.audits.filter((event) => String(event.action).startsWith("whatsapp.donna_"))).toEqual([]);
    expect(requests()).toHaveLength(0);
    expect(Object.fromEntries(states())).toEqual({ Z0: null, Z1: null, Z2: null, Z3: null, Z4: null, Z5: null, Z6: null });
  });

  it("a group is sent at most the bound an hour; over it nothing is sent and the message is W-3's; the hour passing frees it", async () => {
    vi.stubEnv("WHATSAPP_DOOR_REPLIES_PER_HOUR", "2");
    try {
      await switchOn();
      const tools = toolsOf();
      for (const id of ["R1", "R2", "R3"]) await sinkOf(doorOf())(target(), incoming({ id, mention: true, tools }));
      expect(tools.replies).toHaveLength(2);
      expect(answer).toHaveBeenCalledTimes(2);
      expect(Object.fromEntries(states())).toEqual({ R1: "handled", R2: "handled", R3: null });
      wallClock += 3_600_000 + 1_000;
      await sinkOf(doorOf())(target(), incoming({ id: "R4", mention: true, tools }));
      expect(tools.replies).toHaveLength(3);
    } finally {
      vi.unstubAllEnvs();
      process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret-for-the-door-suite";
    }
  });

  it("an archived matter is silent: no reply, no request, W-3 as today", async () => {
    await switchOn();
    db.tables.matters!.find((row) => row.id === M.team)!.status = "archived";
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "A1", mention: true, tools }));
    expect(tools.replies).toEqual([]);
    expect(answer).not.toHaveBeenCalled();
    expect(requests()).toHaveLength(0);
    expect(states()).toEqual([["A1", null]]);
  });

  it("when the scope is lost between the checks nothing is said and W-3 keeps the message", async () => {
    await switchOn();
    answer.mockResolvedValue({ kind: "escalated", reason: "unavailable", urgent: false });
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "S1", mention: true, tools }));
    expect(tools.replies).toEqual([]);
    expect(states()).toEqual([["S1", null]]);
  });

  it("if the member who assigned the group can no longer write in the matter, nothing is answered and W-3 waits as today", async () => {
    await switchOn();
    db.tables.matter_memberships!.find((row) => row.matter_id === M.team && row.user_id === OWNER)!.status = "removed";
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "N1", mention: true, tools }));
    expect(tools.replies).toEqual([]);
    expect(answer).not.toHaveBeenCalled();
    expect(states()).toEqual([["N1", null]]);
  });

  it("a send that fails is tried a bounded number of times without asking the model again, then recorded as failed", async () => {
    await switchOn();
    const tools = toolsOf();
    tools.failures = 99;
    await sinkOf(doorOf())(target(), incoming({ id: "F1", mention: true, tools }));
    expect(tools.reply).toHaveBeenCalledTimes(DOOR_SEND_ATTEMPTS);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(sleeps).toHaveLength(DOOR_SEND_ATTEMPTS - 1);
    expect(outbox()).toMatchObject([{ wa_message_id: "F1", status: "failed", attempts: DOOR_SEND_ATTEMPTS, reply_text: null }]);
    expect(states()).toEqual([["F1", "handled"]]);
    expect(h.audits.find((event) => event.action === "whatsapp.donna_replied")).toMatchObject({ detail: { outcome: "failed", attempts: DOOR_SEND_ATTEMPTS } });
    expect(h.reported.length).toBeGreaterThan(0);
  });

  it("a send that fails once and then works is sent once, still with one model call", async () => {
    await switchOn();
    const tools = toolsOf();
    tools.failures = 1;
    await sinkOf(doorOf())(target(), incoming({ id: "F2", mention: true, tools }));
    expect(tools.replies).toHaveLength(1);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(outbox()).toMatchObject([{ status: "sent", attempts: 2 }]);
  });
});

describe("what the door does not touch", () => {
  const keep = (rows: Record<string, unknown>[]) => rows.map(({ id: _id, created_at: _c, claimed_at: _k, project_id: _p, ...rest }) => rest);

  it("switch OFF: a mention is stored exactly as W-3 stores it, nothing is sent, the model is not asked", async () => {
    const withDoor = world({ whatsapp_groups: [], whatsapp_messages: [] });
    const without = world({ whatsapp_groups: [], whatsapp_messages: [] });
    const results: unknown[][] = [];
    for (const [w, door] of [[without, false], [withDoor, true]] as const) {
      db = w;
      ({ P, M } = await seedProjects(w));
      w.tables.whatsapp_groups!.push({ org_id: ORG, group_jid: GROUP, subject: "Acme", project_id: P.team, matter_id: M.team, assigned_by: OWNER });
      const tools = toolsOf();
      await sinkOf(door ? doorOf() : undefined)(target(), incoming({ id: "O1", mention: true, tools }));
      expect(tools.replies).toEqual([]);
      results.push(keep(w.tables.whatsapp_messages!));
    }
    expect(results[1]).toEqual(results[0]);
    expect(Object.keys(results[1]![0] as object)).not.toContain("donna_state");
    expect(answer).not.toHaveBeenCalled();
  });

  it("switch ON but no mention and no reply to Donna: stored exactly as W-3 stores it, nothing is sent", async () => {
    const withDoor = world({ whatsapp_groups: [], whatsapp_messages: [] });
    const without = world({ whatsapp_groups: [], whatsapp_messages: [] });
    const results: unknown[][] = [];
    for (const [w, door] of [[without, false], [withDoor, true]] as const) {
      db = w;
      ({ P, M } = await seedProjects(w));
      w.tables.whatsapp_groups!.push({ org_id: ORG, group_jid: GROUP, subject: "Acme", project_id: P.team, matter_id: M.team, assigned_by: OWNER });
      await switchOn();
      const tools = toolsOf();
      await sinkOf(door ? doorOf() : undefined)(target(), incoming({ id: "O2", text: "buenos días a todos", tools }));
      expect(tools.replies).toEqual([]);
      results.push(keep(w.tables.whatsapp_messages!));
    }
    expect(results[1]).toEqual(results[0]);
    expect(answer).not.toHaveBeenCalled();
  });

  it("a message Donna's own number sent is never the door's", async () => {
    await switchOn();
    const tools = toolsOf();
    const mine = incoming({ id: "X1", mention: true, tools });
    (mine.raw as { key: { fromMe: boolean } }).key.fromMe = true;
    await sinkOf(doorOf())(target(), { ...mine, fromMe: true });
    expect(answer).not.toHaveBeenCalled();
    expect(tools.replies).toEqual([]);
  });
});

describe("the batch and what the door handled", () => {
  const append = async (_db: unknown, args: { documentId: string | null; title: string; addition: string; projectId: string }) => {
    const documentId = args.documentId ?? crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const existing = db.tables.documents!.find((row) => row.id === documentId);
    if (existing) existing.current_version_id = versionId;
    else db.tables.documents!.push({ id: documentId, project_id: args.projectId, filename: args.title, current_version_id: versionId });
    return { ok: true as const, data: { document_id: documentId, version_id: versionId, filename: args.title, created: !args.documentId } };
  };
  const classify = vi.fn();
  const triage = vi.fn();
  const runner = () =>
    createBatchRunner({
      db: db.db,
      now: () => wallClock,
      append: append as never,
      classify,
      triage,
      documentTriage: vi.fn(),
      channelGate: vi.fn().mockResolvedValue({ ok: true }),
      storage: () => true,
    });
  const donnaOn = () => void (db.tables.projects!.find((row) => row.id === P.team)!.donna_enabled = true);

  it("tells what is the door's: handled, or still being handled and recent; a stale one is W-3's again", () => {
    const at = (state: string | null, ago: number) => ({ donna_state: state, created_at: new Date(NOW - ago).toISOString() });
    expect(isHandledAtDoor(at("handled", 99 * 86_400_000), NOW)).toBe(true);
    expect(isHandledAtDoor(at("processing", 60_000), NOW)).toBe(true);
    expect(isHandledAtDoor(at("processing", 16 * 60_000), NOW)).toBe(false);
    expect(isHandledAtDoor(at(null, 0), NOW)).toBe(false);
  });

  it("a handled message is written to the day's document but is not read for a petition; its neighbours still are", async () => {
    await switchOn();
    donnaOn();
    classify.mockResolvedValue({ kind: "conversation" });
    const tools = toolsOf();
    const sink = sinkOf(doorOf());
    await sink(target(), incoming({ id: "B1", text: "Necesitamos revisar un contrato nuevo de proveedores", tools }));
    await sink(target(), incoming({ id: "B2", mention: true, text: "@99887766 ¿Qué incluye mi iguala?", tools }));
    wallClock += BATCH_QUIET_MS + 1_000;
    await runner().tick();
    expect(classify).toHaveBeenCalledTimes(1);
    const { conversation } = classify.mock.calls[0]![2] as { conversation: string };
    expect(conversation).toContain("revisar un contrato nuevo");
    expect(conversation).not.toContain("Qué incluye mi iguala");
    expect(requests()).toHaveLength(0);
  });

  it("a message the door already made its request for is not read for a second one, even if the process died before marking it", async () => {
    await switchOn();
    donnaOn();
    classify.mockResolvedValue({ kind: "new" });
    const tools = toolsOf();
    answer.mockImplementation(async (input) => {
      const handed = await escalateClientQuestion({ db: input.db, projectId: input.projectId, question: input.question, reason: "no_piece", urgent: false, door: "whatsapp", sender: input.askedBy, messageId: input.messageId });
      return { kind: "escalated", reason: "no_piece", urgent: false, requestId: handed.requestId! };
    });
    await sinkOf(doorOf())(target(), incoming({ id: "C1", mention: true, text: "@99887766 ¿Me conviene renovar?", tools }));
    expect(requests()).toHaveLength(1);
    // The crash window: the request exists, the message was never marked.
    for (const row of db.tables.whatsapp_messages!) row.donna_state = null;
    wallClock += BATCH_QUIET_MS + 1_000;
    await runner().tick();
    expect(classify).not.toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
    expect(requests()).toHaveLength(1);
  });

  it("a reply given up on after 10 minutes is an audit row, not silence", async () => {
    await switchOn();
    (db.tables.whatsapp_donna_replies ??= []).push({ id: "r1", org_id: ORG, group_jid: GROUP, project_id: P.team, wa_message_id: "W1", status: "pending", reply_text: "Respuesta", created_at: new Date(NOW).toISOString() });
    wallClock += 11 * 60_000;
    await runner().tick();
    expect(db.tables.whatsapp_donna_replies![0]).toMatchObject({ status: "failed", reply_text: null });
    expect(h.audits.find((event) => event.action === "whatsapp.donna_reply_expired")).toMatchObject({ userId: OWNER, detail: { reply_id: "r1", project_id: P.team } });
  });

  it("when every message of the batch was the door's, nothing is classified and no request is made", async () => {
    await switchOn();
    donnaOn();
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "B3", mention: true, tools }));
    wallClock += BATCH_QUIET_MS + 1_000;
    await runner().tick();
    expect(classify).not.toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
    expect(h.audits.find((event) => event.action === "whatsapp.batch_written")).toMatchObject({ detail: { donna: "handled_at_door" } });
  });
});

describe("reserve R1: the hourly bound of a group is exact under a burst", () => {
  it("five messages at once to a group bounded to two: two are answered and sent, three are W-3's, the model is asked twice", async () => {
    vi.stubEnv("WHATSAPP_DOOR_REPLIES_PER_HOUR", "2");
    try {
      await switchOn();
      const tools = toolsOf();
      const ids = ["B1", "B2", "B3", "B4", "B5"];
      await Promise.all(ids.map((id) => sinkOf(doorOf())(target(), incoming({ id, mention: true, tools }))));
      expect(tools.replies).toHaveLength(2);
      expect(answer).toHaveBeenCalledTimes(2);
      expect(outbox().filter((row) => row.status === "sent")).toHaveLength(2);
      expect(outbox()).toHaveLength(2);
      expect(Object.values(Object.fromEntries(states())).filter((state) => state === "handled")).toHaveLength(2);
      expect(Object.values(Object.fromEntries(states())).filter((state) => state === null)).toHaveLength(3);
    } finally {
      vi.unstubAllEnvs();
      process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret-for-the-door-suite";
    }
  });

  it("a message that already holds its row is not planned twice (a redelivery in flight)", async () => {
    await switchOn();
    const tools = toolsOf();
    await Promise.all([1, 2, 3].map(() => sinkOf(doorOf())(target(), incoming({ id: "D1", mention: true, tools }))));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(tools.replies).toHaveLength(1);
    expect(outbox()).toHaveLength(1);
  });

  it("a reply given back unsent does not use the group's hour", async () => {
    vi.stubEnv("WHATSAPP_DOOR_REPLIES_PER_HOUR", "1");
    try {
      await switchOn();
      answer.mockResolvedValueOnce({ kind: "escalated", reason: "unavailable", urgent: false });
      const tools = toolsOf();
      await sinkOf(doorOf())(target(), incoming({ id: "G1", mention: true, tools }));
      expect(outbox().map((row) => row.status)).toEqual(["released"]);
      await sinkOf(doorOf())(target(), incoming({ id: "G2", mention: true, tools }));
      expect(tools.replies).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
      process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret-for-the-door-suite";
    }
  });
});

describe("reserve R2: nothing is sent on what was true when the door decided", () => {
  const blocked = () => h.audits.filter((event) => event.action === "whatsapp.donna_reply_blocked");
  const escalating = () =>
    answer.mockImplementation(async (input) => {
      const handed = await escalateClientQuestion({ db: input.db, projectId: input.projectId, question: input.question, reason: "no_piece", urgent: false, door: "whatsapp", sender: input.askedBy, messageId: input.messageId, senderHash: input.senderHash });
      return { kind: "escalated", reason: "no_piece", urgent: false, requestId: handed.requestId! };
    });

  it.each([
    ["the person was removed", () => void (db.tables.client_authorized_events!.length = 0), "sender_not_authorized"],
    ["the authorization expired", () => void (db.tables.client_authorized_events!.length = 0, authorize(new Date(NOW - 400 * 86_400_000).toISOString())), "sender_not_authorized"],
    ["the switch was turned off", () => switchOn(false), "switch_off"],
    ["the matter was archived", () => void (db.tables.matters!.find((row) => row.id === M.team)!.status = "archived"), "matter_not_open"],
  ])("an answer is not sent when %s while the model worked: no send, an audit row, the message is W-3's", async (_label, change, reason) => {
    await switchOn();
    answer.mockImplementation(async () => {
      await change();
      return ANSWERED;
    });
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "T1", mention: true, tools }));
    expect(tools.reply).not.toHaveBeenCalled();
    expect(outbox().map((row) => [row.status, row.reply_text])).toEqual([["released", null]]);
    expect(blocked()).toMatchObject([{ userId: OWNER, orgId: ORG, detail: { reason, stage: "before_enqueue", kind: "answered", matter_id: M.team } }]);
    expect(JSON.stringify(h.audits)).not.toContain("iguala");
    // Not handed to the lawyer yet: the message follows W-3 as before.
    expect(states()).toEqual([["T1", null]]);
    expect(requests()).toHaveLength(0);
  });

  it("an escalation that was already made stays as its request when the door may no longer reply: nothing is sent", async () => {
    await switchOn();
    escalating();
    const inner = answer.getMockImplementation()!;
    answer.mockImplementation(async (input) => {
      const result = await inner(input);
      await switchOn(false);
      return result;
    });
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "T2", mention: true, text: "@99887766 ¿Me conviene renovar?", tools }));
    expect(tools.reply).not.toHaveBeenCalled();
    expect(requests()).toHaveLength(1);
    expect(states()).toEqual([["T2", "handled"]]);
    expect(blocked()).toMatchObject([{ detail: { reason: "switch_off", kind: "escalated" } }]);
  });

  it("between two attempts of a send the door asks again: a switch turned off during the back-off stops the retries", async () => {
    await switchOn();
    const tools = toolsOf();
    tools.failures = 1;
    await sinkOf(doorOf({ sleep: async () => void (await switchOn(false)) }))(target(), incoming({ id: "T3", mention: true, tools }));
    expect(tools.reply).toHaveBeenCalledTimes(1);
    expect(tools.replies).toEqual([]);
    expect(outbox().map((row) => [row.status, row.reply_text])).toEqual([["failed", null]]);
    expect(blocked()).toMatchObject([{ detail: { reason: "switch_off", stage: "before_send" } }]);
    // The answer was recorded but never delivered and no request exists: the message goes back to W-3.
    expect(states()).toEqual([["T3", null]]);
  });

  it("a mention with no question is not handed over for a sender removed since the plan", async () => {
    await switchOn();
    const tools = toolsOf();
    const door = doorOf();
    const message = { kind: "text", text: "@99887766", waMessageId: "T4", fromMe: false } as never;
    const mine = incoming({ id: "T4", text: "@99887766", mention: true, tools });
    const plan = await door.plan(target(), mine, message);
    expect(plan).not.toBeNull();
    db.tables.client_authorized_events!.length = 0;
    await door.run(plan!, mine, message);
    expect(requests()).toHaveLength(0);
    expect(tools.reply).not.toHaveBeenCalled();
    expect(blocked()).toMatchObject([{ detail: { reason: "sender_not_authorized", stage: "before_request" } }]);
  });

  it("a second run of the same message does not ask the model again", async () => {
    await switchOn();
    const tools = toolsOf();
    const door = doorOf();
    const message = { kind: "text", text: "@99887766 ¿Qué incluye mi iguala?", waMessageId: "T5", fromMe: false } as never;
    const mine = incoming({ id: "T5", mention: true, tools });
    const plan = await door.plan(target(), mine, message);
    await door.run(plan!, mine, message);
    await door.run(plan!, mine, message);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(tools.replies).toHaveLength(1);
  });
});

describe("reserve R4: a reply given up on is always recorded, under its firm and matter", () => {
  const pending = (at = NOW) =>
    (db.tables.whatsapp_donna_replies ??= []).push({ id: "r9", org_id: ORG, group_jid: GROUP, project_id: P.team, wa_message_id: "W9", status: "pending", reply_text: "Respuesta", created_at: new Date(at).toISOString() });
  const run = async () => {
    wallClock += 11 * 60_000;
    await createBatchRunner({ db: db.db, now: () => wallClock, append: vi.fn() as never, classify: vi.fn(), triage: vi.fn(), documentTriage: vi.fn(), channelGate: vi.fn().mockResolvedValue({ ok: true }), storage: () => true }).tick();
  };
  const expired = () => h.audits.filter((event) => event.action === "whatsapp.donna_reply_expired");

  it("the group was removed: the audit row is under the matter's creator, with the firm and the matter", async () => {
    pending();
    db.tables.whatsapp_groups!.length = 0;
    await run();
    expect(db.tables.whatsapp_donna_replies![0]).toMatchObject({ status: "failed", reply_text: null });
    expect(expired()).toMatchObject([{ userId: OWNER, orgId: ORG, projectId: P.team, detail: { reply_id: "r9", matter_id: M.team, org_id: ORG } }]);
  });

  it("the group has nobody assigned: the same", async () => {
    pending();
    db.tables.whatsapp_groups![0]!.assigned_by = null;
    await run();
    expect(expired()).toMatchObject([{ userId: OWNER, orgId: ORG, detail: { matter_id: M.team } }]);
  });

  it("with no group and no creator on the matter it is recorded under the project's owner, then a firm owner; an audit that cannot be made is reported", async () => {
    pending();
    db.tables.whatsapp_groups!.length = 0;
    db.tables.matters!.find((row) => row.id === M.team)!.created_by = null;
    await run();
    expect(expired()).toMatchObject([{ userId: OWNER, orgId: ORG }]);
    h.audits = [];
    db.tables.whatsapp_donna_replies!.length = 0;
    pending(wallClock);
    db.tables.projects!.find((row) => row.id === P.team)!.user_id = null;
    await run();
    expect(expired()).toMatchObject([{ userId: OWNER, orgId: ORG }]);
  });

  it("a reply only reserved that nobody finished is given back, not audited", async () => {
    (db.tables.whatsapp_donna_replies ??= []).push({ id: "r8", org_id: ORG, group_jid: GROUP, project_id: P.team, wa_message_id: "W8", status: "reserved", reply_text: null, created_at: new Date(NOW).toISOString() });
    await run();
    expect(db.tables.whatsapp_donna_replies![0]).toMatchObject({ status: "released" });
    expect(expired()).toHaveLength(0);
  });
});

describe("the switch is not for everybody", () => {
  it("only a lawyer of the matter turns it on or off; every change is one more insert-only row; a repeat writes nothing", async () => {
    const set = (userId: string, enabled: unknown) => setWhatsappDoorSwitch(db.db, { userId, userEmail: null, projectId: P.team, body: { enabled } });
    expect(await set(OWNER, "yes")).toMatchObject({ ok: false, kind: "validation" });
    expect(await set(OWNER, true)).toMatchObject({ ok: true, data: { enabled: true, changed: true } });
    expect(await set(OWNER, true)).toMatchObject({ ok: true, data: { enabled: true, changed: false } });
    expect(await set(ADMIN, false)).toMatchObject({ ok: true, data: { enabled: false, changed: true } });
    expect(db.tables.client_whatsapp_door_events!.map((row) => [row.enabled, row.actor_user_id])).toEqual([[true, OWNER], [false, ADMIN]]);
    // Someone with no seat in the matter is refused and nothing is written.
    expect((await set(LAWYER, true)).ok).toBe(false);
    expect(db.tables.client_whatsapp_door_events).toHaveLength(2);
  });

  it("with no row at all the switch is off", async () => {
    await sinkOf(doorOf())(target(), incoming({ id: "Z1", mention: true, tools: toolsOf() }));
    expect(answer).not.toHaveBeenCalled();
  });
});

describe("what became of a reply is a second row of the record (C6-8), never an update", () => {
  const deliveries = () => db.tables.client_assistant_deliveries ?? [];
  const recorded = { ...ANSWERED, eventId: "00000000-0000-4000-8000-0000000000e1" } as AssistantResult;
  const SENT_TEXT = `${ANSWERED.kind === "answered" ? ANSWERED.text : ""}\n\nFuente: Contrato de iguala (versión 2)`;

  it("a reply that was sent: the exact text that went to the group", async () => {
    await switchOn();
    answer.mockResolvedValue(recorded);
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "D1", mention: true, tools }));
    expect(tools.replies).toEqual([SENT_TEXT]);
    expect(deliveries()).toMatchObject([{ event_id: "00000000-0000-4000-8000-0000000000e1", matter_id: M.team, status: "sent", reason: null, reply_text: SENT_TEXT }]);
    // The outbox still clears its copy; the record is what stays.
    expect(outbox()).toMatchObject([{ status: "sent", reply_text: null }]);
  });

  it("a send that failed after its tries: not sent, send_failed, with the text that would have gone", async () => {
    await switchOn();
    answer.mockResolvedValue(recorded);
    const tools = toolsOf();
    tools.failures = 99;
    await sinkOf(doorOf())(target(), incoming({ id: "D2", mention: true, tools }));
    expect(deliveries()).toMatchObject([{ status: "not_sent", reason: "send_failed", reply_text: SENT_TEXT }]);
  });

  it("a reply the door discards because a check no longer held: not sent, with that reason, before the enqueue or before a send", async () => {
    await switchOn();
    answer.mockImplementation(async () => {
      await switchOn(false);
      return recorded;
    });
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "D3", mention: true, tools }));
    expect(tools.reply).not.toHaveBeenCalled();
    expect(deliveries()).toMatchObject([{ status: "not_sent", reason: "switch_off", reply_text: SENT_TEXT }]);

    await switchOn();
    answer.mockResolvedValue({ ...recorded, eventId: "00000000-0000-4000-8000-0000000000e2" } as AssistantResult);
    const retrying = toolsOf();
    retrying.failures = 1;
    await sinkOf(doorOf({ sleep: async () => void (await switchOn(false)) }))(target(), incoming({ id: "D4", mention: true, tools: retrying }));
    expect(deliveries().at(-1)).toMatchObject({ event_id: "00000000-0000-4000-8000-0000000000e2", status: "not_sent", reason: "switch_off" });
  });

  it("the lawyer's approved answer and a result with no record write no delivery of the assistant's", async () => {
    await switchOn();
    answer.mockResolvedValue(ANSWERED);
    await sinkOf(doorOf())(target(), incoming({ id: "D5", mention: true, tools: toolsOf() }));
    expect(deliveries()).toEqual([]);
  });

  it("a delivery that cannot be written never stops the door or throws", async () => {
    await switchOn();
    answer.mockResolvedValue(recorded);
    db.failNext("client_assistant_deliveries", "insert", { message: "down" });
    const tools = toolsOf();
    await sinkOf(doorOf())(target(), incoming({ id: "D6", mention: true, tools }));
    expect(tools.replies).toEqual([SENT_TEXT]);
    expect(deliveries()).toEqual([]);
    expect(h.reported.length).toBeGreaterThan(0);
  });
});
