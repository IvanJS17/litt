import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  jobs: [] as { kind: string; payload: Record<string, unknown>; dedupeKey?: string }[],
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

import { BlockedHostError } from "../emailIntake.imap";
import { enqueueDueEmailIntakePolls, handleEmailIntakePoll, purgeExpiredIntake } from "../emailIntake.poll";
import { sealPassword } from "../emailIntake.secrets";
import { MailboxError, MAX_NEW_PER_POLL, MAX_RULE_DELIVERIES_PER_POLL } from "../emailIntake.shared";
import { GOOD, MATTER, ORG, OWNER, fakeServer, id, job, message, world } from "./world";

let db: ReturnType<typeof world>;
let server: ReturnType<typeof fakeServer>;
const NOW = new Date("2026-12-04T16:00:00Z");
const run = () => handleEmailIntakePoll(db.db, job({ orgId: ORG }), { port: server, now: () => NOW });
const mailbox = () => db.tables.email_intake_mailboxes![0]!;
const messages = () => db.tables.email_intake_messages ?? [];
const poll = (uids: number[], from: string | null = "ana@client.com", subject = "Contrato") => ({
  uidValidity: 7,
  baseline: null,
  highestUid: Math.max(...uids),
  messages: uids.map((uid) => message(uid, from, `${subject} ${uid}`)),
});

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-intake-suite";
  h.audits = [];
  h.jobs = [];
  server = fakeServer();
  db = world({
    email_intake_mailboxes: [
      {
        org_id: ORG,
        host: GOOD.host,
        port: 993,
        security: "tls",
        username: GOOD.username,
        ...sealPassword(GOOD.password)!,
        folder: "INBOX",
        uid_validity: 7,
        last_uid: 100,
        status: "active",
        connected_by: OWNER,
      },
    ],
    email_intake_rules: [{ id: id(800), org_id: ORG, kind: "domain", pattern: "client.com", matter_id: MATTER, created_by: OWNER }],
  });
});

describe("the first poll", () => {
  it("only marks where \"new\" starts: mail already in the folder is never read or recorded", async () => {
    mailbox().last_uid = null;
    mailbox().uid_validity = null;
    server.nextPoll = { uidValidity: 7, baseline: 250, highestUid: 250, messages: [] };
    expect(await run()).toEqual({ baseline: 250 });
    expect(mailbox()).toMatchObject({ last_uid: 250, uid_validity: 7, status: "active" });
    expect(messages()).toEqual([]);
  });

  it("asks the server with the stored position and the credential it opened, nothing else", async () => {
    server.nextPoll = poll([101]);
    await run();
    expect(server.calls).toEqual([
      { op: "poll", folder: "INBOX", credentials: { host: GOOD.host, port: 993, security: "tls", username: GOOD.username, password: GOOD.password } },
    ]);
  });
});

describe("recording new mail", () => {
  it("records each message once, by Message-ID, even if the server shows it twice or again later", async () => {
    server.nextPoll = { ...poll([101, 102]), messages: [message(101, "ana@client.com", "Uno"), message(102, "ana@client.com", "Uno otra vez", { messageId: "<m101@client.com>" })] };
    await run();
    expect(messages()).toHaveLength(1);
    server.nextPoll = poll([103]);
    mailbox().last_uid = 102;
    await run();
    server.nextPoll = { ...poll([104]), messages: [message(104, "ana@client.com", "Copia", { messageId: "<m103@client.com>" })] };
    await run();
    expect(messages().map((row) => row.uid)).toEqual([101, 103]);
  });

  it("moves the position forward so the next poll starts after the last message looked at", async () => {
    server.nextPoll = poll([101, 105]);
    await run();
    expect(mailbox()).toMatchObject({ last_uid: 105, status: "active", last_error: null, last_polled_at: NOW.toISOString() });
  });

  it("skips automatic mail and still moves past it", async () => {
    server.nextPoll = {
      ...poll([101]),
      messages: [message(101, "ana@client.com", "Fuera de oficina", { headers: [{ name: "Auto-Submitted", value: "auto-replied" }] })],
    };
    await run();
    expect(messages()).toEqual([]);
    expect(mailbox().last_uid).toBe(101);
  });

  it("bounds a poll: it asks for at most MAX_NEW_PER_POLL messages", async () => {
    let asked = 0;
    server.poll = async (_c, _f, state) => {
      asked = state.limit;
      return poll([101]);
    };
    await run();
    expect(asked).toBe(MAX_NEW_PER_POLL);
  });

  it("keeps the sender and subject only, never a body or an attachment", async () => {
    server.nextPoll = poll([101], "ana@client.com", "Revisar cláusula");
    await run();
    expect(Object.keys(messages()[0]!).sort()).toEqual(
      ["acted_by", "from_address", "id", "matter_id", "message_key", "org_id", "received_at", "routed_by", "rule_id", "sender_verified", "size_bytes", "status", "subject", "uid", "uid_validity"].sort(),
    );
  });
});

