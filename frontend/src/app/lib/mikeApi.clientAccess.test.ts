import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    MikeApiError,
    acceptClientTerms,
    askClientDonna,
    decideClientConnect,
    getClientConnectRequest,
    getClientConnections,
    getClientPieceText,
    getClientPieces,
    getClientRequests,
    getClientQuestions,
    completeClientInvitation,
    getClientSelf,
    getClientTotpSetup,
    signInClient,
    revokeClientConnection,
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
        const calls = (fetchSpy.mock.calls as [string, RequestInit][]).map(([url, init]) => [init.method, url, init.body ?? null]);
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

describe("the client's questions, history and pieces (C7-5)", () => {
    const ANSWER = { result: "answered", text: "El apoderado recibe las notificaciones.", citations: [{ kind: "document", piece_id: "d1", title: "poder.docx", version_number: 1 }] };
    const PAGE = { questions: [{ id: "q1", seq: 7, at: "2026-12-13T10:00:00Z", question: "¿Quién recibe?", answer: ANSWER }], next_before: 7 };
    const PIECES = { pieces: [{ piece_id: "d1", kind: "document", title: "poder.docx", version_number: 1, marked_at: "2026-12-13T09:00:00Z" }] };

    it("asks with a POST of the question, the id of this send and the language, and returns what the server says", async () => {
        reply(ANSWER);
        const controller = new AbortController();
        expect(await askClientDonna({ question: "¿Quién recibe?", clientMessageId: "11111111-1111-4111-8111-111111111111", locale: "es-MX" }, controller.signal)).toEqual(ANSWER);
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/client/questions");
        expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal });
        expect(JSON.parse(init.body as string)).toEqual({ question: "¿Quién recibe?", client_message_id: "11111111-1111-4111-8111-111111111111", locale: "es-MX" });
    });

    it("reads a page of the person's own questions, with the cursor only when there is one", async () => {
        reply(PAGE);
        expect(await getClientQuestions()).toEqual(PAGE);
        expect(await getClientQuestions(null)).toEqual(PAGE);
        expect(await getClientQuestions(7)).toEqual(PAGE);
        expect((fetchSpy.mock.calls as [string, RequestInit][]).map(([url, init]) => [init.method, url])).toEqual([
            ["GET", "/api/client/questions"],
            ["GET", "/api/client/questions"],
            ["GET", "/api/client/questions?before=7"],
        ]);
    });

    it("reads the pieces and the text of one piece, the id encoded", async () => {
        reply(PIECES);
        expect(await getClientPieces()).toEqual(PIECES);
        reply({ ...PIECES.pieces[0], text: "PODER GENERAL." });
        expect((await getClientPieceText("a/b")).text).toBe("PODER GENERAL.");
        expect((fetchSpy.mock.calls as [string, RequestInit][]).map(([url]) => url)).toEqual(["/api/client/pieces", "/api/client/pieces/a%2Fb"]);
    });

    it("reads a page of the state of the retainer's requests (C7-5b), with the cursor only when there is one, encoded", async () => {
        const REQUESTS = {
            requests: [{ id: "r1", type_name: null, type_seed_key: "client_query", received_on: "2026-12-10", status: "in_progress", closed_on: null }],
            next_before: "2026-12-10.00000000-0000-4000-8000-000000001001",
        };
        reply(REQUESTS);
        const controller = new AbortController();
        expect(await getClientRequests(undefined, controller.signal)).toEqual(REQUESTS);
        expect(await getClientRequests(null)).toEqual(REQUESTS);
        expect(await getClientRequests("")).toEqual(REQUESTS);
        expect(await getClientRequests("2026-12-10.00000000-0000-4000-8000-000000001001")).toEqual(REQUESTS);
        expect((fetchSpy.mock.calls as [string, RequestInit][]).map(([url, init]) => [init.method, url])).toEqual([
            ["GET", "/api/client/requests"],
            ["GET", "/api/client/requests"],
            ["GET", "/api/client/requests"],
            ["GET", "/api/client/requests?before=2026-12-10.00000000-0000-4000-8000-000000001001"],
        ]);
        expect((fetchSpy.mock.calls[0] as [string, RequestInit])[1].signal).toBe(controller.signal);
    });

    it("fails with a malformed requests answer, whatever part of it is wrong, and with the server's code for a bad cursor", async () => {
        const one = { id: "r1", type_name: "Contratos", type_seed_key: null, received_on: "2026-12-10", status: "received", closed_on: null };
        for (const bad of [
            null,
            { requests: "x", next_before: null },
            { requests: [], next_before: 7 },
            { requests: [null], next_before: null },
            { requests: [{ ...one, id: 1 }], next_before: null },
            { requests: [{ ...one, received_on: 3 }], next_before: null },
            { requests: [{ ...one, status: "closed" }], next_before: null },
            { requests: [{ ...one, type_name: 4 }], next_before: null },
            { requests: [{ ...one, type_seed_key: 4 }], next_before: null },
            { requests: [{ ...one, closed_on: 4 }], next_before: null },
        ]) {
            reply(bad);
            await expect(getClientRequests()).rejects.toThrow("Malformed client requests response");
        }
        reply({ code: "client_requests_bad_page", detail: "x" }, 400);
        await expect(getClientRequests("nope")).rejects.toMatchObject({ status: 400, code: "client_requests_bad_page" });
    });

    it("fails with a malformed answer, whatever part of it is wrong", async () => {
        const ask = () => askClientDonna({ question: "x", clientMessageId: "y", locale: "es-MX" });
        for (const bad of [null, { result: "answered", text: 1, citations: [] }, { result: "weird", text: "x", citations: [] }, { result: "answered", text: "x" }]) {
            reply(bad);
            await expect(ask()).rejects.toThrow("Malformed client question response");
        }
        for (const bad of [
            null,
            { questions: "x", next_before: null },
            { questions: [], next_before: "7" },
            { questions: [{ id: "q", seq: 1, question: "x", answer: { result: "nope" } }], next_before: null },
            { questions: [null], next_before: null },
        ]) {
            reply(bad);
            await expect(getClientQuestions()).rejects.toThrow("Malformed client questions response");
        }
        for (const bad of [null, { pieces: "x" }, { pieces: [{ piece_id: 1, marked_at: "x" }] }, { pieces: [null] }]) {
            reply(bad);
            await expect(getClientPieces()).rejects.toThrow("Malformed client pieces response");
        }
        for (const bad of [null, { piece_id: "d1" }, { piece_id: 1, text: "x" }]) {
            reply(bad);
            await expect(getClientPieceText("d1")).rejects.toThrow("Malformed client piece response");
        }
    });

    it("fails with the server's status and code, never its prose (a piece that does not count, a lane that is full)", async () => {
        reply({ code: "not_found", detail: "secret" }, 404);
        await expect(getClientPieceText("d1")).rejects.toMatchObject({ status: 404 });
        reply({ code: "rate_limited", detail: "x" }, 429);
        await expect(askClientDonna({ question: "x", clientMessageId: "y", locale: "es-MX" })).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    });
});

