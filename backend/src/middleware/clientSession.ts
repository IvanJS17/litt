// The client's session in the request (docs/client-accounts.md, C7-4). `requireClientSession` is to the client's namespace what
// `requireAuth` is to a firm user's, and the two never mix: a client has no firm session (no identity-service user), a firm user's
// token is never read here, and the cookie below is read by nothing else.
//
// On every request it loads the session from the cookie, checks the account is usable NOW (removal, expiry of the person's
// authorization, an archived matter or the firm's switch off end access at the next request), and, unless the route says it
// may run before it, that the account accepted the CURRENT client terms (403 `client_terms_acceptance_required`, with the
// version). It puts the firm in `res.locals.clientOrgId` for the guard that follows it.
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { CLIENT_TERMS_ACCEPTANCE_REQUIRED, currentClientTermsVersion } from "../lib/clientTerms";

/** The cookie of a client's session. Read by nothing but this middleware. */
export const CLIENT_SESSION_COOKIE = "litt_client_session";
/**
 * The path the BROWSER sees: the web app forwards `/api/*` to the backend, which serves the namespace at `/client`, so the
 * cookie is sent only to `/api/client/...` and never to a page or to a firm route.
 */
export const CLIENT_SESSION_COOKIE_PATH = "/api/client";
export const CLIENT_SESSION_REQUIRED_CODE = "client_session_required";

export function clientCookieOptions(expires?: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: CLIENT_SESSION_COOKIE_PATH,
    ...(expires ? { expires } : {}),
  };
}

/** One cookie of the Cookie header, or null. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export type ClientSessionOptions = {
  /** For the routes that must work before the current client terms are accepted: signing out and accepting them. */
  allowTermsPending?: boolean;
};

/** Marks the handler `requireClientSession` returns, so the route-list test can tell a session route from a public one. */
export const CLIENT_SESSION_MARK = "__requiresClientSession";

/** What the middleware needs of the session behind a cookie (the client-library module answers it, through the portal's facade). */
export type ResolvedSession = { sessionId: string; accountId: string; organizationId: string; termsAccepted: boolean };
export type SessionResolver = (token: string | null) => Promise<ResolvedSession | null>;

/**
 * Builds `requireClientSession` over the module's resolver (a middleware does not import a module; the routes file wires them).
 * The resolver THROWS on a failed read, which reaches the router's error handler: the request fails closed.
 */
export const createRequireClientSession = (resolveSession: SessionResolver) => (options: ClientSessionOptions = {}): RequestHandler => {
  const handler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    const resolved = await resolveSession(readCookie(req.headers.cookie, CLIENT_SESSION_COOKIE));
    if (!resolved) {
      res.clearCookie(CLIENT_SESSION_COOKIE, clientCookieOptions());
      res.status(401).json({ code: CLIENT_SESSION_REQUIRED_CODE, detail: "Sign in to continue." });
      return;
    }
    if (!resolved.termsAccepted && options.allowTermsPending !== true) {
      res.status(403).json({
        code: CLIENT_TERMS_ACCEPTANCE_REQUIRED,
        detail: "Accept the current client terms to continue.",
        params: { terms_version: currentClientTermsVersion() },
      });
      return;
    }
    res.locals.clientAccountId = resolved.accountId;
    res.locals.clientSessionId = resolved.sessionId;
    res.locals.clientOrgId = resolved.organizationId;
    next();
  };
  const wrapped: RequestHandler = (req, res, next) => void handler(req, res, next).catch(next);
  (wrapped as unknown as Record<string, unknown>)[CLIENT_SESSION_MARK] = true;
  return wrapped;
};
