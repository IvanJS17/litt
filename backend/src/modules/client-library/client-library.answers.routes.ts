// HTTP layer of the lawyer's answer to a «Consulta del cliente» (docs/client-library.md, «The lawyer's answer»), mounted under the
// library's own path:
//
//   /projects/:projectId/client-library   (clientAnswersRouter)
//     GET    /requests/:requestId/answer                       the request's draft and approved answers, and what became of each
//     PUT    /requests/:requestId/answer/draft                 save the open draft; body { body }. Nothing leaves LiTT
//     POST   /requests/:requestId/answer/:answerId/approve     approve the exact text and queue it for the client's group;
//                                                              body { body, save_as_piece? }
//     POST   /requests/:requestId/answer/:answerId/send        queue an approved answer that was not sent, again
//     DELETE /answers/:answerId                                remove an answer saved as a piece from the library
//
// Approving, sending again and removing a piece change what the client can reach, so each asks for the second factor when the
// account has one (requireMfaIfEnrolled). Saving a draft reaches nobody and asks none. Thin handlers: parse, call the facade, map
// the ServiceResult. Nothing here touches the database.

import { Router, type Request, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import {
  approveClientAnswer,
  getClientRequestAnswers,
  removeClientAnswerPiece,
  retryClientAnswerSend,
  saveClientAnswerDraft,
} from "./client-library.service";

function send<T>(res: Response, result: ServiceResult<T>) {
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(200).json(result.data);
}

const answerActor = (req: Request, res: Response) => ({
  userId: res.locals.userId as string,
  userEmail: (res.locals.userEmail as string | undefined) ?? null,
  projectId: req.params.projectId as unknown,
  requestId: req.params.requestId as unknown,
});

export const clientAnswersRouter = Router({ mergeParams: true });

clientAnswersRouter.get("/requests/:requestId/answer", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getClientRequestAnswers(createServerSupabase(), answerActor(req, res)));
}));

clientAnswersRouter.put("/requests/:requestId/answer/draft", requireAuth, asyncRoute(async (req, res) => {
  send(res, await saveClientAnswerDraft(createServerSupabase(), { ...answerActor(req, res), body: req.body }));
}));

clientAnswersRouter.post("/requests/:requestId/answer/:answerId/approve", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await approveClientAnswer(createServerSupabase(), { ...answerActor(req, res), answerId: req.params.answerId as unknown, body: req.body }));
}));

clientAnswersRouter.post("/requests/:requestId/answer/:answerId/send", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await retryClientAnswerSend(createServerSupabase(), { ...answerActor(req, res), answerId: req.params.answerId as unknown }));
}));

clientAnswersRouter.delete("/answers/:answerId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await removeClientAnswerPiece(createServerSupabase(), {
    userId: res.locals.userId as string,
    userEmail: (res.locals.userEmail as string | undefined) ?? null,
    projectId: req.params.projectId as unknown,
    answerId: req.params.answerId as unknown,
  }));
}));

clientAnswersRouter.use(routerErrorHandler("[client-answers]"));
