import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What an answer to a signed-in caller says about caching. The middleware is
// the real one; only the identity lookups are replaced.
const mocks = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("../lib/userLookup", () => ({ syncProfileEmail: async () => null }));
vi.mock("../lib/supabase", () => ({
  createServerSupabase: () => ({
    auth: { getUser: mocks.getUser },
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({
          data: { terms_accepted_version: LEGAL_VERSION },
          error: null,
        }),
      };
      return builder;
    },
  }),
}));
import { requireAuth } from "./auth";
import { LEGAL_VERSION } from "../modules/user/user.service";

function appWith(middleware: typeof requireAuth) {
  const app = express();
  app.get("/projects-like", middleware, (_req, res) => res.json({ ok: true }));
  app.get("/orgs-like", middleware, (_req, res) => res.json({ ok: true }));
  app.get("/user-like", middleware, (_req, res) => res.json({ ok: true }));
  // A route that sends its own, more specific header keeps it.
  app.get("/download-like", middleware, (_req, res) => {
    res.setHeader("Cache-Control", "private, max-age=600");
    res.send("bytes");
  });
  app.get("/public-like", (_req, res) => res.json({ ok: true }));
  return app;
}

describe("Cache-Control on answers to signed-in callers", () => {
  beforeEach(() => {
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: "u1",
          email: "p@example.com",
          email_confirmed_at: "2026-01-01T00:00:00Z",
        },
      },
      error: null,
    });
  });

  it.each(["/projects-like", "/orgs-like", "/user-like"])(
    "%s answers no-store",
    async (path) => {
      const res = await request(appWith(requireAuth))
        .get(path)
        .set("Authorization", "Bearer token");
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
    },
  );

  it("keeps the header a route sets itself", async () => {
    const res = await request(appWith(requireAuth))
      .get("/download-like")
      .set("Authorization", "Bearer token");
    expect(res.headers["cache-control"]).toBe("private, max-age=600");
  });

  it("does not touch a route that needs no sign-in", async () => {
    const res = await request(appWith(requireAuth)).get("/public-like");
    expect(res.headers["cache-control"]).toBeUndefined();
  });
});
