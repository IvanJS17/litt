import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  allowed: new Map<string, string>(),
}));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));
vi.mock("../../requests/requests.service", () => ({
  // The matter must be one the person writes in; the firm of the matter is the one given.
  checkIntakeTarget: vi.fn(async (_db: unknown, target: { matterId: string; userId: string }) => {
    const organizationId = h.allowed.get(`${target.userId}:${target.matterId}`);
    return organizationId ? { ok: true, data: { organizationId } } : { ok: false, kind: "not_found", detail: "Not found" };
  }),
}));

import { MailboxError } from "../emailIntake.shared";
import { BlockedHostError } from "../emailIntake.imap";
import { addRule, connectMailbox, deleteRule, disconnectMailbox, getEmailIntakeSettings, listIntakeMatters, testMailbox } from "../emailIntake.settings";
import { ADMIN, GOOD, MATTER, ORG, OWNER, PROJECT, PUPIL, SECOND_MATTER, SECOND_PROJECT, STRANGER, OTHER_ORG, fakeServer, world, id } from "./world";

const PASSWORD = GOOD.password;
let db: ReturnType<typeof world>;
let server: ReturnType<typeof fakeServer>;
const as = (userId: string, orgId: unknown = ORG) => ({ userId, userEmail: `${userId}@test.local`, orgId });
let clock = 1_000_000;
const deps = () => ({ port: server, now: () => (clock += 60_000) });

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-intake-suite";
  h.audits = [];
  h.allowed = new Map([
    [`${OWNER}:${MATTER}`, ORG],
    [`${ADMIN}:${MATTER}`, ORG],
  ]);
  db = world();
  server = fakeServer();
});
afterEach(() => vi.restoreAllMocks());

