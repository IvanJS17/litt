import { beforeEach, describe, expect, it, vi } from "vitest";

// Sending the answers a lawyer approved (docs/whatsapp.md, «The lawyer's answer to the group»), with a fake socket: the WhatsApp worker
// takes the answers the API queued, asks again right before each send whether it may, sends the frozen text verbatim quoting the
// client's message, writes down what happened, sends each answer once, and sends nothing for a firm it is not connected for.
const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[], reported: [] as unknown[] }));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
}));
vi.mock("../../../lib/observability/report", () => ({ reportError: (error: unknown) => void h.reported.push(error) }));

import { hashWhatsappSender } from "../../../lib/whatsappSender";
import { approveClientAnswer, retryClientAnswerSend, saveClientAnswerDraft } from "../../client-library/client-library.service";
import { createAnswerOutbox } from "../whatsapp.answers";
import { createDonnaDoor } from "../whatsapp.door";
import { ORG, OWNER, seedProjects, world } from "./world";

const GROUP = "120363111@g.us";
const CLIENT_PN = "5215500000001@s.whatsapp.net";
const NOW = Date.parse("2026-12-13T18:00:00Z");
const QUESTION = "¿Me conviene renovar el contrato?";
const TEXT = "Sí, le conviene renovar. Lo vemos el lunes.\n\nSaludos.";

let db: ReturnType<typeof world>;
let P: Awaited<ReturnType<typeof seedProjects>>["P"];
let M: Awaited<ReturnType<typeof seedProjects>>["M"];
let requestId: string;
let wallClock = NOW;
const sleeps: number[] = [];
const sent: { orgId: string; groupJid: string; text: string; quoted: { id: string; text: string } }[] = [];
let connected = true;
let failures = 0;

const sockets = {
  canSend: () => connected,
  send: vi.fn(async (orgId: string, groupJid: string, text: string, quoted: { id: string; text: string }) => {
    if (failures > 0) {
      failures -= 1;
      throw new Error("not sent");
    }
    sent.push({ orgId, groupJid, text, quoted });
    return `WA-SENT-${sent.length}`;
  }),
};
const outboxOf = () => createAnswerOutbox({ db: db.db, door: createDonnaDoor({ db: db.db, sleep: async (ms) => void sleeps.push(ms), now: () => new Date(wallClock) }), sockets, now: () => new Date(wallClock) });
const outbox = () => db.tables.whatsapp_donna_replies ?? [];
const events = (action?: string) => (db.tables.client_answer_events ?? []).filter((row) => !action || row.action === action);
const actor = () => ({ userId: OWNER, userEmail: null, projectId: P.team, requestId });

/** What the page does: save the text as a draft, then approve exactly that text. */
async function approved(text = TEXT) {
  const saved = await saveClientAnswerDraft(db.db, { ...actor(), body: { body: text } }, new Date(wallClock));
  if (!saved.ok || !saved.data.draft) throw new Error("no draft");
  const done = await approveClientAnswer(db.db, { ...actor(), answerId: saved.data.draft.id, body: { body: text } }, new Date(wallClock));
  if (!done.ok) throw new Error(`not approved: ${done.kind}`);
  return { answerId: saved.data.draft.id, view: done.data };
}

