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

import { enqueueDueEmailIntakePolls, handleEmailIntakePoll } from "../emailIntake.poll";
import { listInbox, assignMessage } from "../emailIntake.inbox";
import {
  addPersonalRule,
  assignPersonalMessage,
  authorizeMember,
  connectPersonalMailbox,
  disconnectPersonalMailbox,
  getPersonalSettings,
  listAuthorizations,
  listPersonalInbox,
  revokeMember,
} from "../emailIntake.personal";
import { sealPassword } from "../emailIntake.secrets";
import { MailboxError } from "../emailIntake.shared";
import { ADMIN, GOOD, MATTER, MEMBER, ORG, OTHER_ORG, OWNER, PROJECT, PUPIL, STRANGER, fakeServer, id, job, message, world } from "./world";

let db: ReturnType<typeof world>;
let server: ReturnType<typeof fakeServer>;
const NOW = new Date("2026-12-04T16:00:00Z");
const as = (userId: string, orgId: unknown = ORG) => ({ userId, userEmail: `${userId}@test.local`, orgId });
const pollPersonal = (userId = MEMBER) => handleEmailIntakePoll(db.db, job({ orgId: ORG, userId }), { port: server, now: () => NOW });
const table = (name: string) => db.tables[name] ?? [];
const MEMBER_RULE = id(810);

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-intake-suite";
  h.audits = [];
  h.jobs = [];
  h.allowed = new Map([
    [`${OWNER}:${MATTER}`, ORG],
    [`${MEMBER}:${MATTER}`, ORG],
  ]);
  server = fakeServer();
  const sealed = sealPassword("member app pass")!;
  db = world({
    email_intake_messages: [],
    training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: ADMIN }],
    email_intake_authorizations: [{ org_id: ORG, user_id: MEMBER, authorized_by: OWNER }],
    email_intake_personal_mailboxes: [
      { org_id: ORG, user_id: MEMBER, host: "imap.member.mx", port: 993, security: "tls", username: "yo@member.mx", ...sealed, authserv_id: "member.mx", uid_validity: 7, last_uid: 100, status: "active" },
    ],
    email_intake_rules: [
      { id: MEMBER_RULE, org_id: ORG, mailbox_user_id: MEMBER, kind: "sender", pattern: "cliente@client.com", matter_id: MATTER, created_by: MEMBER, direct: false },
      { id: id(801), org_id: ORG, mailbox_user_id: null, kind: "domain", pattern: "firmclient.com", matter_id: MATTER, created_by: OWNER, direct: true },
    ],
    email_intake_mailboxes: [
      { org_id: ORG, host: GOOD.host, port: 993, security: "tls", username: GOOD.username, ...sealPassword(GOOD.password)!, authserv_id: "firm.mx", uid_validity: 7, last_uid: 100, status: "active", connected_by: OWNER },
    ],
  });
});

const auth = (from: string) => [{ name: "Authentication-Results", value: `member.mx; dmarc=pass header.from=${from.split("@")[1]}` }];
const mail = (uid: number, from: string, subject: string, verified = true) => message(uid, from, subject, { headers: verified ? auth(from) : [] });
const scripted = (...messages: ReturnType<typeof mail>[]) => {
  server.nextPoll = { uidValidity: 7, baseline: null, highestUid: Math.max(...messages.map((m) => m.uid)), messages };
};

