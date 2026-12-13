// HTTP layer of the client portal (docs/client-accounts.md). The client's namespace: every route here is registered under
// /client and passes `requireClientAccountsEnabled` before its handler (__tests__/clientRouteGuard.test.ts walks the live app
// and fails otherwise). Nothing here signs anyone in: there is no password, no session and no account page yet.
//
//   /client   (clientPortalRouter)
//     GET  /invitations/:token   the state of an invitation: { state: valid | expired | used | closed, firm_name }. Public (the
//                                token is the credential), read-only: it does not use the invitation up, answers the same
//                                for a token that names nothing as for a firm with the switch off (404), and says nothing
//                                about the email the invitation went to.
//
// The firm is found from the invitation BEFORE the guard asks about the firm's switch, so the guard judges the real firm.
// Rate-limited per address in app.ts (the trusted-proxy chain, rule 6).

import { Router, type NextFunction, type Request, type Response } from "express";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireClientAccountsEnabled } from "../../middleware/clientAccounts";
import { findClientInvitationFirm, getClientInvitationCheck } from "./client-portal.service";

export const clientPortalRouter = Router();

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

clientPortalRouter.use(routerErrorHandler("[client-portal]"));