beforeEach(async () => {
  process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret-for-the-answers-worker-suite";
  h.audits = [];
  h.reported = [];
  sleeps.length = 0;
  sent.length = 0;
  sockets.send.mockClear();
  connected = true;
  failures = 0;
  wallClock = NOW;
  db = world({ whatsapp_groups: [], whatsapp_messages: [], client_authorized_events: [], client_whatsapp_door_events: [], matter_requests: [], client_answers: [], client_answer_events: [] });
  ({ P, M } = await seedProjects(db));
  db.tables.whatsapp_groups!.push({ org_id: ORG, group_jid: GROUP, subject: "Acme", project_id: P.team, matter_id: M.team, assigned_by: OWNER, assigned_at: "2026-12-01T00:00:00Z" });
  db.tables.client_whatsapp_door_events!.push({ id: crypto.randomUUID(), seq: 1, matter_id: M.team, enabled: true, actor_user_id: OWNER, created_at: "2026-12-01T00:00:00Z" });
  db.tables.client_authorized_events!.push({
    id: crypto.randomUUID(), seq: 1, matter_id: M.team, person_id: crypto.randomUUID(), action: "added", person_name: "Ana Cliente", role_title: null,
    phone_hashes: [hashWhatsappSender(ORG, CLIENT_PN)], phone_last4: "0001", actor_user_id: OWNER, created_at: new Date(NOW - 86_400_000).toISOString(),
  });
  requestId = crypto.randomUUID();
  db.tables.matter_requests!.push({
    id: requestId, matter_id: M.team, type_id: crypto.randomUUID(), title: "Pregunta del cliente", status: "received", origin: "client_donna", client_question: QUESTION,
    escalation_reason: "no_piece", urgent: false, client_sender_hash: hashWhatsappSender(ORG, CLIENT_PN), client_wa_group_jid: GROUP, client_wa_message_id: "WAMSG1",
  });
});

