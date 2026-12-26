import { expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";

const mocks = vi.hoisted(() => ({
    role: "member",
    recordAudit: vi.fn(async () => undefined),
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/access")>()),
    getOrgRole: vi.fn(async () => mocks.role),
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: mocks.recordAudit }));

import { saveOrgDownloadNamingConvention } from "../orgs.downloadNaming";

const naming = { elements: ["document", "version", "date"], separator: "_", date: "DDMMYYYY" };

it("keeps a member from saving and records what an admin saves", async () => {
    const tables = { organizations: [{ id: "o", download_naming: null }] };
    const { db } = tableDb(tables);
    const params = { actorId: "u", actorEmail: "ana@firm.test", orgId: "o", body: { naming } };

    expect(await saveOrgDownloadNamingConvention(db, params)).toEqual({ ok: false, kind: "forbidden" });
    expect(tables.organizations[0]!.download_naming).toBeNull();
    expect(mocks.recordAudit).not.toHaveBeenCalled();

    mocks.role = "admin";
    expect(await saveOrgDownloadNamingConvention(db, params)).toMatchObject({ ok: true, settings: { custom: true, naming } });
    expect(tables.organizations[0]!.download_naming).toEqual(naming);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
        db,
        expect.objectContaining({ action: "org.download_naming.updated", detail: { org_id: "o", naming } }),
    );
});
