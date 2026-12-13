import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    addClientAuthorizedPerson,
    approveClientAnswer,
    getClientRequestAnswers,
    removeClientLibraryAnswer,
    resendClientAnswer,
    saveClientAnswerDraft,
    getClientAnswerCap,
    getClientDonnaConversations,
    getClientAuthorizedPeople,
    getClientInvitationCheck,
    getClientLibrary,
    inviteClientAuthorizedPerson,
    getClientWhatsappSwitch,
    markClientLibraryDocument,
    reconfirmClientAuthorizedPerson,
    removeClientAuthorizedPerson,
    setClientAnswerCap,
    setClientWhatsappSwitch,
    tryClientAssistant,
    unmarkClientLibraryDocument,
} from "./mikeApi";
import { setStepUpRunner } from "./stepUpRunner";

// The client library calls: route, method and body, identifiers encoded, the
// two writes go through the second-factor prompt, and a malformed reply is a
// failure rather than an empty library.
const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const reply = (body: unknown, status = 200) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
};
const goodLibrary = { retainer: true, can_write: true, pieces: [] };
const marked = { document_id: "d 1", version_id: "v 2", marked: true, changed: true };
const unmarked = { document_id: "d 1", version_id: null, marked: false, changed: true };

beforeEach(() => {
    fetchMock.mockReset();
    setStepUpRunner(null);
});

const BASE = "/api/projects/p%201/client-library";
describe("client library API", () => {
    it("reads the library of a project", async () => {
        reply(goodLibrary);
        expect(await getClientLibrary("p 1")).toEqual(goodLibrary);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(BASE);
        expect(init.method ?? "GET").toBe("GET");
    });

    it("marks a version with a PUT that names it, through the second-factor prompt", async () => {
        reply(marked);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        expect(await markClientLibraryDocument("p 1", "d 1", "v 2")).toEqual(marked);
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/documents/d%201`);
        expect(init.method).toBe("PUT");
        expect(JSON.parse(init.body as string)).toEqual({ version_id: "v 2" });
    });

    it("removes a mark with a DELETE, through the second-factor prompt", async () => {
        reply(unmarked);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        expect(await unmarkClientLibraryDocument("p 1", "d 1")).toEqual(unmarked);
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/documents/d%201`);
        expect(init.method).toBe("DELETE");
        expect(init.body).toBeUndefined();
    });

    it.each([
        ["a library that is not one", () => getClientLibrary("p"), { retainer: true }],
        ["a mark that did not mark", () => markClientLibraryDocument("p", "d", "v"), { marked: false }],
        ["a removal that did not remove", () => unmarkClientLibraryDocument("p", "d"), { marked: true }],
    ] as const)("rejects %s", async (_name, call, answer) => {
        reply(answer);
        await expect(call()).rejects.toThrow("Malformed client library response");
    });
});

describe("client authorized people API", () => {
    const person = { person_id: "q 1", name: "Ana" };
    const passThrough = () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        return seen;
    };

    it("reads the list of a project", async () => {
        reply({ retainer: true, can_write: false, people: [] });
        expect(await getClientAuthorizedPeople("p 1")).toEqual({ retainer: true, can_write: false, people: [] });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/people`);
        expect(init.method ?? "GET").toBe("GET");
    });

    it("adds a person with a POST that carries what was typed, through the second-factor prompt", async () => {
        reply(person);
        const seen = passThrough();
        await addClientAuthorizedPerson("p 1", { name: "Ana", role_title: null, whatsapp_number: "+52 55 1234 5678" });
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/people`);
        expect(init.method).toBe("POST");
        expect(JSON.parse(init.body as string)).toEqual({ name: "Ana", role_title: null, whatsapp_number: "+52 55 1234 5678" });
    });

    it("removes with a DELETE and reconfirms with a POST, the person's id encoded, each through the second-factor prompt", async () => {
        const seen = passThrough();
        reply({ person_id: "q 1", removed: true, changed: true });
        await removeClientAuthorizedPerson("p 1", "q 1");
        reply(person);
        await reconfirmClientAuthorizedPerson("p 1", "q 1");
        expect(seen).toHaveBeenCalledTimes(2);
        const [removeUrl, removeInit] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect([removeUrl, removeInit.method]).toEqual([`${BASE}/people/q%201`, "DELETE"]);
        const [reconfirmUrl, reconfirmInit] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect([reconfirmUrl, reconfirmInit.method]).toEqual([`${BASE}/people/q%201/reconfirm`, "POST"]);
    });

    it.each([
        ["a list that is not one", () => getClientAuthorizedPeople("p"), { retainer: true }],
        ["an addition without a person", () => addClientAuthorizedPerson("p", { name: "A", whatsapp_number: "1" }), {}],
        ["a removal that did not remove", () => removeClientAuthorizedPerson("p", "q"), { removed: false }],
        ["a reconfirmation without a person", () => reconfirmClientAuthorizedPerson("p", "q"), {}],
    ] as const)("rejects %s", async (_name, call, answer) => {
        reply(answer);
        await expect(call()).rejects.toThrow("Malformed authorized people response");
    });
});

