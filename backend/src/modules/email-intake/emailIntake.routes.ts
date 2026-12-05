// HTTP layer of the email-intake module (docs/email-intake.md).
//
//   /orgs/:orgId/email-intake   (emailIntakeRouter): owner or admin of the firm
//     GET    /                       the mailbox (never its password), the routing rules
//     GET    /matters                the matters the reader may send email to (private retainers they write in)
//     POST   /mailbox/test           try a connection to the inbox, saving nothing
//     PUT    /mailbox                connect or replace the mailbox (tried first)
//     DELETE /mailbox                disconnect: the credential is deleted
//     POST   /rules                  { kind: sender|domain, pattern, project_id, matter_id }
//     DELETE /rules/:ruleId
//     GET    /messages               the «Por revisar» inbox (sender, subject, date, attachment names)
//     POST   /messages/:messageId/assign    accept into { project_id, matter_id }
//     POST   /messages/:messageId/discard   deletes the waiting message
//
// Thin handlers: parse, call the facade, map the ServiceResult.

import { Router, type Request, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import {
  addRule,
  assignMessage,
  connectMailbox,
  deleteRule,
  disconnectMailbox,
  discardMessage,
  getEmailIntakeSettings,
  listInbox,
  listIntakeMatters,
  TEST_TOO_SOON_CODE,
  testMailbox,
} from "./emailIntake.service";

function send<T>(res: Response, result: ServiceResult<T>, status = 200) {
  if (!result.ok && result.kind === "conflict" && result.code === TEST_TOO_SOON_CODE)
    return void res.status(429).json({ code: result.code, detail: result.detail });
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(status).json(result.data);
}

const actor = (req: Request, res: Response) => ({
  userId: res.locals.userId as string,
  userEmail: (res.locals.userEmail as string | undefined) ?? null,
  orgId: req.params.orgId as unknown,
});

export const emailIntakeRouter = Router({ mergeParams: true });

emailIntakeRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
  send(res, await getEmailIntakeSettings(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.get("/matters", requireAuth, asyncRoute(async (req, res) => {
  send(res, await listIntakeMatters(createServerSupabase(), actor(req, res)));
}));

// Connecting a mailbox decides what the firm receives and where it goes: it asks for the second factor when the account has one.
emailIntakeRouter.post("/mailbox/test", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await testMailbox(createServerSupabase(), { ...actor(req, res), body: req.body }));
}));

emailIntakeRouter.put("/mailbox", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await connectMailbox(createServerSupabase(), { ...actor(req, res), body: req.body }));
}));

emailIntakeRouter.delete("/mailbox", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await disconnectMailbox(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.post("/rules", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await addRule(createServerSupabase(), { ...actor(req, res), body: req.body }), 201);
}));

emailIntakeRouter.delete("/rules/:ruleId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await deleteRule(createServerSupabase(), { ...actor(req, res), ruleId: req.params.ruleId }));
}));

emailIntakeRouter.get("/messages", requireAuth, asyncRoute(async (req, res) => {
  send(res, await listInbox(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.post("/messages/:messageId/assign", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await assignMessage(createServerSupabase(), { ...actor(req, res), messageId: req.params.messageId, body: req.body }), 202);
}));

emailIntakeRouter.post("/messages/:messageId/discard", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await discardMessage(createServerSupabase(), { ...actor(req, res), messageId: req.params.messageId }));
}));

emailIntakeRouter.use(routerErrorHandler("[email-intake]"));