describe("who may manage the mailbox", () => {
  it("an owner and an admin read the settings; a pupil is refused (403); a stranger and a personal space see nothing (404)", async () => {
    expect((await getEmailIntakeSettings(db.db, as(OWNER))).ok).toBe(true);
    expect((await getEmailIntakeSettings(db.db, as(ADMIN))).ok).toBe(true);
    const pupil = await getEmailIntakeSettings(db.db, as(PUPIL));
    expect(pupil).toMatchObject({ ok: false, kind: "forbidden", code: "org_admin_required" });
    expect(await getEmailIntakeSettings(db.db, as(STRANGER))).toMatchObject({ ok: false, kind: "not_found" });
    expect(await getEmailIntakeSettings(db.db, as(STRANGER, id(102)))).toMatchObject({ ok: false, kind: "not_found" });
    expect(await getEmailIntakeSettings(db.db, as(OWNER, "not-a-uuid"))).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("a pupil cannot connect, test, add a rule or disconnect", async () => {
    expect(await connectMailbox(db.db, { ...as(PUPIL), body: GOOD }, deps())).toMatchObject({ ok: false, kind: "forbidden" });
    expect(await testMailbox(db.db, { ...as(PUPIL), body: GOOD }, deps())).toMatchObject({ ok: false, kind: "forbidden" });
    expect(await addRule(db.db, { ...as(PUPIL), body: {} })).toMatchObject({ ok: false, kind: "forbidden" });
    expect(await disconnectMailbox(db.db, as(PUPIL))).toMatchObject({ ok: false, kind: "forbidden" });
    expect(db.tables.email_intake_mailboxes ?? []).toEqual([]);
    expect(server.calls).toEqual([]);
  });
});

describe("connecting the mailbox", () => {
  it("tries the connection first, then stores the password encrypted and never returns it", async () => {
    const result = await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    expect(result.ok).toBe(true);
    expect(server.calls.map((call) => call.op)).toEqual(["probe"]);
    expect(server.calls[0]!.credentials.password).toBe(PASSWORD);
    const stored = db.tables.email_intake_mailboxes![0]!;
    expect(JSON.stringify(stored)).not.toContain(PASSWORD);
    expect(stored.password_encrypted).toEqual(expect.any(String));
    expect(stored.password_iv).toEqual(expect.any(String));
    expect(stored.password_tag).toEqual(expect.any(String));
    expect(stored).toMatchObject({ org_id: ORG, host: "imap.firm.mx", security: "tls", authserv_id: "firm.mx", last_uid: null, connected_by: OWNER });
    // Nothing the browser reads carries the secret.
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
    expect(JSON.stringify(await getEmailIntakeSettings(db.db, as(OWNER)))).not.toMatch(/password|s3cret/);
  });

  it("never writes the password to the audit record", async () => {
    await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({ action: "email_intake.mailbox_connected", orgId: ORG });
    expect(JSON.stringify(h.audits)).not.toContain(PASSWORD);
  });

  it("does not save a mailbox whose connection fails, and says why by code only", async () => {
    server.probeError = new MailboxError("auth");
    const refused = await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    expect(refused).toMatchObject({ ok: false, kind: "unprocessable", code: "email_intake_auth_failed" });
    expect(db.tables.email_intake_mailboxes ?? []).toEqual([]);
    expect(JSON.stringify(refused)).not.toContain(PASSWORD);
    server.probeError = new MailboxError("tls");
    expect(await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps())).toMatchObject({ code: "email_intake_tls_failed" });
    server.probeError = new MailboxError("folder");
    expect(await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps())).toMatchObject({ code: "email_intake_folder_missing" });
  });

  it("refuses a host that is not a public mail server", async () => {
    server.probe = async () => {
      throw new BlockedHostError();
    };
    expect(await connectMailbox(db.db, { ...as(OWNER), body: { ...GOOD, host: "internal.local" } }, deps())).toMatchObject({
      ok: false,
      code: "email_intake_host_blocked",
    });
    expect(db.tables.email_intake_mailboxes ?? []).toEqual([]);
  });

  it("refuses an unencrypted connection before it touches the network", async () => {
    const result = await connectMailbox(db.db, { ...as(OWNER), body: { ...GOOD, security: "none" } }, deps());
    expect(result).toMatchObject({ ok: false, kind: "validation" });
    expect(server.calls).toEqual([]);
  });

  it("does not save the password in clear when the encryption key is missing", async () => {
    delete process.env.MCP_CONNECTORS_ENCRYPTION_SECRET;
    delete process.env.USER_API_KEYS_ENCRYPTION_SECRET;
    const result = await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    expect(result).toMatchObject({ ok: false, kind: "unavailable" });
    expect(db.tables.email_intake_mailboxes ?? []).toEqual([]);
    expect(server.calls).toEqual([]);
  });

  it("a firm has one mailbox: connecting again replaces it, restarts \"new\" and clears what waited under the old one", async () => {
    await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    db.tables.email_intake_mailboxes![0]!.last_uid = 500;
    db.tables.email_intake_messages = [{ id: id(700), org_id: ORG, status: "pending" }, { id: id(701), org_id: ORG, status: "delivered" }];
    await connectMailbox(db.db, { ...as(ADMIN), body: { ...GOOD, authserv_id: "mx.google.com" } }, deps());
    expect(db.tables.email_intake_mailboxes).toHaveLength(1);
    expect(db.tables.email_intake_mailboxes![0]).toMatchObject({ authserv_id: "mx.google.com", last_uid: null, connected_by: ADMIN });
    expect(db.tables.email_intake_messages!.map((row) => row.id)).toEqual([id(701)]);
  });

  it("saves the mailbox first and only then clears what waited: a failed save loses no message", async () => {
    await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    db.tables.email_intake_messages = [{ id: id(700), org_id: ORG, status: "pending" }];
    server.probeError = new MailboxError("connect");
    await connectMailbox(db.db, { ...as(ADMIN), body: GOOD }, deps());
    expect(db.tables.email_intake_messages!.map((row) => row.id)).toEqual([id(700)]);
    server.probeError = null;
    const realFrom = db.db.from.bind(db.db);
    const order: string[] = [];
    (db.db as { from: unknown }).from = (table: string) => {
      const builder = realFrom(table) as unknown as Record<string, unknown>;
      return new Proxy(builder, {
        get(target, key: string) {
          if (key === "update" || key === "insert" || key === "delete") order.push(`${table}.${key}`);
          return target[key];
        },
      });
    };
    await connectMailbox(db.db, { ...as(ADMIN), body: GOOD }, deps());
    expect(order.findIndex((step) => step === "email_intake_mailboxes.update")).toBeLessThan(order.findIndex((step) => step === "email_intake_messages.delete"));
  });

  it("shows the trusted authserv-id: derived from the host unless the owner or admin sets it, and no folder is ever chosen", async () => {
    const result = await connectMailbox(db.db, { ...as(OWNER), body: { ...GOOD, folder: "Secreto" } }, deps());
    expect(result).toMatchObject({ ok: true, data: { authserv_id: "firm.mx" } });
    expect(JSON.stringify(db.tables.email_intake_mailboxes)).not.toContain("Secreto");
    expect(JSON.stringify(await getEmailIntakeSettings(db.db, as(OWNER)))).toContain('"authserv_id":"firm.mx"');
  });
});

describe("testing the connection", () => {
  it("tries the inbox and saves nothing", async () => {
    const result = await testMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    expect(result).toEqual({ ok: true, data: { ok: true } });
    expect(db.tables.email_intake_mailboxes ?? []).toEqual([]);
    expect(h.audits).toEqual([]);
  });

  it("limits how often a firm may try", async () => {
    const fixed = { port: server, now: () => 5_000_000 };
    expect((await testMailbox(db.db, { ...as(OWNER), body: GOOD }, fixed)).ok).toBe(true);
    expect(await testMailbox(db.db, { ...as(OWNER), body: GOOD }, fixed)).toMatchObject({ ok: false, kind: "conflict", code: "email_intake_test_too_soon" });
    expect(server.calls).toHaveLength(1);
  });
});

