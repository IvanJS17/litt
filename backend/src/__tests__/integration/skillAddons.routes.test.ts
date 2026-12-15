import net from "node:net";
import type { AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { spaceAsked, auth, from, eq, headFile, downloadFile, uploadFile, deleteFile, docxToPdf, reportError, quotaLimit } =
  vi.hoisted(() => ({
    spaceAsked: [] as unknown[],
    quotaLimit: { bytes: 1_000_000 },
    // A test can make the session check wait, and see how many requests wait on it.
    auth: { gate: null as Promise<void> | null, waiting: 0 },
    from: vi.fn(),
    eq: vi.fn(),
    headFile: vi.fn(),
    downloadFile: vi.fn(),
    uploadFile: vi.fn(),
    deleteFile: vi.fn(),
    docxToPdf: vi.fn(),
    reportError: vi.fn(),
  }));

vi.mock("../../lib/observability/report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/observability/report")>()),
  reportError,
}));

vi.mock("../../lib/supabase", () => ({
  createServerSupabase: () => ({ from, rpc: async (name: string, args: { p_document_id: string; p_version: Record<string, unknown> }) => {
    expect(name).toBe("create_document_version");
    return from("document_versions").insert({ ...args.p_version, document_id: args.p_document_id });
  } }),
}));

// Membership is the whole workspace rule, the one creating a skill uses.
vi.mock("../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/access")>()),
  getOrgRole: async (_userId: string, orgId: string) =>
    orgId === "org-firm" ? "member" : null,
}));
vi.mock("../../lib/personalOrgs", () => ({ isPersonalOrg: async () => false }));

vi.mock("../../middleware/auth", () => ({
  requireAuth: async (
    _req: unknown,
    res: { locals: Record<string, unknown> },
    next: () => void,
  ) => {
    if (auth.gate) {
      auth.waiting += 1;
      await auth.gate;
    }
    res.locals.userId = "u1";
    next();
  },
}));

vi.mock("../../lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/storage")>();
  return {
    ...actual,
    headFile,
    downloadFile,
    uploadFile,
    deleteFile,
  };
});

// The room the imported assets fill: plenty unless a test says otherwise.
vi.mock("../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/storageQuota")>()),
  resolveUploadSpace: async (...args: unknown[]) => (spaceAsked.push(args), { ok: true, space: { orgId: null, userId: "u1" } }),
  storageSpaceUsage: async () => ({ usedBytes: 0, limitBytes: quotaLimit.bytes }),
}));

vi.mock("../../lib/convert", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/convert")>();
  return { ...actual, docxToPdf };
});

import { AppError } from "../../lib/appError";
import { skillAddonsRouter } from "../../modules/skills/skillAddons.routes";

function queryReturning(data: unknown[]) {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "order", "in"]) {
    query[method] = vi.fn(() => query);
  }
  query.eq = eq.mockImplementation(() => query);
  query.then = (
    resolve: (value: unknown) => unknown,
    reject?: (error: unknown) => unknown,
  ) => Promise.resolve({ data, error: null }).then(resolve, reject);
  return query;
}

function singleQueryReturning(data: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "insert", "delete", "eq"]) {
    query[method] = vi.fn(() => query);
  }
  query.single = vi.fn(async () => ({ data, error: null }));
  query.maybeSingle = vi.fn(async () => ({ data, error: null }));
  query.then = (
    resolve: (value: unknown) => unknown,
    reject?: (error: unknown) => unknown,
  ) => Promise.resolve({ data, error: null }).then(resolve, reject);
  return query;
}

const app = express();
app.use(express.json());
app.use("/skill-addons", skillAddonsRouter);

