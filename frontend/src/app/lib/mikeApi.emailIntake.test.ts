import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    addEmailIntakePersonalRule,
    addEmailIntakeRule,
    assignEmailIntakePersonalMessage,
    authorizeEmailIntakeMember,
    connectEmailIntakePersonalMailbox,
    deleteEmailIntakePersonalRule,
    disconnectEmailIntakePersonalMailbox,
    discardEmailIntakePersonalMessage,
    getEmailIntakePersonal,
    getEmailIntakePersonalInbox,
    listEmailIntakeAuthorizations,
    revokeEmailIntakeMember,
    setEmailIntakeRuleDirect,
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
        ["direct switch", async () => { reply({ id: "r 1", direct: true }); return setEmailIntakeRuleDirect("o 1", "r 1", true); }, `${E}/rules/r%201`, "PATCH", { direct: true }],
        ["authorizations", async () => { reply({ user_ids: [] }); return listEmailIntakeAuthorizations("o 1"); }, `${E}/authorizations`, "GET", undefined],
        ["authorize", async () => { reply(null, 204); return authorizeEmailIntakeMember("o 1", "u 1"); }, `${E}/authorizations/u%201`, "PUT", undefined],
        ["revoke", async () => { reply(null, 204); return revokeEmailIntakeMember("o 1", "u 1"); }, `${E}/authorizations/u%201`, "DELETE", undefined],
        ["personal settings", async () => { reply({ mailbox: null, rules: [], matters: [] }); return getEmailIntakePersonal("o 1"); }, `${E}/personal`, "GET", undefined],
        ["personal connect", () => connectEmailIntakePersonalMailbox("o 1", INPUT), `${E}/personal/mailbox`, "PUT", INPUT],
        ["personal disconnect", async () => { reply(null, 204); return disconnectEmailIntakePersonalMailbox("o 1"); }, `${E}/personal/mailbox`, "DELETE", undefined],
        ["personal rule", () => addEmailIntakePersonalRule("o 1", { kind: "sender", pattern: "a@b.com", project_id: "p 1", matter_id: "m 1" }), `${E}/personal/rules`, "POST", { kind: "sender", pattern: "a@b.com", project_id: "p 1", matter_id: "m 1" }],
        ["personal delete rule", async () => { reply(null, 204); return deleteEmailIntakePersonalRule("o 1", "r 1"); }, `${E}/personal/rules/r%201`, "DELETE", undefined],
        ["personal inbox", async () => { reply({ messages: [], delivering: 0 }); return getEmailIntakePersonalInbox("o 1"); }, `${E}/personal/messages`, "GET", undefined],
        ["personal assign", async () => { reply(null, 204); return assignEmailIntakePersonalMessage("o 1", "x 1", { project_id: "p 1", matter_id: "m 1" }); }, `${E}/personal/messages/x%201/assign`, "POST", { project_id: "p 1", matter_id: "m 1" }],
        ["personal discard", async () => { reply(null, 204); return discardEmailIntakePersonalMessage("o 1", "x 1"); }, `${E}/personal/messages/x%201/discard`, "POST", undefined],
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
        ["authorizations that are not a list", () => listEmailIntakeAuthorizations("o 1"), {}],
        ["personal settings without matters", () => getEmailIntakePersonal("o 1"), { mailbox: null, rules: [] }],
        ["a personal inbox without messages", () => getEmailIntakePersonalInbox("o 1"), {}],
    ])("treats %s as a failed load", async (_name, call, body) => {
        reply(body);
        await expect(call()).rejects.toThrow("Malformed");
    });
});
