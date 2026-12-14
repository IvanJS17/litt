// HTTP layer of the client portal (docs/client-accounts.md). The client's namespace: every route here is registered under
// /client and passes `requireClientAccountsEnabled` before its handler (__tests__/clientRouteGuard.test.ts walks the live app
// and fails otherwise). A client is NOT a firm user: no route here goes through `requireAuth`; the ones that need a signed-in
// client go through `requireClientSession` (middleware/clientSession.ts), and every route is listed in CLIENT_PORTAL_ROUTE_LIST
// (lib/termsGate.ts, judged by termsGate.test.ts).
//
//   /client   (clientPortalRouter)
//     GET    /invitations/:token           the state of an invitation: { state, firm_name }. Public (the token is the credential),
//                                          read-only: it does not use the invitation up.
//     POST   /invitations/:token/totp      the secret of the second factor for this invitation (otpauth URI + QR); not active yet.
//     POST   /invitations/:token/complete  { password, totp_code, accepted_terms_version }: sets the credentials, uses the
//                                          invitation up (single use), records the acceptance and starts a session (cookie).
//     POST   /session                      { email, password, totp_code }: signs in. ONE generic failure for any wrong field.
//     DELETE /session                      signs out.
//     GET    /me                           { firm_name, name } and nothing of the matter.
//     POST   /terms-acceptance             { version }: accepts the CURRENT client terms.
//     POST   /questions                    { question, client_message_id, locale? }: asks Donna through the same core as the lawyer's test and
//                                          WhatsApp (door `portal`) → { result: "answered" | "escalated" | "unavailable", text, citations }.
//     GET    /questions?before=<seq>       the person's OWN questions (their account's, door `portal`), newest first, 20 a page.
//     GET    /requests?before=<cursor>     the state of the requests of the client's retainer that came in through a door of the client (C7-5b):
//                                          kind, date received and one of four states, newest first, 20 a page. Nothing else of a request.
//     GET    /pieces                       the pieces Donna may cite now: title, marked version, date of the mark.
//     GET    /pieces/:pieceId              the TEXT of one piece (the same text Donna reads); no file.
//     GET    /connect/authorizations/:id   the consent page of the client's own Claude or ChatGPT (C7-6): the app, where it returns to and what it asks.
//     POST   /connect/authorizations/:id/decision  { decision, scopes? }: approve (a connection of THIS account) or deny.
//     GET    /connections                  «Apps conectadas»: the account's live connections.
//     DELETE /connections/:grantId         revokes one of them (the next call of that app fails).
//
// Every state-changing request must carry the app's own Origin (middleware/clientOrigin.ts). The firm is found BEFORE the guard
// asks about the firm's switch (from the invitation, from the credentials, or from the session), so the guard judges the real firm.
// Rate limits are mounted in app.ts (the trusted-proxy chain, rule 6).

import { Router, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { currentClientTermsVersion } from "../../lib/clientTerms";
import { rateLimitedBody } from "../../lib/httpError";
import { minutes } from "../../lib/limiterWindow";
import { envInt } from "../../lib/runtimeConfig";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { clientResponseHeaders, requireClientAccountsEnabled } from "../../middleware/clientAccounts";
import { requireClientOrigin } from "../../middleware/clientOrigin";
import {
  acceptCurrentClientTerms,
  askDonnaAsClient,
  beginClientTotpSetup,
  completeClientInvitation,
  decideClientConsent,
  endClientSession,
  findClientInvitationFirm,
  getClientInvitationCheck,
  getClientConsentView,
  getClientSelf,
  getPortalPieceText,
  listGrantsForClientAccount,
  listPortalPieces,
  listPortalQuestions,
  listPortalRequests,
  mcpConfig,
  resolveClientSession,
  revokeClientConnection,
  startClientSession,
  verifyClientCredentials,
} from "./client-portal.service";
import { CLIENT_SESSION_COOKIE, clientCookieOptions, createRequireClientSession } from "../../middleware/clientSession";

export const clientPortalRouter = Router();

/** The client's own gate (middleware/clientSession.ts), over the portal's facade. */
const requireClientSession = createRequireClientSession((token) => resolveClientSession(createServerSupabase(), token));

clientPortalRouter.use(clientResponseHeaders);
clientPortalRouter.use(requireClientOrigin);

/** Puts the invitation's firm where the guard reads it. A token that names nothing, or a failed read, leaves it unset: the guard answers 404. */
async function setInvitationFirm(req: Request, res: Response, next: NextFunction): Promise<void> {
  delete res.locals.clientOrgId;
  try {
    const orgId = await findClientInvitationFirm(createServerSupabase(), req.params.token);
    if (orgId) res.locals.clientOrgId = orgId;
  } catch {
    // The guard treats a firm that is not known as a route that does not exist.
  }
  next();
}

clientPortalRouter.get(
  "/invitations/:token",
  setInvitationFirm,
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    // The link carries the token: nothing is cached and the page the person goes on to never gets it as a referrer.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const check = await getClientInvitationCheck(createServerSupabase(), req.params.token);
    if (!check) return void res.status(404).json({ detail: "Not found" });
    res.status(200).json(check);
  }),
);