describe("skill add-on catalog routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    quotaLimit.bytes = 1_000_000;
    downloadFile.mockResolvedValue(
      new TextEncoder().encode("reference").buffer,
    );
    headFile.mockResolvedValue({ size: 10, etag: null, contentType: null });
    uploadFile.mockResolvedValue(undefined);
    deleteFile.mockResolvedValue(undefined);
    docxToPdf.mockResolvedValue(Buffer.from("converted-pdf"));
  });

  it("lists only active add-ons and preserves the public addon_key field", async () => {
    from.mockImplementation((table: string) =>
      table === "mike_skills"
        ? queryReturning([
            {
              id: "c0a7a1e1-0000-4000-8000-000000000001",
              skill_key: "design-partner-draft",
              title: "Design Partner Draft",
              type: "assistant",
              active: true,
            },
          ])
        : queryReturning([
            {
              id: "reference-1",
              mike_skill_id: "c0a7a1e1-0000-4000-8000-000000000001",
              filename: "Precedent.docx",
              file_type: "docx",
              size_bytes: 42,
              created_at: "2026-08-28T00:00:00.000Z",
            },
          ]),
    );

    const response = await request(app).get("/skill-addons?type=assistant");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      expect.objectContaining({
        id: "c0a7a1e1-0000-4000-8000-000000000001",
        addon_key: "design-partner-draft",
        title: "Design Partner Draft",
      }),
    ]);
    expect(response.body[0]).not.toHaveProperty("skill_key");
    expect(response.body[0].assets).toEqual([
      expect.objectContaining({
        id: "reference-1",
        filename: "Precedent.docx",
      }),
    ]);
    expect(eq).toHaveBeenCalledWith("distribution", "addon");
    expect(eq).toHaveBeenCalledWith("active", true);
    expect(eq).toHaveBeenCalledWith("type", "assistant");
  });

  // skill_addons.id is a uuid; a malformed id used to reach Postgres as
  // `uuid = 'nope'` (22P02) and, once lookup errors stopped being swallowed,
  // surfaced as a 500 where main answered 404. The router guards the param.
  it("answers 404, not 500, for a malformed add-on id on every route", async () => {
    for (const [method, path] of [
      ["get", "/skill-addons/nope"],
      ["post", "/skill-addons/nope/import"],
      ["get", "/skill-addons/nope/assets/reference-1/display"],
    ] as const) {
      const res = await request(app)[method](path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
      expect(res.body).toEqual({ detail: "Add-on not found" });
    }
  });

  it("copies catalog assets into documents and document versions when imported", async () => {
    const insertedDocuments: unknown[] = [];
    const insertedVersions: unknown[] = [];
    from.mockImplementation((table: string) => {
      if (table === "mike_skills") {
        return singleQueryReturning({
          id: "c0a7a1e1-0000-4000-8000-000000000001",
          title: "Design Partner Draft",
          type: "assistant",
          prompt_md: "Draft from the precedent.",
          columns_config: null,
          language: "English",
          practice: "General Transactions",
          jurisdictions: ["General"],
        });
      }
      if (table === "skills") {
        return singleQueryReturning({
          id: "skill-1",
          user_id: "u1",
          title: "Design Partner Draft",
          type: "assistant",
          prompt_md: "Draft from the precedent.",
          columns_config: null,
          language: "English",
          practice: "General Transactions",
          jurisdictions: ["General"],
          created_at: "2026-08-28T00:00:00.000Z",
        });
      }
      if (table === "mike_skill_assets") {
        return queryReturning([
          {
            filename: "Precedent.docx",
            file_type: "docx",
            storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/precedent.docx",
            size_bytes: 9,
          },
        ]);
      }
      if (table === "documents") {
        const query = singleQueryReturning(null);
        query.insert = vi.fn((value: unknown) => {
          insertedDocuments.push(value);
          return query;
        });
        query.update = vi.fn(() => query);
        return query;
      }
      if (table === "document_versions") {
        const query = singleQueryReturning(null);
        query.insert = vi.fn((value: unknown) => {
          insertedVersions.push(value);
          return query;
        });
        return query;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request(app).post(
      "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/import",
    );

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(downloadFile).toHaveBeenCalledWith(
      "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/precedent.docx",
    );
    expect(uploadFile).toHaveBeenCalledTimes(2);
    expect(insertedDocuments).toEqual([
      expect.objectContaining({
        skill_id: "skill-1",
        user_id: "u1",
        library_kind: "skill_asset",
      }),
    ]);
    expect(insertedVersions).toEqual([
      expect.objectContaining({
        filename: "Precedent.docx",
        file_type: "docx",
        version_number: 1,
        pdf_storage_path: expect.stringMatching(
          /^converted-pdfs\/u1\/.+\.pdf$/,
        ),
      }),
    ]);
    expect(docxToPdf).toHaveBeenCalledOnce();
  });

  it("imports into the active firm workspace as private, and refuses a workspace the caller cannot create in", async () => {
    const inserted: Record<string, unknown>[] = [];
    from.mockImplementation((table: string) => {
      if (table === "mike_skills")
        return singleQueryReturning({
          id: "c0a7a1e1-0000-4000-8000-000000000001",
          title: "Design Partner Draft",
          type: "tabular",
          prompt_md: null,
          columns_config: null,
        });
      if (table === "skills") {
        const query = singleQueryReturning({ id: "skill-1", user_id: "u1", org_id: "org-firm" });
        query.insert = vi.fn((value: Record<string, unknown>) => (inserted.push(value), query));
        return query;
      }
      if (table === "mike_skill_assets") return queryReturning([]);
      throw new Error(`Unexpected table ${table}`);
    });
    const path = "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/import";

    const imported = await request(app).post(path).send({ org_id: "org-firm" });
    expect(imported.status, JSON.stringify(imported.body)).toBe(201);
    expect(inserted).toEqual([expect.objectContaining({ org_id: "org-firm", visibility: "private" })]);

    const refused = await request(app).post(path).send({ org_id: "org-other" });
    expect(refused.status).toBe(400);
    expect(refused.body.detail).toBe("You are not a member of that organization.");
    expect(inserted).toHaveLength(1);
  });

  it("stamps the firm on an imported asset and asks the storage space of the skill", async () => {
    const insertedDocuments: Record<string, unknown>[] = [];
    spaceAsked.length = 0;
    from.mockImplementation((table: string) => {
      if (table === "mike_skills")
        return singleQueryReturning({
          id: "c0a7a1e1-0000-4000-8000-000000000001",
          title: "Design Partner Draft",
          type: "assistant",
          prompt_md: "Draft.",
          columns_config: null,
        });
      if (table === "skills")
        return singleQueryReturning({ id: "skill-1", user_id: "u1", org_id: "org-firm" });
      if (table === "mike_skill_assets")
        return queryReturning([
          { filename: "Precedent.docx", file_type: "docx", storage_path: "catalog/precedent.docx", size_bytes: 9 },
        ]);
      if (table === "documents") {
        const query = singleQueryReturning(null);
        query.insert = vi.fn((value: Record<string, unknown>) => (insertedDocuments.push(value), query));
        query.update = vi.fn(() => query);
        return query;
      }
      if (table === "document_versions") return singleQueryReturning(null);
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request(app)
      .post("/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/import")
      .send({ org_id: "org-firm" });

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(insertedDocuments).toEqual([expect.objectContaining({ skill_id: "skill-1", org_id: "org-firm" })]);
    expect(JSON.stringify(spaceAsked)).toContain('"scope":"skill"');
    expect(JSON.stringify(spaceAsked)).toContain('"skill_id":"skill-1"');
  });

  it("answers 413 with the storage code when the assets do not fit, and copies nothing", async () => {
    quotaLimit.bytes = 5;
    const deletedSkills: unknown[] = [];
    from.mockImplementation((table: string) => {
      if (table === "mike_skills") {
        return singleQueryReturning({
          id: "c0a7a1e1-0000-4000-8000-000000000001",
          title: "Design Partner Draft",
          type: "assistant",
          prompt_md: "Draft from the precedent.",
          columns_config: null,
        });
      }
      if (table === "skills") {
        const query = singleQueryReturning({ id: "skill-1", user_id: "u1" });
        query.delete = vi.fn(() => (deletedSkills.push(table), query));
        return query;
      }
      if (table === "mike_skill_assets") {
        return queryReturning([
          { filename: "Precedent.docx", file_type: "docx", storage_path: "catalog/precedent.docx", size_bytes: 9 },
        ]);
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request(app).post(
      "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/import",
    );

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      code: "storage_quota_exceeded",
      detail: expect.stringContaining("no storage space left"),
    });
    expect(downloadFile).not.toHaveBeenCalled();
    expect(uploadFile).not.toHaveBeenCalled();
    expect(deletedSkills).toHaveLength(1);
  });

  it("answers a fixed 500 for a failed asset copy and reports it once, with the cause", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const cause = Object.assign(new Error("bucket gone"), { name: "NoSuchKey" });
    downloadFile.mockRejectedValue(cause);
    from.mockImplementation((table: string) => {
      if (table === "mike_skills") {
        return singleQueryReturning({
          id: "c0a7a1e1-0000-4000-8000-000000000001",
          title: "Design Partner Draft",
          type: "assistant",
          prompt_md: "Draft from the precedent.",
          columns_config: null,
          language: "English",
          practice: "General Transactions",
          jurisdictions: ["General"],
        });
      }
      if (table === "skills") {
        return singleQueryReturning({ id: "skill-1", user_id: "u1" });
      }
      if (table === "mike_skill_assets") {
        return queryReturning([
          {
            filename: "Precedent.docx",
            file_type: "docx",
            storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/precedent.docx",
            size_bytes: 9,
          },
        ]);
      }
      throw new Error(`Unexpected table ${table}`);
    });

    try {
      const response = await request(app).post(
        "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/import",
      );

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ detail: "Failed to copy add-on assets" });
      // What failed travels under its kind with the storage error as the
      // cause; the response never learns more than the fixed detail.
      expect(reportError).toHaveBeenCalledTimes(1);
      const [reported] = reportError.mock.calls[0];
      expect(reported).toBeInstanceOf(AppError);
      expect(reported.kind).toBe("skills.addon_failed");
      expect(reported.cause).toBe(cause);
      // Logged as the reported object, so the console bridge files it once.
      expect(consoleError).toHaveBeenCalledWith(
        "[skill-addons] import failed",
        reported,
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it("streams an add-on asset and converts presentations for PdfView", async () => {
    from.mockImplementation((table: string) => {
      if (table === "mike_skills") {
        return singleQueryReturning({
          id: "c0a7a1e1-0000-4000-8000-000000000001",
          type: "assistant",
        });
      }
      if (table === "mike_skill_assets") {
        return singleQueryReturning({
          id: "reference-1",
          filename: "Deck.pptx",
          file_type: "pptx",
          storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/deck.pptx",
        });
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request(app).get(
      "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/assets/reference-1/display",
    );

    expect(response.status).toBe(200);
    expect(downloadFile).toHaveBeenCalledWith(
      "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/deck.pptx",
    );
    expect(docxToPdf).toHaveBeenCalledTimes(1);
    expect(response.headers["content-type"]).toMatch(/^application\/pdf/);
    expect(response.headers["content-disposition"]).toContain("Deck.pdf");
    expect(Buffer.from(response.body).toString()).toBe("converted-pdf");

    // A converted asset's place comes back when its response ends: more
    // displays than the converter has places are served one after another.
    for (let display = 0; display < 12; display++) {
      const again = await request(app).get(
        "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/assets/reference-1/display",
      );
      expect(again.status).toBe(200);
    }
    expect(docxToPdf).toHaveBeenCalledTimes(13);
  });

  it("answers 503 with Retry-After, and reports nothing, when the converter is busy", async () => {
    const { ExtractionBusyError } = await import("../../lib/extraction/limits.js");
    from.mockImplementation((table: string) =>
      table === "mike_skills"
        ? singleQueryReturning({ id: "c0a7a1e1-0000-4000-8000-000000000001", type: "assistant" })
        : singleQueryReturning({
            id: "reference-1",
            filename: "Deck.pptx",
            file_type: "pptx",
            storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/deck.pptx",
          }),
    );
    docxToPdf.mockRejectedValueOnce(new ExtractionBusyError());
    reportError.mockClear();

    const response = await request(app).get(
      "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/assets/reference-1/display",
    );

    expect(response.status).toBe(503);
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("keeps a converted asset's place while its client has not read it: the next display is told to wait", async () => {
    const display = "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/assets/reference-1/display";
    from.mockImplementation((table: string) =>
      table === "mike_skills"
        ? singleQueryReturning({ id: "c0a7a1e1-0000-4000-8000-000000000001", type: "assistant" })
        : singleQueryReturning({
            id: "reference-1",
            filename: "Deck.pptx",
            file_type: "pptx",
            storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/deck.pptx",
          }),
    );
    // One converted file, larger than a connection takes without being read.
    docxToPdf.mockResolvedValue(Buffer.alloc(32 * 1024 * 1024, 1));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const port = (server.address() as AddressInfo).port;
    const clients: net.Socket[] = [];
    try {
      // Ten clients receive the start of their display and read no further.
      await Promise.all(
        Array.from({ length: 10 }, () =>
          new Promise<void>((resolve) => {
            const socket = net.connect(port, "127.0.0.1", () =>
              socket.write(`GET ${display} HTTP/1.1\r\nHost: localhost\r\n\r\n`),
            );
            socket.once("data", () => {
              socket.pause();
              resolve();
            });
            socket.on("error", () => undefined);
            clients.push(socket);
          }),
        ),
      );

      const next = await request(app).get(display);
      expect(next.status).toBe(503);
      expect(Number(next.headers["retry-after"])).toBeGreaterThan(0);

      // When those clients go, their places come back.
      for (const socket of clients) socket.destroy();
      await vi.waitFor(async () => expect((await request(app).get(display)).status).toBe(200), { timeout: 5_000 });
    } finally {
      for (const socket of clients) socket.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 20_000);

  it("holds no place for a client that left while its session was being checked: the next display is served", async () => {
    const display = "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/assets/reference-1/display";
    from.mockImplementation((table: string) =>
      table === "mike_skills"
        ? singleQueryReturning({ id: "c0a7a1e1-0000-4000-8000-000000000001", type: "assistant" })
        : singleQueryReturning({
            id: "reference-1",
            filename: "Deck.pptx",
            file_type: "pptx",
            storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/deck.pptx",
          }),
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const port = (server.address() as AddressInfo).port;
    let gone = 0;
    server.on("connection", (socket) => socket.once("close", () => (gone += 1)));
    let open: () => void = () => undefined;
    auth.waiting = 0;
    auth.gate = new Promise<void>((resolve) => (open = resolve));
    try {
      // Ten clients ask for the display and leave before their session is known.
      for (let client = 0; client < 10; client++) {
        const socket = net.connect(port, "127.0.0.1", () =>
          socket.write(`GET ${display} HTTP/1.1\r\nHost: localhost\r\n\r\n`, () => socket.destroy()),
        );
        socket.on("error", () => undefined);
      }
      await vi.waitFor(() => expect([auth.waiting, gone]).toEqual([10, 10]), { timeout: 5_000 });
    } finally {
      auth.gate = null;
      open();
    }
    try {
      // Their requests go on with nobody to answer.
      await new Promise((resolve) => setTimeout(resolve, 200));
      const next = await request(app).get(display);
      expect(next.status).toBe(200);
      // Nothing was read or converted for those who left.
      expect(downloadFile).toHaveBeenCalledTimes(1);
      expect(docxToPdf).toHaveBeenCalledTimes(1);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 20_000);

it("answers a presentation over the conversion bound with the convert code, and reads and converts nothing", async () => {
  from.mockImplementation((table: string) =>
    table === "mike_skills"
      ? singleQueryReturning({ id: "c0a7a1e1-0000-4000-8000-000000000001", type: "assistant" })
      : singleQueryReturning({
          id: "reference-1",
          filename: "Deck.pptx",
          file_type: "pptx",
          storage_path: "mike-workflows/c0a7a1e1-0000-4000-8000-000000000001/deck.pptx",
        }),
  );
  headFile.mockResolvedValue({ size: 25 * 1024 * 1024 + 1, etag: null, contentType: null });
  reportError.mockClear();

  const response = await request(app).get(
    "/skill-addons/c0a7a1e1-0000-4000-8000-000000000001/assets/reference-1/display",
  );

  expect(response.status).toBe(400);
  expect(response.body.code).toBe("convert_source_too_large");
  expect(downloadFile).not.toHaveBeenCalled();
  expect(docxToPdf).not.toHaveBeenCalled();
  expect(reportError).not.toHaveBeenCalled();
});
});
