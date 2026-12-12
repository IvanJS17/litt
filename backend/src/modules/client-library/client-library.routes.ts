// HTTP layer of the client-library module (docs/client-library.md).
//
//   /projects/:projectId/client-library   (clientLibraryRouter)
//     GET     /                       the marked pieces the caller can open now (a member who is not in training)
//     PUT     /documents/:documentId  mark one version; body { version_id } = the document's current version
//     DELETE  /documents/:documentId  remove the mark
//
// Marking changes who can reach a document, so both writes ask for the second
// factor when the account has one (requireMfaIfEnrolled). Thin handlers:
// parse, call the facade, map the ServiceResult. Nothing here touches the database.

import { Router, type Request, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import { getClientLibrary, markClientLibraryDocument, unmarkClientLibraryDocument } from "./client-library.service";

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

clientLibraryRouter.use(routerErrorHandler("[client-library]"));
