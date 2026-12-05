import { describe, expect, it } from "vitest";
import {
  isAutomaticMail,
  MAX_HEADER_BYTES,
  messageKey,
  normalizeMessageId,
  parseHeaderBlock,
  senderAuthenticated,
} from "../emailIntake.headers";
import { defaultAuthservId, knownAuthservId, matchRule, normalizeAddress, normalizePattern, parseMailboxSettings, UNVERIFIABLE_AUTHSERV_ID, type RuleRow } from "../emailIntake.shared";

const rule = (kind: "sender" | "domain", pattern: string, matter = "m-" + pattern): RuleRow => ({
  id: "r-" + pattern,
  kind,
  pattern,
  matter_id: matter,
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

describe("the sender must be vouched for by the mailbox's own mail system", () => {
  const TRUSTED = "firm.mx";
  const results = (value: string) => [{ name: "Authentication-Results", value }];
  it("accepts a DMARC pass written by the trusted mail system, aligned with the From domain", () => {
    expect(senderAuthenticated(results("mx.firm.mx; dmarc=pass header.from=client.com"), "ana@client.com", TRUSTED)).toBe(true);
    expect(senderAuthenticated(results("firm.mx; dmarc=pass header.from=client.com"), "ana@client.com", TRUSTED)).toBe(true);
  });
  it("does not believe an Authentication-Results the sender wrote with another authserv-id (the provider added none)", () => {
    const written = results("mx.attacker.example; dmarc=pass header.from=client.com");
    expect(senderAuthenticated(written, "ana@client.com", TRUSTED)).toBe(false);
    expect(matchRule([rule("domain", "client.com", "matter-1")], senderAuthenticated(written, "ana@client.com", TRUSTED) ? "ana@client.com" : null)).toBeNull();
  });
  it("does not believe a header without an authserv-id, nor a name that only ends like the trusted one", () => {
    expect(senderAuthenticated(results("dmarc=pass header.from=client.com"), "ana@client.com", TRUSTED)).toBe(false);
    expect(senderAuthenticated(results("mx.notfirm.mx; dmarc=pass header.from=client.com"), "ana@client.com", TRUSTED)).toBe(false);
    expect(senderAuthenticated(results("firm.mx.attacker.example; dmarc=pass header.from=client.com"), "ana@client.com", TRUSTED)).toBe(false);
  });
  it("reads the topmost header of the trusted system, not a lower one, and ignores the sender's header above or below", () => {
    const headers = [
      { name: "Authentication-Results", value: "mx.attacker.example; dmarc=pass header.from=client.com" },
      { name: "Authentication-Results", value: "mx.firm.mx; dmarc=fail header.from=client.com" },
      { name: "Authentication-Results", value: "mx.firm.mx; dmarc=pass header.from=client.com" },
    ];
    expect(senderAuthenticated(headers, "ana@client.com", TRUSTED)).toBe(false);
    expect(senderAuthenticated([headers[0]!, headers[2]!], "ana@client.com", TRUSTED)).toBe(true);
  });
  it("with no trusted authserv-id nothing is verified", () => {
    expect(senderAuthenticated(results("mx.firm.mx; dmarc=pass header.from=client.com"), "ana@client.com", null)).toBe(false);
  });
  it("refuses a message without Authentication-Results (anyone can write any From)", () => {
    expect(senderAuthenticated([], "ana@client.com", TRUSTED)).toBe(false);
  });
  it("refuses a pass for another domain than the one the message claims", () => {
    expect(senderAuthenticated(results("mx.firm.mx; spf=pass smtp.mailfrom=other.net"), "ana@client.com", TRUSTED)).toBe(false);
  });
  it("refuses a failed check", () => {
    expect(senderAuthenticated(results("mx.firm.mx; dmarc=fail header.from=client.com"), "ana@client.com", TRUSTED)).toBe(false);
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
  const good = { host: "Imap.Firm.MX", port: 993, security: "tls", username: "solicitudes@firm.mx", password: "abcd efgh" };
  it("accepts a TLS mailbox and keeps the password exactly as typed", () => {
    const parsed = parseMailboxSettings(good);
    expect(parsed).toEqual({ ok: true, value: { ...good, host: "imap.firm.mx", authservId: "firm.mx" } });
  });
  it("defaults to TLS", () => {
    const { security: _s, ...rest } = good;
    const parsed = parseMailboxSettings(rest);
    expect(parsed.ok && parsed.value.security).toBe("tls");
  });
  it("derives the trusted authserv-id from the IMAP host unless the owner or admin types one, and never takes a folder", () => {
    expect(defaultAuthservId("imap.firm.mx")).toBe("firm.mx");
    expect(defaultAuthservId("firm.mx")).toBe("firm.mx");
    const typed = parseMailboxSettings({ ...good, authserv_id: "MX.Google.com", folder: "Secret" });
    expect(typed).toEqual({ ok: true, value: { ...good, host: "imap.firm.mx", authservId: "mx.google.com" } });
    expect(parseMailboxSettings({ ...good, authserv_id: "http://x/y" }).ok).toBe(false);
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

describe("the trusted authserv-id of a known provider (E4)", () => {
  it.each([
    ["imap.gmail.com", "mx.google.com"],
    ["IMAP.GMAIL.COM", "mx.google.com"],
    ["imap.googlemail.com", "mx.google.com"],
    ["imap.zoho.com", "mx.zohomail.com"],
    ["imappro.zoho.com", "mx.zohomail.com"],
  ])("%s is filled in as %s without the person typing it", (host, expected) => {
    expect(knownAuthservId(host)).toBe(expected);
    const parsed = parseMailboxSettings({ host, port: 993, username: "a@b.mx", password: "x" });
    expect(parsed.ok && parsed.value.authservId).toBe(expected);
  });

  it("Microsoft 365 has none: its Authentication-Results header carries no authserv-id, so its mailbox is marked unverifiable, never office365.com", () => {
    expect(knownAuthservId("outlook.office365.com")).toBeNull();
    const parsed = parseMailboxSettings({ host: "outlook.office365.com", port: 993, username: "a@b.mx", password: "x" });
    expect(parsed.ok && parsed.value.authservId).toBe(UNVERIFIABLE_AUTHSERV_ID);
  });

  it("outlook.office.com is unverifiable the same way", () => {
    const parsed = parseMailboxSettings({ host: "outlook.office.com", port: 993, username: "a@b.mx", password: "x" });
    expect(parsed.ok && parsed.value.authservId).toBe(UNVERIFIABLE_AUTHSERV_ID);
  });

  it.each(["outlook.office.de", "outlook.office365.us"])("the regional Exchange Online host %s is unverifiable too, never its invented host-domain", (host) => {
    const parsed = parseMailboxSettings({ host, port: 993, username: "a@b.mx", password: "x" });
    expect(parsed.ok && parsed.value.authservId).toBe(UNVERIFIABLE_AUTHSERV_ID);
  });

  it("a host that is not a known provider keeps the host-domain default", () => {
    expect(knownAuthservId("imap.firm.mx")).toBeNull();
    const parsed = parseMailboxSettings({ host: "imap.firm.mx", port: 993, username: "a@b.mx", password: "x" });
    expect(parsed.ok && parsed.value.authservId).toBe("firm.mx");
  });

  it("a host that only ends like a provider is not one", () => {
    expect(knownAuthservId("imap.gmail.com.evil.test")).toBeNull();
    expect(knownAuthservId("imap.notgmail.com")).toBeNull();
  });

  it("the owner can still override it in the advanced field", () => {
    const parsed = parseMailboxSettings({ host: "imap.gmail.com", port: 993, username: "a@b.mx", password: "x", authserv_id: "MX.Other.Test" });
    expect(parsed.ok && parsed.value.authservId).toBe("mx.other.test");
  });
});

describe("Microsoft 365 mail is never sender_verified (E4, B1)", () => {
  it("a sender-written Authentication-Results naming office365.com is not believed, even with Exchange Online's own unnamed header present", () => {
    const parsed = parseMailboxSettings({ host: "outlook.office365.com", port: 993, username: "a@b.mx", password: "x" });
    expect(parsed.ok && parsed.value.authservId).toBe(UNVERIFIABLE_AUTHSERV_ID);
    const headers = [
      // Exchange Online's own header: no authserv-id, so it names nobody.
      { name: "Authentication-Results", value: "spf=pass (sender IP is 40.1.2.3) smtp.mailfrom=ana@client.com" },
      // The sender's own forged header, naming the host-domain default a buggy implementation would trust.
      { name: "Authentication-Results", value: "office365.com; dmarc=pass header.from=client.com" },
    ];
    expect(senderAuthenticated(headers, "ana@client.com", parsed.ok ? parsed.value.authservId : null)).toBe(false);
  });

  it("outlook.com mail through outlook.office.com is not believed either", () => {
    const parsed = parseMailboxSettings({ host: "outlook.office.com", port: 993, username: "a@b.mx", password: "x" });
    const headers = [{ name: "Authentication-Results", value: "office.com; dmarc=pass header.from=client.com" }];
    expect(senderAuthenticated(headers, "ana@client.com", parsed.ok ? parsed.value.authservId : null)).toBe(false);
  });

  it("a sender who copies the sentinel itself into their own header still gets false: the check happens before any header is read", () => {
    const headers = [{ name: "Authentication-Results", value: `${UNVERIFIABLE_AUTHSERV_ID}; dmarc=pass header.from=client.com` }];
    expect(senderAuthenticated(headers, "ana@client.com", UNVERIFIABLE_AUTHSERV_ID)).toBe(false);
  });

  it("the equivalent Gmail mailbox is unaffected: it still verifies a genuine pass", () => {
    const parsed = parseMailboxSettings({ host: "imap.gmail.com", port: 993, username: "a@b.mx", password: "x" });
    const headers = [{ name: "Authentication-Results", value: "mx.google.com; dmarc=pass header.from=client.com" }];
    expect(senderAuthenticated(headers, "ana@client.com", parsed.ok ? parsed.value.authservId : null)).toBe(true);
  });
});
