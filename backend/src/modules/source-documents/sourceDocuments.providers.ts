// The source-provider registry and the lookups built on it.
//
// Adding a provider means adding one implementation file and listing it here:
// the panel endpoint and the chat engine's citation checks consult this list
// rather than naming providers.

import type { McpCallRecord } from "../../lib/mcpConnectors";
import type { ExternalSource, SourceDocument } from "../../lib/sourceDocuments";
import { contextLexSourceProvider } from "./sourceDocuments.contextlex";
import type {
  SourceDocumentResult,
  SourceProvider,
  SourceProviderFetchArgs,
} from "./sourceDocuments.types";

export const SOURCE_PROVIDERS: readonly SourceProvider[] = [contextLexSourceProvider];

/** The provider that issued an opaque source-document id, if any. */
export function sourceProviderFor(documentId: string): SourceProvider | null {
  return SOURCE_PROVIDERS.find((provider) => provider.ownsDocumentId(documentId)) ?? null;
}

/**
 * Whether an id names a provider-backed source rather than an uploaded
 * document. Such an id can be cited only through a source read during the
 * same request: there is no stored text to verify a quote against otherwise.
 */
export function isExternalSourceDocumentId(documentId: string): boolean {
  return sourceProviderFor(documentId) !== null;
}

/**
 * A complete document carried in a successful connector call, from whichever
 * provider recognises the call. Providers bind the document to the configured
 * server and the requested identity, so an unrelated server cannot plant a
 * citable source.
 */
export function externalSourceFromMcpCall(call: McpCallRecord): ExternalSource | null {
  for (const provider of SOURCE_PROVIDERS) {
    const source = provider.fromMcpCall?.(call);
    if (source) return { ...source, document: stamped(source.document, provider) };
  }
  return null;
}

/** The panel document with its provider's identity, so the client needs no id rules. */
function stamped(document: SourceDocument, provider: SourceProvider): SourceDocument {
  return {
    ...document,
    provider: provider.id,
    quote_verification: provider.quoteVerification,
  };
}

// Concurrent requests for the same document by the same person in the same
// workspace share one provider fetch; the entry is dropped as soon as it settles.
const documentFetches = new Map<string, Promise<SourceDocumentResult>>();

/**
 * Read an opaque source-document id again from the provider that owns it,
 * through the person's own connection in the workspace they opened it from.
 * Nothing is cached: another person, or another workspace, asks again with
 * their own account.
 */
export async function getSourceDocument(
  db: SourceProviderFetchArgs["db"],
  args: { userId: string; documentId: string; orgId?: string | null },
): Promise<SourceDocumentResult> {
  const provider = sourceProviderFor(args.documentId);
  if (!provider) {
    return { ok: false, kind: "not_found", detail: "Document not found" };
  }
  const orgId = args.orgId ?? null;
  const fetchKey = `${provider.id}:${args.userId}:${orgId ?? "personal"}:${args.documentId}`;
  let request = documentFetches.get(fetchKey);
  if (!request) {
    request = provider
      .fetch({ db, userId: args.userId, documentId: args.documentId, orgId })
      .then((result): SourceDocumentResult =>
        result.ok ? { ok: true, document: stamped(result.document, provider) } : result,
      )
      .catch((error: unknown): SourceDocumentResult => ({ ok: false, kind: "error", error }))
      .finally(() => documentFetches.delete(fetchKey));
    documentFetches.set(fetchKey, request);
  }
  return request;
}
