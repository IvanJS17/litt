import { describe, expect, it } from "vitest";
import {
  isAutomaticMail,
  MAX_HEADER_BYTES,
  messageKey,
  normalizeMessageId,
  parseHeaderBlock,
  senderAuthenticated,
} from "../emailIntake.headers";
import { matchRule, normalizeAddress, normalizePattern, parseMailboxSettings, type RuleRow } from "../emailIntake.shared";

const rule = (kind: "sender" | "domain", pattern: string, matter = "m-" + pattern): RuleRow => ({
  id: "r-" + pattern,
  kind,
  pattern,
  matter_id: matter,
  created_by: "u1",
});

describe("a message is recorded once", () => {
  it("keys two copies of the same Message-ID alike, with or without brackets", () => {
    expect(messageKey("<abc@client.com>", 1, 10)).toBe(messageKey("abc@client.com", 7, 99));
  });

  it("keys different Message-IDs apart", () => {
    expect(messageKey("<a@x.com>", 1, 1)).not.toBe(messageKey("<b@x.com>", 1, 1));
  });

  it("falls back to the folder position when there is no Message-ID", () => {
    expect(messageKey(null, 5, 10)).toBe(messageKey("", 5, 10));
    expect(messageKey(null, 5, 10)).not.toBe(messageKey(null, 5, 11));
    expect(messageKey(null, 5, 10)).not.toBe(messageKey(null, 6, 10));
  });

  it("hashes an unusually long Message-ID instead of keeping it", () => {
    expect(normalizeMessageId(`<${"a".repeat(400)}@x.com>`)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("automatic mail is not an intake", () => {
  const headers = (...pairs: [string, string][]) => pairs.map(([name, value]) => ({ name, value }));
  it.each([
    ["an out-of-office reply", headers(["Auto-Submitted", "auto-replied"])],
    ["a mailing list", headers(["List-Id", "<news.example.com>"])],
    ["bulk mail", headers(["Precedence", "bulk"])],
    ["an autoreply marker", headers(["X-Autoreply", "yes"])],
  ])("skips %s", (_name, list) => expect(isAutomaticMail(list)).toBe(true));

  it("keeps ordinary mail, even with Auto-Submitted: no", () => {
    expect(isAutomaticMail(headers(["Auto-Submitted", "no"], ["Subject", "hola"]))).toBe(false);
  });
});

describe("the sender must be vouched for by the receiving mail system", () => {
  const results = (value: string) => [{ name: "Authentication-Results", value }];
  it("accepts a DMARC pass aligned with the From domain", () => {
    expect(senderAuthenticated(results("mx.firm.mx; dmarc=pass header.from=client.com"), "ana@client.com")).toBe(true);
  });
  it("refuses a message without Authentication-Results (anyone can write any From)", () => {
    expect(senderAuthenticated([], "ana@client.com")).toBe(false);
  });
  it("refuses a pass for another domain than the one the message claims", () => {
    expect(senderAuthenticated(results("mx.firm.mx; spf=pass smtp.mailfrom=other.net"), "ana@client.com")).toBe(false);
  });
  it("refuses a failed check", () => {
    expect(senderAuthenticated(results("mx.firm.mx; dmarc=fail header.from=client.com"), "ana@client.com")).toBe(false);
  });
});

describe("header text from a server is bounded", () => {
  it("reads no more than MAX_HEADER_BYTES and unfolds continuation lines", () => {
    const folded = parseHeaderBlock("Subject: uno\r\n dos\r\nFrom: a@b.com\r\n");
    expect(folded).toEqual([
      { name: "Subject", value: "uno dos" },
      { name: "From", value: "a@b.com" },
    ]);
    const huge = `X-Pad: ${"a".repeat(MAX_HEADER_BYTES * 4)}\r\nFrom: late@b.com\r\n`;
    const parsed = parseHeaderBlock(huge);
    expect(parsed.some((header) => header.name === "From")).toBe(false);
    expect(JSON.stringify(parsed).length).toBeLessThan(MAX_HEADER_BYTES + 100);
  });
});

describe("routing rules", () => {
  const rules = [rule("domain", "client.com"), rule("sender", "boss@client.com"), rule("domain", "legal.client.com")];
  it("an exact sender wins over its domain", () => {
    expect(matchRule(rules, "Boss@Client.com")?.matter_id).toBe("m-boss@client.com");
  });
  it("a domain rule covers the domain and its subdomains, the most specific first", () => {
    expect(matchRule(rules, "ana@client.com")?.matter_id).toBe("m-client.com");
    expect(matchRule(rules, "ana@legal.client.com")?.matter_id).toBe("m-legal.client.com");
    expect(matchRule(rules, "ana@x.legal.client.com")?.matter_id).toBe("m-legal.client.com");
  });
  it("does not match a lookalike domain", () => {
    expect(matchRule(rules, "ana@notclient.com")).toBeNull();
    expect(matchRule(rules, "ana@client.com.evil.net")).toBeNull();
  });
  it("no rule, no matter", () => {
    expect(matchRule([], "ana@client.com")).toBeNull();
    expect(matchRule(rules, null)).toBeNull();
  });
  it("normalizes what a person types", () => {
    expect(normalizePattern("domain", "@Client.COM")).toBe("client.com");
    expect(normalizePattern("domain", "client")).toBeNull();
    expect(normalizePattern("sender", "Ana <ana@client.com>")).toBeNull();
    expect(normalizeAddress(" Ana@Client.com ")).toBe("ana@client.com");
  });
});

describe("mailbox settings", () => {
  const good = { host: "Imap.Firm.MX", port: 993, security: "tls", username: "solicitudes@firm.mx", password: "abcd efgh", folder: "INBOX" };
  it("accepts a TLS mailbox and keeps the password exactly as typed", () => {
    const parsed = parseMailboxSettings(good);
    expect(parsed).toEqual({ ok: true, value: { ...good, host: "imap.firm.mx" } });
  });
  it("defaults to TLS and to the inbox", () => {
    const { security: _s, folder: _f, ...rest } = good;
    const parsed = parseMailboxSettings(rest);
    expect(parsed.ok && parsed.value.security).toBe("tls");
    expect(parsed.ok && parsed.value.folder).toBe("INBOX");
  });
  it("never allows an unencrypted connection", () => {
    for (const security of ["none", "plain", false, "ssl3"]) expect(parseMailboxSettings({ ...good, security }).ok).toBe(false);
  });
  it.each([
    ["a missing password", { ...good, password: "" }],
    ["a port out of range", { ...good, port: 70000 }],
    ["an address as the host", { ...good, host: "http://x/y" }],
    ["no user", { ...good, username: " " }],
  ])("refuses %s", (_name, body) => expect(parseMailboxSettings(body).ok).toBe(false));
});
