import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audits: [] as Record<string, unknown>[],
  access: { ok: true as boolean, kind: "not_found" as string },
  created: [] as Record<string, unknown>[],
  linked: [] as Record<string, unknown>[],
  stored: [] as { filename: string; fileType: string; bytes: Buffer; userId: string; projectId: string }[],
  quotaFull: false,
  textReady: true,
  order: [] as string[],
}));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));
vi.mock("../../../lib/documentTextCache", () => ({
  loadVersionTextState: vi.fn(async () => {
    h.order.push("text-check");
    return h.textReady ? { revision: "r", text: "indexed", textlessPageCount: 0 } : { revision: "r", text: null, textlessPageCount: 0 };
  }),
}));
vi.mock("../../documents/documents.service", () => ({
  storeEmailIntakeDocument: vi.fn(async (_db: unknown, args: { filename: string; fileType: string; bytes: Buffer; userId: string; projectId: string }) => {
    if (h.quotaFull) return { ok: false, kind: "unprocessable", detail: "full", code: "storage_quota_exceeded" };
    h.stored.push(args);
    h.order.push(`store:${args.filename}`);
    const n = h.stored.length;
    return { ok: true, data: { document_id: `doc-${n}`, version_id: `ver-${n}`, filename: args.filename } };
  }),
}));
vi.mock("../../requests/requests.service", () => ({
  checkIntakeTarget: vi.fn(async () => (h.access.ok ? { ok: true, data: { organizationId: "00000000-0000-4000-8000-000000000100" } } : { ok: false, kind: h.access.kind, detail: "no" })),
  createIntakeRequest: vi.fn(async (_db: unknown, input: Record<string, unknown>) => {
    h.created.push(input);
    h.order.push("create");
    return { ok: true, data: { requestId: "req-1", organizationId: "00000000-0000-4000-8000-000000000100" } };
  }),
  linkIntakeDocuments: vi.fn(async (_db: unknown, input: Record<string, unknown>) => {
    h.linked.push(input);
    h.order.push("link");
    return { ok: true, data: null };
  }),
  startIntakeTriage: vi.fn(),
  checkChannelRoute: vi.fn(async () => ({ ok: true })),
}));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ExtractionBusyError } from "../../../lib/extraction/isolated";
import { storeEmailIntakeDocument } from "../../documents/documents.service";
import type { MailParseResult } from "../../../lib/extraction/mailParse";
import { handleEmailIntakeDeliver, emailNote, markEmailIntakeDeliverFailed } from "../emailIntake.deliver";
import { sealPassword } from "../emailIntake.secrets";
import { MailboxError, MAX_MESSAGE_BYTES } from "../emailIntake.shared";
import { GOOD, MATTER, ORG, OWNER, PROJECT, fakeServer, id, job, world } from "./world";
import { tryClaimLargeFile } from "../../../lib/extraction/largeFile";

let db: ReturnType<typeof world>;
let server: ReturnType<typeof fakeServer>;
const triage = vi.fn();
const sleep = vi.fn(async () => undefined);
const parsed = (extra: Partial<MailParseResult> = {}): MailParseResult => ({
  subject: "Revisión de contrato de arrendamiento",
  text: "Adjunto el borrador.\nGracias, Ana",
  attachments: [{ filename: "Contrato.docx", fileType: "docx", bytes: new Uint8Array([1, 2, 3]) }],
  leftOut: { type: 0, size: 0, count: 0 },
  ...extra,
});
const parse = vi.fn(async (_source: Buffer): Promise<MailParseResult> => parsed());
const run = (messageId = id(700), attempts = 1) =>
  handleEmailIntakeDeliver(db.db, job({ messageId }, { attempts }), { port: server, parse, sleep, triage, textWait: { attempts: 3, everyMs: 1 } });
