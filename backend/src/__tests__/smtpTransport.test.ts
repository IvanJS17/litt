import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The SMTP adapter of the client invitation email: how the settings become nodemailer's, that nothing is registered unless all
// five are set, and that a refusal from the server is a failed send. nodemailer is mocked: no network.
const mocks = vi.hoisted(() => ({ sendMail: vi.fn(), createTransport: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.createTransport } }));

import { clientInvitationMailAvailable, registerClientInvitationTransport, sendClientInvitationMail } from "../lib/clientInvitationMail";
import { registerSmtpInvitationTransport, smtpConfigFromEnv, smtpTransportOptions, SMTP_TIMEOUT_MS } from "../lib/smtpTransport";

const FULL = { LITT_SMTP_HOST: "mail.server.example", LITT_SMTP_PORT: "587", LITT_SMTP_USER: "no-reply@firm.example", LITT_SMTP_PASS: "s3cret", LITT_SMTP_FROM: "no-reply@firm.example" };
const mail = { to: "ana@cliente.example", firmName: "Despacho Aurora", link: "https://app.example/client/invitation/TOKEN", expiresAt: new Date("2026-12-16T18:00:00Z") };

beforeEach(() => {
    mocks.sendMail.mockReset().mockResolvedValue({});
    mocks.createTransport.mockReset().mockReturnValue({ sendMail: mocks.sendMail });
    registerClientInvitationTransport(null);
});
afterEach(() => registerClientInvitationTransport(null));

describe("the SMTP settings", () => {
    it("587 requires STARTTLS and is not implicit TLS; every wait is bounded", () => {
        const options = smtpTransportOptions(smtpConfigFromEnv(FULL)!);
        expect(options).toMatchObject({ host: "mail.server.example", port: 587, secure: false, requireTLS: true, auth: { user: "no-reply@firm.example", pass: "s3cret" } });
        expect([options.connectionTimeout, options.greetingTimeout, options.socketTimeout]).toEqual([SMTP_TIMEOUT_MS, SMTP_TIMEOUT_MS, SMTP_TIMEOUT_MS]);
        expect(SMTP_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    });

    it("465 is implicit TLS", () => {
        const options = smtpTransportOptions(smtpConfigFromEnv({ ...FULL, LITT_SMTP_PORT: "465" })!);
        expect(options).toMatchObject({ port: 465, secure: true });
        expect(options).not.toHaveProperty("requireTLS");
    });

    it("the sender name is optional and «LiTT» by default", () => {
        expect(smtpConfigFromEnv(FULL)!.senderName).toBe("LiTT");
        expect(smtpConfigFromEnv({ ...FULL, LITT_SMTP_SENDER_NAME: " Despacho " })!.senderName).toBe("Despacho");
    });

    it.each(["LITT_SMTP_HOST", "LITT_SMTP_PORT", "LITT_SMTP_USER", "LITT_SMTP_PASS", "LITT_SMTP_FROM"])("%s missing or empty: no settings, nothing registered", (name) => {
        for (const value of [undefined, "", "  "]) {
            const env = { ...FULL, [name]: value };
            expect(smtpConfigFromEnv(env)).toBeNull();
            expect(registerSmtpInvitationTransport(env)).toBe(false);
        }
        expect(clientInvitationMailAvailable()).toBe(false);
        expect(mocks.createTransport).not.toHaveBeenCalled();
    });

    it.each(["abc", "0", "65536", "58 7", "-1"])("a port that is not a port (%s) is no settings", (port) => {
        expect(smtpConfigFromEnv({ ...FULL, LITT_SMTP_PORT: port })).toBeNull();
    });
});

describe("the registered transport", () => {
    it("registers with all five set, and sends from «name <address>» with the subject and text of the invitation", async () => {
        expect(registerSmtpInvitationTransport({ ...FULL, LITT_SMTP_SENDER_NAME: "LiTT" })).toBe(true);
        expect(clientInvitationMailAvailable()).toBe(true);
        expect(await sendClientInvitationMail(mail)).toBe(true);
        expect(mocks.createTransport).toHaveBeenCalledTimes(1);
        expect(mocks.createTransport.mock.calls[0][0]).toMatchObject({ port: 587, secure: false, requireTLS: true });
        const sent = mocks.sendMail.mock.calls[0][0];
        expect(sent).toMatchObject({ from: { name: "LiTT", address: "no-reply@firm.example" }, to: "ana@cliente.example" });
        expect(sent.subject).toContain("Despacho Aurora");
        expect(sent.text).toContain(mail.link);
    });

    it("a refusal of the server is a failed send, with nothing of it escaping or logged", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
        mocks.sendMail.mockRejectedValue(Object.assign(new Error("535 auth failed for no-reply@firm.example s3cret"), { code: "EAUTH" }));
        registerSmtpInvitationTransport(FULL);
        expect(await sendClientInvitationMail(mail)).toBe(false);
        for (const spy of [logged, warned]) expect(JSON.stringify(spy.mock.calls)).not.toMatch(/s3cret|ana@cliente|TOKEN/);
        logged.mockRestore();
        warned.mockRestore();
    });
});
