import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTEXTLEX_URL,
  ARTICLE_TEXT,
  EXPRESSION,
  mcpCall,
} from "../../../__tests__/helpers/contextlexFixtures";

const mocks = vi.hoisted(() => ({
  onServer: vi.fn(),
  readText: vi.fn(),
  record: vi.fn(),
  enabled: vi.fn(),
}));
vi.mock("../../../lib/mcpConnectors", async (original) => ({
  ...(await original<typeof import("../../../lib/mcpConnectors")>()),
  executeMcpToolOnServer: mocks.onServer,
}));
vi.mock("../../../lib/personalOrgs", () => ({
  teamOrgIdOf: async (_db: unknown, orgId: string | null) => orgId,
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: mocks.record }));
vi.mock("../../../lib/legalSources", async (original) => ({
  ...(await original<typeof import("../../../lib/legalSources")>()),
  legalSourcesEnabledFor: mocks.enabled,
}));
vi.mock("../../documents/documents.service", () => ({ readStoredDocumentText: mocks.readText }));

import {
  REVIEW_NOT_CONFIRMED_CODE,
  REVIEW_TEXT_UNAVAILABLE_CODE,
  REVIEW_TOO_LARGE_CODE,
  REVIEW_TOO_MANY_CITATIONS_CODE,
  documentReviewOffered,
  reviewDocumentFoundations,
  reviewWordText,
} from "../sourceDocuments.reviewFoundations";
import { parseContextLexDocumentId } from "../sourceDocuments.contextlex";

const DOC = "11111111-1111-4111-8111-111111111111";
const WHOLE_TEXT = "Contrato. Conforme al artículo 47 de la Ley Ejemplo, el patrón puede rescindir.";
const ME = { userId: "user-1", userEmail: "ana@example.test" };

function rowDb(row: Record<string, unknown> | null, error: unknown = null) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }),
    }),
  } as never;
}
const stored = (over: Record<string, unknown> = {}) => ({
  revision: "r1",
  status: "ready",
  text: WHOLE_TEXT,
  textless_page_count: null,
  text_length: WHOLE_TEXT.length,
  ...over,
});
const answered = (payload: Record<string, unknown>) => ({
  content: "",
  call: mcpCall("review_foundations", { text: WHOLE_TEXT }, payload),
  event: { status: "ok" },
});
const citation = (over: Record<string, unknown> = {}) => ({
  id: 1,
  citation: { text: "artículo 47 de la Ley Ejemplo", article: "47", law_as_written: "Ley Ejemplo" },
  status: "verified",
  review: false,
  law: { official_title: "Ley Ejemplo" },
  version: { effective_from: "2024-01-01", differs_from_current: false },
  provision: { eid: "art_47", uri: `${EXPRESSION}/~art_47`, text: ARTICLE_TEXT },
  supports: { verdict: "yes", confidence: 0.93 },
  ...over,
});
const readableRow = { id: DOC, org_id: null, current_version_id: "v1", archived_at: null };

beforeEach(() => {
  vi.stubEnv("LITT_LEGAL_SOURCES", `contextlex-mx=${CONTEXTLEX_URL}`);
  mocks.onServer.mockReset();
  mocks.readText.mockReset().mockResolvedValue(stored());
  mocks.record.mockReset();
  mocks.enabled.mockReset().mockResolvedValue(true);
});

