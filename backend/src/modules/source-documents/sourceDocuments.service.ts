// Facade of the source-documents module.
//
// Behind sourceDocuments.routes.ts and the chat engine. Provider-backed
// source documents (ContextLex MX provisions and tesis) are read again by the
// provider that owns the opaque id; the registry in
// sourceDocuments.providers.ts is the one place a provider is named. Service
// code takes an explicit Supabase client (`db`) plus request-derived
// primitives and RETURNS typed results; it never touches req/res.

export type {
  SourceDocumentResult,
  SourceProvider,
  SourceProviderFetchArgs,
} from "./sourceDocuments.types";
export {
  externalSourceFromMcpCall,
  getSourceDocument,
  isExternalSourceDocumentId,
  sourceProviderFor,
} from "./sourceDocuments.providers";
export {
  CONTEXTLEX_CONNECT_CODE,
  CONTEXTLEX_CONNECT_DETAIL,
  parseContextLexDocumentId,
} from "./sourceDocuments.contextlex";
export {
  REVIEW_NOT_CONFIRMED_CODE,
  REVIEW_TEXT_UNAVAILABLE_CODE,
  REVIEW_TOO_LARGE_CODE,
  REVIEW_TOO_MANY_CITATIONS_CODE,
  documentReviewOffered,
  reviewDocumentFoundations,
  reviewFoundationsOffered,
  reviewWordText,
} from "./sourceDocuments.reviewFoundations";
