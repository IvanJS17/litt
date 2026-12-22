import express from "express";
import JSZip from "jszip";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";
import type { DbJob } from "../../../lib/dbq/types";

// Deeds: LandingAI Extract as the source of «Datos clave», and the summary as a PDF. LandingAI is a stubbed
// `fetch`, the model and the converter are mocks: nothing real is called.
const mocks = vi.hoisted(() => ({
  access: vi.fn(), readable: vi.fn(), active: vi.fn(), enqueue: vi.fn(), complete: vi.fn(), scanKey: vi.fn(),
  toPdf: vi.fn(), db: { current: null as unknown },
}));
vi.mock("../../../lib/firmKeyJobs", () => ({ reserveIfModelOnFirmKey: async () => ({ ok: true }) }));
vi.mock("../../../lib/access", () => ({ ensureDocAccess: mocks.access, keepReadableDerived: mocks.readable }));
vi.mock("../../../lib/documentVersions", () => ({ loadActiveVersion: mocks.active }));
vi.mock("../../../lib/trainingRelease", () => ({ assertVersionReleasable: async () => ({ ok: true }) }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueue }));
vi.mock("../../../lib/authorizationEpoch", () => ({ readAuthorizationStamp: async () => ({}), assertAuthorizationStamp: async () => undefined }));
vi.mock("../../../lib/confirmedEmail", () => ({ currentConfirmedEmail: async () => "a@example.test" }));
vi.mock("../../../lib/documentTextCache", () => ({ loadVersionTextState: async () => ({ text: TEXT }), cachedTextForModel: (s: { text: string }) => s.text }));
vi.mock("../../../lib/llm", () => ({ completeText: mocks.complete }));
vi.mock("../../../lib/ocr/key", () => ({ resolveScanKey: mocks.scanKey }));
vi.mock("../../../lib/convert", () => ({ docxToPdf: mocks.toPdf, ConversionError: class extends Error {} }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => mocks.db.current }));
vi.mock("../../../middleware/auth", () => ({
  requireAuth: (_req: unknown, res: { locals: Record<string, string> }, next: () => void) => { res.locals.userId = "u1"; next(); },
}));
vi.mock("../../documents/documents.service", () => ({ getScanReadingState: vi.fn(), requestScanReading: vi.fn() }));
vi.mock("../../tabular/tabular.service", async () => ({
  savedTabularModel: async () => "claude-sonnet-5-5",
  validateSelectedModel: async () => ({ ok: true, model: "claude-sonnet-5-5", apiKeys: {} }),
  createTextQuoteCheck: (await vi.importActual<typeof import("../../tabular/tabular.citationSupport")>("../../tabular/tabular.citationSupport")).createTextQuoteCheck,
}));
import { handleDocumentSummary, requestDocumentSummary } from "../summaries.generate";
import { summariesRouter } from "../summaries.routes";

const PAGE_1 = "Escritura pública número 4,872, volumen 12, otorgada ante el notario Julio Paz Ríos.";
const PAGE_2 = "Comparece Ana Soto Vega, por su propio derecho, con RFC SOVA800101AB1, a vender.";
const TEXT = `[Page 1]\n${PAGE_1}\n[Page 2]\n${PAGE_2}`;
const answer = (kind: string) => JSON.stringify({
  document_kind: kind,
  about: [{ text: "Escritura de compraventa.", citations: [{ page: 1, quote: "Escritura pública número 4,872" }] }],
  key_data: [{ field: "instrument", label: null, value: "4,872 (según el modelo)", citation: { page: 1, quote: "número 4,872" } }],
  points: [{ section: null, title: "Venta", text: "Ana Soto vende.", citations: [{ page: 2, quote: "a vender" }] }],
});

/** Extract's answer for the Markdown it was sent: each value with the range where it stands, in code points. */
function extraction(markdown: string) {
  const leaf = (value: string | null) => {
    const start = value === null ? -1 : markdown.indexOf(value);
    return { value, ranges: start < 0 ? null : [{ start, end: start + String(value).length }] };
  };
  const person = (nombre: string, role: string) => ({ nombre: leaf(nombre), roles: [{ value: role, ranges: null }], rfc: leaf("SOVA800101AB1") });
  return {
    numero_escritura: leaf("4,872"),
    // Not what the page says: the range is there, the value is not.
    fecha_otorgamiento: { value: "3 de mayo de 2021", ranges: [{ start: 20, end: 60 }] },
    notario_nombre: leaf("Julio Paz Ríos"),
    folio_mercantil: leaf(null),
    // The same person twice, once per role: one line.
    personas: [person("Ana Soto Vega", "vendedor"), person("Ana Soto Vega", "compareciente")],
  };
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const JOB_ID = `extract-${"a".repeat(26)}`;
let sent = "";
const fetchMock = vi.fn();
const landingAiWorks = () =>
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method === "POST") {
      sent = String((init.body as FormData).get("markdown"));
      return reply(202, { job_id: JOB_ID, status: "pending" });
    }
    return reply(200, { status: "completed", result: { extraction_metadata: extraction(sent), metadata: { model_version: "extract-20260903", billing: { total_credits: 1.2 } } } });
  });
const posts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit).method === "POST");

const version = {
  id: "v1", version_number: 3, text_revision: "r1", file_type: "pdf", filename: "escritura.pdf", storage_path: "p/v1",
  size_bytes: 1000, page_count: 2, textless_page_count: 0,
};
const args = { documentId: "d1", userId: "u1", userEmail: "a@example.test" };
const job = { id: "j", payload: { documentId: "d1", versionId: "v1", revision: "r1", userId: "u1" } } as unknown as DbJob;