describe("«Revisar fundamentos» of a stored document", () => {
  it("reads and sends nothing until the person confirmed the notice", async () => {
    for (const confirmed of [undefined, false, "yes", 1]) {
      const result = await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed });
      expect(result).toMatchObject({ ok: false, kind: "validation", code: REVIEW_NOT_CONFIRMED_CODE });
    }
    expect(mocks.readText).not.toHaveBeenCalled();
    expect(mocks.onServer).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("sends the whole text with the person's own connection and returns each citation without its article text", async () => {
    mocks.onServer.mockResolvedValue(
      answered({
        citations: [
          citation(),
          citation({ id: 2, status: "misattributed", review: true, supports: { verdict: "no", confidence: 0.8 } }),
          citation({ id: 3, status: "not_found", review: true, provision: null, supports: null, law: null }),
        ],
        degraded: [],
      }),
    );
    const result = await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true });

    expect(mocks.onServer).toHaveBeenCalledWith(
      { userId: "user-1", orgId: null },
      expect.objectContaining({ toolName: "review_foundations", arguments: { text: WHOLE_TEXT }, userInitiated: true }),
      expect.anything(),
    );
    expect(result.ok && result.data).toMatchObject({ status: "reviewed", characters: WHOLE_TEXT.length, needs_review: 2, partial: false });
    const items = result.ok && result.data.status === "reviewed" ? result.data.citations : [];
    expect(items.map((item) => [item.status, item.verdict, item.review])).toEqual([
      ["verified", "yes", false],
      ["misattributed", "no", true],
      ["not_found", "not_checked", true],
    ]);
    expect(items[0]).toMatchObject({ law: "Ley Ejemplo", article: "47", version: { effective_from: "2024-01-01" }, confidence: 0.93 });
    // The panel opens the article by the id of the legal-source mechanism; no text is kept.
    expect(parseContextLexDocumentId(items[0].document_id as string)).toMatchObject({ connectorId: "connector-1", first: EXPRESSION, second: "art_47" });
    expect(items[2].document_id).toBeNull();
    expect(JSON.stringify(result)).not.toContain(ARTICLE_TEXT);
  });

  it("marks for review whatever ContextLex MX did not confirm, even if it did not flag it", async () => {
    mocks.onServer.mockResolvedValue(
      answered({ citations: [citation({ review: false, supports: { verdict: "doubtful", confidence: 0.4 } }), { status: "surprise" }], degraded: ["time_budget"] }),
    );
    const result = await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true });
    const data = result.ok && result.data.status === "reviewed" ? result.data : null;
    expect(data?.citations.map((item) => [item.status, item.review])).toEqual([["verified", true], ["ambiguous", true]]);
    expect(data?.partial).toBe(true);
  });

  it("records in the person's activity that the document was sent, with its size and no content", async () => {
    mocks.onServer.mockResolvedValue(answered({ citations: [citation()] }));
    await reviewDocumentFoundations(rowDb({ ...readableRow, org_id: "org-1" }), { ...ME, documentId: DOC, confirmed: true });
    expect(mocks.record).toHaveBeenCalledTimes(1);
    const [, event] = mocks.record.mock.calls[0];
    expect(event).toMatchObject({
      userId: "user-1",
      orgId: "org-1",
      documentId: DOC,
      action: "document.foundations_review_sent",
      surface: "document",
      detail: { source: "contextlex-mx", characters: WHOLE_TEXT.length },
    });
    expect(JSON.stringify(event)).not.toContain("Contrato");
    expect(JSON.stringify(event)).not.toContain(ARTICLE_TEXT);
  });

  it("refuses a document longer than ContextLex MX accepts, without cutting it", async () => {
    mocks.readText.mockResolvedValue(stored({ text_length: 250_001, text: "a".repeat(250_000) }));
    const result = await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true });
    expect(result).toMatchObject({ ok: false, kind: "unprocessable", code: REVIEW_TOO_LARGE_CODE });
    expect(mocks.onServer).not.toHaveBeenCalled();
    // The limit itself still goes.
    mocks.readText.mockResolvedValue(stored({ text_length: 250_000, text: "a".repeat(250_000) }));
    mocks.onServer.mockResolvedValue(answered({ citations: [] }));
    expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({ ok: true });
  });

  it("asks only for what the person may read now: an unreadable, missing or archived document is not found", async () => {
    mocks.readText.mockResolvedValue(null);
    expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await reviewDocumentFoundations(rowDb(null), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await reviewDocumentFoundations(rowDb({ ...readableRow, archived_at: "2026-01-01" }), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await documentReviewOffered(rowDb(null), { ...ME, documentId: DOC })).toMatchObject({ ok: false, kind: "not_found" });
    expect(mocks.onServer).not.toHaveBeenCalled();
  });

  it("says when the text of the document is not ready", async () => {
    for (const text of [stored({ status: "pending", text: null }), stored({ text: "  " })]) {
      mocks.readText.mockResolvedValue(text);
      expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({
        ok: false,
        kind: "conflict",
        code: REVIEW_TEXT_UNAVAILABLE_CODE,
      });
    }
    expect(mocks.onServer).not.toHaveBeenCalled();
  });

  it("is off, and sends nothing, when the workspace has legal sources off or the deployment has none", async () => {
    mocks.enabled.mockResolvedValue(false);
    expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await documentReviewOffered(rowDb(readableRow), { ...ME, documentId: DOC })).toEqual({ ok: true, data: { available: false } });
    mocks.enabled.mockResolvedValue(true);
    expect(await documentReviewOffered(rowDb(readableRow), { ...ME, documentId: DOC })).toEqual({ ok: true, data: { available: true } });
    vi.stubEnv("LITT_LEGAL_SOURCES", "");
    expect(await documentReviewOffered(rowDb(readableRow), { ...ME, documentId: DOC })).toEqual({ ok: true, data: { available: false } });
    expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({ ok: false, kind: "not_found" });
    expect(mocks.onServer).not.toHaveBeenCalled();
  });

  it("tells a person without a connection to connect, and records nothing because nothing was sent", async () => {
    mocks.onServer.mockResolvedValueOnce(null);
    mocks.onServer.mockResolvedValueOnce({ content: "", event: { status: "error", failure: "not_connected" } });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toEqual({
        ok: true,
        data: { status: "unavailable", failure: "not_connected" },
      });
    }
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("answers with the server's own failure when ContextLex MX fails, so the label is not the client's to remove", async () => {
    const failing = [
      [{ content: "", event: { status: "error", failure: "failed" } }, "failed"],
      [{ content: "", event: { status: "error", failure: "quota" } }, "quota"],
      [{ content: "", event: { status: "error", error: "an unknown fault" } }, "failed"],
      [answered({ summary: {} }), "failed"],
      [{ content: "", event: { status: "ok" }, call: { ...mcpCall("review_foundations", {}, {}), result: { content: [{ type: "text", text: "not json" }] } } }, "failed"],
    ] as const;
    for (const [answer, failure] of failing) {
      mocks.onServer.mockResolvedValueOnce(answer);
      expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toEqual({
        ok: true,
        data: { status: "unavailable", failure },
      });
    }
    mocks.onServer.mockRejectedValueOnce(new Error("db down"));
    expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toEqual({
      ok: true,
      data: { status: "unavailable", failure: "failed" },
    });
    // The text did go for the ones the service answered.
    expect(mocks.record).toHaveBeenCalled();
  });

  it("does not call a request ContextLex MX refuses for its own reason a failure of the service", async () => {
    mocks.onServer.mockResolvedValue({ content: "", event: { status: "error", error: "too_many_citations: limit is 150" } });
    expect(await reviewDocumentFoundations(rowDb(readableRow), { ...ME, documentId: DOC, confirmed: true })).toMatchObject({
      ok: false,
      kind: "unprocessable",
      code: REVIEW_TOO_MANY_CITATIONS_CODE,
    });
  });
});

