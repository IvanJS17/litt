// HTTP layer of the client-library module (docs/client-library.md).
//
//   /projects/:projectId/client-library   (clientLibraryRouter)
//     GET     /                       the marked pieces the caller can open now (a member who is not in training)
//     PUT     /documents/:documentId  mark one version; body { version_id } = the document's current version
//     DELETE  /documents/:documentId  remove the mark
//     GET     /people                 the client's people authorized to ask the assistant (numbers as last four digits)
//     POST    /people                 authorize one; body { name, role_title?, whatsapp_number?, email? } (one of the two)
//     DELETE  /people/:personId       remove one (at once)
//     POST    /people/:personId/reconfirm  authorize for another 12 months
//     POST    /people/:personId/invite  invite the person to the portal by email (or send it again); no body
//     GET     /conversations          «Conversaciones con Donna»: every question Donna received and what she did with it, newest first;
//                                     ?limit=1..100 (25) &before=<next_before of the page before>; the matter's team reads it (not people in training)
//     GET     /whatsapp-switch        «Donna responde en este grupo»: on or off (off by default)
//     PUT     /whatsapp-switch        turn it on or off; body { enabled }
//     GET     /answer-cap             the assistant's monthly cap of answers, this month's count and the history of changes
//     PUT     /answer-cap             set it; body { monthly_cap } (0 to 2000; 0: the assistant never answers)
//
// Marking changes who can reach a document and authorizing changes who can ask for it, so every write asks for the second
// factor when the account has one (requireMfaIfEnrolled). Thin handlers:
// parse, call the facade, map the ServiceResult. Nothing here touches the database.

import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { rateLimitedBody } from "../../lib/httpError";
import { hours } from "../../lib/limiterWindow";
import { envInt } from "../../lib/runtimeConfig";
import { failure, sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import {
  addClientAuthorizedPerson,
  CLIENT_CONVERSATIONS_BAD_PAGE_CODE,
  getClientAuthorizedPeople,
  getAnswerCap,
  getClientLibrary,
  listDonnaConversations,
  getWhatsappDoorSwitch,
  inviteClientPerson,
  markClientLibraryDocument,
  reconfirmClientAuthorizedPerson,
  removeClientAuthorizedPerson,
  setAnswerCap,
  setWhatsappDoorSwitch,
  unmarkClientLibraryDocument,
} from "./client-library.service";

function send<T>(res: Response, result: ServiceResult<T>) {
  if (!result.ok) return void sendServiceFailure(res, result);
  res.status(200).json(result.data);
}

const libraryActor = (req: Request, res: Response) => ({
  userId: res.locals.userId as string,
  userEmail: (res.locals.userEmail as string | undefined) ?? null,
  projectId: req.params.projectId as unknown,
});

export const clientLibraryRouter = Router({ mergeParams: true });

clientLibraryRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getClientLibrary(createServerSupabase(), libraryActor(req, res)));
}));

clientLibraryRouter.put("/documents/:documentId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await markClientLibraryDocument(createServerSupabase(), {
    ...libraryActor(req, res),
    documentId: req.params.documentId as unknown,
    body: req.body,
  }));
}));

clientLibraryRouter.delete("/documents/:documentId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await unmarkClientLibraryDocument(createServerSupabase(), {
    ...libraryActor(req, res),
    documentId: req.params.documentId as unknown,
  }));
}));

clientLibraryRouter.get("/people", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getClientAuthorizedPeople(createServerSupabase(), libraryActor(req, res)));
}));

clientLibraryRouter.post("/people", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await addClientAuthorizedPerson(createServerSupabase(), { ...libraryActor(req, res), body: req.body }));
}));

clientLibraryRouter.delete("/people/:personId", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await removeClientAuthorizedPerson(createServerSupabase(), { ...libraryActor(req, res), personId: req.params.personId as unknown }));
}));