describe("an approved answer reaches the client's group", () => {
  it("is sent once, as the lawyer wrote it, quoting the client's message, and the outcome is written down", async () => {
    const { answerId } = await approved();
    expect(outbox()).toMatchObject([{ wa_message_id: `answer:${answerId}`, status: "reserved", reply_text: null }]);
    expect(await outboxOf().tick()).toBe(1);
    expect(sent).toEqual([{ orgId: ORG, groupJid: GROUP, text: TEXT, quoted: { id: "WAMSG1", text: QUESTION } }]);
    expect(outbox()).toMatchObject([{ status: "sent", reply_text: null, sent_wa_message_id: "WA-SENT-1", attempts: 1 }]);
    expect(events("sent")).toMatchObject([{ answer_id: answerId, wa_message_id: "WA-SENT-1" }]);
    expect(h.audits.find((event) => event.action === "whatsapp.donna_replied")).toMatchObject({ userId: OWNER, detail: { kind: "lawyer_answer", outcome: "sent" } });
    // The audit row never carries the text.
    expect(JSON.stringify(h.audits)).not.toContain("Lo vemos el lunes");
    // Another pass, another process pass, and a second «approve»: nothing is sent again.
    expect(await outboxOf().tick()).toBe(0);
    await Promise.all([outboxOf().tick(), outboxOf().tick()]);
    await approveClientAnswer(db.db, { ...actor(), answerId, body: { body: TEXT } }, new Date(wallClock));
    expect(await outboxOf().tick()).toBe(0);
    expect(sent).toHaveLength(1);
    expect(events("sent")).toHaveLength(1);
  });

  it("two passes at once send it once", async () => {
    await approved();
    await Promise.all([outboxOf().tick(), outboxOf().tick()]);
    expect(sent).toHaveLength(1);
    expect(events("sent")).toHaveLength(1);
  });

  it("is not sent from a process that is not connected for the firm, and waits", async () => {
    await approved();
    connected = false;
    expect(await outboxOf().tick()).toBe(0);
    expect(sent).toHaveLength(0);
    expect(outbox()[0]).toMatchObject({ status: "reserved" });
    connected = true;
    expect(await outboxOf().tick()).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("a failed send is tried a bounded number of times, then recorded as not sent; the lawyer can send it again and it goes once", async () => {
    const { answerId } = await approved();
    failures = 99;
    await outboxOf().tick();
    expect(sockets.send).toHaveBeenCalledTimes(3);
    expect(outbox()[0]).toMatchObject({ status: "failed", reply_text: null, attempts: 3 });
    expect(events("not_sent")).toMatchObject([{ answer_id: answerId, reason: "send_failed" }]);
    expect(events("sent")).toHaveLength(0);
    failures = 0;
    const retried = await retryClientAnswerSend(db.db, { ...actor(), answerId }, new Date(wallClock));
    expect(retried.ok && retried.data.answers[0]!.delivery).toEqual({ state: "queued" });
    await outboxOf().tick();
    expect(sent).toHaveLength(1);
    expect(outbox()).toHaveLength(1);
    const final = await retryClientAnswerSend(db.db, { ...actor(), answerId }, new Date(wallClock));
    expect(final.ok && final.data.answers[0]!.delivery).toMatchObject({ state: "sent" });
    expect(sent).toHaveLength(1);
  });
});

describe("what is asked again right before it is sent", () => {
  it("the person who asked was removed after the answer was queued: nothing is sent, and the lawyer is shown why", async () => {
    const { answerId } = await approved();
    db.tables.client_authorized_events!.push({ id: crypto.randomUUID(), seq: 2, matter_id: M.team, person_id: db.tables.client_authorized_events![0]!.person_id, action: "removed", actor_user_id: OWNER, created_at: new Date(NOW).toISOString() });
    await outboxOf().tick();
    expect(sent).toHaveLength(0);
    expect(outbox()[0]).toMatchObject({ status: "released", reply_text: null });
    expect(events("not_sent")).toMatchObject([{ answer_id: answerId, reason: "sender_not_authorized" }]);
    expect(h.audits.find((event) => event.action === "whatsapp.donna_reply_blocked")).toMatchObject({ detail: { kind: "lawyer_answer", reason: "sender_not_authorized", stage: "before_enqueue" } });
  });

  it.each([
    ["switch_off", () => db.tables.client_whatsapp_door_events!.push({ id: crypto.randomUUID(), seq: 2, matter_id: M.team, enabled: false, actor_user_id: OWNER, created_at: new Date(NOW).toISOString() })],
    ["matter_not_open", () => void (db.tables.matters!.find((row) => row.id === M.team)!.status = "closed")],
    ["group_unassigned", () => void (db.tables.whatsapp_groups![0]!.project_id = null)],
  ])("%s after it was queued: nothing is sent", async (reason, change) => {
    await approved();
    change();
    await outboxOf().tick();
    expect(sent).toHaveLength(0);
    expect(events("not_sent")).toMatchObject([{ reason }]);
    expect(events("sent")).toHaveLength(0);
  });

  it("the check can fail between the first look and the send: a retry waits and asks again, so a removal in between stops it", async () => {
    await approved();
    let calls = 0;
    sockets.send.mockImplementationOnce(async () => {
      calls += 1;
      // The person is removed while WhatsApp is slow; the send throws, the door waits, and asks again before trying once more.
      db.tables.client_authorized_events!.push({ id: crypto.randomUUID(), seq: 2, matter_id: M.team, person_id: db.tables.client_authorized_events![0]!.person_id, action: "removed", actor_user_id: OWNER, created_at: new Date(NOW).toISOString() });
      throw new Error("slow");
    });
    await outboxOf().tick();
    expect(calls).toBe(1);
    expect(sent).toHaveLength(0);
    expect(events("not_sent")).toMatchObject([{ reason: "sender_not_authorized" }]);
    expect(outbox()[0]).toMatchObject({ status: "failed", reply_text: null });
  });

  it("an answer whose question names another group than its row is left alone", async () => {
    await approved();
    db.tables.matter_requests![0]!.client_wa_group_jid = "other@g.us";
    expect(await outboxOf().tick()).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

describe("a question without a WhatsApp message", () => {
  it("is approved, nothing is queued and nothing can be sent", async () => {
    db.tables.matter_requests![0]!.client_wa_group_jid = null;
    db.tables.matter_requests![0]!.client_wa_message_id = null;
    const { view } = await approved();
    expect(view.will_send).toBe(false);
    expect(view.answers[0]!.delivery).toEqual({ state: "no_whatsapp" });
    expect(outbox()).toHaveLength(0);
    expect(await outboxOf().tick()).toBe(0);
    expect(sent).toHaveLength(0);
  });
});
