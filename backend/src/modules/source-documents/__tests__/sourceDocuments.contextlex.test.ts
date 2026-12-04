import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARTICLE_TEXT,
  CONTEXTLEX_URL,
  EXPRESSION,
  FULL_TEXT,
  OFFICIAL_URL,
  jurisprudencePayload,
  mcpCall,
  mcpResult,
  provisionPayload,
} from "../../../__tests__/helpers/contextlexFixtures";

const mocks = vi.hoisted(() => ({ onServer: vi.fn() }));
vi.mock("../../../lib/mcpConnectors", async (original) => ({
  ...(await original<typeof import("../../../lib/mcpConnectors")>()),
  executeMcpToolOnServer: mocks.onServer,
}));
vi.mock("../../../lib/personalOrgs", () => ({
  teamOrgIdOf: async (_db: unknown, orgId: string | null) => orgId,
}));

import {
  contextLexDocumentId,
  extractContextLexSource,
  parseContextLexDocumentId,
} from "../sourceDocuments.contextlex";
import { externalSourceFromMcpCall, getSourceDocument } from "../sourceDocuments.service";

const ASKED = { instrument: EXPRESSION, provision: "47" };

beforeEach(() => {
  vi.stubEnv("LITT_LEGAL_SOURCES", `contextlex-mx=${CONTEXTLEX_URL}`);
  mocks.onServer.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("ContextLex MX provision as a citable source", () => {
  it("accepts a complete answer, keeps the text out of the document and links the official publication", () => {
    const source = extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload()));
    expect(source?.text).toBe(FULL_TEXT);
    const doc = source!.document;
    expect(doc.type).toBe("legislation");
    expect(doc.actions).toEqual([{ type: "link", url: OFFICIAL_URL }]);
    expect(doc.legal_source).toMatchObject({
      source: "contextlex-mx",
      kind: "provision",
      searched: `${EXPRESSION} · 47`,
      effective_from: "2024-01-01",
      validity_unaccredited: false,
      official_link: true,
    });
    // The citation knows where the text is, never the text.
    expect(JSON.stringify(doc)).not.toContain(ARTICLE_TEXT);
    expect(doc.subdocuments?.[0]).not.toHaveProperty("text");
    expect(parseContextLexDocumentId(doc.document_id)).toMatchObject({ first: EXPRESSION, second: "art_47" });
  });

  it("titles the provision with the article label and the law's short title, not a path segment", () => {
    const doc = extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload()))!.document;
    expect(doc.title).toBe("Artículo 47 — LEJ");
    expect(doc.subdocuments?.[0].title).toBe("Artículo 47 — LEJ");
  });

  it("keeps a provision with an unrecognised state but marks it «estado no reconocido» and never in force", () => {
    for (const state of ["suspended", 7, {}, "repealed", { status: "suspended", reason: "x" }]) {
      const doc = extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload({ provision_state: state })))?.document;
      expect(doc).toBeDefined();
      expect(doc!.legal_source?.warnings).toContain("estado no reconocido");
      expect(doc!.legal_source?.validity_unaccredited).toBe(true);
    }
    const plain = extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload()))!.document;
    expect(plain.legal_source?.warnings).toBeUndefined();
  });

  it("refuses an answer that is not the article asked for", () => {
    const wrongProvision = mcpCall("get_provision", { ...ASKED, provision: "48" }, provisionPayload());
    const wrongInstrument = mcpCall("get_provision", { ...ASKED, instrument: "/akn/mx/act/otra" }, provisionPayload());
    expect(extractContextLexSource(wrongProvision)).toBeNull();
    expect(extractContextLexSource(wrongInstrument)).toBeNull();
    for (const asked of ["art_47", "art. 47", "47o", `${EXPRESSION}/~art_47`]) {
      expect(extractContextLexSource(mcpCall("get_provision", { ...ASKED, provision: asked }, provisionPayload()))).not.toBeNull();
    }
  });

  it("does not promote a result LiTT did not receive whole, or without its text", () => {
    expect(extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload(), { truncated: true }))).toBeNull();
    expect(extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload({ full_text: " " })))).toBeNull();
    for (const status of ["repealed", "no_source_text"]) {
      const state = { status, reason: "La fuente la declara derogada." };
      expect(extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload({ provision_state: state })))).toBeNull();
    }
    const mismatch = mcpCall("get_provision", ASKED, provisionPayload());
    (mismatch.result as { structuredContent: unknown }).structuredContent = provisionPayload({ full_text: "otro" });
    expect(extractContextLexSource(mismatch)).toBeNull();
  });

  it("calls a link official only when the answer gives the official publication", () => {
    const fallback = extractContextLexSource(
      mcpCall("get_provision", ASKED, provisionPayload({ official_publication_url: null, source_url: "https://example.org/snapshot.pdf" })),
    );
    expect(fallback?.document.actions).toEqual([{ type: "link", url: "https://example.org/snapshot.pdf" }]);
    expect(fallback?.document.legal_source?.official_link).toBe(false);
    const insecure = extractContextLexSource(
      mcpCall("get_provision", ASKED, provisionPayload({ official_publication_url: "http://x.test/a", source_url: null })),
    );
    expect(insecure?.document.actions).toBeUndefined();
    expect(insecure?.document.legal_source?.official_link).toBe(false);
  });

  it("does not claim a validity date the source did not accredit", () => {
    const observed = extractContextLexSource(
      mcpCall("get_provision", ASKED, provisionPayload({ effective_from: null, warnings: ["observed_without_effective_from"] })),
    );
    expect(observed?.document.legal_source).toMatchObject({ validity_unaccredited: true, effective_from: null });
  });

  it("ignores a server that is not the configured address", () => {
    expect(extractContextLexSource(mcpCall("get_provision", ASKED, provisionPayload(), { serverUrl: "https://other.test/mcp" }))).toBeNull();
    expect(extractContextLexSource(mcpCall("search_legislation", ASKED, provisionPayload()))).toBeNull();
  });

  it("makes a tesis citable only for the registro asked for", () => {
    const ok = externalSourceFromMcpCall(mcpCall("get_jurisprudence", { registro_digital: 2031234 }, jurisprudencePayload()));
    expect(ok?.document).toMatchObject({ type: "case", provider: "contextlex_mx", quote_verification: "exact" });
    expect(ok?.document.actions).toEqual([{ type: "link", url: "https://sjf2.scjn.gob.mx/detalle/tesis/2031234" }]);
    expect(ok?.text).toContain("El aviso de rescisión debe contener");
    expect(extractContextLexSource(mcpCall("get_jurisprudence", { registro_digital: 1 }, jurisprudencePayload()))).toBeNull();
  });

  it("ids keep their parts apart whatever characters they hold", () => {
    const id = contextLexDocumentId("c1", "a:b", "9:x");
    expect(parseContextLexDocumentId(id)).toEqual({ connectorId: "c1", first: "a:b", second: "9:x" });
    expect(parseContextLexDocumentId("mcp:c1:5:ab:3:x")).toBeNull();
  });
});

