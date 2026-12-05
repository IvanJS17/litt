// Express router for the findings of a verification task (docs/training.md,
// "Verification tasks"), mounted at /training/verification.
//
//   GET /findings?answer_message_id=        the findings of one answer and the decisions on them
//   PUT /:turnKindId/findings/:ordinal      the person decides one finding { decision, note? }
//
// Thin handlers: parse, call the service, map the ServiceResult.

import { Router, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { decideFinding, getFindings } from "./trainingVerification.service";

function send<T>(res: Response, result: ServiceResult<T>) {
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}

export const verificationRouter = Router();

verificationRouter.get("/findings", requireAuth, asyncRoute(async (req, res) => {
    send(res, await getFindings(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        answerMessageId: req.query.answer_message_id,
    }));
}));

verificationRouter.put("/:turnKindId/findings/:ordinal", requireAuth, asyncRoute(async (req, res) => {
    send(res, await decideFinding(createServerSupabase(), {
        userId: res.locals.userId as string,
        userEmail: (res.locals.userEmail as string | undefined) ?? null,
        turnKindId: req.params.turnKindId,
        ordinal: req.params.ordinal,
        body: req.body,
    }));
}));

verificationRouter.use(routerErrorHandler("[training-verification]"));
