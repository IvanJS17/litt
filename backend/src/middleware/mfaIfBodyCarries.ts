import type { NextFunction, Request, Response } from "express";
import type { ParamsFlatDictionary } from "express-serve-static-core";
import { requireMfaIfEnrolled } from "./auth";

/**
 * The same check as `requireMfaIfEnrolled`, asked only when the request body
 * carries a value for `field`: a route that also does other things (a rename)
 * does not ask for the second factor unless the body changes who can reach the
 * item.
 *
 * By default "carries" means the field has a value (null or missing is not a
 * change). With `whenNull`, the mere presence of the field counts, null
 * included: for a field whose null removes access (moving a review out of a
 * matter), where removals are asked too.
 */
export function requireMfaIfBodyCarries(field: string, options: { whenNull?: boolean } = {}) {
  return (
    req: Request<ParamsFlatDictionary>,
    res: Response,
    next: NextFunction,
  ): Promise<void> | void => {
    const body: unknown = req.body;
    const plain = typeof body === "object" && body !== null && !Array.isArray(body);
    const carried =
      plain &&
      (options.whenNull
        ? Object.prototype.hasOwnProperty.call(body, field)
        : (body as Record<string, unknown>)[field] != null);
    return carried ? requireMfaIfEnrolled(req, res, next) : next();
  };
}
