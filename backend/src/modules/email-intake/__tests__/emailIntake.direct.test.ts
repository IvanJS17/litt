import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  jobs: [] as { kind: string; payload: Record<string, unknown>; dedupeKey?: string }[],
  allowed: new Map<string, string>(),
  enqueueFails: false,
}));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));
vi.mock("../../../lib/dbq/enqueue", () => ({
  enqueueDbJob: vi.fn(async (_db: unknown, input: { kind: string; payload: Record<string, unknown>; dedupeKey?: string }) => {
    if (h.enqueueFails) throw new Error("queue down");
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

import { handleEmailIntakePoll } from "../emailIntake.poll";
import { addRule, setRuleDirect } from "../emailIntake.settings";
import { sealPassword } from "../emailIntake.secrets";
import { GOOD, MATTER, MEMBER, ORG, OWNER, ADMIN, PROJECT, PUPIL, fakeServer, id, job, message, world } from "./world";

let db: ReturnType<typeof world>;
let server: ReturnType<typeof fakeServer>;
const NOW = new Date("2026-12-04T16:00:00Z");
const run = () => handleEmailIntakePoll(db.db, job({ orgId: ORG }), { port: server, now: () => NOW });
const messages = () => db.tables.email_intake_messages ?? [];
const as = (userId: string) => ({ userId, userEmail: `${userId}@test.local`, orgId: ORG });
const RULE = id(800);

function scripted(from: string | null, extra: Parameters<typeof message>[3] = {}) {
  server.nextPoll = { uidValidity: 7, baseline: null, highestUid: 101, messages: [message(101, from, "Contrato", extra)] };
}

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-intake-suite";
  h.audits = [];
  h.jobs = [];
  h.enqueueFails = false;
  h.allowed = new Map([[`${OWNER}:${MATTER}`, ORG]]);
  server = fakeServer();
  db = world({
    email_intake_mailboxes: [
      { org_id: ORG, host: GOOD.host, port: 993, security: "tls", username: GOOD.username, ...sealPassword(GOOD.password)!, authserv_id: "firm.mx", uid_validity: 7, last_uid: 100, status: "active", connected_by: ADMIN },
    ],
    email_intake_rules: [
      { id: RULE, org_id: ORG, mailbox_user_id: null, kind: "domain", pattern: "client.com", matter_id: MATTER, created_by: OWNER, direct: true },
    ],
  });
});

describe("a rule that sends mail directly to Donna (E1)", () => {
  it("delivers a verified sender's mail with the rule's switch on: queued for delivery as the rule's creator, no lawyer's acceptance", async () => {
    scripted("ana@client.com");
    expect(await run()).toMatchObject({ received: 1, direct: 1 });
    expect(messages()[0]).toMatchObject({ status: "delivering", matter_id: MATTER, accepted_by: OWNER, suggested_rule_id: RULE, delivered_by_rule: true });
    expect(h.jobs).toEqual([{ kind: "email_intake.deliver", payload: { messageId: messages()[0]!.id }, dedupeKey: `email_intake.deliver:${messages()[0]!.id}`, maxAttempts: 3 }]);
    expect(h.audits.map((a) => a.action)).toContain("email_intake.message_routed_by_rule");
    const routed = h.audits.find((a) => a.action === "email_intake.message_routed_by_rule")!;
    expect(routed.userId).toBe(OWNER);
    expect(JSON.stringify(routed)).not.toMatch(/ana@client|Contrato/);
  });

  it("with the switch off the mail only waits «Por revisar» with the suggestion", async () => {
    db.tables.email_intake_rules![0]!.direct = false;
    scripted("ana@client.com");
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", suggested_matter_id: MATTER, delivered_by_rule: false });
    expect(messages()[0]!.accepted_by ?? null).toBeNull();
    expect(h.jobs).toEqual([]);
  });

  it("an unverified sender never goes direct, even with the switch on", async () => {
    scripted("ana@client.com", { headers: [] });
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", sender_verified: false, suggested_matter_id: null });
    expect(h.jobs).toEqual([]);
  });

  it("mail that matches no direct rule stays «Por revisar»", async () => {
    scripted("someone@elsewhere.org");
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending" });
    expect(h.jobs).toEqual([]);
  });

  it("when the rule's creator can no longer write in the matter the mail goes «Por revisar», still suggested", async () => {
    h.allowed.delete(`${OWNER}:${MATTER}`);
    scripted("ana@client.com");
    expect(await run()).toMatchObject({ received: 1, direct: 0 });
    expect(messages()[0]).toMatchObject({ status: "pending", suggested_matter_id: MATTER, delivered_by_rule: false });
    expect(messages()[0]!.accepted_by ?? null).toBeNull();
    expect(h.jobs).toEqual([]);
  });

  it("when the delivery cannot be queued the message goes back «Por revisar» (nothing stays «being delivered»)", async () => {
    h.enqueueFails = true;
    scripted("ana@client.com");
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", failure_code: "queue_failed", delivered_by_rule: false });
  });
});

describe("the per-rule switch", () => {
  it("an owner or admin turns it on and off, and each change is audited with ids only", async () => {
    db.tables.email_intake_rules![0]!.direct = false;
    expect(await setRuleDirect(db.db, { ...as(ADMIN), ruleId: RULE, body: { direct: true } })).toMatchObject({ ok: true, data: { direct: true } });
    expect(db.tables.email_intake_rules![0]!.direct).toBe(true);
    expect(await setRuleDirect(db.db, { ...as(OWNER), ruleId: RULE, body: { direct: false } })).toMatchObject({ ok: true });
    expect(db.tables.email_intake_rules![0]!.direct).toBe(false);
    expect(h.audits.filter((a) => a.action === "email_intake.rule_direct_changed")).toHaveLength(2);
  });

  it("a member (a pupil included) cannot: 403, and nothing changes", async () => {
    db.tables.email_intake_rules![0]!.direct = false;
    for (const who of [PUPIL, MEMBER])
      expect(await setRuleDirect(db.db, { ...as(who), ruleId: RULE, body: { direct: true } })).toMatchObject({ ok: false, kind: "forbidden" });
    expect(db.tables.email_intake_rules![0]!.direct).toBe(false);
  });

  it("needs a boolean and a rule of the firm", async () => {
    expect(await setRuleDirect(db.db, { ...as(OWNER), ruleId: RULE, body: { direct: "yes" } })).toMatchObject({ ok: false, kind: "validation" });
    expect(await setRuleDirect(db.db, { ...as(OWNER), ruleId: id(999), body: { direct: true } })).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("a rule created while the switch is not given starts off", async () => {
    h.allowed.set(`${ADMIN}:${MATTER}`, ORG);
    const added = await addRule(db.db, { ...as(ADMIN), body: { kind: "sender", pattern: "bea@client.com", project_id: PROJECT, matter_id: MATTER } });
    expect(added).toMatchObject({ ok: true, data: { direct: false } });
  });
});