describe("where a message goes", () => {
  it("a verified sender with a rule goes to the rule's matter and a delivery is queued", async () => {
    server.nextPoll = poll([101]);
    await run();
    expect(messages()[0]).toMatchObject({ status: "delivering", matter_id: MATTER, routed_by: "rule", rule_id: id(800), acted_by: OWNER, sender_verified: true });
    expect(h.jobs).toEqual([{ kind: "email_intake.deliver", payload: { messageId: messages()[0]!.id }, dedupeKey: `email_intake.deliver:${messages()[0]!.id}`, maxAttempts: 3 }]);
  });

  it("a sender nobody has a rule for waits in the unassigned inbox, and nothing is queued", async () => {
    server.nextPoll = poll([101], "someone@else.org");
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", matter_id: null, routed_by: null });
    expect(h.jobs).toEqual([]);
  });

  it("a forged sender (the mail system did not vouch for it) never reaches a client's matter: it waits, marked unverified", async () => {
    server.nextPoll = { ...poll([101]), messages: [message(101, "ana@client.com", "Urgente", { headers: [] })] };
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", matter_id: null, sender_verified: false });
    expect(h.jobs).toEqual([]);
  });

  it("sends at most MAX_RULE_DELIVERIES_PER_POLL messages to matters in one poll; the rest wait in the inbox", async () => {
    const uids = Array.from({ length: MAX_RULE_DELIVERIES_PER_POLL + 3 }, (_, index) => 101 + index);
    server.nextPoll = poll(uids);
    await run();
    expect(messages().filter((row) => row.status === "delivering")).toHaveLength(MAX_RULE_DELIVERIES_PER_POLL);
    expect(messages().filter((row) => row.status === "pending")).toHaveLength(3);
  });

  it("answers nobody: the summary audit holds counts, never a sender or a subject", async () => {
    server.nextPoll = poll([101, 102], "ana@client.com", "Secreto de Patito SA");
    await run();
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({ action: "email_intake.polled", orgId: ORG, detail: { received: 2, routed: 2, waiting: 0 } });
    expect(JSON.stringify(h.audits)).not.toMatch(/Patito|ana@client/);
  });
});

describe("a mailbox that does not work", () => {
  it.each([
    ["auth", new MailboxError("auth")],
    ["tls", new MailboxError("tls")],
    ["connect", new MailboxError("connect")],
    ["connect", new BlockedHostError()],
  ])("is marked with the code %s and waits longer before the next try", async (code, error) => {
    server.nextPoll = error as MailboxError;
    server.poll = async () => {
      throw error;
    };
    expect(await run()).toEqual({ failed: code });
    expect(mailbox()).toMatchObject({ status: "error", last_error: code, last_uid: 100 });
    expect(messages()).toEqual([]);
  });

  it("is marked when its credential no longer opens", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mailbox().password_tag = "AAAA";
    expect(await run()).toEqual({ skipped: "credential_unreadable" });
    expect(mailbox()).toMatchObject({ status: "error", last_error: "other" });
    expect(server.calls).toEqual([]);
  });

  it("does nothing for a firm without a mailbox (disconnected while the job waited)", async () => {
    db.tables.email_intake_mailboxes = [];
    expect(await run()).toEqual({ skipped: "not_connected" });
    expect(server.calls).toEqual([]);
  });
});

describe("which mailboxes are polled", () => {
  it("queues one deduplicated job per firm that is due, later for one with an error", async () => {
    const t = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
    db.tables.email_intake_mailboxes = [
      { org_id: id(200), status: "active", last_polled_at: null },
      { org_id: id(201), status: "active", last_polled_at: t(1) },
      { org_id: id(202), status: "active", last_polled_at: t(3) },
      { org_id: id(203), status: "error", last_polled_at: t(5) },
      { org_id: id(204), status: "error", last_polled_at: t(20) },
    ];
    expect(await enqueueDueEmailIntakePolls(db.db, NOW)).toBe(3);
    expect(h.jobs.map((entry) => entry.dedupeKey)).toEqual([`email_intake.poll:${id(200)}`, `email_intake.poll:${id(202)}`, `email_intake.poll:${id(204)}`]);
  });
});

describe("what nobody accepts is deleted after 30 days", () => {
  it("deletes old pending and discarded rows, keeps recent ones and delivered ones", async () => {
    const day = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60_000).toISOString();
    db.tables.email_intake_messages = [
      { id: id(1), status: "pending", received_at: day(31) },
      { id: id(2), status: "discarded", received_at: day(40) },
      { id: id(3), status: "pending", received_at: day(29) },
      { id: id(4), status: "delivered", received_at: day(90) },
    ];
    await purgeExpiredIntake(db.db, NOW);
    expect(messages().map((row) => row.id).sort()).toEqual([id(3), id(4)]);
  });
});
