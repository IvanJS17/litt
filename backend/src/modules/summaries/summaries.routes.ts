// HTTP layer of the summaries module: the state of a document version's summary and the request that starts it.
// Same access as opening the document; the summary is served only while the reader can open it (summaries.generate).

import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import { setOperation } from "../../lib/observability/report";
import { sendServiceFailure } from "../../lib/serviceResult";
import { buildContentDisposition } from "../../lib/storage";
import { getDocumentSummary, getDocumentSummaryPdf, requestDocumentSummary } from "./summaries.service";

export const summariesRouter = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const versionIdOf = (value: unknown): string | null => (typeof value === "string" && UUID.test(value) ? value : null);

// GET /single-documents/:documentId/summary?version_id=
summariesRouter.get(
    "/:documentId/summary",
    requireAuth,
    asyncRoute(async (req, res) => {
        setOperation("documents.summary_state");
        const result = await getDocumentSummary(createServerSupabase(), {
            documentId: req.params.documentId,
            versionId: versionIdOf(req.query.version_id),
            userId: res.locals.userId as string,
            userEmail: res.locals.userEmail as string | undefined,
        });
        if (!result.ok) return void sendServiceFailure(res, result);
        res.setHeader("Cache-Control", "no-store");
        res.json(result.data);
    }),
);

// POST /single-documents/:documentId/summary   { auto?: boolean, version_id?: string }
// `auto`: the document was just opened; starts the summary once, never errors for a missing key or right.
// Without it: «Volver a generar» / «Volver a intentar», which needs the right to edit the document (403).
summariesRouter.post(
    "/:documentId/summary",
    requireAuth,
    asyncRoute(async (req, res) => {
        setOperation("documents.summary_start");
        const body = (req.body ?? {}) as { auto?: unknown; version_id?: unknown };
        const result = await requestDocumentSummary(createServerSupabase(), {
            documentId: req.params.documentId,
            versionId: versionIdOf(body.version_id),
            auto: body.auto === true,
            userId: res.locals.userId as string,
            userEmail: res.locals.userEmail as string | undefined,
        });
        if (!result.ok) return void sendServiceFailure(res, result);
        res.setHeader("Cache-Control", "no-store");
        res.status(202).json(result.data);
    }),
);

// GET /single-documents/:documentId/summary/pdf?version_id=&locale=
// The ready summary as its own PDF. Same read check as the summary itself.
summariesRouter.get(
    "/:documentId/summary/pdf",
    requireAuth,
    asyncRoute(async (req, res) => {
        setOperation("documents.summary_pdf");
        const result = await getDocumentSummaryPdf(createServerSupabase(), {
            documentId: req.params.documentId,
            versionId: versionIdOf(req.query.version_id),
            locale: req.query.locale,
            userId: res.locals.userId as string,
            userEmail: res.locals.userEmail as string | undefined,
        });
        if (!result.ok) return void sendServiceFailure(res, result);
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", buildContentDisposition("attachment", result.data.filename));
        res.send(result.data.bytes);
    }),
);

summariesRouter.use(routerErrorHandler("[summaries]"));
