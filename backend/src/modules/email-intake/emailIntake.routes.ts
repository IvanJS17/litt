// HTTP layer of the email-intake module (docs/email-intake.md).
//
//   /orgs/:orgId/email-intake   (emailIntakeRouter): owner or admin of the firm
//     GET    /                       the mailbox (never its password), the routing rules
//     GET    /matters                the matters the reader may send email to (private retainers they write in)
//     POST   /mailbox/test           try a connection to the inbox, saving nothing
//     PUT    /mailbox                connect or replace the mailbox (tried first)
//     DELETE /mailbox                disconnect: the credential is deleted
//     POST   /rules                  { kind: sender|domain, pattern, project_id, matter_id }
//     PATCH  /rules/:ruleId          { direct: boolean }: the rule sends verified mail straight to Donna (off by default)
//     DELETE /rules/:ruleId
//     GET    /authorizations         who may connect a personal mailbox
//     PUT    /authorizations/:userId authorize a member (never a pupil)
//     DELETE /authorizations/:userId revoke: the personal mailbox and its credential are deleted
//     GET    /messages               the «Por revisar» inbox (sender, subject, date, attachment names)
//     POST   /messages/:messageId/assign    accept into { project_id, matter_id }
//     POST   /messages/:messageId/discard   deletes the waiting message
//
// /orgs/:orgId/email-intake/personal: a member an owner or admin authorized. Records only mail a
// rule of that person matches (docs/email-intake.md).
//     GET    /personal               the person's mailbox, rules and matters
//     PUT    /personal/mailbox       DELETE /personal/mailbox
//     POST   /personal/rules         DELETE /personal/rules/:ruleId
//     GET    /personal/messages      POST /personal/messages/:messageId/assign|discard
//
// Thin handlers: parse, call the facade, map the ServiceResult.

import { Router, type Request, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import {
  addPersonalRule,
  addRule,
  assignMessage,
  assignPersonalMessage,
  authorizeMember,
  connectPersonalMailbox,
  deletePersonalRule,
  disconnectPersonalMailbox,
  discardPersonalMessage,
  getPersonalSettings,
  listAuthorizations,
  listPersonalInbox,
  revokeMember,
  setRuleDirect,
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

emailIntakeRouter.patch("/rules/:ruleId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await setRuleDirect(createServerSupabase(), { ...actor(req, res), ruleId: req.params.ruleId, body: req.body }));
}));

emailIntakeRouter.get("/authorizations", requireAuth, asyncRoute(async (req, res) => {
  send(res, await listAuthorizations(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.put("/authorizations/:userId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await authorizeMember(createServerSupabase(), { ...actor(req, res), targetUserId: req.params.userId }));
}));

emailIntakeRouter.delete("/authorizations/:userId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await revokeMember(createServerSupabase(), { ...actor(req, res), targetUserId: req.params.userId }));
}));

emailIntakeRouter.get("/personal", requireAuth, asyncRoute(async (req, res) => {
  send(res, await getPersonalSettings(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.put("/personal/mailbox", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await connectPersonalMailbox(createServerSupabase(), { ...actor(req, res), body: req.body }));
}));

emailIntakeRouter.delete("/personal/mailbox", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await disconnectPersonalMailbox(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.post("/personal/rules", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await addPersonalRule(createServerSupabase(), { ...actor(req, res), body: req.body }), 201);
}));

emailIntakeRouter.delete("/personal/rules/:ruleId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await deletePersonalRule(createServerSupabase(), { ...actor(req, res), ruleId: req.params.ruleId }));
}));

emailIntakeRouter.get("/personal/messages", requireAuth, asyncRoute(async (req, res) => {
  send(res, await listPersonalInbox(createServerSupabase(), actor(req, res)));
}));

emailIntakeRouter.post("/personal/messages/:messageId/assign", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await assignPersonalMessage(createServerSupabase(), { ...actor(req, res), messageId: req.params.messageId, body: req.body }), 202);
}));

emailIntakeRouter.post("/personal/messages/:messageId/discard", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await discardPersonalMessage(createServerSupabase(), { ...actor(req, res), messageId: req.params.messageId }));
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
