import { beforeEach, describe, expect, it, vi } from "vitest";

import { decideLawAlert, getLawAlertsToday, getMatterLawAlerts, setMatterLawAlerts } from "./mikeApi";

// «Cambios de ley» calls: route, method and body, identifiers encoded, and a
// reply that is not the shape is a failed load rather than «no alerts».

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const reply = (body: unknown) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));
};
const good = { retainer: true, status: { state: "off" }, alerts: [], filtered: [], stats: { accepted: 0, dismissed: 0, pending: 0, filtered_out: 0, unclassified: 0 }, people: [] };
beforeEach(() => {
    fetchMock.mockReset();
    reply(good);
});

const M = "/api/projects/p%201/matters/m%201/law-alerts";
describe("law alerts API", () => {
    it.each([
        ["read", () => getMatterLawAlerts("p 1", "m 1"), M, "GET", undefined],
        ["turn on", () => setMatterLawAlerts("p 1", "m 1", true), `${M}/enable`, "POST", undefined],
        ["turn off", () => setMatterLawAlerts("p 1", "m 1", false), `${M}/disable`, "POST", undefined],
        ["accept", () => decideLawAlert("p 1", "m 1", "a/1", "accept"), `${M}/alerts/a%2F1/accept`, "POST", {}],
        ["dismiss with a reason", () => decideLawAlert("p 1", "m 1", "a1", "dismiss", "no aplica"), `${M}/alerts/a1/dismiss`, "POST", { reason: "no aplica" }],
        ["today", () => getLawAlertsToday("org 1"), "/api/orgs/org%201/law-alerts/today", "GET", undefined],
    ] as const)("%s", async (_name, call, path, method, body) => {
        if (_name === "today") reply({ items: [], truncated: false });
        await call();
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(path);
        expect(init.method ?? "GET").toBe(method);
        if (body) expect(JSON.parse(init.body as string)).toEqual(body);
        else expect(init.body).toBeUndefined();
    });

    it.each([[{}], [[]], [null], [{ ...good, alerts: {} }], [{ ...good, status: undefined }], [{ ...good, filtered: undefined }], [{ ...good, people: null }], [{ ...good, stats: { accepted: 1 } }], [{ ...good, stats: { ...good.stats, pending: "2" } }], [{ ...good, stats: undefined }]])(
        "a malformed screen reply is a failure: %j",
        async (answer) => {
            reply(answer);
            await expect(getMatterLawAlerts("p", "m")).rejects.toThrow("Malformed law alerts response");
        },
    );

    it.each([[{}], [null], [{ items: {} }]])("a malformed «Hoy» reply is a failure: %j", async (answer) => {
        reply(answer);
        await expect(getLawAlertsToday("o")).rejects.toThrow("Malformed law alerts response");
    });
});
