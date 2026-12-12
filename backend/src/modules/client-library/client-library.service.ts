/**
 * Facade of the client-library module: the document versions a lawyer of a
 * retainer matter marks as "for the client", listed and recorded
 * insert-only (docs/client-library.md).
 */

export { getClientLibrary } from "./client-library.read";
export { markClientLibraryDocument, unmarkClientLibraryDocument } from "./client-library.write";