describe("opening a citation again", () => {
  const citedId = contextLexDocumentId("connector-1", EXPRESSION, "art_47");
  const answer = (overrides: Record<string, unknown> = {}) => ({
    content: "",
    event: { status: "ok" },
    call: mcpCall("get_provision", { instrument: EXPRESSION, provision: "art_47" }, provisionPayload(), overrides),
  });

  it("reads the text with the viewer's own connection in the workspace it was opened from", async () => {
    mocks.onServer.mockResolvedValue(answer());
    const result = await getSourceDocument({} as never, { userId: "user-2", documentId: citedId, orgId: "org-9" });
    expect(result.ok).toBe(true);
    expect(mocks.onServer.mock.calls[0][0]).toEqual({ userId: "user-2", orgId: "org-9" });
    expect(mocks.onServer.mock.calls[0][1]).toMatchObject({
      toolName: "get_provision",
      arguments: { instrument: EXPRESSION, provision: "art_47" },
      preferConnectorId: "connector-1",
    });
    if (result.ok) {
      expect(result.document.document_id).toBe(citedId);
      expect(result.document.subdocuments?.[0].text).toBe(FULL_TEXT);
    }
  });

  it("asks again for each person and each opening: nothing is shared or kept", async () => {
    mocks.onServer.mockImplementation(async () => answer());
    await getSourceDocument({} as never, { userId: "user-1", documentId: citedId, orgId: null });
    await getSourceDocument({} as never, { userId: "user-2", documentId: citedId, orgId: null });
    await getSourceDocument({} as never, { userId: "user-1", documentId: citedId, orgId: null });
    expect(mocks.onServer.mock.calls.map((call) => call[0])).toEqual([
      { userId: "user-1", orgId: null },
      { userId: "user-2", orgId: null },
      { userId: "user-1", orgId: null },
    ]);
  });

  it("says to connect ContextLex MX when the person has no connection, and fails visibly otherwise", async () => {
    mocks.onServer.mockResolvedValue(null);
    expect(await getSourceDocument({} as never, { userId: "u", documentId: citedId })).toMatchObject({ ok: false, kind: "credentials" });
    mocks.onServer.mockResolvedValue({ content: "", event: { status: "error", failure: "not_connected" } });
    expect(await getSourceDocument({} as never, { userId: "u", documentId: citedId })).toMatchObject({ ok: false, kind: "credentials" });
    mocks.onServer.mockResolvedValue({ content: "", event: { status: "error", failure: "failed" } });
    expect(await getSourceDocument({} as never, { userId: "u", documentId: citedId })).toMatchObject({ ok: false, kind: "error" });
  });

  it("will not show a different article than the one cited", async () => {
    mocks.onServer.mockResolvedValue({
      content: "",
      event: { status: "ok" },
      call: mcpCall("get_provision", { instrument: EXPRESSION, provision: "art_47" }, provisionPayload({ eid: "art_47" }), {}),
    });
    const other = contextLexDocumentId("connector-1", EXPRESSION, "art_99");
    expect(await getSourceDocument({} as never, { userId: "u", documentId: other })).toMatchObject({ ok: false, kind: "error" });
    void mcpResult;
  });
});
