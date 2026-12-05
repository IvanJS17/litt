import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    addEmailIntakeRule,
    assignEmailIntakeMessage,
    connectEmailIntakeMailbox,
    deleteEmailIntakeRule,
    disconnectEmailIntakeMailbox,
    discardEmailIntakeMessage,
    getEmailIntakeInbox,
    getEmailIntakeSettings,
    listEmailIntakeMatters,
    testEmailIntakeMailbox,
} from "./mikeApi";

// The email intake client calls: route, method and body, identifiers encoded; a malformed answer is a failed load.

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const reply = (body: unknown, status = 200) => {
    fetchMock.mockImplementation(async () => new Response(status === 204 ? null : JSON.stringify(body), { status }));
};
beforeEach(() => {
    fetchMock.mockReset();
    reply({});
});

const E = "/api/orgs/o%201/email-intake";
const INPUT = { host: "imap.firm.mx", port: 993, security: "tls", username: "u@firm.mx", password: "pw", authserv_id: "firm.mx" } as const;

describe("email intake API", () => {
    it.each([
        ["settings", async () => { reply({ mailbox: null, rules: [] }); return getEmailIntakeSettings("o 1"); }, E, "GET", undefined],
        ["matters", async () => { reply([]); return listEmailIntakeMatters("o 1"); }, `${E}/matters`, "GET", undefined],
        ["test", async () => { reply({ ok: true }); return testEmailIntakeMailbox("o 1", INPUT); }, `${E}/mailbox/test`, "POST", INPUT],
        ["connect", () => connectEmailIntakeMailbox("o 1", INPUT), `${E}/mailbox`, "PUT", INPUT],
        ["disconnect", async () => { reply(null, 204); return disconnectEmailIntakeMailbox("o 1"); }, `${E}/mailbox`, "DELETE", undefined],
        [
            "add rule",
            () => addEmailIntakeRule("o 1", { kind: "domain", pattern: "client.com", project_id: "p 1", matter_id: "m 1" }),
            `${E}/rules`,
            "POST",
            { kind: "domain", pattern: "client.com", project_id: "p 1", matter_id: "m 1" },
        ],
        ["delete rule", async () => { reply(null, 204); return deleteEmailIntakeRule("o 1", "r 1"); }, `${E}/rules/r%201`, "DELETE", undefined],
        ["inbox", async () => { reply({ messages: [], delivering: 0 }); return getEmailIntakeInbox("o 1"); }, `${E}/messages`, "GET", undefined],
        [
            "assign",
            async () => { reply(null, 204); return assignEmailIntakeMessage("o 1", "x 1", { project_id: "p 1", matter_id: "m 1" }); },
            `${E}/messages/x%201/assign`,
            "POST",
            { project_id: "p 1", matter_id: "m 1" },
        ],
        ["discard", async () => { reply(null, 204); return discardEmailIntakeMessage("o 1", "x 1"); }, `${E}/messages/x%201/discard`, "POST", undefined],
    ])("%s", async (_name, call, path, method, body) => {
        await call();
        const [url, init] = fetchMock.mock.calls.at(-1)!;
        expect(url).toBe(path);
        expect((init?.method ?? "GET").toUpperCase()).toBe(method);
        if (body === undefined) expect(init?.body).toBeUndefined();
        else expect(JSON.parse(String(init?.body))).toEqual(body);
    });

    it.each([
        ["settings without rules", () => getEmailIntakeSettings("o 1"), { mailbox: null }],
        ["settings without a mailbox field", () => getEmailIntakeSettings("o 1"), { rules: [] }],
        ["matters that are not a list", () => listEmailIntakeMatters("o 1"), {}],
        ["a test answer that is not ok", () => testEmailIntakeMailbox("o 1", INPUT), {}],
        ["an inbox without messages", () => getEmailIntakeInbox("o 1"), { delivering: 0 }],
    ])("treats %s as a failed load", async (_name, call, body) => {
        reply(body);
        await expect(call()).rejects.toThrow("Malformed");
    });
});
