import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

// With a real organization, a member or archive id in the path that is not a
// uuid answers as one that is not there does, and never as a server failure.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORG = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
vi.mock("../../../lib/supabase", () => ({
    createServerSupabase: () => {
        let table = "";
        const values: unknown[] = [];
        const result = () => {
            if (values.some((value) => typeof value === "string" && !UUID.test(value)))
                return { data: null, error: { code: "22P02", message: "invalid input syntax for type uuid" } };
            if (table === "org_members") return { data: { role: "owner" }, error: null };
            if (table === "organizations") return { data: { kind: "team" }, error: null };
            return { data: null, error: null };
        };
        const builder: Record<string, unknown> = {
            select: () => builder,
            is: () => builder,
            eq: (_column: string, value: unknown) => (values.push(value), builder),
            in: (_column: string, list: unknown[]) => (values.push(...list), builder),
            maybeSingle: async () => result(),
            then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
                Promise.resolve(result()).then(resolve, reject),
        };
        return { from: (name: string) => ((table = name), builder) };
    },
}));
vi.mock("../../../middleware/auth", () => ({
    requireAuth: (_req: unknown, res: { locals: Record<string, unknown> }, next: () => void) => {
        res.locals.userId = ACTOR;
        next();
    },
    requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
import { orgsRouter } from "../orgs.routes";

const app = express();
app.use(express.json());
app.use("/orgs", orgsRouter);

describe("a malformed id inside a real organization's path", () => {
    it.each([
        ["patch", `/orgs/${ORG}/members/not-a-uuid`],
        ["delete", `/orgs/${ORG}/members/not-a-uuid`],
        ["get", `/orgs/${ORG}/members/not-a-uuid/handover`],
        ["post", `/orgs/${ORG}/archives/not-a-uuid/recover`],
        ["delete", `/orgs/${ORG}/archives/not-a-uuid`],
        ["delete", `/orgs/${ORG}/invitations/not-a-uuid`],
        ["post", `/orgs/${ORG}/invitations/not-a-uuid/resend`],
    ] as const)("%s %s answers 404", async (method, path) => {
        const response = await request(app)[method](path).send({ role: "member", assign_to: ACTOR });
        expect(response.status).toBe(404);
    });
});
