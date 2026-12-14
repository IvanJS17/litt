// The Terms gate: every signed-in request needs the person to have accepted
// the CURRENT version of the Terms, except the few routes listed here.
//
import { LEGAL_VERSION } from "./legalVersion";

/** The one question every entry asks: has this person accepted the current Terms? */
export function hasAcceptedCurrentTerms(
  accepted: string | null | undefined,
): boolean {
  return accepted === LEGAL_VERSION;
}

export const TERMS_ACCEPTANCE_REQUIRED = "terms_acceptance_required";
export const TERMS_ACCEPTANCE_REQUIRED_DETAIL =
  "Accept the current Terms in LiTT on the web to continue.";
/** The same refusal said to a connected application, which has no Terms screen of its own. */
export const TERMS_ACCEPTANCE_REQUIRED_MCP_MESSAGE =
  "Accept the current Terms in LiTT to continue.";

/** Routes a person may call before accepting the current Terms. `:id` is one path segment. */
export const TERMS_GATE_ALLOW_LIST: ReadonlyArray<{
  method: string;
  path: string;
  reason: string;
}> = [
  { method: "GET", path: "/auth/session", reason: "the web asks who is signed in before it shows anything" },
  { method: "GET", path: "/auth/mfa/factors", reason: "second-factor step that comes before the Terms screen" },
  { method: "GET", path: "/auth/mfa/assurance", reason: "second-factor step that comes before the Terms screen" },
  { method: "POST", path: "/auth/mfa/challenge", reason: "second-factor step that comes before the Terms screen" },
  { method: "POST", path: "/auth/mfa/verify", reason: "second-factor step that comes before the Terms screen" },
  { method: "POST", path: "/auth/mfa/challenge-and-verify", reason: "second-factor step that comes before the Terms screen" },
  { method: "PATCH", path: "/auth/password", reason: "setting a password from an invitation or recovery link happens before the Terms screen" },
  { method: "GET", path: "/user/profile", reason: "tells the web the Terms are outdated" },
  { method: "POST", path: "/user/terms-acceptance", reason: "accepting the current Terms" },
  { method: "DELETE", path: "/user/account", reason: "the person's right to have the account erased" },
  { method: "POST", path: "/user/exports", reason: "the person's right to export their data" },
  { method: "GET", path: "/user/exports/:id", reason: "following the export of their own data" },
  { method: "GET", path: "/user/exports/:id/download", reason: "downloading the export of their own data" },
];

function segments(path: string): string[] {
  return path.split("/").filter((part) => part !== "");
}

const PATTERNS = TERMS_GATE_ALLOW_LIST.map((entry) => ({
  method: entry.method,
  parts: segments(entry.path),
}));

/** Whether this request may pass without the current Terms accepted. */
export function isTermsGateExempt(method: string, originalUrl: string): boolean {
  const parts = segments(originalUrl.split("?")[0]);
  return PATTERNS.some(
    (p) =>
      p.method === method &&
      p.parts.length === parts.length &&
      p.parts.every((part, i) => part === ":id" || part === parts[i]),
  );
}

/**
 * The client's namespace (`/client`, clientPortalRouter) does not go through `requireAuth` and so not through the gate above:
 * a client is not a firm user and has no firm Terms. It has its OWN gate, `requireClientSession`, which refuses an account
 * that has not accepted the CURRENT client terms (lib/clientTerms.ts). Every route there is listed here, with how it is judged;
 * `termsGate.test.ts` walks the live router and fails for a route that is not listed, and for a listed `client_session` route
 * that does not pass `requireClientSession`. A new client route is a decision: it is listed, and it passes `requireClientSession`
 * unless it is one of the few that are public by design.
 *
 *   public_token        the one-use token of an invitation in the path is the credential
 *   public_credentials  email, password and code of the second factor in the body are the credential
 *   client_session      the client's session; `termsPending` routes run before the current client terms are accepted
 */
export const CLIENT_PORTAL_ROUTE_LIST: ReadonlyArray<{
  method: string;
  path: string;
  access: "public_token" | "public_credentials" | "client_session";
  /** For a `client_session` route: it may run before the current client terms are accepted. */
  termsPending?: true;
  reason: string;
}> = [
  { method: "GET", path: "/invitations/:token", access: "public_token", reason: "the page of an invitation shows its state before anything is accepted" },
  { method: "POST", path: "/invitations/:token/totp", access: "public_token", reason: "the second factor is set up from the invitation, before the account has credentials" },
  { method: "POST", path: "/invitations/:token/complete", access: "public_token", reason: "completing the invitation is what accepts the client terms" },
  { method: "POST", path: "/session", access: "public_credentials", reason: "signing in; a client who has not accepted the current terms can still sign in to accept them" },
  { method: "DELETE", path: "/session", access: "client_session", termsPending: true, reason: "signing out never waits for the terms" },
  { method: "POST", path: "/terms-acceptance", access: "client_session", termsPending: true, reason: "accepting the current client terms" },
  { method: "GET", path: "/me", access: "client_session", reason: "the landing needs the current client terms accepted" },
  { method: "POST", path: "/questions", access: "client_session", reason: "asking Donna is the portal's use; it waits for the current client terms" },
  { method: "GET", path: "/questions", access: "client_session", reason: "the person's own history waits for the current client terms" },
  { method: "GET", path: "/requests", access: "client_session", reason: "the state of the retainer's requests waits for the current client terms" },
  { method: "GET", path: "/pieces", access: "client_session", reason: "the pieces Donna answers from wait for the current client terms" },
  { method: "GET", path: "/pieces/:pieceId", access: "client_session", reason: "the text of a piece waits for the current client terms" },
  { method: "GET", path: "/connect/authorizations/:requestId", access: "client_session", reason: "connecting the client's own AI waits for the current client terms" },
  { method: "POST", path: "/connect/authorizations/:requestId/decision", access: "client_session", reason: "approving or denying a connection waits for the current client terms" },
  { method: "GET", path: "/connections", access: "client_session", reason: "the list of connected apps waits for the current client terms" },
  { method: "DELETE", path: "/connections/:grantId", access: "client_session", reason: "revoking a connected app waits for the current client terms" },
];