describe("authorizing members (E3)", () => {
  it("an owner or admin authorizes a member to connect a personal mailbox, and the audit records it", async () => {
    table("email_intake_authorizations").length = 0;
    expect(await authorizeMember(db.db, { ...as(ADMIN), targetUserId: MEMBER })).toMatchObject({ ok: true });
    expect(table("email_intake_authorizations")).toMatchObject([{ org_id: ORG, user_id: MEMBER, authorized_by: ADMIN }]);
    expect(h.audits.map((a) => a.action)).toContain("email_intake.personal_authorized");
    // Authorizing again changes nothing.
    expect(await authorizeMember(db.db, { ...as(OWNER), targetUserId: MEMBER })).toMatchObject({ ok: true });
    expect(table("email_intake_authorizations")).toHaveLength(1);
  });

  it("a pupil cannot be authorized", async () => {
    const result = await authorizeMember(db.db, { ...as(OWNER), targetUserId: PUPIL });
    expect(result).toMatchObject({ ok: false, kind: "unprocessable", code: "email_intake_pupil_not_allowed" });
    expect(table("email_intake_authorizations").some((row) => row.user_id === PUPIL)).toBe(false);
  });

  it("someone who is not in the firm cannot be authorized", async () => {
    expect(await authorizeMember(db.db, { ...as(OWNER), targetUserId: STRANGER })).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("a member (even an authorized one) cannot authorize or revoke anyone: 403", async () => {
    expect(await authorizeMember(db.db, { ...as(MEMBER), targetUserId: PUPIL })).toMatchObject({ ok: false, kind: "forbidden" });
    expect(await revokeMember(db.db, { ...as(MEMBER), targetUserId: MEMBER })).toMatchObject({ ok: false, kind: "forbidden" });
    expect(await listAuthorizations(db.db, as(MEMBER))).toMatchObject({ ok: false, kind: "forbidden" });
    expect(table("email_intake_authorizations")).toHaveLength(1);
  });

  it("the owner reads who is authorized", async () => {
    expect(await listAuthorizations(db.db, as(OWNER))).toMatchObject({ ok: true, data: { user_ids: [MEMBER] } });
  });
});

describe("revoking authorization", () => {
  it("disconnects and deletes the credential, the waiting mail and the authorization; the audit records it", async () => {
    table("email_intake_messages").push(
      { id: id(700), org_id: ORG, mailbox_user_id: MEMBER, status: "pending", message_key: "a" },
      { id: id(701), org_id: ORG, mailbox_user_id: null, status: "pending", message_key: "b" },
    );
    expect(await revokeMember(db.db, { ...as(ADMIN), targetUserId: MEMBER })).toMatchObject({ ok: true });
    expect(table("email_intake_authorizations")).toEqual([]);
    expect(table("email_intake_personal_mailboxes")).toEqual([]);
    expect(table("email_intake_messages").map((m) => m.id)).toEqual([id(701)]);
    expect(table("email_intake_mailboxes")).toHaveLength(1);
    expect(h.audits.map((a) => a.action)).toContain("email_intake.personal_revoked");
    expect(JSON.stringify(h.audits)).not.toMatch(/member app pass|imap\.member/);
  });

  it("also deletes the person's own rules and leaves the firm's rules and other people's rules", async () => {
    table("email_intake_rules").push({ id: id(802), org_id: ORG, mailbox_user_id: OWNER, kind: "sender", pattern: "otro@client.com", matter_id: MATTER, created_by: OWNER, direct: false });
    expect(await revokeMember(db.db, { ...as(OWNER), targetUserId: MEMBER })).toMatchObject({ ok: true });
    expect(table("email_intake_rules").map((r) => r.id).sort()).toEqual([id(801), id(802)].sort());
  });

  it("is refused for a person who was never authorized", async () => {
    expect(await revokeMember(db.db, { ...as(OWNER), targetUserId: ADMIN })).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("after the revoke a poll of that mailbox does nothing and the person is refused (403)", async () => {
    await revokeMember(db.db, { ...as(OWNER), targetUserId: MEMBER });
    scripted(mail(101, "cliente@client.com", "Hola"));
    expect(await pollPersonal()).toMatchObject({ skipped: "not_connected" });
    expect(await getPersonalSettings(db.db, as(MEMBER))).toMatchObject({ ok: false, kind: "forbidden", code: "email_intake_personal_not_authorized" });
  });
});

describe("a member without authorization", () => {
  it("is refused (403) on every personal route and nothing is saved or tried", async () => {
    const plain = as(PUPIL);
    table("email_intake_authorizations").length = 0;
    table("email_intake_personal_mailboxes").length = 0;
    const refused = { ok: false, kind: "forbidden", code: "email_intake_personal_not_authorized" };
    expect(await getPersonalSettings(db.db, as(MEMBER))).toMatchObject(refused);
    expect(await connectPersonalMailbox(db.db, { ...as(MEMBER), body: GOOD }, { port: server })).toMatchObject(refused);
    expect(await disconnectPersonalMailbox(db.db, as(MEMBER))).toMatchObject(refused);
    expect(await addPersonalRule(db.db, { ...as(MEMBER), body: { kind: "sender", pattern: "a@b.com", project_id: PROJECT, matter_id: MATTER } })).toMatchObject(refused);
    expect(await listPersonalInbox(db.db, as(MEMBER))).toMatchObject(refused);
    expect(await assignPersonalMessage(db.db, { ...as(MEMBER), messageId: id(700), body: {} })).toMatchObject(refused);
    expect(await getPersonalSettings(db.db, plain)).toMatchObject(refused);
    expect(table("email_intake_personal_mailboxes")).toEqual([]);
    expect(server.calls).toEqual([]);
  });

  it("a pupil who was authorized before becoming a pupil is refused too", async () => {
    table("email_intake_authorizations").push({ org_id: ORG, user_id: PUPIL, authorized_by: OWNER });
    expect(await getPersonalSettings(db.db, as(PUPIL))).toMatchObject({ ok: false, kind: "forbidden" });
  });

  it("someone outside the firm sees nothing (404)", async () => {
    expect(await getPersonalSettings(db.db, as(STRANGER, id(102)))).toMatchObject({ ok: false, kind: "not_found" });
    expect(await getPersonalSettings(db.db, as(STRANGER))).toMatchObject({ ok: false, kind: "not_found" });
    expect(await getPersonalSettings(db.db, as(MEMBER, OTHER_ORG))).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("an authorized member connects and sets rules", () => {
  beforeEach(() => {
    table("email_intake_personal_mailboxes").length = 0;
  });

  it("the connection is tried first; the password is stored encrypted and never returned", async () => {
    const result = await connectPersonalMailbox(db.db, { ...as(MEMBER), body: { ...GOOD, host: "imap.gmail.com", username: "yo@gmail.com" } }, { port: server });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/s3cret|password/i);
    expect(server.calls.map((c) => c.op)).toEqual(["probe"]);
    const row = table("email_intake_personal_mailboxes")[0]!;
    expect(row).toMatchObject({ org_id: ORG, user_id: MEMBER, host: "imap.gmail.com", authserv_id: "mx.google.com" });
    expect(JSON.stringify(row)).not.toContain(GOOD.password);
    expect(row.password_encrypted).toBeTruthy();
    expect(table("email_intake_mailboxes")).toHaveLength(1);
  });

  it("a mailbox that does not work is not saved", async () => {
    server.probeError = new MailboxError("auth");
    expect(await connectPersonalMailbox(db.db, { ...as(MEMBER), body: GOOD }, { port: server })).toMatchObject({ ok: false, code: "email_intake_auth_failed" });
    expect(table("email_intake_personal_mailboxes")).toEqual([]);
  });

  it("disconnecting deletes the credential and what waited", async () => {
    await connectPersonalMailbox(db.db, { ...as(MEMBER), body: GOOD }, { port: server });
    table("email_intake_messages").push({ id: id(700), org_id: ORG, mailbox_user_id: MEMBER, status: "pending", message_key: "a" });
    expect(await disconnectPersonalMailbox(db.db, as(MEMBER))).toMatchObject({ ok: true });
    expect(table("email_intake_personal_mailboxes")).toEqual([]);
    expect(table("email_intake_messages")).toEqual([]);
    expect(table("email_intake_authorizations")).toHaveLength(1);
  });

  it("a personal rule is created by that member, for a matter where they write, and is never direct", async () => {
    const added = await addPersonalRule(db.db, { ...as(MEMBER), body: { kind: "sender", pattern: "Otro@Client.com", project_id: PROJECT, matter_id: MATTER, direct: true } });
    expect(added).toMatchObject({ ok: true, data: { pattern: "otro@client.com", direct: false } });
    expect(table("email_intake_rules").find((r) => r.pattern === "otro@client.com")).toMatchObject({ mailbox_user_id: MEMBER, created_by: MEMBER, direct: false });
    // A matter the member cannot write in.
    h.allowed.delete(`${MEMBER}:${MATTER}`);
    expect(await addPersonalRule(db.db, { ...as(MEMBER), body: { kind: "sender", pattern: "x@client.com", project_id: PROJECT, matter_id: MATTER } })).toMatchObject({ ok: false, code: "email_intake_matter_not_eligible" });
  });

  it("the same sender may have a rule in the firm's mailbox and another in a personal one", async () => {
    await addPersonalRule(db.db, { ...as(MEMBER), body: { kind: "domain", pattern: "firmclient.com", project_id: PROJECT, matter_id: MATTER } });
    expect(table("email_intake_rules").filter((r) => r.pattern === "firmclient.com")).toHaveLength(2);
  });

  it("the settings show only the member's own rules, never the firm's", async () => {
    const result = await getPersonalSettings(db.db, as(MEMBER));
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.data.rules.map((r) => r.pattern)).toEqual(["cliente@client.com"]);
  });
});

describe("a personal mailbox records only what a rule matches (E3)", () => {
  it("records a message from a verified sender that one of the member's rules names, «Por revisar», and nothing else", async () => {
    scripted(mail(101, "cliente@client.com", "Contrato"), mail(102, "banco@bank.com", "Estado de cuenta"), mail(103, "mama@family.org", "Cena"));
    expect(await pollPersonal()).toMatchObject({ received: 1, skipped: 2 });
    const rows = table("email_intake_messages");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ org_id: ORG, mailbox_user_id: MEMBER, status: "pending", from_address: "cliente@client.com", subject: "Contrato", suggested_matter_id: MATTER, delivered_by_rule: false });
    expect(table("email_intake_mailboxes")[0]!.last_uid).toBe(100);
    expect(table("email_intake_personal_mailboxes")[0]).toMatchObject({ last_uid: 103, status: "active" });
  });

  it("stores nothing of the other messages: not the sender, the subject, the size, the names of attachments or the key", async () => {
    scripted(
      mail(101, "banco@bank.com", "Estado de cuenta secreto", true),
      mail(102, "mama@family.org", "Cena del domingo", false),
      message(103, "cliente@client.com", "Phishing sin verificar", { headers: [], attachmentNames: ["clave.pdf"] }),
    );
    expect(await pollPersonal()).toMatchObject({ received: 0, skipped: 3 });
    expect(table("email_intake_messages")).toEqual([]);
    const everything = JSON.stringify(db.tables);
    for (const trace of ["bank.com", "family.org", "secreto", "domingo", "Phishing", "clave.pdf"]) expect(everything).not.toContain(trace);
    // Only the position advanced.
    expect(table("email_intake_personal_mailboxes")[0]).toMatchObject({ last_uid: 103 });
    expect(h.audits.every((a) => !JSON.stringify(a).match(/bank|family|secreto|domingo/))).toBe(true);
  });

  it("an unverified sender that matches a rule is not recorded either", async () => {
    scripted(mail(101, "cliente@client.com", "Contrato", false));
    expect(await pollPersonal()).toMatchObject({ received: 0, skipped: 1 });
    expect(table("email_intake_messages")).toEqual([]);
  });

  it("the member's rules never receive the firm's mail, and the firm's rules never read the member's mailbox", async () => {
    // The firm's rule (domain firmclient.com, direct) does not apply in the personal mailbox.
    scripted(mail(101, "ana@firmclient.com", "Para la firma"));
    expect(await pollPersonal()).toMatchObject({ received: 0 });
    expect(table("email_intake_messages")).toEqual([]);
    expect(h.jobs).toEqual([]);
    // And a firm poll ignores the member's rule.
    server.nextPoll = { uidValidity: 7, baseline: null, highestUid: 104, messages: [message(104, "cliente@client.com", "Del cliente", { headers: [{ name: "Authentication-Results", value: "firm.mx; dmarc=pass header.from=client.com" }] })] };
    const firm = await handleEmailIntakePoll(db.db, job({ orgId: ORG }), { port: server, now: () => NOW });
    expect(firm).toMatchObject({ received: 1 });
    expect(table("email_intake_messages")[0]).toMatchObject({ mailbox_user_id: null, suggested_matter_id: null });
  });

  it("mail from a personal mailbox never goes direct, and uses the member's own credential and trusted id", async () => {
    scripted(mail(101, "cliente@client.com", "Contrato"));
    await pollPersonal();
    expect(h.jobs).toEqual([]);
    expect(server.calls[0]).toMatchObject({ op: "poll", credentials: { host: "imap.member.mx", username: "yo@member.mx", password: "member app pass" } });
  });

  it("the same message that reaches the firm's mailbox and the member's is recorded once in each", async () => {
    scripted(mail(101, "cliente@client.com", "Contrato"));
    await pollPersonal();
    server.nextPoll = { uidValidity: 7, baseline: null, highestUid: 101, messages: [message(101, "cliente@client.com", "Contrato", { headers: [{ name: "Authentication-Results", value: "firm.mx; dmarc=pass header.from=client.com" }] })] };
    await handleEmailIntakePoll(db.db, job({ orgId: ORG }), { port: server, now: () => NOW });
    expect(table("email_intake_messages")).toHaveLength(2);
  });

  it("a person who left the firm loses the credential at the next poll, and nothing is read", async () => {
    table("org_members").splice(table("org_members").findIndex((m) => m.user_id === MEMBER), 1);
    scripted(mail(101, "cliente@client.com", "Contrato"));
    expect(await pollPersonal()).toMatchObject({ skipped: "not_authorized" });
    expect(table("email_intake_personal_mailboxes")).toEqual([]);
    expect(table("email_intake_authorizations")).toEqual([]);
    expect(server.calls).toEqual([]);
  });

  it("a mailbox that fails is marked, with a code", async () => {
    server.nextPoll = new MailboxError("auth");
    expect(await pollPersonal()).toMatchObject({ failed: "auth" });
    expect(table("email_intake_personal_mailboxes")[0]).toMatchObject({ status: "error", last_error: "auth" });
  });

  it("the sweep queues one poll for each personal mailbox as well, deduplicated per person", async () => {
    expect(await enqueueDueEmailIntakePolls(db.db, NOW)).toBe(2);
    expect(h.jobs.map((j) => j.dedupeKey).sort()).toEqual([`email_intake.poll:${ORG}`, `email_intake.poll:${ORG}:${MEMBER}`].sort());
    expect(h.jobs.find((j) => j.payload.userId === MEMBER)?.payload).toEqual({ orgId: ORG, userId: MEMBER });
  });
});

describe("the member's own «Por revisar»", () => {
  beforeEach(() => {
    table("email_intake_messages").push(
      { id: id(700), org_id: ORG, mailbox_user_id: MEMBER, status: "pending", message_key: "a", from_address: "cliente@client.com", subject: "Mío", received_at: "2026-12-04T10:00:00Z", sender_verified: true, attachment_names: [], suggested_matter_id: MATTER },
      { id: id(701), org_id: ORG, mailbox_user_id: null, status: "pending", message_key: "b", from_address: "firma@client.com", subject: "De la firma", received_at: "2026-12-04T11:00:00Z", sender_verified: true, attachment_names: [] },
    );
  });

  it("lists the member's messages only, and the firm's inbox lists the firm's only", async () => {
    const mine = await listPersonalInbox(db.db, as(MEMBER));
    expect(mine.ok && mine.data.messages.map((m) => m.subject)).toEqual(["Mío"]);
    const firm = await listInbox(db.db, as(OWNER));
    expect(firm.ok && firm.data.messages.map((m) => m.subject)).toEqual(["De la firma"]);
  });

  it("the member accepts their own message (delivered as them); the firm's admins cannot accept it, nor the member the firm's", async () => {
    expect(await assignPersonalMessage(db.db, { ...as(MEMBER), messageId: id(700), body: { project_id: PROJECT, matter_id: MATTER } })).toMatchObject({ ok: true });
    expect(table("email_intake_messages").find((m) => m.id === id(700))).toMatchObject({ status: "delivering", accepted_by: MEMBER, matter_id: MATTER });
    expect(h.jobs.map((j) => j.kind)).toEqual(["email_intake.deliver"]);
    table("email_intake_messages").find((m) => m.id === id(700))!.status = "pending";
    h.allowed.set(`${OWNER}:${MATTER}`, ORG);
    expect(await assignMessage(db.db, { ...as(OWNER), messageId: id(700), body: { project_id: PROJECT, matter_id: MATTER } })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await assignPersonalMessage(db.db, { ...as(MEMBER), messageId: id(701), body: { project_id: PROJECT, matter_id: MATTER } })).toMatchObject({ ok: false, kind: "not_found" });
  });
});
