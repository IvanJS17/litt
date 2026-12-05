import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  locks: [] as { path: string; options: unknown }[],
  fetched: [] as { range: string; query: Record<string, unknown> }[],
  mailbox: { uidValidity: 7n, uidNext: 201 } as { uidValidity: bigint; uidNext: number },
  messages: [] as Record<string, unknown>[],
  size: 1000 as number | undefined,
  content: [Buffer.from("From: a@b.com\r\n\r\nhola")] as Buffer[],
  connectError: null as unknown,
  logout: 0,
  addresses: [{ address: "8.8.8.8", family: 4 }] as { address: string; family: number }[],
  lookups: [] as string[],
}));

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(async (host: string) => {
      h.lookups.push(host);
      return h.addresses;
    }),
  },
}));

vi.mock("imapflow", () => ({
  ImapFlow: class {
    mailbox = h.mailbox;
    constructor(options: Record<string, unknown>) {
      h.options.push(options);
    }
    on() {}
    async connect() {
      if (h.connectError) throw h.connectError;
    }
    async logout() {
      h.logout += 1;
    }
    close() {}
    async list() {
      return [
        { path: "INBOX", flags: new Set<string>() },
        { path: "Archivo", flags: new Set<string>() },
        { path: "[Gmail]", flags: new Set(["\\Noselect"]) },
      ];
    }
    async getMailboxLock(path: string, options: unknown) {
      h.locks.push({ path, options });
      return { release() {} };
    }
    async *fetch(range: string, query: Record<string, unknown>) {
      h.fetched.push({ range, query });
      for (const message of h.messages) yield message;
    }
    async fetchOne() {
      return { uid: 1, size: h.size };
    }
    async download() {
      const content = (async function* () {
        for (const chunk of h.content) yield chunk;
      })();
      return { content: Object.assign(content, { destroy() {} }) };
    }
  },
}));

import { BlockedHostError, classifyImapError, imapMailbox, resolvePublicAddress } from "../emailIntake.imap";
import { MailboxError } from "../emailIntake.shared";

const credentials = { host: "imap.firm.mx", port: 993, security: "tls" as const, username: "solicitudes@firm.mx", password: "pw" };

beforeEach(() => {
  h.options = [];
  h.locks = [];
  h.fetched = [];
  h.mailbox = { uidValidity: 7n, uidNext: 201 };
  h.messages = [];
  h.size = 1000;
  h.content = [Buffer.from("From: a@b.com\r\n\r\nhola")];
  h.connectError = null;
  h.logout = 0;
  h.addresses = [{ address: "8.8.8.8", family: 4 }];
  h.lookups = [];
});

describe("the connection", () => {
  it("is encrypted, verifies the certificate and goes to the address that was checked", async () => {
    await imapMailbox.probe(credentials, "INBOX");
    expect(h.options[0]).toMatchObject({
      host: "8.8.8.8",
      servername: "imap.firm.mx",
      port: 993,
      secure: true,
      tls: { servername: "imap.firm.mx", rejectUnauthorized: true, minVersion: "TLSv1.2" },
      auth: { user: "solicitudes@firm.mx", pass: "pw" },
      logger: false,
      disableAutoIdle: true,
    });
  });

  it("with STARTTLS, upgrades or fails: it never stays in clear", async () => {
    await imapMailbox.probe({ ...credentials, security: "starttls", port: 143 }, "INBOX");
    expect(h.options[0]).toMatchObject({ secure: false, doSTARTTLS: true, tls: { rejectUnauthorized: true } });
  });

  it("opens the folder read-only and always ends the session", async () => {
    await imapMailbox.probe(credentials, "INBOX");
    expect(h.locks).toEqual([{ path: "INBOX", options: { readOnly: true } }]);
    expect(h.logout).toBe(1);
  });

  it("lists the folders a person can choose, without the ones that cannot be opened", async () => {
    expect(await imapMailbox.probe(credentials, "INBOX")).toEqual({ folders: ["INBOX", "Archivo"] });
  });

  it.each([
    ["a private address", "10.0.0.5"],
    ["loopback", "127.0.0.1"],
    ["cloud metadata", "169.254.169.254"],
    ["a private IPv6 address", "fd00::1"],
  ])("refuses a host that resolves to %s before connecting", async (_name, address) => {
    h.addresses = [{ address, family: address.includes(":") ? 6 : 4 }];
    await expect(imapMailbox.probe({ ...credentials, host: "mail.example.org" }, "INBOX")).rejects.toBeInstanceOf(BlockedHostError);
    expect(h.options).toEqual([]);
  });

  it("refuses a host when any of its addresses is private", async () => {
    h.addresses = [{ address: "8.8.8.8", family: 4 }, { address: "192.168.1.9", family: 4 }];
    await expect(resolvePublicAddress("mail.example.org")).rejects.toBeInstanceOf(BlockedHostError);
  });

  it("reports a failed connection as a code, never the server's words", async () => {
    h.connectError = Object.assign(new Error("Invalid credentials for user secret-name@firm.mx"), { authenticationFailed: true });
    const failure = await imapMailbox.probe(credentials, "INBOX").catch((error) => error);
    expect(failure).toBeInstanceOf(MailboxError);
    expect(failure.code).toBe("auth");
    expect(failure.message).toBe("mailbox_auth");
  });

  it.each([
    [{ code: "ETIMEDOUT", message: "x" }, "connect"],
    [{ code: "ERR_TLS_CERT_ALTNAME_INVALID", message: "x" }, "tls"],
    [{ responseText: "Mailbox doesn't exist: Foo", message: "x" }, "folder"],
    [{ message: "boom" }, "other"],
  ])("classifies %o as %s", (error, code) => {
    expect(classifyImapError(error).code).toBe(code);
  });
});