const row = () => db.tables.email_intake_messages![0]!;

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-intake-suite";
  h.audits = [];
  h.access = { ok: true, kind: "not_found" };
  h.created = [];
  h.linked = [];
  h.stored = [];
  h.quotaFull = false;
  h.textReady = true;
  h.order = [];
  triage.mockReset();
  sleep.mockClear();
  parse.mockClear();
  server = fakeServer();
  server.sources.set(101, Buffer.from("raw message"));
  db = world({
    email_intake_mailboxes: [
      { org_id: ORG, host: GOOD.host, port: 993, security: "tls", username: GOOD.username, ...sealPassword(GOOD.password)!, authserv_id: "firm.mx", uid_validity: 7 },
    ],
    email_intake_messages: [
      {
        id: id(700),
        org_id: ORG,
        uid: 101,
        uid_validity: 7,
        received_at: "2026-12-04T15:00:00Z",
        from_address: "ana@client.com",
        subject: "Contrato",
        status: "delivering",
        matter_id: MATTER,
        request_id: null,
        accepted_by: OWNER,
      },
    ],
  });
});

describe("delivering a message to a matter", () => {
  it("makes a draft request titled with the subject, stores the text and the attachment in the matter, links them and lets Donna read it", async () => {
    const result = await run();
    expect(result).toEqual({ delivered: true, request_id: "req-1", attachments_kept: 1, attachments_left_out: 0 });
    expect(h.created).toEqual([{ matterId: MATTER, projectId: PROJECT, userId: OWNER, title: "Revisión de contrato de arrendamiento", receivedOn: "2026-12-04" }]);
    expect(h.stored.map((s) => [s.filename, s.fileType, s.userId, s.projectId])).toEqual([
      ["Correo - Revisión de contrato de arrendamiento.md", "md", OWNER, PROJECT],
      ["Contrato.docx", "docx", OWNER, PROJECT],
    ]);
    expect(h.stored[0]!.bytes.toString("utf8")).toContain("Adjunto el borrador.");
    expect(h.stored[0]!.bytes.toString("utf8")).toContain("**De:** ana@client.com");
    expect(h.linked.map((l) => l.documents)).toEqual([[{ documentId: "doc-1", versionId: "ver-1" }], [{ documentId: "doc-2", versionId: "ver-2" }]]);
    expect(triage).toHaveBeenCalledTimes(1);
    expect(triage.mock.calls[0]![1]).toMatchObject({ requestId: "req-1", matterId: MATTER, projectId: PROJECT, userId: OWNER });
  });

  it("makes the request before it stores documents, and Donna reads only after they are linked", async () => {
    await run();
    expect(h.order.indexOf("create")).toBeLessThan(h.order.indexOf("store:Contrato.docx"));
    expect(triage).toHaveBeenCalledAfter(vi.mocked(parse));
    expect(h.order.at(-1)).toBe("text-check");
  });

  it("waits a bounded time for the text to be indexed, then lets Donna read anyway", async () => {
    h.textReady = false;
    await run();
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(triage).toHaveBeenCalledTimes(1);
  });

  it("leaves the message as delivered, with no sender or subject, only counts; and records it in the audit without text", async () => {
    await run();
    expect(row()).toMatchObject({ status: "delivered", from_address: null, subject: null, request_id: "req-1", attachments_kept: 1, attachments_left_out: 0 });
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({
      action: "email_intake.message_delivered",
      userId: OWNER,
      projectId: PROJECT,
      detail: { message_id: id(700), matter_id: MATTER, request_id: "req-1", accepted_by: OWNER, attachments_kept: 1 },
    });
    expect(JSON.stringify(h.audits)).not.toMatch(/Adjunto|ana@client|arrendamiento/);
  });

  it("reads the message from the mailbox under the size limit and decodes it in the parser (isolated), not here", async () => {
    await run();
    expect(server.calls.map((c) => c.op)).toEqual(["fetch"]);
    expect(parse).toHaveBeenCalledWith(Buffer.from("raw message"));
    const source = readFileSync(join(__dirname, "../emailIntake.deliver.ts"), "utf8");
    expect(source).toMatch(/withBackgroundExtraction/);
    expect(source).toMatch(/"mailParse"/);
    expect(source).not.toMatch(/from "mailparser"/);
    expect(MAX_MESSAGE_BYTES).toBe(50 * 1024 * 1024);
  });

  it("takes a 40 MiB message", async () => {
    // As the mailbox answers it: the size is only declared, nothing that large is allocated.
    server.fetchSource = async (_credentials, _message, maxBytes) =>
      40 * 1024 * 1024 > maxBytes ? { tooLarge: true } : { source: Buffer.from("raw message") };
    expect(await run()).toMatchObject({ delivered: true });
  });

  it("defers a large message without downloading it while another large file is being read", async () => {
    row().size_bytes = 40 * 1024 * 1024;
    const release = tryClaimLargeFile()!;
    try {
      await expect(run()).rejects.toMatchObject({ code: "email_intake_large_busy" });
      expect(server.calls).toEqual([]);
    } finally {
      release();
    }
  });

  it("counts what the parser left out (type, size or number) and what the storage limit refused, and keeps the rest", async () => {
    parse.mockResolvedValueOnce(
      parsed({
        leftOut: { type: 1, size: 1, count: 0 },
        attachments: [
          { filename: "a.pdf", fileType: "pdf", bytes: new Uint8Array([1]) },
          { filename: "b.pdf", fileType: "pdf", bytes: new Uint8Array([2]) },
        ],
      }),
    );
    const real = vi.mocked(storeEmailIntakeDocument).getMockImplementation()!;
    let calls = 0;
    vi.mocked(storeEmailIntakeDocument).mockImplementation(async (...args: Parameters<typeof storeEmailIntakeDocument>) => {
      calls += 1;
      // The text and the first attachment fit; the second one does not.
      return calls === 3 ? ({ ok: false, kind: "unprocessable", detail: "full", code: "storage_quota_exceeded" } as never) : real(...args);
    });
    expect(await run()).toMatchObject({ delivered: true, attachments_kept: 1, attachments_left_out: 3 });
    vi.mocked(storeEmailIntakeDocument).mockImplementation(real);
  });
});

