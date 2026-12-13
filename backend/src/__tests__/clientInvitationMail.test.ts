import { afterEach, describe, expect, it } from "vitest";
import {
    CLIENT_INVITATION_MAIL_CATALOG,
    clientInvitationLink,
    clientInvitationMailAvailable,
    registerClientInvitationTransport,
    renderClientInvitationMail,
    sendClientInvitationMail,
} from "../lib/clientInvitationMail";

// The email of an invitation to a client account: es-MX and en-US say the same things, name the firm and the link and nothing
// of the matter, and with no transport registered nothing can be sent.
const mail = { to: "ana@cliente.example", firmName: "Despacho Aurora", link: "https://app.example/client/invitation/TOKEN", expiresAt: new Date("2026-12-16T18:00:00Z") };

afterEach(() => registerClientInvitationTransport(null));

describe("the invitation email", () => {
    it("has both languages, each with the firm, the link and the expiry; the wording differs", () => {
        expect(Object.keys(CLIENT_INVITATION_MAIL_CATALOG).sort()).toEqual(["en-US", "es-MX"]);
        for (const locale of ["es-MX", "en-US"] as const) {
            const { subject, text } = renderClientInvitationMail(mail, locale);
            expect(subject).toContain("Despacho Aurora");
            expect(text).toContain("Despacho Aurora");
            expect(text).toContain(mail.link);
            expect(text).toMatch(/2026/);
            expect(text).not.toContain(mail.to);
        }
        expect(renderClientInvitationMail(mail, "es-MX").text).not.toBe(renderClientInvitationMail(mail, "en-US").text);
    });

    it("goes out in es-MX by default, with the expiry in Mexico City time, and says the link is for one use", () => {
        const { text } = renderClientInvitationMail(mail);
        expect(text).toContain("un solo uso");
        expect(text).toContain("12:00");
        expect(renderClientInvitationMail(mail, "en-US").text).toContain("can be used once");
    });

    it("builds the link on the app's own origin", () => {
        const before = process.env.FRONTEND_URL;
        process.env.FRONTEND_URL = "https://app.litt.example/";
        try {
            expect(clientInvitationLink("abc")).toBe("https://app.litt.example/client/invitation/abc");
        } finally {
            if (before === undefined) delete process.env.FRONTEND_URL;
            else process.env.FRONTEND_URL = before;
        }
    });

    it("cannot be sent with no transport, hands the message to the one registered, and never throws", async () => {
        expect(clientInvitationMailAvailable()).toBe(false);
        expect(await sendClientInvitationMail(mail)).toBe(false);
        const sent: unknown[] = [];
        registerClientInvitationTransport(async (message) => void sent.push(message));
        expect(clientInvitationMailAvailable()).toBe(true);
        expect(await sendClientInvitationMail(mail)).toBe(true);
        expect(sent).toEqual([expect.objectContaining({ to: mail.to, subject: expect.stringContaining("Despacho Aurora") })]);
        registerClientInvitationTransport(async () => {
            throw new Error("down");
        });
        expect(await sendClientInvitationMail(mail)).toBe(false);
    });
});
