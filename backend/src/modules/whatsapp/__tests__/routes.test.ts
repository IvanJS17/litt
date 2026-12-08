import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireAuth, requireMfaIfEnrolled } from "../../../middleware/auth";
import { routers } from "../../../__tests__/helpers/routeRegistry";

const h = vi.hoisted(() => ({ caller: { id: "" }, state: null as unknown }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => (h.state as { db: unknown }).db) }));
vi.mock("../../../middleware/auth", async () => {
  const { authMock } = await import("../../../__tests__/helpers/authMock.js");
  const mock = authMock();
  return {
    ...mock,
    requireAuth: (req: unknown, res: { locals: Record<string, unknown> }, next: () => void) =>
      mock.requireAuth(req, res, () => {
        res.locals.userId = h.caller.id;
        res.locals.userEmail = `${h.caller.id}@test.local`;
        next();
      }),
  };
});
vi.mock("../../../lib/audit", () => ({ recordAudit: vi.fn(async () => undefined), insertAuditEvent: vi.fn() }));
import { whatsappRouter } from "../whatsapp.routes";
import { seal } from "../whatsapp.secrets";
import { LAWYER, ORG, OWNER, PROJECT, PUPIL, id, seedProjects, world } from "./world";

const app = express().use(express.json()).use("/orgs/:orgId/whatsapp", whatsappRouter);
const as = (user: string) => void (h.caller.id = user);
const base = `/orgs/${ORG}/whatsapp`;
const GROUP = id(500);
let P: Awaited<ReturnType<typeof seedProjects>>["P"];
const tables = () => (h.state as ReturnType<typeof world>).tables;

beforeEach(async () => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-whatsapp-suite";
  process.env.WHATSAPP_ENABLED = "true";
  h.state = world({
    whatsapp_sessions: [],
    whatsapp_groups: [{ id: GROUP, org_id: ORG, group_jid: "1@g.us", subject: "Acme", participant_count: 3, project_id: null }],
  });
  ({ P } = await seedProjects(h.state as ReturnType<typeof world>));
});

describe("the routes of the WhatsApp link", () => {
  it("every route authenticates first, and every write asks for the second factor", async () => {
    const [found] = await routers(["whatsapp/whatsapp.routes.ts"]);
    const routes = found!.stack.flatMap((layer) => (layer.route ? [layer.route] : []));
    const written = routes.flatMap((route) => Object.keys(route.methods).map((method) => `${method} ${route.path}`)).sort();
    expect(written).toEqual(["delete /groups/:groupId/matter", "delete /link", "get /", "get /qr", "post /groups/refresh", "post /link", "put /groups/:groupId/matter"]);
    for (const route of routes) {
      const handlers = route.stack.map((entry) => entry.handle);
      const methods = Object.keys(route.methods);
      expect(handlers[0], `${methods} ${route.path} authenticates first`).toBe(requireAuth);
      // Asking for the list again changes nothing a firm's matters receive, so it never asks for the second factor (the page uses it on opening).
      if (methods.some((method) => method !== "get") && route.path !== "/groups/refresh")
        expect(handlers.indexOf(requireMfaIfEnrolled), `${methods} ${route.path} asks for the second factor`).toBeGreaterThan(0);
    }
  });

  it("asking for the groups again is for owners and admins only, and answers whether the worker was told", async () => {
    tables().whatsapp_sessions!.push({ org_id: ORG, status: "connected", wanted: true, linked_by: OWNER });
    as(PUPIL);
    expect((await request(app).post(`${base}/groups/refresh`)).status).toBe(403);
    as(OWNER);
    const answer = await request(app).post(`${base}/groups/refresh`);
    expect(answer.status).toBe(202);
    expect(answer.body).toEqual({ requested: true });
    expect(typeof tables().whatsapp_sessions![0]!.groups_requested_at).toBe("string");
  });

  it("the code is limited per person and cached by nobody", async () => {
    const [found] = await routers(["whatsapp/whatsapp.routes.ts"]);
    const qr = found!.stack.flatMap((layer) => (layer.route ? [layer.route] : [])).find((route) => route.path === "/qr")!;
    // requireAuth, the limiter, the handler.
    expect(qr.stack).toHaveLength(3);
    as(OWNER);
    const sealed = seal("2@code")!;
    tables().whatsapp_sessions!.push({ org_id: ORG, status: "waiting_qr", wanted: true, linked_by: OWNER, qr_encrypted: sealed.encrypted, qr_iv: sealed.iv, qr_tag: sealed.tag, qr_expires_at: new Date(Date.now() + 30_000).toISOString() });
    const answer = await request(app).get(`${base}/qr`);
    expect(answer.status).toBe(200);
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(answer.body.qr_svg).toContain("<svg");
    expect(answer.text).not.toContain("2@code");
    expect(answer.headers["ratelimit-limit"]).toBe("40");
    // Polled too often by one person: refused with its own code, and another person is not affected.
    let last = answer;
    for (let call = 0; call < 40; call++) last = await request(app).get(`${base}/qr`);
    expect(last.status).toBe(429);
    expect(last.body.code).toBe("whatsapp_qr_rate_limit");
    as("00000000-0000-4000-8000-000000000002");
    expect((await request(app).get(`${base}/qr`)).status).toBe(200);
  });

  it("refuses a pupil and a lawyer on every route with 403 and changes nothing", async () => {
    for (const member of [PUPIL, LAWYER]) {
      as(member);
      const answers = await Promise.all([
        request(app).get(base),
        request(app).get(`${base}/qr`),
        request(app).post(`${base}/link`),
        request(app).delete(`${base}/link`),
        request(app).put(`${base}/groups/${GROUP}/matter`).send({ project_id: PROJECT }),
        request(app).delete(`${base}/groups/${GROUP}/matter`),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual(Array(6).fill(403));
    }
    expect(tables().whatsapp_sessions).toEqual([]);
    expect(tables().whatsapp_groups![0]!.project_id ?? null).toBeNull();
  });

  it("an owner links, sees the status, assigns a group and unlinks", async () => {
    as(OWNER);
    expect((await request(app).post(`${base}/link`)).status).toBe(202);
    tables().whatsapp_sessions![0]!.status = "connected";
    const status = await request(app).get(base);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ available: true, session: { status: "connected" }, groups: [{ id: GROUP, subject: "Acme", project_id: null }] });
    expect(status.text).not.toContain("1@g.us");
    expect((await request(app).put(`${base}/groups/${GROUP}/matter`).send({ project_id: P.ownerOpen })).status).toBe(200);
    expect(tables().whatsapp_groups![0]!.project_id).toBe(P.ownerOpen);
    // A project of another firm is refused with its code.
    const refused = await request(app).put(`${base}/groups/${GROUP}/matter`).send({ project_id: P.otherFirm });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "whatsapp_matter_not_eligible" });
    expect((await request(app).delete(`${base}/groups/${GROUP}/matter`)).status).toBe(200);
    expect((await request(app).delete(`${base}/link`)).status).toBe(200);
  });

  it("with the flag off it says the server does not offer it, and linking answers 503 with its code", async () => {
    delete process.env.WHATSAPP_ENABLED;
    as(OWNER);
    expect((await request(app).get(base)).body).toEqual({ available: false, session: null, groups: [], projects: [] });
    const refused = await request(app).post(`${base}/link`);
    expect(refused.status).toBe(503);
    expect(refused.body.code).toBe("whatsapp_unavailable");
  });
});
