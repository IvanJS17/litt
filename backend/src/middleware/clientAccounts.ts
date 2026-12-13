// The one guard of every client route (docs/client-accounts.md). A route under CLIENT_ROUTE_PREFIX is registered
// with `requireClientAccountsEnabled` ahead of its handler (`__tests__/clientRouteGuard.test.ts` fails otherwise).
// The firm is the one the client's session belongs to: the middleware that identifies the client (a later slice;
// there is none yet) puts its id in `res.locals.clientOrgId`. With the firm's switch OFF, with no firm known or
// when the switch cannot be read, the route answers exactly as one that does not exist (404): nothing new is reachable.
import type { NextFunction, Request, Response } from "express";
import { isClientAccountsEnabled } from "../lib/clientAccountsSwitch";
import { isUuid } from "../lib/uuid";
import { createServerSupabase, type Db } from "../lib/supabase";

/** Everything the client reaches is registered under this prefix; a firm user's routes never are. */
export const CLIENT_ROUTE_PREFIX = "/client";

/** The check itself, for code that has the firm in hand: true only when the firm has the switch ON now. */
export async function clientAccountsOnFor(orgId: unknown, db?: Db): Promise<boolean> {
  if (typeof orgId !== "string" || !isUuid(orgId)) return false;
  try {
    return await isClientAccountsEnabled(db ?? createServerSupabase(), orgId);
  } catch {
    return false;
  }
}

export async function requireClientAccountsEnabled(_req: Request, res: Response, next: NextFunction): Promise<void> {
  if (await clientAccountsOnFor(res.locals.clientOrgId)) return void next();
  res.status(404).json({ detail: "Not found" });
}
