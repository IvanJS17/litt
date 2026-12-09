// HTTP layer of the media module (docs/media.md), mounted next to the documents' own routes.
//
//   GET /single-documents/:documentId/media[?version_id=]   a picture's reading or a voice note's transcript, or why there is none
//
// Same access as the file itself; the answer is never cached.

import { Router } from "express";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { getDocumentMedia } from "./media.service";

export const mediaRouter = Router();

mediaRouter.get("/:documentId/media", requireAuth, asyncRoute(async (req, res) => {
  const result = await getDocumentMedia(createServerSupabase(), {
    documentId: req.params.documentId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
    versionId: typeof req.query.version_id === "string" ? req.query.version_id : null,
  });
  if (!result.ok) return void sendServiceFailure(res, result);
  res.setHeader("Cache-Control", "no-store");
  res.json(result.data);
}));