describe("a message that cannot be delivered goes back to the inbox with a reason, nothing lost", () => {
  const back = (code: string) => expect(row()).toMatchObject({ status: "pending", matter_id: null, accepted_by: null, failure_code: code, from_address: "ana@client.com" });

  it("when the person can no longer write in the matter", async () => {
    h.access = { ok: false, kind: "forbidden" };
    expect(await run()).toEqual({ returned: "access_denied" });
    back("access_denied");
    expect(server.calls).toEqual([]);
    expect(h.created).toEqual([]);
  });

  it("when the matter is gone or no longer takes requests", async () => {
    h.access = { ok: false, kind: "not_found" };
    expect(await run()).toEqual({ returned: "matter_unavailable" });
    back("matter_unavailable");
  });

  it("when the message is too big or no longer in the mailbox", async () => {
    server.sources.set(101, "tooLarge");
    expect(await run()).toEqual({ returned: "too_large" });
    back("too_large");
    Object.assign(row(), { status: "delivering", matter_id: MATTER, accepted_by: OWNER });
    server.sources.delete(101);
    expect(await run()).toEqual({ returned: "source_unavailable" });
    expect(h.created).toEqual([]);
  });

  it("when the mailbox was disconnected meanwhile", async () => {
    db.tables.email_intake_mailboxes = [];
    expect(await run()).toEqual({ returned: "source_unavailable" });
    back("source_unavailable");
  });

  it("when the message cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    parse.mockRejectedValueOnce(new Error("bad mime"));
    expect(await run()).toEqual({ returned: "unreadable" });
    back("unreadable");
    expect(h.created).toEqual([]);
  });

  it("when the storage limit leaves no room even for the text (the draft request stays, and the retry reuses it)", async () => {
    h.quotaFull = true;
    expect(await run()).toEqual({ returned: "storage_full" });
    back("storage_full");
    expect(row().request_id).toBe("req-1");
    h.quotaFull = false;
    row().status = "delivering";
    row().matter_id = MATTER;
    row().accepted_by = OWNER;
    expect(await run()).toMatchObject({ delivered: true });
    expect(h.created).toHaveLength(1);
  });
});

