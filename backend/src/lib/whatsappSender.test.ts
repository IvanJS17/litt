import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMessage } from "../modules/whatsapp/whatsapp.message";
import { hashWhatsappSender, normalizeWhatsappNumber, whatsappNumberKeys, whatsappSenderIdsOf } from "./whatsappSender";

// One hash for a sender: the one W-3 keeps for every message of an assigned group (docs/whatsapp.md), and the one the
// client's authorized people are kept under (docs/client-library.md), so the assistant can match a sender to the list.
const ORG = "11111111-1111-4111-8111-111111111111";

beforeEach(() => vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "test-secret-for-the-sender-hash"));
afterEach(() => vi.unstubAllEnvs());

/** The hash W-3 keeps when this participant writes in an assigned group. */
const w3Hash = (participant: string, orgId = ORG) =>
  parseMessage(orgId, {
    key: { id: "M1", remoteJid: "1@g.us", participant },
    pushName: "Ana",
    messageTimestamp: 1_800_000_000,
    message: { conversation: "hola" },
  })!.senderHash;

describe("the sender hash", () => {
  it("is exactly the hash W-3 stores for a message (one helper, no second copy)", () => {
    expect(hashWhatsappSender(ORG, "5215512345678@s.whatsapp.net")).toBe(w3Hash("5215512345678@s.whatsapp.net"));
    expect(w3Hash("5215512345678@s.whatsapp.net")).toMatch(/^[0-9a-f]{32}$/);
  });

  it("depends on the firm and on the server's secret, and never contains the number", () => {
    const hash = hashWhatsappSender(ORG, "5215512345678@s.whatsapp.net");
    expect(hashWhatsappSender("22222222-2222-4222-8222-222222222222", "5215512345678@s.whatsapp.net")).not.toBe(hash);
    vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "another-secret");
    expect(hashWhatsappSender(ORG, "5215512345678@s.whatsapp.net")).not.toBe(hash);
    expect(hash).not.toContain("5512345678");
  });
});

describe("a number typed by a lawyer reaches the hash W-3 keeps of the same sender", () => {
  // A Mexican mobile as WhatsApp delivers it: the old `521` form, or `52` alone.
  const OLD_FORM = "5215512345678@s.whatsapp.net";
  const NEW_FORM = "525512345678@s.whatsapp.net";
  const TYPED = [
    "5512345678",
    "55 1234 5678",
    "(55) 1234-5678",
    "55.1234.5678",
    "  55 1234 5678  ",
    "+52 55 1234 5678",
    "+52 1 55 1234 5678",
    "+521 55 1234 5678",
    "+52 (55) 1234-5678",
    "0052 55 1234 5678",
    "52 55 1234 5678",
    "5255 1234 5678",
    "521 55 1234 5678",
    "5215512345678",
    "044 55 1234 5678",
    "045 55 1234 5678",
  ];

  it.each(TYPED)("%s matches the sender whichever form WhatsApp delivers", (typed) => {
    const keys = whatsappNumberKeys(ORG, typed)!;
    expect(keys).not.toBeNull();
    expect(keys.hashes).toContain(w3Hash(OLD_FORM));
    expect(keys.hashes).toContain(w3Hash(NEW_FORM));
    expect(keys.last4).toBe("5678");
  });

  it("does not match another number, another firm, or a sender typed with a different country", () => {
    const keys = whatsappNumberKeys(ORG, "+52 55 1234 5678")!;
    expect(keys.hashes).not.toContain(w3Hash("5215512345679@s.whatsapp.net"));
    expect(keys.hashes).not.toContain(w3Hash(OLD_FORM, "22222222-2222-4222-8222-222222222222"));
    expect(keys.hashes).not.toContain(w3Hash("15512345678@s.whatsapp.net"));
    // Someone's own account is hashed under another id altogether.
    expect(keys.hashes).not.toContain(parseMessage(ORG, { key: { id: "M2", fromMe: true }, message: { conversation: "hola" } })!.senderHash);
  });

  it("keeps a foreign number as it is: one sender id, and the same hash as W-3", () => {
    const keys = whatsappNumberKeys(ORG, "+1 (415) 555-2671")!;
    expect(whatsappSenderIdsOf(normalizeWhatsappNumber("+1 (415) 555-2671")!)).toEqual(["14155552671@s.whatsapp.net"]);
    expect(keys.hashes).toEqual([w3Hash("14155552671@s.whatsapp.net")]);
    expect(keys.last4).toBe("2671");
  });

  it("normalizes a Mexican number to one form, with the two sender ids WhatsApp may deliver", () => {
    expect(normalizeWhatsappNumber("+52 1 55 1234 5678")).toBe("525512345678");
    expect(whatsappSenderIdsOf("525512345678")).toEqual(["525512345678@s.whatsapp.net", "5215512345678@s.whatsapp.net"]);
    expect(whatsappNumberKeys(ORG, "5512345678")!.hashes).toHaveLength(2);
  });

  it.each([
    "", "   ", "abc", "55 1234 567", "55 1234 56789", "+", "+52", "+52 55 1234", "5512345678x", "55-1234-5678 ext 3",
    "++52 55 1234 5678", "52+55 1234 5678", "+0 55 1234 5678", "+52 1234", "1".repeat(41), "123456789012345678",
  ])("%j is not a number", (typed) => {
    expect(normalizeWhatsappNumber(typed)).toBeNull();
    expect(whatsappNumberKeys(ORG, typed)).toBeNull();
  });

  it.each([null, undefined, 5512345678, {}, ["5512345678"]])("%j (not text) is not a number", (typed) => {
    expect(normalizeWhatsappNumber(typed)).toBeNull();
  });
});