describe("«Revisar fundamentos» of the document open in Word", () => {
  it("needs the confirmation, some text and the size ContextLex MX accepts before it sends anything", async () => {
    expect(await reviewWordText(rowDb(null), { ...ME, text: WHOLE_TEXT, confirmed: false })).toMatchObject({ ok: false, code: REVIEW_NOT_CONFIRMED_CODE });
    expect(await reviewWordText(rowDb(null), { ...ME, text: "   ", confirmed: true })).toMatchObject({ ok: false, kind: "validation" });
    expect(await reviewWordText(rowDb(null), { ...ME, text: 7, confirmed: true })).toMatchObject({ ok: false, kind: "validation" });
    expect(await reviewWordText(rowDb(null), { ...ME, text: "a".repeat(250_001), confirmed: true })).toMatchObject({ ok: false, code: REVIEW_TOO_LARGE_CODE });
    mocks.enabled.mockResolvedValue(false);
    expect(await reviewWordText(rowDb(null), { ...ME, text: WHOLE_TEXT, confirmed: true })).toMatchObject({ ok: false, kind: "not_found" });
    expect(mocks.onServer).not.toHaveBeenCalled();
  });

  it("sends the text from the personal workspace and records it as sent from Word", async () => {
    mocks.onServer.mockResolvedValue(answered({ citations: [citation()] }));
    const result = await reviewWordText(rowDb(null), { ...ME, text: WHOLE_TEXT, confirmed: true });
    expect(result.ok && result.data.status).toBe("reviewed");
    expect(mocks.onServer.mock.calls[0][0]).toEqual({ userId: "user-1", orgId: null });
    expect(mocks.enabled).toHaveBeenCalledWith(expect.anything(), "user-1", null);
    expect(mocks.record.mock.calls[0][1]).toMatchObject({ surface: "word", documentId: null, detail: { characters: WHOLE_TEXT.length } });
  });
});
