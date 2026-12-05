import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  jobs: [] as { kind: string; payload: Record<string, unknown>; dedupeKey?: string }[],
  allowed: new Map<string, string>(),
}));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));
vi.mock("../../../lib/dbq/enqueue", () => ({
  enqueueDbJob: vi.fn(async (_db: unknown, input: { kind: string; payload: Record<string, unknown>; dedupeKey?: string }) => {
    h.jobs.push(input);
    return { id: "job", deduped: false };
  }),
}));
vi.mock("../../requests/requests.service", () => ({
  checkIntakeTarget: vi.fn(async (_db: unknown, target: { matterId: string; userId: string }) => {
    const organizationId = h.allowed.get(`${target.userId}:${target.matterId}`);
    return organizationId ? { ok: true, data: { organizationId } } : { ok: false, kind: "not_found", detail: "Not found" };
  }),
}));

import { enqueueDbJob } from "../../../lib/dbq/enqueue";
import { assignMessage, discardMessage, listInbox } from "../emailIntake.inbox";
import { ADMIN, MATTER, ORG, OWNER, PROJECT, PUPIL, SECOND_MATTER, SECOND_PROJECT, STRANGER, id, world } from "./world";

let db: ReturnType<typeof world>;
const as = (userId: string) => ({ userId, userEmail: `${userId}@test.local`, orgId: ORG });
const waiting = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(700 + n),
  org_id: ORG,
  status: "pending",
  from_address: `sender${n}@else.org`,
  subject: `Asunto ${n}`,
  received_at: `2026-12-0${n}T10:00:00Z`,
  sender_verified: n % 2 === 1,
  failure_code: null,
  attachment_names: [`anexo${n}.pdf`],
  body: "must never be here",
  ...extra,
});

beforeEach(() => {
  h.audits = [];
  h.jobs = [];
  h.allowed = new Map([[`${OWNER}:${MATTER}`, ORG]]);
  db = world({ email_intake_messages: [waiting(1), waiting(2), waiting(3, { status: "delivered", from_address: null, subject: null }), waiting(4, { status: "delivering" })] });
});