describe("the client's own AI app (C7-6)", () => {
    const CONSENT = {
        client: { id: "c", name: "Claude", kind: "dcr", app: null, uri: null, redirect_uri: "https://claude.ai/cb", redirect_host: "claude.ai", loopback_only: false },
        scopes: ["litt.client.read", "litt.client.send"],
    };
    const CONNECTIONS = {
        connections: [{ id: "g1", client_id: "c", client_name: "Claude", app: "claude", scopes: ["litt.client.read"], created_at: "2026-12-10T12:00:00Z", last_used_at: null, expires_at: "2027-03-10T12:00:00Z" }],
        server_url: "https://mcp.litt.example/client-mcp",
    };

    it("reads the request of the consent page, the id encoded, under the client's cookie", async () => {
        reply(CONSENT);
        const controller = new AbortController();
        expect(await getClientConnectRequest("a/b", controller.signal)).toEqual(CONSENT);
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/client/connect/authorizations/a%2Fb");
        expect(init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal });
    });

    it("refuses a malformed consent request, and an expired one is the server's 404 with its code", async () => {
        for (const bad of [null, { ...CONSENT, client: null }, { ...CONSENT, client: { ...CONSENT.client, name: 1 } }, { ...CONSENT, client: { ...CONSENT.client, redirect_host: null } }, { ...CONSENT, client: { ...CONSENT.client, loopback_only: "no" } }, { client: CONSENT.client, scopes: "x" }]) {
            reply(bad);
            await expect(getClientConnectRequest("x")).rejects.toThrow("Malformed client connect response");
        }
        reply({ code: "mcp_request_expired", detail: "x" }, 404);
        await expect(getClientConnectRequest("x")).rejects.toMatchObject({ status: 404, code: "mcp_request_expired" });
    });

    it("approves with the permissions chosen or denies, each a POST to the decision of that request", async () => {
        reply({ redirect_url: "https://claude.ai/cb?code=c" });
        expect(await decideClientConnect("r/1", { decision: "approve", scopes: ["litt.client.read"] })).toEqual({ redirect_url: "https://claude.ai/cb?code=c" });
        await decideClientConnect("r1", { decision: "deny" });
        const calls = (fetchSpy.mock.calls as [string, RequestInit][]).map(([url, init]) => [init.method, url, init.body]);
        expect(calls).toEqual([
            ["POST", "/api/client/connect/authorizations/r%2F1/decision", JSON.stringify({ decision: "approve", scopes: ["litt.client.read"] })],
            ["POST", "/api/client/connect/authorizations/r1/decision", JSON.stringify({ decision: "deny" })],
        ]);
        reply({ redirect_url: 3 });
        await expect(decideClientConnect("r1", { decision: "deny" })).rejects.toThrow("Malformed client connect response");
        reply(null);
        await expect(decideClientConnect("r1", { decision: "deny" })).rejects.toThrow("Malformed client connect response");
    });

    it("reads the connections with the address to connect another, and refuses a malformed list", async () => {
        reply(CONNECTIONS);
        expect(await getClientConnections()).toEqual(CONNECTIONS);
        expect((fetchSpy.mock.calls[0] as [string, RequestInit])[0]).toBe("/api/client/connections");
        for (const bad of [null, { ...CONNECTIONS, server_url: 1 }, { ...CONNECTIONS, connections: "x" }, { ...CONNECTIONS, connections: [{ id: "g1" }] }, { ...CONNECTIONS, connections: [null] }]) {
            reply(bad);
            await expect(getClientConnections()).rejects.toThrow("Malformed client connections response");
        }
        reply({ detail: "Not found" }, 404);
        await expect(getClientConnections()).rejects.toMatchObject({ status: 404 });
    });

    it("removes a connection with a DELETE of its id encoded, and fails with the server's code when it is not theirs", async () => {
        reply({ revoked: true });
        await revokeClientConnection("g/1");
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect([init.method, url]).toEqual(["DELETE", "/api/client/connections/g%2F1"]);
        reply({ revoked: false });
        await expect(revokeClientConnection("g1")).rejects.toThrow("Malformed client connections response");
        reply(null);
        await expect(revokeClientConnection("g1")).rejects.toThrow("Malformed client connections response");
        reply({ code: "connection_not_found", detail: "x" }, 404);
        await expect(revokeClientConnection("g1")).rejects.toMatchObject({ status: 404, code: "connection_not_found" });
    });
});