describe("client invitation API", () => {
    const sent = { person_id: "q 1", status: "sent", sent_at: "2026-12-13T18:00:00Z", expires_at: "2026-12-16T18:00:00Z" };

    it("invites with a POST on the person's route, the id encoded, through the second-factor prompt", async () => {
        reply(sent);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        expect(await inviteClientAuthorizedPerson("p 1", "q 1")).toEqual(sent);
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect([url, init.method]).toEqual([`${BASE}/people/q%201/invite`, "POST"]);
    });

    it.each([["no state", {}], ["a state that is not «sent»", { ...sent, status: "none" }]])("rejects an invitation answer with %s", async (_name, answer) => {
        reply(answer);
        await expect(inviteClientAuthorizedPerson("p", "q")).rejects.toThrow("Malformed client invitation response");
    });

    describe("the public page's check", () => {
        const publicFetch = vi.fn();
        beforeEach(() => {
            publicFetch.mockReset();
            vi.stubGlobal("fetch", publicFetch);
        });
        afterEach(() => vi.unstubAllGlobals());

        it("reads the state with no session: nothing cached, no cookie, no referrer, and the token encoded", async () => {
            publicFetch.mockResolvedValue(new Response(JSON.stringify({ state: "valid", firm_name: "Despacho Aurora" }), { status: 200 }));
            expect(await getClientInvitationCheck("tok/en")).toEqual({ state: "valid", firm_name: "Despacho Aurora" });
            const [url, init] = publicFetch.mock.calls[0] as [string, RequestInit];
            expect(url).toBe("/api/client/invitations/tok%2Fen");
            expect(init).toMatchObject({ cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("throws what the network threw when the request got no answer, and the same when the person left the page", async () => {
            publicFetch.mockRejectedValue(new TypeError("Failed to fetch"));
            await expect(getClientInvitationCheck("x")).rejects.toThrow("Failed to fetch");
            const controller = new AbortController();
            controller.abort();
            publicFetch.mockRejectedValue(new DOMException("aborted", "AbortError"));
            await expect(getClientInvitationCheck("x", controller.signal)).rejects.toThrow("aborted");
        });

        it("fails with the 404 of a token that names nothing, and with a malformed answer", async () => {
            publicFetch.mockResolvedValue(new Response(JSON.stringify({ detail: "Not found" }), { status: 404 }));
            await expect(getClientInvitationCheck("x")).rejects.toMatchObject({ status: 404 });
            publicFetch.mockResolvedValue(new Response(JSON.stringify({ state: "open", firm_name: "A" }), { status: 200 }));
            await expect(getClientInvitationCheck("x")).rejects.toThrow("Malformed client invitation response");
        });
    });
});

describe("«Donna responde en este grupo» API", () => {
    const off = { retainer: true, can_write: true, enabled: false, changed_at: null, changed_by: null };

    it("reads the switch of a project, with no second factor", async () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        reply(off);
        expect(await getClientWhatsappSwitch("p 1")).toEqual(off);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/whatsapp-switch`);
        expect(init.method ?? "GET").toBe("GET");
        expect(seen).not.toHaveBeenCalled();
    });

    it("turns it on with a PUT that carries the choice, through the second-factor prompt", async () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        reply({ ...off, enabled: true, changed: true });
        expect((await setClientWhatsappSwitch("p 1", true)).enabled).toBe(true);
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect([url, init.method]).toEqual([`${BASE}/whatsapp-switch`, "PUT"]);
        expect(JSON.parse(init.body as string)).toEqual({ enabled: true });
    });

    it.each([
        ["not an object", "off"],
        ["no retainer flag", { can_write: true, enabled: false }],
        ["no write flag", { retainer: true, enabled: false }],
        ["no state", { retainer: true, can_write: true }],
    ] as const)("rejects a reading with %s", async (_name, answer) => {
        reply(answer);
        await expect(getClientWhatsappSwitch("p")).rejects.toThrow("Malformed WhatsApp switch response");
    });

    it.each([
        ["not an object", "on"],
        ["no state", { changed: true }],
    ] as const)("rejects a change answered with %s", async (_name, answer) => {
        reply(answer);
        await expect(setClientWhatsappSwitch("p", true)).rejects.toThrow("Malformed WhatsApp switch response");
    });
});

describe("the assistant's monthly cap of answers", () => {
    const cap = { retainer: true, can_write: true, monthly_cap: 50, is_default: true, default_cap: 50, month: "2026-12", used: 3, history: [] };

    it("reads the cap of a project, with no second factor", async () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        reply(cap);
        expect(await getClientAnswerCap("p 1")).toEqual(cap);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/answer-cap`);
        expect(init.method ?? "GET").toBe("GET");
        expect(seen).not.toHaveBeenCalled();
    });

    it("sets it with a PUT that carries the number, and no second factor: it changes how much Donna says, not who can reach anything", async () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        reply({ ...cap, monthly_cap: 0, changed: true });
        expect((await setClientAnswerCap("p 1", 0)).monthly_cap).toBe(0);
        expect(seen).not.toHaveBeenCalled();
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect([url, init.method]).toEqual([`${BASE}/answer-cap`, "PUT"]);
        expect(JSON.parse(init.body as string)).toEqual({ monthly_cap: 0 });
    });

    it("rejects a malformed reading or answer", async () => {
        reply({ retainer: true, can_write: true });
        await expect(getClientAnswerCap("p")).rejects.toThrow("Malformed answer cap response");
        reply({ ...cap });
        await expect(setClientAnswerCap("p", 5)).rejects.toThrow("Malformed answer cap response");
    });
});

describe("client assistant API («Probar como cliente»)", () => {
    const answered = { kind: "answered", text: "Se paga en la oficina.", urgent: false, citations: [] };
    const escalated = { kind: "escalated", reason: "no_piece", urgent: true };

    it("asks with a POST that carries the question, no second factor, and returns what the server said", async () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        reply(answered);
        expect(await tryClientAssistant("p 1", "¿Dónde se paga?")).toEqual(answered);
        reply(escalated);
        expect(await tryClientAssistant("p 1", "¿Dónde se paga?")).toEqual(escalated);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect([url, init.method]).toEqual([`${BASE}/try`, "POST"]);
        expect(JSON.parse(init.body as string)).toEqual({ question: "¿Dónde se paga?" });
        expect(seen).not.toHaveBeenCalled();
    });

    it.each([
        ["no kind", {}],
        ["an unknown kind", { kind: "maybe", urgent: false }],
        ["no urgent flag", { kind: "escalated", reason: "no_piece" }],
        ["an answer without text", { kind: "answered", urgent: false, citations: [] }],
        ["an answer without citations", { kind: "answered", urgent: false, text: "x" }],
        ["a hand-over without a reason", { kind: "escalated", urgent: false }],
    ])("rejects %s", async (_name, answer) => {
        reply(answer);
        await expect(tryClientAssistant("p", "q")).rejects.toThrow("Malformed client assistant response");
    });
});

