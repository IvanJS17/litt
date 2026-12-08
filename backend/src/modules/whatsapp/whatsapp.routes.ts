// HTTP layer of the whatsapp module (docs/whatsapp.md).
//
//   /orgs/:orgId/whatsapp   (whatsappRouter): owner or admin of the firm, never a pupil
//     GET    /                       status, the groups the number is in, the matters (projects) a group may go to
//     POST   /link                   ask to link a number: a pairing code appears
//     GET    /qr                     the pairing code as an image (rate limited, never cached)
//     DELETE /link                   unlink: the saved session is deleted, the device is logged out
//     POST   /groups/refresh         ask the worker to read the groups again (no second factor: changes nothing a matter receives)
//     PUT    /groups/:groupId/matter { project_id }  assign the group to one matter (a project)
//     DELETE /groups/:groupId/matter the group is ignored again
//
// Linking, unlinking and assigning change what the firm's matters receive, so each write asks for
// the second factor when the account has one. Thin handlers: parse, call the facade, map the result.

import rateLimit from "express-rate-limit";
import { Router, type Request, type Response } from "express";
import { minutes } from "../../lib/limiterWindow";
import { envInt } from "../../lib/runtimeConfig";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import { assignGroup, getQr, getWhatsappStatus, requestGroupRefresh, startLink, unassignGroup, unlink } from "./whatsapp.service";

function send<T>(res: Response, result: ServiceResult<T>, status = 200) {
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(status).json(result.data);
}

const actor = (req: Request, res: Response) => ({
  userId: res.locals.userId as string,
  userEmail: (res.locals.userEmail as string | undefined) ?? null,
  orgId: req.params.orgId as unknown,
});

// The page asks for the code about every three seconds while it is shown. Keyed by person, never by
// anything a caller sets, so random paths cannot make buckets.
const qrLimiter = rateLimit({
  windowMs: minutes(1),
  max: envInt("RATE_LIMIT_WHATSAPP_QR_MAX", 40),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { code: "whatsapp_qr_rate_limit", detail: "The code was asked for too often. Please try again shortly." },
});

export const whatsappRouter = Router({ mergeParams: true });

whatsappRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
  send(res, await getWhatsappStatus(createServerSupabase(), actor(req, res)));
}));

whatsappRouter.post("/link", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await startLink(createServerSupabase(), actor(req, res)), 202);
}));

whatsappRouter.get("/qr", requireAuth, qrLimiter, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getQr(createServerSupabase(), actor(req, res)));
}));

whatsappRouter.delete("/link", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await unlink(createServerSupabase(), actor(req, res)));
}));

whatsappRouter.post("/groups/refresh", requireAuth, asyncRoute(async (req, res) => {
  send(res, await requestGroupRefresh(createServerSupabase(), actor(req, res)), 202);
}));

whatsappRouter.put("/groups/:groupId/matter", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await assignGroup(createServerSupabase(), { ...actor(req, res), groupId: req.params.groupId, body: req.body }));
}));

whatsappRouter.delete("/groups/:groupId/matter", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await unassignGroup(createServerSupabase(), { ...actor(req, res), groupId: req.params.groupId }));
}));

whatsappRouter.use(routerErrorHandler("[whatsapp]"));