clientPortalRouter.post(
  "/invitations/:token/totp",
  setInvitationFirm,
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    const result = await beginClientTotpSetup(createServerSupabase(), req.params.token);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

function setSessionCookie(res: Response, session: { token: string; expiresAt: Date }) {
  res.cookie(CLIENT_SESSION_COOKIE, session.token, clientCookieOptions(session.expiresAt));
}

clientPortalRouter.post(
  "/invitations/:token/complete",
  setInvitationFirm,
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await completeClientInvitation(createServerSupabase(), {
      token: req.params.token,
      password: body.password,
      totpCode: body.totp_code,
      acceptedTermsVersion: body.accepted_terms_version,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    // The session starts here, not inside the service: its token is never part of a result that also carries refusals.
    setSessionCookie(res, await startClientSession(createServerSupabase(), result.data.accountId));
    res.status(200).json({ signed_in: true });
  }),
);

export const CLIENT_SIGN_IN_FAILED_CODE = "client_sign_in_failed";

/** Checks email, password and code BEFORE the guard, so the guard judges the firm of the account. Every wrong field answers the same. */
async function identifyClientSignIn(req: Request, res: Response, next: NextFunction): Promise<void> {
  delete res.locals.clientOrgId;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const identified = await verifyClientCredentials(createServerSupabase(), {
    email: body.email,
    password: body.password,
    totpCode: body.totp_code,
  });
  if (!identified) {
    // Counted by the sign-in limiters in app.ts.
    res.locals.clientCredentialRejected = true;
    res.status(401).json({ code: CLIENT_SIGN_IN_FAILED_CODE, detail: "The email, the password or the code is not correct." });
    return;
  }
  res.locals.clientOrgId = identified.organizationId;
  res.locals.clientAccountId = identified.accountId;
  next();
}

clientPortalRouter.post(
  "/session",
  (req, res, next) => void identifyClientSignIn(req, res, next).catch(next),
  requireClientAccountsEnabled,
  asyncRoute(async (_req, res) => {
    setSessionCookie(res, await startClientSession(createServerSupabase(), res.locals.clientAccountId as string));
    res.status(200).json({ signed_in: true });
  }),
);

clientPortalRouter.delete(
  "/session",
  requireClientSession({ allowTermsPending: true }),
  requireClientAccountsEnabled,
  asyncRoute(async (_req, res) => {
    const result = await endClientSession(createServerSupabase(), res.locals.clientSessionId as string, res.locals.clientAccountId as string);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.clearCookie(CLIENT_SESSION_COOKIE, clientCookieOptions());
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.get(
  "/me",
  requireClientSession(),
  requireClientAccountsEnabled,
  asyncRoute(async (_req, res) => {
    const result = await getClientSelf(createServerSupabase(), res.locals.clientAccountId as string);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.post(
  "/terms-acceptance",
  requireClientSession({ allowTermsPending: true }),
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    const result = await acceptCurrentClientTerms(createServerSupabase(), res.locals.clientAccountId as string, req.body?.version);
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json({ accepted: true, version: currentClientTermsVersion() });
  }),
);

// One question is one model call on the firm's key: a lane per ACCOUNT here (the session is known by now) and one per client address in
// app.ts (the trusted-proxy chain, rule 6). `RATE_LIMIT_CLIENT_QUESTION_MAX` per `RATE_LIMIT_CLIENT_QUESTION_WINDOW_MINUTES`.
const questionAccountLimiter = rateLimit({
  windowMs: minutes(envInt("RATE_LIMIT_CLIENT_QUESTION_WINDOW_MINUTES", 15)),
  max: envInt("RATE_LIMIT_CLIENT_QUESTION_MAX", 20),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (_req, res) => `client-question:${String(res.locals.clientAccountId)}`,
  message: rateLimitedBody("Too many questions. Please try again later."),
});

clientPortalRouter.post(
  "/questions",
  requireClientSession(),
  requireClientAccountsEnabled,
  questionAccountLimiter,
  asyncRoute(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await askDonnaAsClient(createServerSupabase(), {
      accountId: res.locals.clientAccountId as string,
      question: body.question,
      clientMessageId: body.client_message_id,
      locale: body.locale,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.get(
  "/questions",
  requireClientSession(),
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    const result = await listPortalQuestions(createServerSupabase(), { accountId: res.locals.clientAccountId as string, before: req.query.before });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.get(
  "/requests",
  requireClientSession(),
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    const result = await listPortalRequests(createServerSupabase(), { accountId: res.locals.clientAccountId as string, before: req.query.before });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.get(
  "/pieces",
  requireClientSession(),
  requireClientAccountsEnabled,
  asyncRoute(async (_req, res) => {
    const result = await listPortalPieces(createServerSupabase(), { accountId: res.locals.clientAccountId as string });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.get(
  "/pieces/:pieceId",
  requireClientSession(),
  requireClientAccountsEnabled,
  asyncRoute(async (req, res) => {
    const result = await getPortalPieceText(createServerSupabase(), { accountId: res.locals.clientAccountId as string, pieceId: req.params.pieceId });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

// ---- The client's own AI (C7-6): the consent of `/client-mcp` and «Apps conectadas» ----------------------------------------------------
// They answer as a route that does not exist while `LITT_MCP_SERVER` is not `enabled`, like every MCP route.

function requireMcpServerEnabled(_req: Request, res: Response, next: NextFunction): void {
  if (mcpConfig().enabled) return void next();
  res.status(404).json({ detail: "Not found" });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

clientPortalRouter.get(
  "/connect/authorizations/:requestId",
  requireClientSession(),
  requireClientAccountsEnabled,
  requireMcpServerEnabled,
  asyncRoute(async (req, res) => {
    const result = await getClientConsentView(createServerSupabase(), { requestId: String(req.params.requestId) });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.post(
  "/connect/authorizations/:requestId/decision",
  requireClientSession(),
  requireClientAccountsEnabled,
  requireMcpServerEnabled,
  asyncRoute(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.decision !== "approve" && body.decision !== "deny")
      return void res.status(400).json({ code: "validation_failed", detail: "decision must be approve or deny." });
    const scopes = Array.isArray(body.scopes) && body.scopes.every((one) => typeof one === "string") ? (body.scopes as string[]) : undefined;
    const result = await decideClientConsent(createServerSupabase(), {
      requestId: String(req.params.requestId),
      accountId: res.locals.clientAccountId as string,
      arrivedAt: new Date().toISOString(),
      decision: body.decision,
      scopes,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.status(200).json(result.data);
  }),
);

clientPortalRouter.get(
  "/connections",
  requireClientSession(),
  requireClientAccountsEnabled,
  requireMcpServerEnabled,
  asyncRoute(async (_req, res) => {
    const grants = await listGrantsForClientAccount(createServerSupabase(), res.locals.clientAccountId as string);
    // The address the person pastes into Claude or ChatGPT to connect their own matter.
    res.status(200).json({ connections: grants, server_url: mcpConfig().clientResource });
  }),
);

clientPortalRouter.delete(
  "/connections/:grantId",
  requireClientSession(),
  requireClientAccountsEnabled,
  requireMcpServerEnabled,
  asyncRoute(async (req, res) => {
    const grantId = String(req.params.grantId);
    const revoked = UUID.test(grantId)
      ? await revokeClientConnection(createServerSupabase(), { accountId: res.locals.clientAccountId as string, grantId })
      : false;
    if (!revoked) return void res.status(404).json({ code: "connection_not_found", detail: "Connection not found." });
    res.status(200).json({ revoked: true });
  }),
);

clientPortalRouter.use(routerErrorHandler("[client-portal]"));
