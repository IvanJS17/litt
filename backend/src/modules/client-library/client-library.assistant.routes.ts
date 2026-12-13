// HTTP layer of «Probar como cliente» (docs/client-library.md), mounted under the library's own path:
//
//   POST /projects/:projectId/client-library/try   body { question }
//
// A lawyer of the matter (owner or editor, not in training) asks the client's assistant a question and sees the
// answer with its citations, or why Donna would hand it to the lawyer. It changes no one's access to anything,
// sends nothing and creates no request, so it is apart from the library's writes (which ask for the second
// factor). One call is one model call on the firm's key: a lane per person, after authentication.

import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { rateLimitedBody } from "../../lib/httpError";
import { minutes } from "../../lib/limiterWindow";
import { envInt } from "../../lib/runtimeConfig";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { tryClientAssistant } from "./client-library.service";

export const clientAssistantRouter = Router({ mergeParams: true });

const tryLimiter = rateLimit({
  windowMs: minutes(envInt("RATE_LIMIT_CLIENT_ASSISTANT_TRY_WINDOW_MINUTES", 15)),
  max: envInt("RATE_LIMIT_CLIENT_ASSISTANT_TRY_MAX", 20),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: rateLimitedBody("Too many questions. Please try again later."),
});

clientAssistantRouter.post("/try", requireAuth, tryLimiter, asyncRoute(async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const result = await tryClientAssistant(createServerSupabase(), {
    userId: res.locals.userId as string,
    userEmail: (res.locals.userEmail as string | undefined) ?? null,
    projectId: req.params.projectId as unknown,
    body: req.body,
  });
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(200).json(result.data);
}));

clientAssistantRouter.use(routerErrorHandler("[client-assistant]"));
