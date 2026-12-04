import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTEXTLEX_URL, EXPRESSION, WORK } from "../../../../__tests__/helpers/contextlexFixtures";

const mocks = vi.hoisted(() => ({ onServer: vi.fn() }));
vi.mock("../../../../lib/personalOrgs", () => ({ teamOrgIdOf: async (_db: unknown, orgId: string | null) => orgId }));
vi.mock("../../../../lib/mcpConnectors", async (original) => ({
  ...(await original<typeof import("../../../../lib/mcpConnectors")>()),
  executeMcpToolOnServer: mocks.onServer,
}));

import { MAX_CHECKS_PER_TURN, checkLegalSourceCitations, classifyValidation } from "../legalSourceChecks";
import { contextLexDocumentId } from "../../../source-documents/sourceDocuments.contextlex";

function citation(eid: string, extra: Record<string, unknown> = {}) {
  return {
    type: "citation_data",
    kind: "document",
    ref: 1,
    filename: `Artículo ${eid} — ley ejemplo`,
    document: {
      document_id: contextLexDocumentId("connector-1", EXPRESSION, eid),
      title: `Artículo ${eid} — ley ejemplo`,
      type: "legislation",
      provider: "contextlex_mx",
      legal_source: { source: "contextlex-mx", kind: "provision", consulted_at: "2026-12-03T00:00:00Z", work: WORK, eid, ...extra },
    },
  };
}
const answer = (payload: Record<string, unknown>) => ({
  content: "",
  event: { status: "ok" },
  call: { result: { structuredContent: payload, content: [] } },
});
const run = (citations: unknown[]) =>
  checkLegalSourceCitations({ citations, userId: "user-1", orgId: null, db: {} as never });
const checkOf = (result: { citations: unknown[] }, index = 0) =>
  ((result.citations[index] as { document: { legal_source: { check: string } } }).document.legal_source.check);

beforeEach(() => {
  vi.stubEnv("LITT_LEGAL_SOURCES", `contextlex-mx=${CONTEXTLEX_URL}`);
  mocks.onServer.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("the check at the end of the turn", () => {
  it("asks the source about every provision cited, whatever the model called", async () => {
    mocks.onServer.mockResolvedValue(answer({ status: "valid", instrument: "Ley Ejemplo del Trabajo" }));
    const result = await run([citation("art_47"), citation("art_47"), citation("art_48")]);
    expect(mocks.onServer).toHaveBeenCalledTimes(2);
    expect(mocks.onServer.mock.calls[0][1]).toMatchObject({
      toolName: "validate_citation",
      arguments: { instrument: WORK, provision: "art_47" },
      preferConnectorId: "connector-1",
    });
    expect(checkOf(result)).toBe("valid");
    // The source's own name for the law fills the citation's title.
    expect((result.citations[0] as { document: { title: string } }).document.title).toBe("Artículo art_47, Ley Ejemplo del Trabajo");
  });

  it("marks a repealed provision, one without text and one not found", async () => {
    expect(classifyValidation({ status: "not_found", reason: "provision_repealed" })?.check).toBe("repealed");
    expect(classifyValidation({ status: "not_found", reason: "instrument_repealed" })?.check).toBe("repealed");
    expect(classifyValidation({ status: "not_found", reason: "provision_without_text" })?.check).toBe("without_text");
    expect(classifyValidation({ status: "not_found", reason: "provision_not_found" })?.check).toBe("not_found");
    expect(classifyValidation({ status: "weird" })).toBeNull();
    mocks.onServer.mockResolvedValue(answer({ status: "not_found", reason: "provision_repealed" }));
    expect(checkOf(await run([citation("art_47")]))).toBe("repealed");
  });

  it("leaves the citation unchecked and reports the failure when the source does not answer", async () => {
    mocks.onServer.mockResolvedValue({ content: "", event: { status: "error", failure: "failed", legal_source: "contextlex-mx" } });
    const result = await run([citation("art_47")]);
    expect(checkOf(result)).toBe("unchecked");
    expect(result.failures).toEqual([expect.objectContaining({ failure: "failed" })]);
    mocks.onServer.mockRejectedValue(new Error("boom"));
    expect(checkOf(await run([citation("art_50")]))).toBe("unchecked");
  });

  it("checks no more than a bounded number of provisions in one turn", async () => {
    mocks.onServer.mockResolvedValue(answer({ status: "valid" }));
    const many = Array.from({ length: MAX_CHECKS_PER_TURN + 3 }, (_, index) => citation(`art_${index + 1}`));
    const result = await run(many);
    expect(mocks.onServer).toHaveBeenCalledTimes(MAX_CHECKS_PER_TURN);
    expect(checkOf(result, MAX_CHECKS_PER_TURN)).toBe("unchecked");
  });

  it("leaves other citations as they are", async () => {
    const upload = { type: "citation_data", kind: "document", document: { document_id: "doc-uuid", title: "contrato.docx" } };
    expect((await run([upload])).citations).toEqual([upload]);
    expect(mocks.onServer).not.toHaveBeenCalled();
  });
});
