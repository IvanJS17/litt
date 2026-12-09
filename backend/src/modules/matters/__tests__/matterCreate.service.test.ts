import { describe, expect, it, vi } from "vitest";

const { checkProjectAccess, resolveTrainingStage, authorizeMatterMember, refuseTrainee } = vi.hoisted(() => ({
  checkProjectAccess: vi.fn(),
  resolveTrainingStage: vi.fn(),
  authorizeMatterMember: vi.fn(),
  refuseTrainee: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../../lib/access", () => ({ checkProjectAccess }));
vi.mock("../../../lib/training", () => ({ resolveTrainingStage }));
vi.mock("../matters.access", () => ({ authorizeMatterMember, refuseTrainee, RETAINER_TRAINEE_CODE: "retainer_trainee" }));
vi.mock("../../../lib/orgs", () => ({ listMembers: vi.fn() }));

import type { Db } from "../../../lib/supabase";
import { createRetainerMatter, setMatterTeam } from "../matters.create";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PROJECT = "44444444-4444-4444-8444-444444444444";
const MATTER = "33333333-3333-4333-8333-333333333333";
const ORG = "55555555-5555-4555-8555-555555555555";

function dbWith(rpcResult: { data?: unknown; error?: unknown }) {
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null, ...rpcResult });
  return { db: { rpc } as unknown as Db, rpc };
}

const input = { userId: ME, userEmail: "me@example.test", projectId: PROJECT };
const owner = { user_id: ME, role: "matter_owner" };

describe("createRetainerMatter", () => {
  it("rejects a team that is not a list of firm people with known roles, before asking the database", async () => {
    const { db, rpc } = dbWith({});
    for (const team of [undefined, [], "x", [{ user_id: "nope", role: "editor" }], [{ user_id: OTHER, role: "boss" }], [{ user_id: OTHER, role: "technical_operator" }]]) {
      const result = await createRetainerMatter(db, { ...input, team });
      expect(result, JSON.stringify(team)).toMatchObject({ ok: false, kind: "validation", code: "matter_team_invalid" });
    }
    expect(await createRetainerMatter(db, { ...input, team: [{ user_id: ME, role: "editor" }] })).toMatchObject({
      ok: false,
      code: "matter_team_owner_missing",
    });
    expect(await createRetainerMatter(db, { ...input, team: [owner, { user_id: ME.toUpperCase(), role: "editor" }] })).toMatchObject({
      ok: false,
      code: "matter_team_invalid",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not reveal an asunto the person cannot open", async () => {
    checkProjectAccess.mockResolvedValue({ ok: false });
    const { db, rpc } = dbWith({});
    expect(await createRetainerMatter(db, { ...input, team: [owner] })).toMatchObject({ ok: false, kind: "not_found" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends the actor, the project and the lower-cased team to the one database call", async () => {
    checkProjectAccess.mockResolvedValue({ ok: true, project: { org_id: ORG } });
    const { db, rpc } = dbWith({ data: { matter_id: MATTER } });
    const result = await createRetainerMatter(db, { ...input, team: [{ user_id: ME.toUpperCase(), role: "matter_owner" }, { user_id: OTHER, role: "viewer" }] });
    expect(result).toEqual({ ok: true, data: { matter_id: MATTER, project_id: PROJECT, is_retainer: true } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("create_retainer_matter", {
      p_actor_id: ME,
      p_project_id: PROJECT,
      p_team: [owner, { user_id: OTHER, role: "viewer" }],
    });
  });

  it.each([
    [{ code: "P0002" }, "not_found", "not_found"],
    [{ code: "42501", hint: "retainer_trainee" }, "forbidden", "retainer_trainee"],
    [{ code: "42501", hint: "retainer_forbidden" }, "forbidden", "retainer_forbidden"],
    [{ code: "55000", hint: "matter_exists" }, "conflict", "matter_exists"],
    [{ code: "22023", hint: "matter_team_project_owner_missing" }, "validation", "matter_team_project_owner_missing"],
    [{ code: "22023", hint: "something else" }, "validation", "matter_team_invalid"],
  ])("maps the database refusal %j without its words", async (error, kind, code) => {
    checkProjectAccess.mockResolvedValue({ ok: true, project: { org_id: ORG } });
    const { db } = dbWith({ error: { ...error, message: "raw sql text" } });
    const result = await createRetainerMatter(db, { ...input, team: [owner] });
    expect(result).toMatchObject({ ok: false, kind, code });
    expect(JSON.stringify(result)).not.toContain("raw sql");
  });

  it("treats any other database failure as an internal one", async () => {
    checkProjectAccess.mockResolvedValue({ ok: true, project: { org_id: ORG } });
    const { db } = dbWith({ error: { code: "XX000", message: "boom" } });
    expect(await createRetainerMatter(db, { ...input, team: [owner] })).toMatchObject({ ok: false, kind: "error" });
  });
});

describe("setMatterTeam", () => {
  it("is for the matter's owner: an editor is told so and nothing is written", async () => {
    authorizeMatterMember.mockResolvedValue({ ok: true, data: { matterId: MATTER, role: "editor" } });
    const { db, rpc } = dbWith({});
    expect(await setMatterTeam(db, { ...input, matterId: MATTER, team: [owner] })).toMatchObject({
      ok: false,
      kind: "forbidden",
      code: "matter_owner_required",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a person in training who holds an owner seat, before the database", async () => {
    authorizeMatterMember.mockResolvedValue({ ok: true, data: { matterId: MATTER, role: "matter_owner" } });
    refuseTrainee.mockResolvedValueOnce({ ok: false, kind: "forbidden", detail: "no", code: "retainer_trainee" });
    const { db, rpc } = dbWith({});
    expect(await setMatterTeam(db, { ...input, matterId: MATTER, team: [owner] })).toMatchObject({ ok: false, kind: "forbidden", code: "retainer_trainee" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps the database refusal of a trainee Responsable", async () => {
    checkProjectAccess.mockResolvedValue({ ok: true, project: { org_id: ORG } });
    const { db } = dbWith({ error: { code: "22023", hint: "matter_team_trainee_owner", message: "raw" } });
    expect(await createRetainerMatter(db, { ...input, team: [owner] })).toMatchObject({ ok: false, kind: "validation", code: "matter_team_trainee_owner" });
  });

  it("answers a stranger as if the matter did not exist", async () => {
    authorizeMatterMember.mockResolvedValue({ ok: false, kind: "not_found", detail: "Not found" });
    const { db, rpc } = dbWith({});
    expect(await setMatterTeam(db, { ...input, matterId: MATTER, team: [owner] })).toMatchObject({ ok: false, kind: "not_found" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("replaces the team through the one database call", async () => {
    authorizeMatterMember.mockResolvedValue({ ok: true, data: { matterId: MATTER, role: "matter_owner" } });
    const { db, rpc } = dbWith({ data: { matter_id: MATTER } });
    const result = await setMatterTeam(db, { ...input, matterId: MATTER, team: [owner] });
    expect(result).toEqual({ ok: true, data: { matter_id: MATTER, team: [owner] } });
    expect(rpc).toHaveBeenCalledWith("set_matter_team", { p_actor_id: ME, p_matter_id: MATTER, p_team: [owner] });
  });
});
