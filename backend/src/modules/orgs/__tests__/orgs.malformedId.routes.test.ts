import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

// A path that names an organization with something that is not an id answers
// as an organization that is not there does, and never as a server failure.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => {
        let id = "";
        const builder = {
            select: () => builder,
            eq: (_column: string, value: string) => {
                id = value;
                return builder;
            },
            // What Postgres says to `uuid = 'text that is not a uuid'`.
            maybeSingle: async () =>
                UUID.test(id)
                    ? { data: { kind: "team" }, error: null }
                    : { data: null, error: { code: "22P02", message: "invalid input syntax for type uuid" } },
        };
        return { from: () => builder };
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
app.use(express.json());
app.use("/orgs", orgsRouter);

describe("a malformed organization id", () => {
    it.each([
        ["get", "/orgs/not-a-uuid"],
        ["get", "/orgs/not-a-uuid/archives"],
        ["patch", "/orgs/not-a-uuid"],
        ["post", "/orgs/not-a-uuid/archives/recover"],
    ] as const)("%s %s answers 404, as an unknown organization does", async (method, path) => {
        const response = await request(app)[method](path).send({ name: "x" });
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ detail: "Organization not found" });
    });
});
