import type { NextFunction, Request, Response } from "express";
import type { ParamsFlatDictionary } from "express-serve-static-core";
import { requireMfaIfEnrolled } from "./auth";

/**
 * The same check as `requireMfaIfEnrolled`, asked only when the request body
 * carries a value for `field`: a route that also does other things (a rename)
 * does not ask for the second factor unless the body changes who can reach the
 * item.
 */
export function requireMfaIfBodyCarries(field: string) {
  return (
    req: Request<ParamsFlatDictionary>,
    res: Response,
    next: NextFunction,
  ): Promise<void> | void => {
    const body: unknown = req.body;
    const carried =
      typeof body === "object" &&
      body !== null &&
      (body as Record<string, unknown>)[field] != null;
    return carried ? requireMfaIfEnrolled(req, res, next) : next();
  };
}