describe("a job that runs twice or fails halfway", () => {
  it("does nothing for a message that is not being delivered", async () => {
    row().status = "delivered";
    expect(await run()).toEqual({ skipped: "not_delivering" });
    expect(server.calls).toEqual([]);
  });

  it("a server that cannot be reached is tried again, and after the last try the message goes back", async () => {
    server.fetchSource = async () => {
      throw new MailboxError("connect");
    };
    await expect(run(id(700), 1)).rejects.toBeInstanceOf(MailboxError);
    expect(row().status).toBe("delivering");
    expect(await run(id(700), 3)).toEqual({ returned: "source_unavailable" });
  });

  it("a busy parser is waited for, not turned into a failure of the message", async () => {
    parse.mockRejectedValueOnce(new ExtractionBusyError());
    await expect(run()).rejects.toBeInstanceOf(ExtractionBusyError);
    expect(row().status).toBe("delivering");
    expect(h.created).toEqual([]);
  });

  it("a parser that stays busy sends the message back with its own reason after the last try", async () => {
    parse.mockRejectedValueOnce(new ExtractionBusyError());
    expect(await run(id(700), 3)).toEqual({ returned: "parser_busy" });
    expect(row()).toMatchObject({ status: "pending", failure_code: "parser_busy", accepted_by: null });
  });

  it("a retry after a failure halfway does not store the text and the attachments again", async () => {
    const real = vi.mocked(storeEmailIntakeDocument).getMockImplementation()!;
    parse.mockResolvedValue(
      parsed({
        attachments: [
          { filename: "Uno.pdf", fileType: "pdf", bytes: new Uint8Array([1]) },
          { filename: "Dos.pdf", fileType: "pdf", bytes: new Uint8Array([2]) },
        ],
      }),
    );
    let calls = 0;
    vi.mocked(storeEmailIntakeDocument).mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 3) throw new Error("database dropped");
      return real(...args);
    });
    await expect(run()).rejects.toThrow("database dropped");
    expect(row()).toMatchObject({ status: "delivering", request_id: "req-1", items_done: 2, attachments_kept: 1 });
    expect(h.stored.map((entry) => entry.filename)).toEqual(["Correo - Revisión de contrato de arrendamiento.md", "Uno.pdf"]);
    vi.mocked(storeEmailIntakeDocument).mockImplementation(real);
    expect(await run()).toEqual({ delivered: true, request_id: "req-1", attachments_kept: 2, attachments_left_out: 0 });
    expect(h.stored.map((entry) => entry.filename)).toEqual(["Correo - Revisión de contrato de arrendamiento.md", "Uno.pdf", "Dos.pdf"]);
    expect(h.created).toHaveLength(1);
    parse.mockImplementation(async () => parsed());
  });
});

describe("a delivery that runs out of tries", () => {
  it("sends the message back to the inbox instead of leaving it being delivered for ever", async () => {
    await markEmailIntakeDeliverFailed(db.db, job({ messageId: id(700) }));
    expect(row()).toMatchObject({ status: "pending", matter_id: null, accepted_by: null, failure_code: "other", from_address: "ana@client.com" });
  });

  it("does not touch a message that was delivered meanwhile", async () => {
    row().status = "delivered";
    await markEmailIntakeDeliverFailed(db.db, job({ messageId: id(700) }));
    expect(row().status).toBe("delivered");
  });
});

describe("the text of the email as a note", () => {
  it("has the subject, who wrote and the date, then the text", () => {
    expect(emailNote({ subject: "Hola  mundo", from: "ana@client.com", receivedAt: "2026-12-04T15:00:00Z", text: "Cuerpo" })).toBe(
      "# Hola mundo\n\n**De:** ana@client.com\n**Fecha:** 2026-12-04\n\nCuerpo\n",
    );
  });
});

