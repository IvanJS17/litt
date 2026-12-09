import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createRetainerMatter, readRetainerTeamSetup, setMatterTeam } = vi.hoisted(() => ({
  createRetainerMatter: vi.fn(),
  readRetainerTeamSetup: vi.fn(),
  setMatterTeam: vi.fn(),
}));

const ACTOR = "11111111-1111-4111-8111-111111111111";
const PROJECT = "44444444-4444-4444-8444-444444444444";
const MATTER = "33333333-3333-4333-8333-333333333333";

vi.mock("../../../middleware/auth", () => ({
  requireAuth: (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.locals.userId = ACTOR;
    res.locals.userEmail = "owner@example.test";
    next();
  },
  // An enrolled account must send the second factor: without it nothing runs.
  requireMfaIfEnrolled: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header("x-mfa") !== "ok") {
      res.status(403).json({ code: "mfa_verification_required" });
      return;
    }
    next();
  },
}));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({})) }));
vi.mock("../matters.create", () => ({ createRetainerMatter, readRetainerTeamSetup, setMatterTeam }));

import { failure, ok } from "../../../lib/serviceResult";
import { matterSettingsRouter } from "../matters.routes";

const TEAM = [{ user_id: ACTOR, role: "matter_owner" }];

function app() {
  const server = express();
  server.use(express.json());
  server.use("/projects/:projectId/matters", matterSettingsRouter);
  return server;
}

beforeEach(() => {
  createRetainerMatter.mockReset();
  readRetainerTeamSetup.mockReset();
  setMatterTeam.mockReset();
});

describe("POST /projects/:projectId/matters/retainer", () => {
  it("makes the iguala from the team in the body, as the signed-in person", async () => {
    createRetainerMatter.mockResolvedValue(ok({ matter_id: MATTER, project_id: PROJECT, is_retainer: true }));
    const res = await request(app()).post(`/projects/${PROJECT}/matters/retainer`).set("x-mfa", "ok").send({ team: TEAM });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ matter_id: MATTER, project_id: PROJECT, is_retainer: true });
    expect(createRetainerMatter).toHaveBeenCalledWith(expect.anything(), {
      userId: ACTOR,
      userEmail: "owner@example.test",
      projectId: PROJECT,
      team: TEAM,
    });
  });

  it("asks for the second factor first: an enrolled account without it creates nothing", async () => {
    const res = await request(app()).post(`/projects/${PROJECT}/matters/retainer`).send({ team: TEAM });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("mfa_verification_required");
    expect(createRetainerMatter).not.toHaveBeenCalled();
  });

  it("passes a missing team on as missing, never inventing one", async () => {
    createRetainerMatter.mockResolvedValue(failure("validation", "The team is not valid.", "matter_team_invalid"));
    const res = await request(app()).post(`/projects/${PROJECT}/matters/retainer`).set("x-mfa", "ok").send([]);
    expect(createRetainerMatter.mock.calls[0][1].team).toBeUndefined();
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("matter_team_invalid");
  });

  it.each([
    ["forbidden", "retainer_forbidden", 403],
    ["forbidden", "retainer_trainee", 403],
    ["conflict", "matter_exists", 409],
    ["not_found", "not_found", 404],
  ] as const)("answers %s %s as %i", async (kind, code, status) => {
    createRetainerMatter.mockResolvedValue(failure(kind, "refused", code));
    const res = await request(app()).post(`/projects/${PROJECT}/matters/retainer`).set("x-mfa", "ok").send({ team: TEAM });
    expect(res.status).toBe(status);
    expect(res.body.code).toBe(code);
  });
});

describe("PUT /projects/:projectId/matters/:matterId/team", () => {
  it("replaces the team of the matter", async () => {
    setMatterTeam.mockResolvedValue(ok({ matter_id: MATTER, team: TEAM }));
    const res = await request(app()).put(`/projects/${PROJECT}/matters/${MATTER}/team`).set("x-mfa", "ok").send({ team: TEAM });
    expect(res.status).toBe(200);
    expect(setMatterTeam).toHaveBeenCalledWith(expect.anything(), {
      userId: ACTOR,
      userEmail: "owner@example.test",
      projectId: PROJECT,
      matterId: MATTER,
      team: TEAM,
    });
  });

  it("asks for the second factor first", async () => {
    const res = await request(app()).put(`/projects/${PROJECT}/matters/${MATTER}/team`).send({ team: TEAM });
    expect(res.status).toBe(403);
    expect(setMatterTeam).not.toHaveBeenCalled();
  });

  it("tells a member who is not the owner that only the owner changes the team", async () => {
    setMatterTeam.mockResolvedValue(failure("forbidden", "Only the matter owner can change the team.", "matter_owner_required"));
    const res = await request(app()).put(`/projects/${PROJECT}/matters/${MATTER}/team`).set("x-mfa", "ok").send({ team: TEAM });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("matter_owner_required");
  });
});

describe("GET /projects/:projectId/matters/team-setup", () => {
  it("reads without the second factor (it changes nothing)", async () => {
    readRetainerTeamSetup.mockResolvedValue(ok({ mode: "create", team: [], members: [] }));
    const res = await request(app()).get(`/projects/${PROJECT}/matters/team-setup`);
    expect(res.status).toBe(200);
    expect(readRetainerTeamSetup).toHaveBeenCalledWith(expect.anything(), {
      userId: ACTOR,
      userEmail: "owner@example.test",
      projectId: PROJECT,
    });
  });
});
