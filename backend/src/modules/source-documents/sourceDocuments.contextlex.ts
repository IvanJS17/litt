// ContextLex MX as a source provider.
//
// ContextLex MX is an MCP connector (one per person, authorized with the
// person's own account) whose `get_provision` returns one complete article and
// whose `get_jurisprudence` returns one complete tesis. Such a result becomes a
// citable source for the request (see sourceDocuments.providers.ts); the
// citation carries only this provider's document id and a few facts about how
// it was found, and the panel reads the text again through the viewer's own
// connection when it is opened.
//
// The server marks no result as cut off, so completeness is LiTT's call: a
// result is promoted only when LiTT received all of it (McpCallRecord.truncated
// is false), it parses, it carries the whole text and it answers exactly what
// was asked.

import { isDeepStrictEqual } from "node:util";
import {
  CONTEXTLEX_SOURCE_ID,
  configuredLegalSources,
  legalSourceForServerUrl,
  summarizeSearch,
} from "../../lib/legalSources";
import {
  executeMcpToolOnServer,
  type McpCallRecord,
} from "../../lib/mcpConnectors";
import { teamOrgIdOf } from "../../lib/personalOrgs";
import type { ExternalSource, SourceDocument } from "../../lib/sourceDocuments";
import type {
  SourceDocumentResult,
  SourceProvider,
  SourceProviderFetchArgs,
} from "./sourceDocuments.types";

export const CONTEXTLEX_PROVIDER_ID = "contextlex_mx";
export const CONTEXTLEX_CONNECT_CODE = "legal_source_not_connected";
export const CONTEXTLEX_CONNECT_DETAIL =
  "Connect ContextLex MX in Settings → Connectors to view this source.";

const PROVISION_TOOL = "get_provision";
const JURISPRUDENCE_TOOL = "get_jurisprudence";
/** The first half of the id of a tesis, where a provision has its expression. */
const JURISPRUDENCE_NAMESPACE = "jurisprudencia";
const MAX_SOURCE_TEXT_CHARS = 1_000_000;

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : null;
}
function text(value: unknown, max = 2_048): string | null {
  const result = typeof value === "string" ? value.trim() : "";
  return result && result.length <= max ? result : null;
}
function identifier(value: unknown): string | null {
  return typeof value === "string" &&
    value === value.trim() &&
    value.length > 0 &&
    value.length <= 2_048
    ? value
    : null;
}
function httpsUrl(value: unknown): string | null {
  const candidate = text(value);
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" && !url.username && !url.password ? candidate : null;
  } catch {
    return null;
  }
}

/**
 * A citation's stable id for a ContextLex source: the connector it was read
 * through plus two references, each length-prefixed so neither can be
 * confused with a separator. A provision is (expression URI, eId); a tesis is
 * ("jurisprudencia", registro digital).
 */
export function contextLexDocumentId(connectorId: string, first: string, second: string): string {
  return `mcp:${connectorId}:${first.length}:${first}:${second.length}:${second}`;
}

/** The references in an id from `contextLexDocumentId`, or null. */
export function parseContextLexDocumentId(
  documentId: string,
): { connectorId: string; first: string; second: string } | null {
  const match = /^mcp:([^:]+):(\d+):/.exec(documentId);
  if (!match) return null;
  const firstLength = Number(match[2]);
  let rest = documentId.slice(match[0].length);
  const first = rest.slice(0, firstLength);
  rest = rest.slice(firstLength);
  const second = /^:(\d+):/.exec(rest);
  if (!second) return null;
  const secondValue = rest.slice(second[0].length);
  if (
    first.length !== firstLength ||
    secondValue.length !== Number(second[1]) ||
    !identifier(first) ||
    !identifier(secondValue)
  ) {
    return null;
  }
  return { connectorId: match[1], first, second: secondValue };
}

function resultPayload(result: unknown): RecordValue | null {
  const root = record(result);
  const structured = record(root?.structuredContent);
  if (!root || ("structuredContent" in root && !structured)) return null;
  let payload = structured;
  for (const block of Array.isArray(root?.content) ? root.content : []) {
    const value = record(block);
    if (value?.type !== "text") continue;
    if (typeof value.text !== "string") return null;
    try {
      const parsed = record(JSON.parse(value.text));
      if (!parsed || (payload && !isDeepStrictEqual(payload, parsed))) return null;
      payload = parsed;
    } catch {
      return null;
    }
  }
  return payload;
}

/** A reference as people and models write it ("27", "art. 27", "27o", "3 bis"), folded for comparison. */
function foldReference(value: string): string {
  let folded = value.normalize("NFD").toLowerCase();
  folded = folded.split(/[\u0300-\u036f]/).join("");
  folded = folded.split("º").join("o").split("°").join("o");
  folded = folded.split(/\s+/).join("");
  for (const prefix of ["articulo", "art.", "art_", "art"]) {
    if (folded.startsWith(prefix)) {
      folded = folded.slice(prefix.length);
      break;
    }
  }
  return folded.endsWith("o") && /\d/.test(folded.slice(-2, -1)) ? folded.slice(0, -1) : folded;
}

