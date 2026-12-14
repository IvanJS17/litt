// CSRF defence in depth for the client's namespace (docs/client-accounts.md). The session cookie is SameSite=Strict; on top of
// that, every request that changes state must name the app's own origin (FRONTEND_URL) in its Origin header. A missing or
// different Origin is refused, so a page on another site cannot make the browser act as the client.
import type { NextFunction, Request, Response } from "express";

export const CLIENT_ORIGIN_REFUSED_CODE = "client_origin_refused";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function appOrigin(): string | null {
  try {
    return new URL(process.env.FRONTEND_URL?.trim() || "http://localhost:3000").origin;
  } catch {
    return null;
  }
}

/** Whether this Origin header is the app's own origin. */
export function isClientOriginAllowed(origin: string | undefined): boolean {
  const own = appOrigin();
  if (!origin || !own) return false;
  try {
    return new URL(origin).origin === own;
  } catch {
    return false;
  }
}

export function requireClientOrigin(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method) || isClientOriginAllowed(req.get("origin"))) return void next();
  res.status(403).json({ code: CLIENT_ORIGIN_REFUSED_CODE, detail: "The request origin is not allowed." });
}