clientLibraryRouter.post("/people/:personId/reconfirm", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await reconfirmClientAuthorizedPerson(createServerSupabase(), { ...libraryActor(req, res), personId: req.params.personId as unknown }));
}));

// Inviting a person gives them a way to reach the matter's content (a client account), so it asks for the second factor when the account has one.
// Each invitation that goes out is an email from the firm's sender, so the lane is bounded per person asking AND per matter (a
// team of lawyers cannot add up to a flood). Only the invitations that were sent count: a refusal sends nothing.
const inviteLimiter = (key: (req: Request, res: Response) => string) =>
  rateLimit({
    windowMs: hours(envInt("RATE_LIMIT_CLIENT_INVITE_WINDOW_HOURS", 1)),
    max: envInt("RATE_LIMIT_CLIENT_INVITE_MAX", 20),
    standardHeaders: true,
    legacyHeaders: false,
    skipFailedRequests: true,
    keyGenerator: (req, res) => key(req, res),
    message: rateLimitedBody("Too many invitations. Please try again later."),
  });
const inviteByActorLimiter = inviteLimiter((_req, res) => `actor:${String(res.locals.userId)}`);
const inviteByMatterLimiter = inviteLimiter((req) => `project:${String(req.params.projectId)}`);

clientLibraryRouter.post("/people/:personId/invite", requireAuth, requireMfaIfEnrolled, inviteByActorLimiter, inviteByMatterLimiter, asyncRoute(async (req, res) => {
  send(res, await inviteClientPerson(createServerSupabase(), { projectId: req.params.projectId as unknown, personId: req.params.personId as unknown, actor: { userId: res.locals.userId as string, userEmail: (res.locals.userEmail as string | undefined) ?? null } }));
}));

// A read of the record of what Donna was asked and answered: it changes nobody's access to anything, so no second factor. The server
// authorizes the caller on every request (the same seat as the library's own read) and checks that the reader can open each cited document now.
clientLibraryRouter.get("/conversations", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const number = (value: unknown): number | undefined | null => {
    if (value === undefined) return undefined;
    return typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : null;
  };
  const limit = number(req.query.limit);
  const before = number(req.query.before);
  if (limit === null || before === null) return void sendServiceFailure(res, failure("validation", "The page is not valid.", CLIENT_CONVERSATIONS_BAD_PAGE_CODE));
  send(res, await listDonnaConversations(createServerSupabase(), {
    projectId: req.params.projectId as unknown,
    actor: { userId: res.locals.userId as string, userEmail: (res.locals.userEmail as string | undefined) ?? null },
    ...(limit !== undefined ? { limit } : {}),
    ...(before !== undefined ? { before } : {}),
  }));
}));

clientLibraryRouter.get("/whatsapp-switch", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getWhatsappDoorSwitch(createServerSupabase(), libraryActor(req, res)));
}));

// Changes who can reach the matter's pieces (everyone in the group reads what Donna writes), so it asks for the second factor.
clientLibraryRouter.put("/whatsapp-switch", requireAuth, requireMfaIfEnrolled, asyncRoute(async (req, res) => {
  send(res, await setWhatsappDoorSwitch(createServerSupabase(), { ...libraryActor(req, res), body: req.body }));
}));

clientLibraryRouter.get("/answer-cap", requireAuth, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, await getAnswerCap(createServerSupabase(), libraryActor(req, res)));
}));

// A cap on how many answers the assistant gives a month changes how much it says, not who can reach anything (the pieces, the
// people and the switch are what decide that, and each of those asks for the second factor), so no second factor here. The
// server still authorizes the caller on every request, and each change is one insert-only row and one audit record.
clientLibraryRouter.put("/answer-cap", requireAuth, asyncRoute(async (req, res) => {
  send(res, await setAnswerCap(createServerSupabase(), { ...libraryActor(req, res), body: req.body }));
}));

clientLibraryRouter.use(routerErrorHandler("[client-library]"));