describe("a message a direct rule sent (E1)", () => {
  beforeEach(() => {
    Object.assign(row(), { delivered_by_rule: true, suggested_matter_id: MATTER, suggested_rule_id: id(800) });
  });

  it("is delivered as the rule's creator and the audit says it came by a rule", async () => {
    await run();
    expect(h.created[0]).toMatchObject({ userId: OWNER });
    expect(h.audits.find((a) => a.action === "email_intake.message_delivered")).toMatchObject({ userId: OWNER, detail: { accepted_by: OWNER, by_rule: true } });
  });

  it("asks the gate and lets Donna start; the request's origin decides her route, not a flag", async () => {
    const channelGate = vi.fn(async () => ({ ok: true as const }));
    await handleEmailIntakeDeliver(db.db, job({ messageId: id(700) }), { port: server, parse, sleep, triage, textWait: { attempts: 3, everyMs: 1 }, channelGate });
    expect(channelGate).toHaveBeenCalledWith(db.db, expect.objectContaining({ userId: OWNER }));
    // The origin is read from the request by the triage itself: no flag is passed.
    expect(triage).toHaveBeenCalledWith(db.db, expect.not.objectContaining({ channel: true }));
  });

  it("without a Donna model or the firm's key still makes the request, delivered by the rule, and Donna does not read it", async () => {
    for (const code of ["donna_model_missing", "donna_key_missing"] as const) {
      Object.assign(row(), { status: "delivering", matter_id: MATTER, accepted_by: OWNER, delivered_by_rule: true, failure_code: null, request_id: null, items_done: 0, attachments_kept: 0 });
      h.created = [];
      h.stored = [];
      h.audits = [];
      triage.mockReset();
      const channelGate = vi.fn(async () => ({ ok: false as const, code }));
      const result = await handleEmailIntakeDeliver(db.db, job({ messageId: id(700) }), { port: server, parse, sleep, triage, textWait: { attempts: 3, everyMs: 1 }, channelGate });
      expect(result).toEqual({ delivered: true, request_id: "req-1", attachments_kept: 1, attachments_left_out: 0, donna_not_run: code });
      expect(row()).toMatchObject({ status: "delivered", failure_code: null, delivered_by_rule: true, accepted_by: OWNER });
      // The same request as a direct rule makes today: acting identity, matter, the text and the attachment.
      expect(h.created).toEqual([{ matterId: MATTER, projectId: PROJECT, userId: OWNER, title: "Revisión de contrato de arrendamiento", receivedOn: "2026-12-04" }]);
      expect(h.stored.map((s) => s.filename)).toEqual(["Correo - Revisión de contrato de arrendamiento.md", "Contrato.docx"]);
      expect(h.audits.find((a) => a.action === "email_intake.message_delivered")).toMatchObject({ userId: OWNER, detail: { by_rule: true, request_id: "req-1", donna_not_run: code } });
      // Nothing is sent to any model.
      expect(triage).not.toHaveBeenCalled();
    }
  });

  it("a retry after the request exists asks the gate again and still does not start Donna when it is missing", async () => {
    row().request_id = "req-1";
    const channelGate = vi.fn(async () => ({ ok: false as const, code: "donna_key_missing" as const }));
    await handleEmailIntakeDeliver(db.db, job({ messageId: id(700) }), { port: server, parse, sleep, triage, textWait: { attempts: 3, everyMs: 1 }, channelGate });
    expect(channelGate).toHaveBeenCalled();
    expect(triage).not.toHaveBeenCalled();
  });

  it("a message a lawyer accepted is person work: no channel gate, the lawyer's route", async () => {
    Object.assign(row(), { delivered_by_rule: false });
    const channelGate = vi.fn();
    await handleEmailIntakeDeliver(db.db, job({ messageId: id(700) }), { port: server, parse, sleep, triage, textWait: { attempts: 3, everyMs: 1 }, channelGate });
    expect(channelGate).not.toHaveBeenCalled();
    expect(triage).toHaveBeenCalledWith(db.db, expect.not.objectContaining({ channel: true }));
  });

  it("when the creator lost access by the time of delivery, it goes back «Por revisar» with the suggestion kept and no longer marked as by rule", async () => {
    h.access = { ok: false, kind: "forbidden" };
    expect(await run()).toEqual({ returned: "access_denied" });
    expect(row()).toMatchObject({ status: "pending", failure_code: "access_denied", delivered_by_rule: false, suggested_matter_id: MATTER, from_address: "ana@client.com" });
    expect(row().accepted_by ?? null).toBeNull();
    expect(h.created).toEqual([]);
  });
});

describe("a message of a personal mailbox", () => {
  it("is read with that person's credential, never the firm's", async () => {
    db.tables.email_intake_personal_mailboxes = [
      { org_id: ORG, user_id: OWNER, host: "imap.mine.mx", port: 993, security: "tls", username: "yo@mine.mx", ...sealPassword("personal pass")!, authserv_id: "mine.mx" },
    ];
    row().mailbox_user_id = OWNER;
    await run();
    expect(server.calls[0]).toMatchObject({ op: "fetch", credentials: { host: "imap.mine.mx", username: "yo@mine.mx", password: "personal pass" } });
    expect(h.audits.find((a) => a.action === "email_intake.message_delivered")).toMatchObject({ detail: { personal: true } });
  });

  it("with the personal mailbox gone (revoked), the message cannot be read and goes back", async () => {
    row().mailbox_user_id = OWNER;
    expect(await run()).toEqual({ returned: "source_unavailable" });
  });
});
