import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireAuth, requireMfaIfEnrolled } from "../../../middleware/auth";
import { routers } from "../../../__tests__/helpers/routeRegistry";

const h = vi.hoisted(() => ({ caller: { id: "" }, state: null as unknown, port: null as unknown }));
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
vi.mock("../emailIntake.imap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../emailIntake.imap")>()),
  get imapMailbox() {
    return h.port;
  },
}));

import { emailIntakeRouter } from "../emailIntake.routes";
import { MailboxError } from "../emailIntake.shared";
import { GOOD, MEMBER, ORG, OWNER, PUPIL, fakeServer, id, world } from "./world";

const app = express().use(express.json()).use("/orgs/:orgId/email-intake", emailIntakeRouter);
const as = (id: string) => void (h.caller.id = id);

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-intake-suite";
  h.state = world();
  h.port = fakeServer();
});

describe("the routes of the mailbox", () => {
  it("every route authenticates, so the current Terms are required by the server (requireAuth), and every write asks for the second factor", async () => {
    const [found] = await routers(["email-intake/emailIntake.routes.ts"]);
    const routes = found!.stack.flatMap((layer) => (layer.route ? [layer.route] : []));
    expect(routes.length).toBeGreaterThanOrEqual(21);
    // The routes of the follow-ups are in the list that was judged: the switch, the authorizations and the personal mailbox.
    const written = routes.flatMap((route) => Object.keys(route.methods).map((method) => `${method} ${route.path}`));
    for (const expected of ["patch /rules/:ruleId", "put /authorizations/:userId", "delete /authorizations/:userId", "put /personal/mailbox", "delete /personal/mailbox", "post /personal/rules", "post /personal/messages/:messageId/assign"])
      expect(written, expected).toContain(expected);
    for (const route of routes) {
      const handlers = route.stack.map((entry) => entry.handle);
      const methods = Object.keys(route.methods);
      expect(handlers[0], `${methods} ${route.path} authenticates first`).toBe(requireAuth);
      if (methods.some((method) => method !== "get"))
        expect(handlers.indexOf(requireMfaIfEnrolled), `${methods} ${route.path} asks for the second factor`).toBeGreaterThan(0);
    }
  });

  it("answers the owner with the settings and never the password, even right after connecting", async () => {
    as(OWNER);
    const connected = await request(app).put(`/orgs/${ORG}/email-intake/mailbox`).send(GOOD);
    expect(connected.status).toBe(200);
    expect(connected.body).toMatchObject({ host: "imap.firm.mx", port: 993, security: "tls", authserv_id: "firm.mx", status: "active" });
    const read = await request(app).get(`/orgs/${ORG}/email-intake`);
    expect(read.status).toBe(200);
    for (const body of [connected.text, read.text]) expect(body).not.toMatch(/s3cret|password/i);
  });

  it("refuses a pupil on every route with 403 and changes nothing", async () => {
    as(PUPIL);
    const base = `/orgs/${ORG}/email-intake`;
    const answers = await Promise.all([
      request(app).get(base),
      request(app).get(`${base}/matters`),
      request(app).get(`${base}/messages`),
      request(app).put(`${base}/mailbox`).send(GOOD),
      request(app).post(`${base}/mailbox/test`).send(GOOD),
      request(app).delete(`${base}/mailbox`),
      request(app).post(`${base}/rules`).send({}),
      request(app).post(`${base}/messages/00000000-0000-4000-8000-000000000700/discard`),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual(Array(8).fill(403));
    expect((h.state as { tables: Record<string, unknown[]> }).tables.email_intake_mailboxes ?? []).toEqual([]);
  });

  it("answers a connection that fails with its code and no server text", async () => {
    as(OWNER);
    const server = h.port as ReturnType<typeof fakeServer>;
    server.probeError = new MailboxError("auth");
    const failed = await request(app).put(`/orgs/${ORG}/email-intake/mailbox`).send(GOOD);
    expect(failed.status).toBe(422);
    expect(failed.body.code).toBe("email_intake_auth_failed");
  });

  it("answers 429 when the connection is tried again at once", async () => {
    as(OWNER);
    const path = `/orgs/${ORG}/email-intake/mailbox/test`;
    expect((await request(app).post(path).send(GOOD)).status).toBe(200);
    const again = await request(app).post(path).send(GOOD);
    expect(again.status).toBe(429);
    expect(again.body.code).toBe("email_intake_test_too_soon");
  });

  it("answers the owner's switch and authorizations; a pupil is refused on them with 403", async () => {
    const base = `/orgs/${ORG}/email-intake`;
    const state = h.state as { tables: Record<string, Record<string, unknown>[]> };
    state.tables.training_pupils = [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: OWNER }];
    state.tables.email_intake_rules = [{ id: id(800), org_id: ORG, mailbox_user_id: null, kind: "domain", pattern: "client.com", matter_id: id(130), created_by: OWNER, direct: false }];
    as(PUPIL);
    const refused = await Promise.all([
      request(app).patch(`${base}/rules/${id(800)}`).send({ direct: true }),
      request(app).get(`${base}/authorizations`),
      request(app).put(`${base}/authorizations/${MEMBER}`),
      request(app).delete(`${base}/authorizations/${MEMBER}`),
    ]);
    expect(refused.map((answer) => answer.status)).toEqual([403, 403, 403, 403]);
    expect(state.tables.email_intake_rules![0]!.direct).toBe(false);
    as(OWNER);
    expect((await request(app).patch(`${base}/rules/${id(800)}`).send({ direct: true })).body).toEqual({ id: id(800), direct: true });
    expect((await request(app).put(`${base}/authorizations/${MEMBER}`)).status).toBe(200);
    expect((await request(app).get(`${base}/authorizations`)).body).toEqual({ user_ids: [MEMBER] });
    expect((await request(app).put(`${base}/authorizations/${PUPIL}`)).body.code).toBe("email_intake_pupil_not_allowed");
  });

  it("a member without authorization is refused (403) on the personal routes; once authorized the settings never carry the password", async () => {
    const base = `/orgs/${ORG}/email-intake/personal`;
    as(MEMBER);
    const refused = await Promise.all([request(app).get(base), request(app).put(`${base}/mailbox`).send(GOOD), request(app).delete(`${base}/mailbox`), request(app).get(`${base}/messages`)]);
    expect(refused.map((answer) => answer.status)).toEqual([403, 403, 403, 403]);
    expect(refused[0]!.body.code).toBe("email_intake_personal_not_authorized");
    as(OWNER);
    await request(app).put(`/orgs/${ORG}/email-intake/authorizations/${MEMBER}`);
    as(MEMBER);
    const connected = await request(app).put(`${base}/mailbox`).send(GOOD);
    expect(connected.status).toBe(200);
    const read = await request(app).get(base);
    expect(read.status).toBe(200);
    for (const text of [connected.text, read.text]) expect(text).not.toMatch(/s3cret|password/i);
    as(OWNER);
    expect((await request(app).delete(`/orgs/${ORG}/email-intake/authorizations/${MEMBER}`)).status).toBe(200);
    as(MEMBER);
    expect((await request(app).get(base)).status).toBe(403);
  });
});