describe("the lawyer's answer API", () => {
    const answers = { request_id: "r 1", can_write: true, will_send: true, draft: null, answers: [] };

    it("reads a request's answers, and a reply of another shape is a failure", async () => {
        reply(answers);
        expect(await getClientRequestAnswers("p 1", "r 1")).toEqual(answers);
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe(`${BASE}/requests/r%201/answer`);
        reply({ can_write: true });
        await expect(getClientRequestAnswers("p 1", "r 1")).rejects.toThrow("Malformed client answer response");
    });

    it("saves the draft with a PUT and asks no second factor", async () => {
        reply(answers);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        await saveClientAnswerDraft("p 1", "r 1", "Texto");
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/requests/r%201/answer/draft`);
        expect(init.method).toBe("PUT");
        expect(JSON.parse(init.body as string)).toEqual({ body: "Texto" });
        expect(seen).not.toHaveBeenCalled();
    });

    it("approves and sends again through the second-factor prompt, naming the answer", async () => {
        reply(answers);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        await approveClientAnswer("p 1", "r 1", "a 1", { body: "Texto", save_as_piece: true });
        let [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/requests/r%201/answer/a%201/approve`);
        expect(init.method).toBe("POST");
        expect(JSON.parse(init.body as string)).toEqual({ body: "Texto", save_as_piece: true });
        await resendClientAnswer("p 1", "r 1", "a 1");
        [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect(url).toBe(`${BASE}/requests/r%201/answer/a%201/send`);
        expect(init.method).toBe("POST");
        expect(seen).toHaveBeenCalledTimes(2);
    });

    it("removes a piece with a DELETE through the second-factor prompt", async () => {
        reply({ answer_id: "a 1", removed: true, changed: true });
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        expect(await removeClientLibraryAnswer("p 1", "a 1")).toEqual({ answer_id: "a 1", removed: true, changed: true });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/answers/a%201`);
        expect(init.method).toBe("DELETE");
        expect(seen).toHaveBeenCalledTimes(1);
        reply({ answer_id: "a 1" });
        await expect(removeClientLibraryAnswer("p 1", "a 1")).rejects.toThrow("Malformed client answer response");
    });
});

describe("«Conversaciones con Donna»", () => {
    const page = { retainer: true, conversations: [], next_before: 4 };

    it("reads one page with its limit and cursor, and asks no second factor (a read)", async () => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        reply(page);
        expect(await getClientDonnaConversations("p 1", { limit: 25, before: 9 })).toEqual(page);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/conversations?limit=25&before=9`);
        expect(init.method ?? "GET").toBe("GET");
        expect(seen).not.toHaveBeenCalled();
        reply(page);
        await getClientDonnaConversations("p 1");
        expect((fetchMock.mock.calls[1] as [string])[0]).toBe(`${BASE}/conversations`);
    });

    it("rejects a malformed reading", async () => {
        reply({ retainer: true, conversations: [] });
        await expect(getClientDonnaConversations("p")).rejects.toThrow("Malformed Donna conversations response");
        reply("nope");
        await expect(getClientDonnaConversations("p")).rejects.toThrow("Malformed Donna conversations response");
    });
});