describe("the «Por revisar» inbox", () => {
  it("is read by an owner or admin: who, what about, when, attachment names, whether the sender was vouched for; never a body", async () => {
    const result = await listInbox(db.db, as(ADMIN));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.messages.map((m) => m.id)).toEqual([id(702), id(701)]);
    expect(result.data.messages[0]).toEqual({
      id: id(702),
      from_address: "sender2@else.org",
      subject: "Asunto 2",
      received_at: "2026-12-02T10:00:00Z",
      sender_verified: false,
      failure_code: null,
      attachment_names: ["anexo2.pdf"],
      suggested: null,
    });
    expect(result.data.delivering).toBe(1);
    expect(JSON.stringify(result.data)).not.toContain("must never be here");
  });

  it("shows a rule's suggested matter only to a reader who can write in it", async () => {
    db.tables.email_intake_messages![0]!.suggested_matter_id = MATTER;
    db.tables.email_intake_messages![1]!.suggested_matter_id = SECOND_MATTER;
    const asOwner = await listInbox(db.db, as(OWNER));
    const asAdmin = await listInbox(db.db, as(ADMIN));
    const suggestion = (result: typeof asOwner, message: string) => result.ok && result.data.messages.find((m) => m.id === message)?.suggested?.matter_id;
    expect(suggestion(asOwner, id(701))).toBe(MATTER);
    expect(suggestion(asOwner, id(702))).toBeUndefined();
    expect(suggestion(asAdmin, id(701))).toBe(MATTER);
  });

  it("is closed to a pupil (403) and to a stranger (404)", async () => {
    expect(await listInbox(db.db, as(PUPIL))).toMatchObject({ ok: false, kind: "forbidden" });
    expect(await listInbox(db.db, as(STRANGER))).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("accepting a waiting message into a matter", () => {
  const body = { project_id: PROJECT, matter_id: MATTER };

  it("marks it for delivery, queues the job, and records who accepted and where", async () => {
    const result = await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body });
    expect(result).toEqual({ ok: true, data: { queued: true } });
    expect(db.tables.email_intake_messages![0]).toMatchObject({ status: "delivering", matter_id: MATTER, accepted_by: OWNER, failure_code: null });
    expect(h.jobs).toEqual([{ kind: "email_intake.deliver", payload: { messageId: id(701) }, dedupeKey: `email_intake.deliver:${id(701)}`, maxAttempts: 3 }]);
    expect(h.audits.at(-1)).toMatchObject({ action: "email_intake.message_accepted", detail: { message_id: id(701), matter_id: MATTER, accepted_by: OWNER } });
    expect(JSON.stringify(h.audits)).not.toContain("sender1@else.org");
  });

  it("refuses a matter the person cannot write in, so the message stays where it is", async () => {
    const result = await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body: { project_id: SECOND_PROJECT, matter_id: SECOND_MATTER } });
    expect(result).toMatchObject({ ok: false, code: "email_intake_matter_not_eligible" });
    expect(db.tables.email_intake_messages![0]!.status).toBe("pending");
    expect(h.jobs).toEqual([]);
  });

  it("cannot send the same message twice, nor one that is not waiting", async () => {
    await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body });
    expect(await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body })).toMatchObject({ ok: false, kind: "conflict", code: "email_intake_message_not_pending" });
    expect(await assignMessage(db.db, { ...as(OWNER), messageId: id(703), body })).toMatchObject({ ok: false, kind: "conflict" });
    expect(await assignMessage(db.db, { ...as(OWNER), messageId: id(999), body })).toMatchObject({ ok: false, kind: "not_found" });
    expect(h.jobs).toHaveLength(1);
  });

  it("when the delivery cannot be queued the message is back to review with its own reason, not stuck", async () => {
    vi.mocked(enqueueDbJob).mockRejectedValueOnce(new Error("queue down"));
    const result = await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body });
    expect(result).toMatchObject({ ok: false });
    expect(db.tables.email_intake_messages![0]).toMatchObject({ status: "pending", matter_id: null, accepted_by: null, failure_code: "queue_failed" });
    expect(h.audits.some((event) => event.action === "email_intake.message_accepted")).toBe(false);
    const again = await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body });
    expect(again).toEqual({ ok: true, data: { queued: true } });
  });

  it("is closed to a pupil and does not reach another firm's message", async () => {
    expect(await assignMessage(db.db, { ...as(PUPIL), messageId: id(701), body })).toMatchObject({ ok: false, kind: "forbidden" });
    db.tables.email_intake_messages![0]!.org_id = id(101);
    expect(await assignMessage(db.db, { ...as(OWNER), messageId: id(701), body })).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("discarding", () => {
  it("deletes the waiting message with its sender, subject and attachment names, and records it in the audit", async () => {
    expect(await discardMessage(db.db, { ...as(ADMIN), messageId: id(701) })).toEqual({ ok: true, data: { discarded: true } });
    expect(db.tables.email_intake_messages!.map((row) => row.id)).toEqual([id(702), id(703), id(704)]);
    const inbox = await listInbox(db.db, as(OWNER));
    expect(inbox.ok && inbox.data.messages.map((m) => m.id)).toEqual([id(702)]);
    expect(h.audits.at(-1)).toMatchObject({ action: "email_intake.message_discarded", userId: ADMIN, detail: { message_id: id(701) } });
    expect(JSON.stringify(h.audits)).not.toMatch(/sender1|Asunto 1|anexo1/);
  });

  it("only discards what waits, for an owner or admin", async () => {
    expect(await discardMessage(db.db, { ...as(OWNER), messageId: id(703) })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await discardMessage(db.db, { ...as(OWNER), messageId: id(704) })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await discardMessage(db.db, { ...as(PUPIL), messageId: id(701) })).toMatchObject({ ok: false, kind: "forbidden" });
    expect(db.tables.email_intake_messages).toHaveLength(4);
  });
});
