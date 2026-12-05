// HTTP layer of the retainer-report module (docs/retainer-report.md).
//
//   /projects/:projectId/matters/:matterId/report   (retainerReportRouter)
//     GET  /sent                    who marked a report as sent and when (any member)
//     GET  /panel                   the partner's panel (owner or editor); ?quarter=current|2026-Q3
//     PUT  /cap                     the optional cap of requests per quarter; body { included_requests: 1..500 | null } (matter owner)
//     GET  /:period                 the report as JSON (owner or editor); period 30d, 60d, 90d,
//                                   quarter (the last full calendar quarter) or current-quarter
//     GET  /:period/docx            the report as a Word file (owner or editor)
//     POST /:period/docx            the same file with the partner's own sentence; body { sentence? }
//                                   (a POST so the sentence is never in a URL; it is not stored)
//     POST /:period/sent            the lawyer says they sent it; body { note? } (owner or editor)
//   /orgs/:orgId/my-retainers   (myRetainersRouter)
//     GET  /                        "Mis igualas": the caller's own private retainers (owner or editor)
//
// Optional `?locale=es-MX|en-US` (default es-MX). The system sends nothing.
// Thin handlers: parse, call the facade, map the ServiceResult. Nothing here
// touches the database.

import type { RetainerReport } from "@mike/contracts";
import { Router, type Request, type Response } from "express";
import { sendServiceFailure, failure, type ServiceResult } from "../../lib/serviceResult";
import { buildContentDisposition } from "../../lib/storage";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import {
  getMyRetainers,
  getRetainerPanel,
  getRetainerReport,
  listReportsSent,
  markReportSent,
  reportDocx,
  reportFilename,
  setRetainerCap,
} from "./retainer-report.service";
import { INVALID_REPORT_CODE, isRecord, parseLocale, parseReportPeriod, parseSentence } from "./retainer-report.shared";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function send<T>(res: Response, result: ServiceResult<T>, status = 200) {
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(status).json(result.data);
}

const matterActor = (req: Request, res: Response) => ({
  userId: res.locals.userId as string,
  userEmail: (res.locals.userEmail as string | undefined) ?? null,
  projectId: req.params.projectId as unknown,
  matterId: req.params.matterId as unknown,
});

/** The period and language of a request, or the failure that answers it. */
function reportParams(req: Request) {
  const period = parseReportPeriod(req.params.period);
  if (!period) return failure("not_found", "Not found");
  const locale = parseLocale(req.query.locale);
  if (!locale) return failure("validation", "locale must be es-MX or en-US.", INVALID_REPORT_CODE);
  return { ok: true as const, data: { period, locale } };
}

async function sendDocx(res: Response, report: ServiceResult<RetainerReport>, sentence: string | null) {
  if (!report.ok) return void sendServiceFailure(res, report);
  const bytes = await reportDocx(report.data, { sentence });
  res.setHeader("Content-Type", DOCX_TYPE);
  res.setHeader("Content-Length", bytes.length);
  res.setHeader("Content-Disposition", buildContentDisposition("attachment", reportFilename(report.data)));
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(bytes);
}

export const retainerReportRouter = Router({ mergeParams: true });

retainerReportRouter.get("/sent", requireAuth, asyncRoute(async (req, res) => {
  send(res, await listReportsSent(createServerSupabase(), matterActor(req, res)));
}));

retainerReportRouter.get("/panel", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getRetainerPanel(createServerSupabase(), { ...matterActor(req, res), quarter: req.query.quarter }));
}));

retainerReportRouter.put("/cap", requireAuth, asyncRoute(async (req, res) => {
  send(res, await setRetainerCap(createServerSupabase(), { ...matterActor(req, res), body: req.body }));
}));

retainerReportRouter.get("/:period", requireAuth, asyncRoute(async (req, res) => {
  const params = reportParams(req);
  if (!params.ok) return void sendServiceFailure(res, params);
  send(res, await getRetainerReport(createServerSupabase(), { ...matterActor(req, res), ...params.data }));
}));

retainerReportRouter.get("/:period/docx", requireAuth, asyncRoute(async (req, res) => {
  const params = reportParams(req);
  if (!params.ok) return void sendServiceFailure(res, params);
  await sendDocx(res, await getRetainerReport(createServerSupabase(), { ...matterActor(req, res), ...params.data }), null);
}));

retainerReportRouter.post("/:period/docx", requireAuth, asyncRoute(async (req, res) => {
  const params = reportParams(req);
  if (!params.ok) return void sendServiceFailure(res, params);
  if (req.body != null && !isRecord(req.body))
    return void sendServiceFailure(res, failure("validation", "A request body must be an object.", INVALID_REPORT_CODE));
  const sentence = parseSentence(isRecord(req.body) ? req.body.sentence : undefined);
  if (!sentence.ok)
    return void sendServiceFailure(res, failure("validation", "sentence must be text of at most 500 characters.", INVALID_REPORT_CODE));
  await sendDocx(res, await getRetainerReport(createServerSupabase(), { ...matterActor(req, res), ...params.data }), sentence.sentence);
}));

retainerReportRouter.post("/:period/sent", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await markReportSent(createServerSupabase(), {
    ...matterActor(req, res),
    period: parseReportPeriod(req.params.period) ?? undefined,
    body: req.body,
  }), 201);
}));

retainerReportRouter.use(routerErrorHandler("[retainer-report]"));

export const myRetainersRouter = Router({ mergeParams: true });

myRetainersRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getMyRetainers(createServerSupabase(), {
    userId: res.locals.userId as string,
    userEmail: (res.locals.userEmail as string | undefined) ?? null,
    orgId: req.params.orgId as unknown,
  }));
}));

myRetainersRouter.use(routerErrorHandler("[my-retainers]"));