describe("polling", () => {
  const ask = (state: { uidValidity: number | null; lastUid: number | null }) => imapMailbox.poll(credentials, "INBOX", { ...state, limit: 100 });

  it("on the first poll it only marks where new mail starts and reads no message", async () => {
    expect(await ask({ uidValidity: null, lastUid: null })).toEqual({ uidValidity: 7, baseline: 200, messages: [], highestUid: 200 });
    expect(h.fetched).toEqual([]);
  });

  it("starts over (reads nothing) when the folder was rebuilt: the validity changed", async () => {
    expect(await ask({ uidValidity: 3, lastUid: 150 })).toMatchObject({ baseline: 200, messages: [] });
    expect(h.fetched).toEqual([]);
  });

  it("reads nothing when there is nothing new", async () => {
    expect(await ask({ uidValidity: 7, lastUid: 200 })).toEqual({ uidValidity: 7, baseline: null, messages: [], highestUid: 200 });
    expect(h.fetched).toEqual([]);
  });

  it("asks only for the headers it needs of the messages after the last one seen, never the body", async () => {
    h.messages = [
      {
        uid: 190,
        envelope: { messageId: "<old@x>", from: [{ address: "old@x.com" }], subject: "viejo" },
        internalDate: new Date("2026-12-01T00:00:00Z"),
        size: 10,
        headers: Buffer.from("Message-ID: <old@x>\r\n"),
      },
      {
        uid: 195,
        envelope: { messageId: "<n@x>", from: [{ address: "Ana@Client.com" }], subject: "Contrato" },
        internalDate: new Date("2026-12-04T10:00:00Z"),
        size: 4321,
        headers: Buffer.from("Message-ID: <n@x>\r\nAuthentication-Results: mx; dmarc=pass header.from=client.com\r\n"),
      },
    ];
    const result = await ask({ uidValidity: 7, lastUid: 192 });
    expect(h.fetched[0]!.range).toBe("193:200");
    expect(h.fetched[0]!.query).toMatchObject({ uid: true, envelope: true, size: true });
    expect(h.fetched[0]!.query).not.toHaveProperty("source");
    expect(h.fetched[0]!.query).not.toHaveProperty("bodyParts");
    expect(result.highestUid).toBe(195);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({ uid: 195, messageId: "<n@x>", from: "Ana@Client.com", subject: "Contrato", size: 4321 });
    expect(result.messages[0]!.headers.map((header) => header.name)).toEqual(["Message-ID", "Authentication-Results"]);
  });

  it("stops at the limit it was given", async () => {
    h.messages = Array.from({ length: 5 }, (_, index) => ({ uid: 193 + index, envelope: { messageId: `<${index}@x>`, from: [{ address: "a@b.com" }], subject: "s" }, size: 1 }));
    const result = await imapMailbox.poll(credentials, "INBOX", { uidValidity: 7, lastUid: 192, limit: 2 });
    expect(result.messages.map((message) => message.uid)).toEqual([193, 194]);
    expect(result.highestUid).toBe(194);
  });
});

describe("reading one message", () => {
  const ask = (maxBytes = 5000) => imapMailbox.fetchSource(credentials, "INBOX", { uid: 195, uidValidity: 7 }, maxBytes);

  it("returns the source of a message that fits", async () => {
    expect(await ask()).toEqual({ source: Buffer.from("From: a@b.com\r\n\r\nhola") });
  });

  it("refuses by its size before downloading it", async () => {
    h.size = 6000;
    expect(await ask(5000)).toEqual({ tooLarge: true });
  });

  it("stops downloading at the limit even if the server lied about the size", async () => {
    h.content = [Buffer.alloc(3000), Buffer.alloc(3000)];
    expect(await ask(5000)).toEqual({ tooLarge: true });
  });

  it("reads nothing from a folder whose validity changed since the message was seen", async () => {
    expect(await imapMailbox.fetchSource(credentials, "INBOX", { uid: 195, uidValidity: 3 }, 5000)).toBeNull();
  });
});
