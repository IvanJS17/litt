// HTTP layer of the law-alerts module («Cambios de ley», docs/law-alerts.md).
//
//   /projects/:projectId/matters/:matterId/law-alerts   (matterLawAlertsRouter)
//     GET  /                     status, settings, alerts and the last query (any team member)
//     POST /enable               turn the radar on; the caller becomes its titular
//     POST /disable              turn it off
//     POST /alerts/:alertId/accept    «revisar»
//     POST /alerts/:alertId/dismiss   body { reason } of 1 to 500 characters
//
//   /orgs/:orgId/law-alerts   (lawAlertsTodayRouter)
//     GET /today                 pending alerts of the igualas where the caller is an active member
//
// Access is the matter's (team members only, 404 outside); a person in training
// is refused on every write by the service (one definition). Nothing here
// changes who can reach a matter, so there is no MFA step-up. Thin handlers.

import { Router, type Request, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import {
  acceptLawAlert,
  disableLawAlerts,
  dismissLawAlert,
  enableLawAlerts,
  getLawAlertsToday,
  getMatterLawAlerts,
} from "./lawAlerts.service";

function send<T>(res: Response, result: ServiceResult<T>) {
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(200).json(result.data);
}

const matterActor = (req: Request, res: Response) => ({
  userId: res.locals.userId as string,
  userEmail: (res.locals.userEmail as string | undefined) ?? null,
  projectId: req.params.projectId as unknown,
  matterId: req.params.matterId as unknown,
});

const bodyReason = (req: Request): unknown => (req.body && typeof req.body === "object" ? (req.body as { reason?: unknown }).reason : undefined);

export const matterLawAlertsRouter = Router({ mergeParams: true });

matterLawAlertsRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
  send(res, await getMatterLawAlerts(createServerSupabase(), matterActor(req, res)));
}));

for (const [path, change] of [["enable", enableLawAlerts], ["disable", disableLawAlerts]] as const) {
  matterLawAlertsRouter.post(`/${path}`, requireAuth, asyncRoute(async (req, res) => {
    send(res, await change(createServerSupabase(), matterActor(req, res)));
  }));
}

for (const [path, decide] of [["accept", acceptLawAlert], ["dismiss", dismissLawAlert]] as const) {
  matterLawAlertsRouter.post(`/alerts/:alertId/${path}`, requireAuth, asyncRoute(async (req, res) => {
    send(res, await decide(createServerSupabase(), { ...matterActor(req, res), alertId: req.params.alertId, reason: bodyReason(req) }));
  }));
}

matterLawAlertsRouter.use(routerErrorHandler("[law-alerts]"));

export const lawAlertsTodayRouter = Router({ mergeParams: true });

lawAlertsTodayRouter.get("/today", requireAuth, asyncRoute(async (req, res) => {
  send(res, await getLawAlertsToday(createServerSupabase(), {
    userId: res.locals.userId as string,
    userEmail: (res.locals.userEmail as string | undefined) ?? null,
    orgId: req.params.orgId as unknown,
  }));
}));

lawAlertsTodayRouter.use(routerErrorHandler("[law-alerts-today]"));
