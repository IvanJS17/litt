import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A firm route whose database read fails answers the generic internal error;
// the written report keeps the original error, its cause included.
const mocks = vi.hoisted(() => ({
    reportError: vi.fn(),
    usage: vi.fn(),
}));
vi.mock("../../../lib/observability/report", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/observability/report")>()),
    reportError: mocks.reportError,
}));
vi.mock("../../../lib/storageQuota", () => ({ storageSpaceUsage: mocks.usage }));
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => {
        let table = "";
        const builder: Record<string, unknown> = {
            select: () => builder,
            is: () => builder,
            eq: () => builder,
            maybeSingle: async () => ({
                data: table === "org_members" ? { role: "owner" } : { kind: "team" },
                error: null,
            }),
        };
        return { from: (name: string) => ((table = name), builder) };
    },
}));
vi.mock("../../../middleware/auth", () => ({
    requireAuth: (_req: unknown, res: { locals: Record<string, unknown> }, next: () => void) => {
        res.locals.userId = "authenticated-actor";
        next();
    },
    requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
import { orgsRouter } from "../orgs.routes";

const app = express();
app.use("/orgs", orgsRouter);

describe("a failed storage usage read", () => {
    beforeEach(() => {
        mocks.reportError.mockClear();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("answers the generic error and reports the original error with its cause", async () => {
        const databaseError = { code: "57P01", message: "terminating connection due to administrator command" };
        const failure = new Error("usage read failed", { cause: databaseError });
        mocks.usage.mockRejectedValueOnce(failure);

        const response = await request(app).get("/orgs/org-1/storage");

        expect(response.status).toBe(500);
        expect(response.body).toMatchObject({ code: "internal_error" });
        expect(JSON.stringify(response.body)).not.toContain("usage read failed");
        expect(JSON.stringify(response.body)).not.toContain("57P01");
        expect(mocks.reportError).toHaveBeenCalledTimes(1);
        const [reported] = mocks.reportError.mock.calls[0] as [Error];
        expect(reported).toBe(failure);
        expect(reported.cause).toBe(databaseError);
    });
});
