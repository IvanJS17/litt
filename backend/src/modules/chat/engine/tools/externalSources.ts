// Provider-backed sources inside one assistant request.
//
// A connector tool can return a complete document (an article of a law, a
// tesis). The source-documents module recognises it; this file gives it a
// place in the request's document store so the model can read, search and cite
// it like an attachment. Nothing is persisted: citations carry the provider's
// document id and the panel reads the text again from the provider.

import type { ExternalSource } from "../../../../lib/sourceDocuments";
import type { DocIndex, DocStore } from "../types";

/**
 * Registers a source for this request and returns its `doc-N` handle. A
 * source already registered under the same provider document id keeps its
 * handle, with the newer text.
 */
export function registerExternalSource(
  source: ExternalSource,
  docIndex: DocIndex,
  docStore: DocStore,
): string {
  let handle = Object.entries(docIndex).find(
    ([, document]) => document.document_id === source.document.document_id,
  )?.[0];
  if (!handle) {
    let index = Object.keys(docIndex).length;
    while (docIndex[`doc-${index}`] || docStore.has(`doc-${index}`)) index++;
    handle = `doc-${index}`;
  }
  docIndex[handle] = {
    document_id: source.document.document_id,
    filename: source.document.title,
  };
  docStore.set(handle, {
    storage_path: "",
    file_type: "text/plain",
    filename: source.document.title,
    inline_text: source.text,
    external_source: source.document,
  });
  return handle;
}

/**
 * The one exact-match rule for a provider that verifies quotes verbatim: the
 * quote, as the model wrote it, occurs in the canonical text. No whitespace or
 * punctuation tolerance, so a changed legal quotation never passes.
 */
export function quoteOccursVerbatim(text: string, quote: string): boolean {
  return !!quote.trim() && text.includes(quote);
}

/** Appended, outside the fence, to a connector result that carried a citable source. */
export function externalSourceCitationHint(handle: string): string {
  return `\n\nThis result is a complete source document, available in this chat as doc_id "${handle}". Cite it with that doc_id and quotes copied exactly from its text.`;
}

/** Appended to a source's result that LiTT received only in part. */
export const EXTERNAL_SOURCE_PARTIAL_HINT =
  "\n\nThis result was cut off before its end, so it is not a complete source and cannot be cited: say that the text is partial and do not quote it.";

/** Appended when a legal source could not answer: the answer is not verified. */
export const EXTERNAL_SOURCE_FAILED_HINT =
  "\n\nThe legal source did not answer. The reply will carry a notice that it is not verified: do not claim that anything was verified, in force or official, and do not cite from this source in this reply.";
