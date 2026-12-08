import { beforeEach, describe, expect, it, vi } from "vitest";
import { assignWhatsappGroup, getWhatsappQr, getWhatsappStatus, refreshWhatsappGroups, startWhatsappLink, unassignWhatsappGroup, unlinkWhatsapp } from "./mikeApi";

// The WhatsApp link client calls: route, method and body, identifiers encoded; a malformed answer is a failed load.

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const reply = (body: unknown, status = 200) => {
    fetchMock.mockImplementation(async () => new Response(status === 204 ? null : JSON.stringify(body), { status }));
};
beforeEach(() => {
    fetchMock.mockReset();
    reply({});
});

const W = "/api/orgs/o%201/whatsapp";
const last = () => {
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    return { url: String(url), method: (init as RequestInit | undefined)?.method ?? "GET", body: (init as RequestInit | undefined)?.body };
};

describe("WhatsApp link calls", () => {
    it("reads the status", async () => {
        reply({ available: true, session: null, groups: [], matters: [] });
        expect(await getWhatsappStatus("o 1")).toEqual({ available: true, session: null, groups: [], matters: [] });
        expect(last()).toMatchObject({ url: W, method: "GET" });
    });

    it("a status that is not the contract is a failed load", async () => {
        for (const body of [{}, { available: true, groups: {}, matters: [] }, { available: "yes", groups: [], matters: [] }]) {
            reply(body);
            await expect(getWhatsappStatus("o 1")).rejects.toThrow(/Malformed/);
        }
    });

    it("asks to link, reads the code and unlinks", async () => {
        await startWhatsappLink("o 1");
        expect(last()).toMatchObject({ url: `${W}/link`, method: "POST" });
        reply({ status: "waiting_qr", qr_svg: "<svg/>", expires_at: "2026-12-08T00:00:00Z" });
        expect(await getWhatsappQr("o 1")).toMatchObject({ status: "waiting_qr" });
        expect(last()).toMatchObject({ url: `${W}/qr`, method: "GET" });
        reply({});
        await unlinkWhatsapp("o 1");
        expect(last()).toMatchObject({ url: `${W}/link`, method: "DELETE" });
        reply({ nope: 1 });
        await expect(getWhatsappQr("o 1")).rejects.toThrow(/Malformed/);
    });

    it("assigns a group to a matter and takes it back, with the group id encoded", async () => {
        await assignWhatsappGroup("o 1", "g/1", { project_id: "p", matter_id: "m" });
        expect(last()).toMatchObject({ url: `${W}/groups/g%2F1/matter`, method: "PUT" });
        expect(JSON.parse(String(last().body))).toEqual({ project_id: "p", matter_id: "m" });
        await unassignWhatsappGroup("o 1", "g/1");
        expect(last()).toMatchObject({ url: `${W}/groups/g%2F1/matter`, method: "DELETE" });
    });

    it("asks the worker to read the groups again with a POST and no body", async () => {
        await refreshWhatsappGroups("o 1");
        expect(last()).toMatchObject({ url: `${W}/groups/refresh`, method: "POST" });
    });
});
