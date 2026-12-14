import { describe, expect, it } from "vitest";
import {
    base32Decode,
    base32Encode,
    checkClientPassword,
    hashClientPassword,
    newTotpSecret,
    normalizeTotpCode,
    totpCodeForStep,
    totpStepAt,
    totpUri,
    verifyClientPassword,
    verifyTotp,
} from "../lib/clientCredentials";

// The credentials of a client's account (docs/client-accounts.md): the password policy, scrypt hashing, and the second factor
// (RFC 6238, HMAC-SHA-1, 6 digits, 30 s, one step either side), judged with fixed times.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

describe("the password policy", () => {
    it("asks for 12 to 128 characters, not the email, and no composition", () => {
        expect(checkClientPassword("a".repeat(11), null)).toBe("too_short");
        expect(checkClientPassword("a".repeat(12), null)).toBeNull();
        expect(checkClientPassword("a".repeat(128), null)).toBeNull();
        expect(checkClientPassword("a".repeat(129), null)).toBe("too_long");
        expect(checkClientPassword("Ana.Perez@cliente.example", "ana.perez@cliente.example")).toBe("same_as_email");
        expect(checkClientPassword("todo en minusculas y espacios", "ana@cliente.example")).toBeNull();
        expect(checkClientPassword(undefined, null)).toBe("not_text");
        expect(checkClientPassword(123456789012, null)).toBe("not_text");
        // Characters, not bytes: twelve emoji are twelve characters.
        expect(checkClientPassword("😀".repeat(12), null)).toBeNull();
    });
});

describe("the password hash", () => {
    it("is scrypt with its parameters and a salt in the value, verifies the password and nothing else", async () => {
        const hash = await hashClientPassword("correct horse battery");
        expect(hash).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
        expect(hash).not.toContain("correct horse");
        expect(await verifyClientPassword("correct horse battery", hash)).toBe(true);
        expect(await verifyClientPassword("correct horse batterY", hash)).toBe(false);
        expect(await verifyClientPassword("", hash)).toBe(false);
        expect(await hashClientPassword("correct horse battery")).not.toBe(hash);
    });

    it("treats a malformed or hostile stored value as a mismatch, never an error", async () => {
        for (const stored of ["", "plain", "scrypt$1$1$1$a$b", "scrypt$99999999999$8$1$AAAAAAAAAAAAAAAA$AAAA", "scrypt$32768$8$1$AAAA$AAAA", "bcrypt$a$b$c$d$e"])
            expect(await verifyClientPassword("correct horse battery", stored), stored).toBe(false);
        expect(await verifyClientPassword(42, "scrypt$32768$8$1$AAAAAAAAAAAAAAAA$AAAA")).toBe(false);
    });

    it("normalizes the password, so the same text typed in another Unicode form still verifies", async () => {
        const hash = await hashClientPassword("contraseña-larga-ñ");
        expect(await verifyClientPassword("contraseña-larga-ñ".normalize("NFD"), hash)).toBe(true);
    });
});

describe("the second factor (RFC 6238)", () => {
    it("gives the six digits of the RFC's vectors", () => {
        expect(totpCodeForStep(RFC_SECRET, totpStepAt(59_000))).toBe("287082");
        expect(totpCodeForStep(RFC_SECRET, totpStepAt(1_111_111_109_000))).toBe("081804");
        expect(totpCodeForStep(RFC_SECRET, totpStepAt(1_111_111_111_000))).toBe("050471");
        expect(totpCodeForStep(RFC_SECRET, totpStepAt(1_234_567_890_000))).toBe("005924");
        expect(totpCodeForStep(RFC_SECRET, totpStepAt(2_000_000_000_000))).toBe("279037");
        expect(totpCodeForStep(RFC_SECRET, totpStepAt(20_000_000_000_000))).toBe("353130");
    });

    it("accepts the current step and one step either side, and nothing farther, at a fixed time", () => {
        const now = 1_234_567_890_000;
        const step = totpStepAt(now);
        // It answers the step the code belongs to (what a use is recorded by), not just yes.
        for (const offset of [-1, 0, 1]) expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + offset), now), `offset ${offset}`).toBe(step + offset);
        for (const offset of [-3, -2, 2, 3]) expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + offset), now), `offset ${offset}`).toBeNull();
        // The edges of the step: the last millisecond of one step and the first of the next.
        const edge = (step + 1) * 30_000;
        expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 1), edge - 1)).toBe(step - 1);
        expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 1), edge)).toBeNull();
    });

    it("a secret that is not base32 matches no code instead of failing (the sign-in keeps its one refusal)", () => {
        expect(verifyTotp("not base32 !!", "123456", 1_234_567_890_000)).toBeNull();
        expect(verifyTotp("", "123456", 1_234_567_890_000)).toBeNull();
    });

    it("refuses anything that is not six digits, and a wrong code", () => {
        const now = 59_000;
        const good = totpCodeForStep(RFC_SECRET, totpStepAt(now));
        expect(verifyTotp(RFC_SECRET, `${good.slice(0, 3)} ${good.slice(3)}`, now)).toBe(totpStepAt(now));
        for (const bad of ["", "12345", "1234567", "abcdef", "28708 2x", null, undefined, 287082, {}]) expect(verifyTotp(RFC_SECRET, bad, now), String(bad)).toBeNull();
        expect(verifyTotp(RFC_SECRET, good === "000000" ? "000001" : "000000", now)).toBeNull();
        expect(normalizeTotpCode(" 287 082 ")).toBe("287082");
    });

    it("makes 160-bit base32 secrets that decode back, and an otpauth URI that names the firm and never the person", () => {
        const secret = newTotpSecret();
        expect(secret).toMatch(/^[A-Z2-7]{32}$/);
        expect(base32Decode(secret)).toHaveLength(20);
        expect(newTotpSecret()).not.toBe(secret);
        const uri = totpUri(secret, "Despacho Aurora");
        expect(uri).toBe(`otpauth://totp/LiTT%20(Despacho%20Aurora)?secret=${secret}&issuer=LiTT&algorithm=SHA1&digits=6&period=30`);
        expect(base32Decode("not base32!")).toBeNull();
    });
});