/** Whether the provision the model asked for is the one the server returned. */
function sameProvision(asked: string, payload: RecordValue): boolean {
  const eid = identifier(payload.eid);
  const uri = identifier(payload.uri);
  const label = text(payload.label, 200);
  if (!eid) return false;
  if (asked === eid || (uri !== null && asked === uri)) return true;
  const wanted = foldReference(asked);
  return wanted === foldReference(eid) || (label !== null && wanted === foldReference(label));
}

function sameInstrument(asked: string, payload: RecordValue): boolean {
  return ["work", "expression", "instrument_id"].some((key) => identifier(payload[key]) === asked);
}

function provisionTitle(payload: RecordValue, eid: string): string {
  const label = text(payload.label, 200) ?? eid;
  const article = /^art/i.test(label) || payload.kind !== "article" ? label : `Artículo ${label}`;
  const work = identifier(payload.work);
  // work is /akn/mx/act/<kind>/<date>/<short title>: the short title is last.
  const short = work?.split("/").filter(Boolean).at(-1);
  return short && !/^[\d-]+$/.test(short) ? `${article} — ${short.split("-").join(" ").toUpperCase()}` : article;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item): item is string => typeof item === "string" && item.length <= 200);
  return items.length ? items.slice(0, 20) : undefined;
}

function extractProvision(call: McpCallRecord, payload: RecordValue): ExternalSource | null {
  const asked = {
    instrument: identifier(call.arguments.instrument),
    provision: identifier(call.arguments.provision),
  };
  const expression = identifier(payload.expression);
  const eid = identifier(payload.eid);
  const body =
    typeof payload.full_text === "string" &&
    payload.full_text.trim() &&
    payload.full_text.length <= MAX_SOURCE_TEXT_CHARS
      ? payload.full_text
      : null;
  // A repealed article, or one the source holds only by its label, can be
  // read but not cited as text.
  if (!asked.instrument || !asked.provision || !expression || !eid || !body) return null;
  // ContextLex marks only these two as not citable in force; any other value
  // is kept but flagged below, never silently accepted as verified.
  // The contract sends `provision_state` as `{ status, reason }`.
  const state = payload.provision_state;
  const status = state && typeof state === "object" ? (state as { status?: unknown }).status : undefined;
  if (status === "repealed" || status === "no_source_text") return null;
  const unknownState = state !== undefined && state !== null;
  if (!sameInstrument(asked.instrument, payload) || !sameProvision(asked.provision, payload)) {
    return null;
  }

  const official = httpsUrl(payload.official_publication_url);
  const link = official ?? httpsUrl(payload.source_url);
  const effectiveFrom = text(payload.effective_from, 40);
  const sourceWarnings = stringList(payload.warnings);
  const warnings = unknownState ? [...(sourceWarnings ?? []), "estado no reconocido"] : sourceWarnings;
  const documentId = contextLexDocumentId(call.connectorId, expression, eid);
  const title = provisionTitle(payload, eid);
  const document: SourceDocument = {
    document_id: documentId,
    title,
    type: "legislation",
    legal_source: {
      source: CONTEXTLEX_SOURCE_ID,
      kind: "provision",
      searched: summarizeSearch(call.arguments),
      ...(identifier(payload.work) ? { work: identifier(payload.work) as string } : {}),
      eid,
      ...(identifier(call.arguments.as_of) ? { as_of: identifier(call.arguments.as_of) as string } : {}),
      consulted_at: new Date().toISOString(),
      effective_from: effectiveFrom,
      effective_to: text(payload.effective_to, 40),
      published_at: text(payload.published_at, 40),
      // Never "in force" without an accredited date.
      validity_unaccredited:
        unknownState || !effectiveFrom || warnings?.includes("observed_without_effective_from") === true,
      official_link: official !== null,
      ...(warnings ? { warnings } : {}),
    },
    metadata: [],
    quotes: [],
    ...(link ? { actions: [{ type: "link" as const, url: link }] } : {}),
    // The body is not part of the document: it is read again when it opens.
    subdocuments: [{ document_id: `${documentId}:text`, title, type: "html" }],
  };
  return { text: body, document };
}

