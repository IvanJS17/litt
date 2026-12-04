// HTTP layer for the source-documents module.
//
// Mounted at /documents (the `documents` module mounts at /single-documents);
// serves provider-backed source documents, read again rather than stored. The
// handler parses the opaque document id, calls sourceDocuments.service, and
// maps its typed result onto a status code and JSON: an unresolvable id is a
// 404, a missing connection a 400 with a fixed code and sentence, and a
// failure of the provider a 502 whose raw error never reaches the client.
// `?workspace=` names the workspace the citation was opened from, whose
// connections are used; its absence means Personal.

import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import { sendInternalError } from "../../lib/httpError";
import {
  PERSONAL_WORKSPACE,
  resolveWorkspaceFilter,
  sendWorkspaceFailure,
} from "../../lib/workspace";
import { setOperation } from "../../lib/observability/report";
import { sendServiceFailure } from "../../lib/serviceResult";
import {
  CONTEXTLEX_CONNECT_CODE,
  documentReviewOffered,
  getSourceDocument,
  reviewDocumentFoundations,
  reviewFoundationsOffered,
  reviewWordText,
} from "./sourceDocuments.service";

export const sourceDocumentsRouter = Router();

sourceDocumentsRouter.use(requireAuth);

// «Revisar fundamentos» (docs/connectors.md). Declared before "/:documentId" so
// "review-foundations" is never read as a document id.
//
// GET  /documents/review-foundations      is the button offered in the Word add-in?
// POST /documents/review-foundations      { text, confirmed: true } the add-in's open document
// GET  /documents/:id/review-foundations  is the button offered on this document?
// POST /documents/:id/review-foundations  { confirmed: true } the stored document
//
// `confirmed` is the person's answer to the notice that the whole text goes to
// ContextLex MX; without it nothing is read or sent.
sourceDocumentsRouter.get("/review-foundations", asyncRoute(async (_req, res) => {
  setOperation("source_documents.review_available");
  const available = await reviewFoundationsOffered(
    createServerSupabase(),
    String(res.locals.userId ?? ""),
    null,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ available });
}));

sourceDocumentsRouter.post("/review-foundations", asyncRoute(async (req, res) => {
  setOperation("source_documents.review_word");
  const result = await reviewWordText(createServerSupabase(), {
    userId: String(res.locals.userId ?? ""),
    userEmail: res.locals.userEmail as string | undefined,
    text: req.body?.text,
    confirmed: req.body?.confirmed,
  });
  res.setHeader("Cache-Control", "private, no-store");
  if (!result.ok) return void sendServiceFailure(res, result);
  res.json(result.data);
}));

sourceDocumentsRouter.get("/:documentId/review-foundations", asyncRoute(async (req, res) => {
  setOperation("source_documents.review_document_available");
  const result = await documentReviewOffered(createServerSupabase(), {
    userId: String(res.locals.userId ?? ""),
    userEmail: res.locals.userEmail as string | undefined,
    documentId: String(req.params.documentId ?? ""),
  });
  res.setHeader("Cache-Control", "private, no-store");
  if (!result.ok) return void sendServiceFailure(res, result);
  res.json(result.data);
}));

sourceDocumentsRouter.post("/:documentId/review-foundations", asyncRoute(async (req, res) => {
  setOperation("source_documents.review_document");
  const result = await reviewDocumentFoundations(createServerSupabase(), {
    userId: String(res.locals.userId ?? ""),
    userEmail: res.locals.userEmail as string | undefined,
    documentId: String(req.params.documentId ?? ""),
    confirmed: req.body?.confirmed,
  });
  res.setHeader("Cache-Control", "private, no-store");
  if (!result.ok) return void sendServiceFailure(res, result);
  res.json(result.data);
}));

sourceDocumentsRouter.get("/:documentId", asyncRoute(async (req, res) => {
  try {
    const db = createServerSupabase();
    const userId = String(res.locals.userId ?? "");
    const workspace = await resolveWorkspaceFilter(db, userId, req.query.workspace);
    if (!workspace.ok) return sendWorkspaceFailure(res, workspace);
    const result = await getSourceDocument(db, {
      userId,
      documentId: String(req.params.documentId ?? ""),
      orgId:
        workspace.workspace && workspace.workspace !== PERSONAL_WORKSPACE
          ? workspace.workspace
          : null,
    });
    res.setHeader("Cache-Control", "private, no-store");
    if (result.ok) return res.json(result.document);
    if (result.kind === "not_found") {
      return res.status(404).json({ detail: result.detail });
    }
    if (result.kind === "credentials") {
      return res.status(400).json({ code: CONTEXTLEX_CONNECT_CODE, detail: result.detail });
    }
    return sendInternalError(res, result.error, 502);
  } catch (error) {
    // Obtaining the database handle is the only step outside the service's
    // own containment; keep it answering the same 502 rather than hanging.
    return sendInternalError(res, error, 502);
  }
}));

sourceDocumentsRouter.use(routerErrorHandler("[source-documents]"));
