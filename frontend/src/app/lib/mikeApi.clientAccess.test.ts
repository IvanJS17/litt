import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    MikeApiError,
    acceptClientTerms,
    completeClientInvitation,
    getClientSelf,
    getClientTotpSetup,
    signInClient,
    signOutClient,
} from "./mikeApi";

// The client's own calls (docs/client-accounts.md, C7-4): the path under /api/client, the method and the body, the cookie that goes
// with them and nothing else (same origin, nothing cached, no referrer), the failure the server's code names, and a malformed
// answer being a failure. They never use the firm user's session handling.
const SETUP = {
    secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    otpauth_uri: "otpauth://totp/x",
    qr_code: "data:image/svg+xml;base64,PHN2Zy8+",
    terms_version: "2026-12-20",
    firm_name: "Despacho Aurora",
};
let fetchSpy: ReturnType<typeof vi.spyOn>;
const reply = (body: unknown, status = 200) => fetchSpy.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch");
});
afterEach(() => {
    fetchSpy.mockRestore();
});

describe("the client's calls", () => {
    it("asks for the second factor's secret of an invitation with a POST, the token encoded, the cookie of this origin and no referrer", async () => {
        reply(SETUP);
        const controller = new AbortController();
        expect(await getClientTotpSetup("tok/en", controller.signal)).toEqual(SETUP);
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/client/invitations/tok%2Fen/totp");
        expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", body: "{}", signal: controller.signal });
        expect(init.headers).toMatchObject({ Accept: "application/json", "Content-Type": "application/json" });
    });

    it("fails with a malformed answer for the secret and for the landing", async () => {
        reply({ ...SETUP, qr_code: 1 });
        await expect(getClientTotpSetup("x")).rejects.toThrow("Malformed client totp response");
        reply({ name: "Ana" });
        await expect(getClientSelf()).rejects.toThrow("Malformed client response");
        reply(null);
        await expect(getClientSelf()).rejects.toThrow("Malformed client response");
    });

    it("completes an invitation with the password, the code and the terms version in the body", async () => {
        reply({ signed_in: true });
        await completeClientInvitation("tok-en", { password: "una contraseña larga y buena", totp_code: "123456", accepted_terms_version: "2026-12-20" });
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/client/invitations/tok-en/complete");
        expect(init.method).toBe("POST");
        expect(JSON.parse(init.body as string)).toEqual({ password: "una contraseña larga y buena", totp_code: "123456", accepted_terms_version: "2026-12-20" });
    });

    it("signs in and out, reads the landing and accepts the terms, each on its own route and method", async () => {
        reply({ signed_in: true });
        await signInClient({ email: "ana@cliente.example", password: "x", totp_code: "123456" });
        reply({ signed_out: true });
        await signOutClient();
        reply({ firm_name: "Despacho Aurora", name: "Ana Pérez" });
        expect(await getClientSelf()).toEqual({ firm_name: "Despacho Aurora", name: "Ana Pérez" });
        reply({ accepted: true });
        await acceptClientTerms("2027-01-15");
        const calls = fetchSpy.mock.calls.map(([url, init]) => [(init as RequestInit).method, url, (init as RequestInit).body ?? null]);
        expect(calls).toEqual([
            ["POST", "/api/client/session", JSON.stringify({ email: "ana@cliente.example", password: "x", totp_code: "123456" })],
            ["DELETE", "/api/client/session", null],
            ["GET", "/api/client/me", null],
            ["POST", "/api/client/terms-acceptance", JSON.stringify({ version: "2027-01-15" })],
        ]);
        const get = fetchSpy.mock.calls[2][1] as RequestInit;
        expect(get.headers).not.toHaveProperty("Content-Type");
    });

    it("fails with the server's status and code, never its prose, and with what the network threw", async () => {
        reply({ code: "client_sign_in_failed", detail: "no such account" }, 401);
        const error = await signInClient({ email: "a@b.c", password: "x", totp_code: "1" }).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(MikeApiError);
        expect(error).toMatchObject({ status: 401, code: "client_sign_in_failed" });
        reply({ code: "client_terms_acceptance_required", detail: "x", params: { terms_version: "2027-01-15" } }, 403);
        await expect(getClientSelf()).rejects.toMatchObject({ status: 403, code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } });
        fetchSpy.mockRejectedValue(new TypeError("Failed to fetch"));
        await expect(signOutClient()).rejects.toThrow("Failed to fetch");
        const controller = new AbortController();
        controller.abort();
        fetchSpy.mockRejectedValue(new DOMException("aborted", "AbortError"));
        await expect(getClientSelf(controller.signal)).rejects.toThrow("aborted");
    });
});