function extractJurisprudence(call: McpCallRecord, payload: RecordValue): ExternalSource | null {
  const asked = call.arguments.registro_digital;
  const registro = payload.registro_digital;
  const rubro = text(payload.rubro, 2_000);
  const texto = typeof payload.texto === "string" && payload.texto.trim() ? payload.texto : null;
  if (typeof asked !== "number" || !Number.isInteger(asked) || asked < 1) return null;
  if (registro !== asked || !rubro || !texto) return null;
  const precedentes =
    typeof payload.precedentes === "string" && payload.precedentes.trim()
      ? payload.precedentes
      : null;
  const body = [rubro, texto, precedentes].filter(Boolean).join("\n\n");
  if (body.length > MAX_SOURCE_TEXT_CHARS) return null;

  const source = record(payload.source);
  const link = httpsUrl(source?.official_url);
  const documentId = contextLexDocumentId(call.connectorId, JURISPRUDENCE_NAMESPACE, String(asked));
  const title = rubro.length > 160 ? `${rubro.slice(0, 157)}…` : rubro;
  const document: SourceDocument = {
    document_id: documentId,
    title,
    type: "case",
    legal_source: {
      source: CONTEXTLEX_SOURCE_ID,
      kind: "jurisprudence",
      searched: summarizeSearch(call.arguments),
      consulted_at: new Date().toISOString(),
      published_at: text(payload.published_at, 40),
      official_link: link !== null,
    },
    metadata: [],
    quotes: [],
    ...(link ? { actions: [{ type: "link" as const, url: link }] } : {}),
    subdocuments: [{ document_id: `${documentId}:text`, title, type: "html" }],
  };
  return { text: body, document };
}

/**
 * Accept only complete, identity-bound documents from the configured
 * ContextLex MX server. The body travels in `text`, not in the panel
 * document, so a citation never carries it.
 */
export function extractContextLexSource(call: McpCallRecord): ExternalSource | null {
  if (legalSourceForServerUrl(call.serverUrl)?.id !== CONTEXTLEX_SOURCE_ID) return null;
  if (call.truncated || record(call.result)?.isError === true) return null;
  if (call.toolName !== PROVISION_TOOL && call.toolName !== JURISPRUDENCE_TOOL) return null;
  const payload = resultPayload(call.result);
  if (!payload) return null;
  return call.toolName === PROVISION_TOOL
    ? extractProvision(call, payload)
    : extractJurisprudence(call, payload);
}

async function fetchDocument(args: SourceProviderFetchArgs): Promise<SourceDocumentResult> {
  const reference = parseContextLexDocumentId(args.documentId);
  if (!reference) return { ok: false, kind: "not_found", detail: "Document not found" };
  const source = configuredLegalSources().find(
    (candidate) => candidate.id === CONTEXTLEX_SOURCE_ID,
  );
  if (!source) return { ok: false, kind: "not_found", detail: "Document not found" };
  const owner = { userId: args.userId, orgId: await teamOrgIdOf(args.db, args.orgId) };
  const isTesis = reference.first === JURISPRUDENCE_NAMESPACE;
  const registro = Number(reference.second);
  if (isTesis && !(Number.isInteger(registro) && registro >= 1)) {
    return { ok: false, kind: "not_found", detail: "Document not found" };
  }
  const result = await executeMcpToolOnServer(
    owner,
    {
      serverUrl: source.url,
      toolName: isTesis ? JURISPRUDENCE_TOOL : PROVISION_TOOL,
      arguments: isTesis
        ? { registro_digital: registro }
        : { instrument: reference.first, provision: reference.second },
      preferConnectorId: reference.connectorId,
    },
    args.db,
  );
  if (!result) {
    return { ok: false, kind: "credentials", detail: CONTEXTLEX_CONNECT_DETAIL };
  }
  if (result.event.failure === "not_connected") {
    return { ok: false, kind: "credentials", detail: CONTEXTLEX_CONNECT_DETAIL };
  }
  const fetched =
    result.event.status === "ok" && result.call ? extractContextLexSource(result.call) : null;
  // The same article under another connector is the same article: the id the
  // citation was saved under is the one that must come back.
  const served = fetched ? parseContextLexDocumentId(fetched.document.document_id) : null;
  if (!fetched || served?.first !== reference.first || served.second !== reference.second) {
    return { ok: false, kind: "error", error: new Error("ContextLex MX source unavailable") };
  }
  return {
    ok: true,
    document: {
      ...fetched.document,
      document_id: args.documentId,
      subdocuments: fetched.document.subdocuments?.map((subdocument) => ({
        ...subdocument,
        document_id: `${args.documentId}:text`,
        text: fetched.text,
      })),
    },
  };
}

export const contextLexSourceProvider: SourceProvider = {
  id: CONTEXTLEX_PROVIDER_ID,
  // The whole `mcp:` namespace is this provider's: a malformed id is still
  // not an upload, so it fails closed as not found rather than falling
  // through to the uploaded-document paths.
  ownsDocumentId: (documentId) => documentId.startsWith("mcp:"),
  quoteVerification: "exact",
  fetch: fetchDocument,
  fromMcpCall: extractContextLexSource,
};