describe("disconnecting", () => {
  it("deletes the credential at once, and what waited for review with it", async () => {
    await connectMailbox(db.db, { ...as(OWNER), body: GOOD }, deps());
    db.tables.email_intake_messages = [{ id: id(700), org_id: ORG, status: "pending" }];
    const result = await disconnectMailbox(db.db, as(ADMIN));
    expect(result).toEqual({ ok: true, data: { disconnected: true } });
    expect(db.tables.email_intake_mailboxes).toEqual([]);
    expect(db.tables.email_intake_messages).toEqual([]);
    expect(h.audits.at(-1)).toMatchObject({ action: "email_intake.mailbox_disconnected" });
    expect(await disconnectMailbox(db.db, as(ADMIN))).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("routing rules", () => {
  const body = (extra: Record<string, unknown> = {}) => ({ kind: "domain", pattern: "@Client.com", project_id: PROJECT, matter_id: MATTER, ...extra });

  it("an owner adds a rule for a matter they write in, normalized and audited", async () => {
    const result = await addRule(db.db, { ...as(OWNER), body: body() });
    expect(result).toMatchObject({ ok: true, data: { kind: "domain", pattern: "client.com", matter_id: MATTER } });
    expect(db.tables.email_intake_rules![0]).toMatchObject({ org_id: ORG, pattern: "client.com", created_by: OWNER });
    expect(h.audits.at(-1)).toMatchObject({ action: "email_intake.rule_added", projectId: PROJECT });
  });

  it("refuses a matter the person cannot write in, or one of another firm (a rule never reaches further than its author)", async () => {
    expect(await addRule(db.db, { ...as(OWNER), body: body({ matter_id: SECOND_MATTER, project_id: SECOND_PROJECT }) })).toMatchObject({
      ok: false,
      code: "email_intake_matter_not_eligible",
    });
    h.allowed.set(`${OWNER}:${MATTER}`, OTHER_ORG);
    expect(await addRule(db.db, { ...as(OWNER), body: body() })).toMatchObject({ ok: false, code: "email_intake_matter_not_eligible" });
    expect(db.tables.email_intake_rules ?? []).toEqual([]);
  });

  it("refuses a second rule for the same sender and malformed ones", async () => {
    expect((await addRule(db.db, { ...as(OWNER), body: body() })).ok).toBe(true);
    expect(await addRule(db.db, { ...as(OWNER), body: body({ pattern: "CLIENT.com" }) })).toMatchObject({ ok: false, kind: "conflict", code: "email_intake_rule_exists" });
    expect(await addRule(db.db, { ...as(OWNER), body: body({ kind: "regex" }) })).toMatchObject({ ok: false, kind: "validation" });
    expect(await addRule(db.db, { ...as(OWNER), body: body({ kind: "sender", pattern: "not an address" }) })).toMatchObject({ ok: false, kind: "validation" });
  });

  it("shows a matter's name only to someone who can open it", async () => {
    await addRule(db.db, { ...as(OWNER), body: body() });
    const owner = await getEmailIntakeSettings(db.db, as(OWNER));
    expect(owner.ok && owner.data.rules[0]!.matter_name).toBe("Iguala Acme");
    db.tables.matter_memberships = db.tables.matter_memberships!.filter((row) => row.user_id !== ADMIN);
    const admin = await getEmailIntakeSettings(db.db, as(ADMIN));
    expect(admin.ok && admin.data.rules[0]).toMatchObject({ matter_name: null, project_id: null });
  });

  it("lists as candidates only the private retainers the person owns or edits", async () => {
    const owner = await listIntakeMatters(db.db, as(OWNER));
    expect(owner.ok && owner.data.map((matter) => matter.matter_id)).toEqual([MATTER]);
  });

  it("deletes a rule of the firm and nobody else's", async () => {
    await addRule(db.db, { ...as(OWNER), body: body() });
    const ruleId = db.tables.email_intake_rules![0]!.id;
    expect(await deleteRule(db.db, { ...as(STRANGER), ruleId })).toMatchObject({ ok: false });
    expect(db.tables.email_intake_rules).toHaveLength(1);
    expect(await deleteRule(db.db, { ...as(ADMIN), ruleId })).toEqual({ ok: true, data: { deleted: true } });
    expect(db.tables.email_intake_rules).toEqual([]);
    expect(h.audits.at(-1)).toMatchObject({ action: "email_intake.rule_removed" });
  });
});