function world() {
  const tables = {
    documents: [{ id: "d1", user_id: "u1", project_id: null, org_id: null, skill_id: null, current_version_id: "v1", archived_at: null, trashed_at: null }],
    document_versions: [{ ...version, document_id: "d1", deleted_at: null }],
    document_version_summaries: [{ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1" }] as Record<string, unknown>[],
  };
  const { db } = tableDb(tables, { unique: { document_version_summaries: [["version_id"]] } });
  mocks.db.current = db;
  return { db, row: tables.document_version_summaries[0] as { status: string; content: Record<string, any> } };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  mocks.access.mockResolvedValue({ ok: true, projectRole: "owner", isCreator: true });
  mocks.readable.mockImplementation(async (_db: unknown, _r: unknown, items: unknown[]) => items);
  mocks.active.mockResolvedValue(version);
  mocks.scanKey.mockResolvedValue("synthetic-landing-key");
  mocks.complete.mockResolvedValue(answer("escritura"));
  landingAiWorks();
});
afterEach(() => vi.unstubAllGlobals());

describe("a deed's key data", () => {
  it("comes from one Extract call, each value proved on its page, and is not asked again on regenerating", async () => {
    const { db, row } = world();
    await handleDocumentSummary(db, job);
    expect(posts()).toHaveLength(1);
    expect(sent).toBe(`<!-- PAGE 1 -->\n\n${PAGE_1}\n\n<!-- PAGE 2 -->\n\n${PAGE_2}\n\n`);
    expect(row.status).toBe("ready");
    expect(row.content.extract).toEqual({ status: "done", model: "extract-20260903", credits: 1.2, format: "page-marker-v1" });
    expect(row.content.key_data).toEqual([
      { field: "instrument", label: null, status: "found", value: "4,872", citation: { page: 1, quote: "Escritura pública número 4,872" } },
      { field: "date", label: null, status: "unconfirmed", value: null, citation: null },
      { field: "notary", label: null, status: "found", value: "Julio Paz Ríos", citation: { page: 1, quote: "Julio Paz Ríos" } },
      { field: "party", label: "Vendedor, compareciente", status: "found", value: "Ana Soto Vega · RFC SOVA800101AB1", citation: { page: 2, quote: "Ana Soto Vega" } },
    ]);
    expect(JSON.stringify(row.content)).not.toContain("3 de mayo");

    await requestDocumentSummary(db, args);
    await handleDocumentSummary(db, job);
    expect(posts()).toHaveLength(1);
    expect(row.content.extract.status).toBe("done");
  });

  it("never carries Extract's lines over to other bytes of the file", async () => {
    const { db, row } = world();
    await handleDocumentSummary(db, job);
    Object.assign(row, { source_revision: "r0" });
    await requestDocumentSummary(db, args);
    expect(row).toMatchObject({ source_revision: "r1", status: "generating", content: null });
  });

  it("is not sent to Extract when the document is not a deed", async () => {
    mocks.complete.mockResolvedValue(answer("otro"));
    const { db, row } = world();
    await handleDocumentSummary(db, job);
    expect(row.status).toBe("ready");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays the model's, with no call, when there is no LandingAI key", async () => {
    mocks.scanKey.mockResolvedValue(null);
    const { db, row } = world();
    await handleDocumentSummary(db, job);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(row.content.key_data).toMatchObject([{ field: "instrument", value: "4,872 (según el modelo)" }]);
    expect(row.content.extract).toBeUndefined();
  });

  it("is never sent again by itself after LandingAI took it and the answer failed", async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
      init.method === "POST" ? reply(202, { job_id: JOB_ID }) : reply(500, {}));
    const { db, row } = world();
    await handleDocumentSummary(db, job);
    expect(row.status).toBe("ready");
    expect(row.content.extract).toEqual({ status: "failed", error: "ocr_unavailable" });
    expect(row.content.key_data).toMatchObject([{ field: "instrument", value: "4,872 (según el modelo)" }]);
    // Opening it again, and a late second claim of the job, send nothing.
    await requestDocumentSummary(db, { ...args, auto: true });
    await handleDocumentSummary(db, job);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(posts()).toHaveLength(1);
  });
});

describe("the summary as a PDF", () => {
  const app = express().use("/single-documents", summariesRouter);
  const get = () =>
    request(app).get("/single-documents/d1/summary/pdf?locale=es-MX").buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    });

  it("is made only for a reader who can open the document, with its sections and page references", async () => {
    const { db } = world();
    await handleDocumentSummary(db, job);
    mocks.toPdf.mockResolvedValue(Buffer.from("%PDF-synthetic"));

    mocks.readable.mockResolvedValueOnce([]);
    expect((await get()).status).toBe(404);
    expect(mocks.toPdf).not.toHaveBeenCalled();

    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
    expect(response.headers["content-disposition"]).toContain("Resumen - escritura.pdf");
    expect(response.body.toString()).toBe("%PDF-synthetic");
    const xml = await (await JSZip.loadAsync(mocks.toPdf.mock.calls[0][0] as Buffer)).file("word/document.xml")!.async("string");
    // The text of each paragraph: its runs joined.
    const words = xml.split("</w:p>").map((paragraph) => [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((run) => run[1]).join("")).join("\n");
    for (const part of ["escritura.pdf", "Versión 3", "claude-sonnet-5-5", "LandingAI Extract", "De qué trata", "Datos clave", "Julio Paz Ríos", "p. 1", "Puntos principales", "(p. 2)", "Verifica cada dato en la página citada"])
      expect(words).toContain(part);
  });
});
