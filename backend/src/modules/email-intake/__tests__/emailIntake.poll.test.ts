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
import { enqueueDueEmailIntakePolls, handleEmailIntakePoll } from "../emailIntake.poll";
import { sealPassword } from "../emailIntake.secrets";
import { MailboxError, MAX_NEW_PER_POLL } from "../emailIntake.shared";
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
        authserv_id: "firm.mx",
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
  it("only marks where \"new\" starts: mail already in the inbox is never read or recorded", async () => {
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
      { op: "poll", credentials: { host: GOOD.host, port: 993, security: "tls", username: GOOD.username, password: GOOD.password } },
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
    server.poll = async (_c, state) => {
      asked = state.limit;
      return poll([101]);
    };
    await run();
    expect(asked).toBe(MAX_NEW_PER_POLL);
  });

  it("keeps the sender, subject and attachment names only, never a body or an attachment", async () => {
    server.nextPoll = poll([101], "ana@client.com", "Revisar cláusula");
    await run();
    expect(Object.keys(messages()[0]!).sort()).toEqual(
      ["attachment_names", "delivered_by_rule", "from_address", "id", "mailbox_user_id", "message_key", "org_id", "received_at", "sender_verified", "size_bytes", "status", "subject", "suggested_matter_id", "suggested_rule_id", "uid", "uid_validity"].sort(),
    );
  });
});

describe("where a message goes", () => {
  it("every message waits «por revisar», outside any matter: no request, no delivery, nobody accepted it", async () => {
    server.nextPoll = poll([101, 102], "someone@else.org");
    await run();
    expect(messages()).toHaveLength(2);
    for (const row of messages()) {
      expect(row).toMatchObject({ status: "pending", suggested_matter_id: null });
      expect([row.matter_id, row.accepted_by, row.request_id].every((value) => value === undefined || value === null)).toBe(true);
    }
    expect(h.jobs).toEqual([]);
  });

  it("a verified sender with a rule gets the rule's matter only as a suggestion: still pending, nothing queued", async () => {
    server.nextPoll = poll([101]);
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", suggested_matter_id: MATTER, suggested_rule_id: id(800), sender_verified: true });
    expect(messages()[0]!.matter_id ?? null).toBeNull();
    expect(h.jobs).toEqual([]);
  });

  it("a sender the mail system did not vouch for waits with no suggestion, marked unverified", async () => {
    server.nextPoll = { ...poll([101]), messages: [message(101, "ana@client.com", "Urgente", { headers: [] })] };
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", suggested_matter_id: null, sender_verified: false });
  });

  it("a sender-written Authentication-Results (another authserv-id) suggests nothing and is not verified", async () => {
    const written = [{ name: "Authentication-Results", value: "mx.attacker.example; dmarc=pass header.from=client.com" }];
    server.nextPoll = { ...poll([101]), messages: [message(101, "ana@client.com", "Urgente", { headers: written })] };
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", suggested_matter_id: null, sender_verified: false });
  });

  it("keeps the attachment names for the reviewer, not the files", async () => {
    server.nextPoll = { ...poll([101]), messages: [message(101, "ana@client.com", "Con anexos", { attachmentNames: ["contrato.pdf", "anexo.docx"] })] };
    await run();
    expect(messages()[0]!.attachment_names).toEqual(["contrato.pdf", "anexo.docx"]);
  });

  it("answers nobody: the summary audit holds counts, never a sender or a subject", async () => {
    server.nextPoll = poll([101, 102], "ana@client.com", "Secreto de Patito SA");
    await run();
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({ action: "email_intake.polled", orgId: ORG, detail: { received: 2, suggested: 2, waiting: 2 } });
    expect(JSON.stringify(h.audits)).not.toMatch(/Patito|ana@client/);
  });
});

describe("B1: a Microsoft 365 mailbox read closed, never by its stored value", () => {
  // Before the sentinel existed, main (28654e32) defaulted a connected M365
  // mailbox's authserv_id to its IMAP host without a first label; a row
  // connected under an explicit override keeps whatever the owner typed.
  // Both are still read today for a mailbox nobody has reconnected since.
  it.each([
    ["the legacy default main used to store", "office365.com"],
    ["an explicit override of the sentinel's own value", "office365.com"],
    ["an explicit override of an unrelated value", "mx.attacker-picked.example"],
  ])("%s never authenticates a header that forges it, even with a direct rule", async (_label, stored) => {
    mailbox().host = "outlook.office365.com";
    mailbox().authserv_id = stored;
    const rule = db.tables.email_intake_rules![0]!;
    rule.direct = true; // owner/admin turned the direct switch on for this rule
    const forged = [{ name: "Authentication-Results", value: `${stored}; dmarc=pass header.from=client.com` }];
    server.nextPoll = { ...poll([101]), messages: [message(101, "ana@client.com", "Urgente", { headers: forged })] };
    await run();
    expect(messages()[0]).toMatchObject({ status: "pending", suggested_matter_id: null, sender_verified: false });
    expect([messages()[0]!.matter_id, messages()[0]!.accepted_by].every((value) => value === undefined || value === null)).toBe(true);
    expect(h.jobs).toEqual([]);
  });

  it.each(["outlook.office365.com", "outlook.office.com", "outlook.office.de", "outlook.office365.us"])(
    "closes reading for every Exchange Online host, %s included, regardless of the stored value",
    async (host) => {
      mailbox().host = host;
      mailbox().authserv_id = host.split(".").slice(1).join("."); // what defaultAuthservId would have invented
      const forged = [{ name: "Authentication-Results", value: `${mailbox().authserv_id}; dmarc=pass header.from=client.com` }];
      server.nextPoll = { ...poll([101]), messages: [message(101, "ana@client.com", "Urgente", { headers: forged })] };
      await run();
      expect(messages()[0]).toMatchObject({ sender_verified: false, suggested_matter_id: null });
    },
  );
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
