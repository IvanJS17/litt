import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// replicate_document is a chat-tool LibreOffice call site: when the copied
// source has no PDF rendition, the sync path converts inline on the request
// thread. These tests pin the ASYNC_DOCUMENT_CONVERSION contract there:
//   - flag off → inline docxToPdf, one shared rendition uploaded per copy,
//     no queue involved (the historical behavior)
//   - flag on  → no LibreOffice in-band; copies are inserted without a
//     rendition and one conversion job per copy fills it in

const { downloadFile, headFile, uploadFile, docxToPdf, enqueueConversion, loadActiveVersion, space } = vi.hoisted(
    () => ({
        headFile: vi.fn(),
        space: vi.fn(),
        loadActiveVersion: vi.fn(),
        downloadFile: vi.fn(),
        uploadFile: vi.fn(),
        docxToPdf: vi.fn(),
        enqueueConversion: vi.fn(),
    }),
);

vi.mock("../../../../lib/storage", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../../lib/storage")>();
    return {
        ...actual,
        downloadFile: (...args: unknown[]) => downloadFile(...args),
        headFile: (...args: unknown[]) => headFile(...args),
        uploadFile: (...args: unknown[]) => uploadFile(...args),
    };
});

// These tests are about what is copied; the room the copies fill is asked in
// skillAssetReplication.test.ts.
vi.mock("../../../../lib/storageQuota", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../../lib/storageQuota")>()),
    resolveUploadSpace: (...args: unknown[]) => space(...args),
    storageSpaceUsage: async () => ({ usedBytes: 0, limitBytes: 1_000_000 }),
}));

vi.mock("../../../../lib/documentVersions", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../../lib/documentVersions")>();
    return {
        ...actual,
        loadActiveVersion: (...args: unknown[]) => loadActiveVersion(...args),
    };
});

vi.mock("../../../../lib/convert", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../../lib/convert")>();
    return {
        ...actual,
        docxToPdf: (...args: unknown[]) => docxToPdf(...args),
    };
});

vi.mock("../../../../lib/queue/conversionQueue", () => ({
    enqueueConversion: (...args: unknown[]) => enqueueConversion(...args),
}));

vi.mock("../../../../lib/downloadTokens", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../../lib/downloadTokens")>();
    return {
        ...actual,
        buildDownloadUrl: (_storagePath: string, filename: string) =>
            `/download/${encodeURIComponent(filename)}`,
    };
});

import { ExtractionBusyError } from "../../../../lib/extraction/limits";
// These tests are about what replication copies; whether the person may read the
// source and add the copies is asked of the database (liveTurnAuthority.test.ts).
vi.mock("../tools/documentOps", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../tools/documentOps")>()),
    mayOpenStoredDocumentNow: async () => true,
    mayAddDocumentHere: async () => true,
}));
import { runToolCalls } from "../tools/toolDispatcher";
import type { DocIndex, DocStore } from "../types";

// Same double as skillAssetReplication.test.ts: documents echo their
// client-generated ids; versions get deterministic new-version-N ids.
// `sealRows` answers the facade's read of the copy source's pasante seal; a
// sealed copy then reads its new document's organization back.
const UNSEALED = { training_author_user_id: null, training_stage: null };
function replicationDb(sealRows: unknown[] = [UNSEALED]) {
    const documents = new Map<string, Record<string, unknown>>();
    const versionRows: Record<string, unknown>[][] = [];
    const sealReads: Array<[string, unknown]> = [];
    const db = {
        rpc: vi.fn(async (name: string, args: { p_versions: Record<string, unknown>[] }) => {
            expect(name).toBe("create_document_versions");
            versionRows.push(args.p_versions);
            return { data: args.p_versions.map((row, index) => ({ ...row, id: `new-version-${index + 1}` })), error: null };
        }),
        from(table: string) {
            if (table === "documents") {
                return {
                    select: () => ({
                        eq: (_column: string, id: string) => ({
                            maybeSingle: async () => ({ data: documents.get(id) ?? null, error: null }),
                        }),
                    }),
                    insert(rows: Record<string, unknown>[]) {
                        for (const row of rows) documents.set(row.id as string, row);
                        return {
                            select: async () => ({
                                data: rows.map((row) => ({ id: row.id })),
                                error: null,
                            }),
                        };
                    },
                    update: () => ({
                        eq: async () => ({ data: null, error: null }),
                    }),
                    delete: () => ({
                        in: async () => ({ data: null, error: null }),
                    }),
                };
            }
            if (table === "document_versions") {
                return {
                    select: () => ({
                        eq: async (column: string, value: unknown) => {
                            sealReads.push([column, value]);
                            return { data: sealRows, error: null };
                        },
                    }),
                    insert(rows: Record<string, unknown>[]) {
                        versionRows.push(rows);
                        return {
                            select: async () => ({
                                data: rows.map((row, index) => ({
                                    id: `new-version-${index + 1}`,
                                    document_id: row.document_id,
                                })),
                                error: null,
                            }),
                        };
                    },
                };
            }
            throw new Error(`Unexpected table: ${table}`);
        },
    };
    return { db, versionRows, sealReads };
}

// A DOCX skill asset with no rendition — the exact case that pays for
// LibreOffice inside replicate_document.
const SOURCE_LABEL = "skill-ref-skill-1-1";
function makeStore(sourceFilename = "Precedent.docx", kind: "skill_asset" | "document" = "skill_asset"): DocStore {
    return new Map([
        [
            SOURCE_LABEL,
            {
                filename: sourceFilename,
                file_type: "docx",
                storage_path: "skill-assets/precedent.docx",
                ...(kind === "skill_asset" ? { source_kind: "skill_asset" as const } : {}),
            },
        ],
    ]);
}

async function replicate(
    db: unknown,
    index: DocIndex,
    count?: number,
    orgId: string | null = "org",
    projectId: string | null = null,
    newFilename: string | null = "Client precedent.docx",
    sourceFilename = "Precedent.docx",
    kind: "skill_asset" | "document" = "skill_asset",
) {
    return runToolCalls(
        [
            {
                id: "replicate-1",
                function: {
                    name: "replicate_document",
                    arguments: JSON.stringify({
                        doc_id: SOURCE_LABEL,
                        ...(newFilename === null ? {} : { new_filename: newFilename }),
                        ...(count ? { count } : {}),
                    }),
                },
            },
        ],
        makeStore(sourceFilename, kind),
        "user-1",
        db as never,
        () => undefined,
        undefined,
        undefined,
        index,
        undefined,
        undefined,
        projectId,
        undefined,
        { orgId },
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    space.mockResolvedValue({ ok: true, space: { orgId: null, userId: "u" } });
    loadActiveVersion.mockResolvedValue(null);
    headFile.mockResolvedValue({ size: 5 });
    downloadFile.mockResolvedValue(new TextEncoder().encode("docx").buffer);
    uploadFile.mockResolvedValue(undefined);
    docxToPdf.mockResolvedValue(Buffer.from("pdf-bytes"));
    enqueueConversion.mockResolvedValue({});
});

afterEach(() => {
    delete process.env.ASYNC_DOCUMENT_CONVERSION;
});

describe("replicate_document rendition path", () => {
    it("does not read a source whose size the store does not state", async () => {
        headFile.mockResolvedValue({ size: 0, sizeStated: false });
        const { db, versionRows } = replicationDb();

        await replicate(db, {});

        expect(headFile).toHaveBeenCalledWith("skill-assets/precedent.docx");
        expect(downloadFile).not.toHaveBeenCalled();
        expect(uploadFile).not.toHaveBeenCalled();
        expect(versionRows).toHaveLength(0);
    });

    it("flag off: converts inline once and stores a rendition per copy", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "false";
        const { db, versionRows } = replicationDb();

        await replicate(db, {});

        expect(docxToPdf).toHaveBeenCalledTimes(1);
        expect(enqueueConversion).not.toHaveBeenCalled();
        expect(versionRows[0][0].pdf_storage_path).toMatch(/^converted-pdfs\//);
    });

    it("flag off: a busy converter queues one conversion job per copy instead of leaving them rendition-less", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "false";
        docxToPdf.mockRejectedValue(new ExtractionBusyError());
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, 2);

        expect(versionRows[0].map((r) => r.pdf_storage_path)).toEqual([null, null]);
        expect(enqueueConversion).toHaveBeenCalledTimes(2);
    });

    it("flag on: no in-band LibreOffice; one conversion job per copy", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, 2);

        expect(docxToPdf).not.toHaveBeenCalled();
        // Copies are inserted rendition-less; the queue fills them in.
        expect(versionRows[0].map((r) => r.pdf_storage_path)).toEqual([
            null,
            null,
        ]);
        expect(enqueueConversion).toHaveBeenCalledTimes(2);
        for (const [call, versionId] of [
            [enqueueConversion.mock.calls[0][0], "new-version-1"],
            [enqueueConversion.mock.calls[1][0], "new-version-2"],
        ] as [Record<string, unknown>, string][]) {
            expect(call).toMatchObject({
                versionId,
                userId: "user-1",
                fileType: "docx",
                // Copies are inserted "ready" and usable from raw bytes; a
                // rendition failure must never flip them to "error".
                finalizeDocumentStatus: false,
            });
            expect(call.pdfKey).toBe(
                `converted-pdfs/user-1/${call.documentId as string}.pdf`,
            );
        }
    });

    it("flag on: a failed enqueue still returns usable copies (no rendition)", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        enqueueConversion.mockRejectedValue(new Error("redis down"));
        const { db } = replicationDb();
        const index: DocIndex = {};

        const result = await replicate(db, index);

        const content = JSON.parse(
            (result.toolResults[0] as { content: string }).content,
        );
        expect(content.ok).toBe(true);
        expect(content.copies).toHaveLength(1);
        expect(index["doc-0"]).toBeDefined();
    });

    it.each([
        ["a pasante's skill-asset source keeps its author", [{ training_author_user_id: "pasante-1", training_stage: "pasante" }]],
        ["an unsealed source stays unsealed", [UNSEALED]],
    ])("%s", async (_name, sealRows) => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows, sealReads } = replicationDb(sealRows);

        await replicate(db, {});

        expect(sealReads).toEqual([["storage_path", "skill-assets/precedent.docx"]]);
        const row = versionRows[0][0];
        expect(row).not.toHaveProperty("authorship");
        if (sealRows[0].training_stage) expect(row).toMatchObject({ training_author_user_id: "pasante-1", training_stage: "pasante" });
        else {
            expect(row).not.toHaveProperty("training_author_user_id");
            expect(row).not.toHaveProperty("training_stage");
        }
    });

    it("a pasante's source document version keeps its author, read by version id", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        loadActiveVersion.mockResolvedValue({
            id: "source-version",
            storage_path: "documents/source.docx",
            pdf_storage_path: null,
        });
        const { db, versionRows, sealReads } = replicationDb([
            { training_author_user_id: "pasante-1", training_stage: "pasante" },
        ]);

        await replicate(db, { [SOURCE_LABEL]: { document_id: "source-doc", filename: "Precedent.docx" } });

        expect(sealReads).toEqual([["id", "source-version"]]);
        expect(versionRows[0][0]).toMatchObject({ training_author_user_id: "pasante-1", training_stage: "pasante" });
    });

    // A5: outside a project the copy takes the conversation's organization;
    // with none, nobody could approve a pasante's copy, so none is made.
    it("refuses a pasante's copy in a chat without an organization", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb([
            { training_author_user_id: "pasante-1", training_stage: "pasante" },
        ]);

        const result = await replicate(db, {}, undefined, null);

        expect(JSON.parse((result.toolResults[0] as { content: string }).content)).toMatchObject({
            ok: false,
        });
        expect(versionRows).toEqual([]);
    });
});

describe("replicate_document names the space its copies fill", () => {
    it("asks the firm's space for a copy made in a firm chat without a project", async () => {
        const { db } = replicationDb();

        await replicate(db, {}, undefined, "org-7");

        expect(space).toHaveBeenCalledTimes(1);
        expect(space).toHaveBeenCalledWith(
            db,
            expect.objectContaining({
                purpose: "document_create",
                destination: { scope: "library", org_id: "org-7" },
            }),
        );
    });

    it("asks the project's space for a copy of a regular document made in a project chat", async () => {
        loadActiveVersion.mockResolvedValue({
            id: "source-version",
            storage_path: "documents/source.docx",
            pdf_storage_path: null,
        });
        const { db } = replicationDb();

        await replicate(
            db,
            { [SOURCE_LABEL]: { document_id: "source-doc", filename: "Precedent.docx" } },
            undefined,
            "org-7",
            "project-1",
        );

        expect(space).toHaveBeenCalledTimes(1);
        expect(space).toHaveBeenCalledWith(
            db,
            expect.objectContaining({ destination: { scope: "project", project_id: "project-1" } }),
        );
    });
});

describe("replicate_document keeps the name it stores within the length a rename allows", () => {
    it("shortens a long requested name to 200 characters in all, keeping its beginning and the source's extension", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, undefined, "org", null, `${"n".repeat(500)}.docx`);

        expect(versionRows[0][0].filename).toBe(`${"n".repeat(195)}.docx`);
    });

    it("a long requested name whose own extension lies past the limit keeps its beginning and the source's extension", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, undefined, "org", null, `${"n".repeat(190)}.v2.final.docx`);

        expect(versionRows[0][0].filename).toBe(`${"n".repeat(190)}.v2.f.docx`);
    });

    it("a copy that keeps the source's own name is stored under it whatever its length, as before", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const stem = "s".repeat(225);
        loadActiveVersion.mockResolvedValue({ id: "source-version", storage_path: "documents/source.docx", pdf_storage_path: null });
        const index = { [SOURCE_LABEL]: { document_id: "source-doc", filename: `${stem}.docx` } };
        const one = replicationDb();
        await replicate(one.db, index, undefined, "org", null, null, `${stem}.docx`, "document");
        expect(storedNames(one.versionRows)).toEqual([`${stem} (copy).docx`]);
        const three = replicationDb();
        await replicate(three.db, index, 3, "org", null, null, `${stem}.docx`, "document");
        expect(storedNames(three.versionRows)).toEqual([1, 2, 3].map((n) => `${stem} (${n}).docx`));
    });

    it("a name that fits is stored as requested", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, undefined, "org", null, "Client precedent v2.docx");

        expect(versionRows[0][0].filename).toBe("Client precedent v2.docx");
    });

    const storedNames = (versionRows: Record<string, unknown>[][]) => versionRows.flat().map((row) => String(row.filename));
    const lengths = (names: string[]) => names.map((name) => [...name].length);
    const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

    it("a long requested name with several copies keeps every stored name within 200 characters, numbered", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, 3, "org", null, `${"n".repeat(500)}.docx`);

        expect(storedNames(versionRows)).toEqual([1, 2, 3].map((n) => `${"n".repeat(191)} (${n}).docx`));
    });

    it("a source extension of 250 characters leaves a name within 200 that keeps the beginning of the requested one", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, 3, "org", null, "Client precedent.docx", `Precedent.${"e".repeat(250)}`);

        const names = storedNames(versionRows);
        expect(names).toEqual([1, 2, 3].map((n) => `Client precedent (${n})`));
        expect(Math.max(...lengths(names))).toBeLessThanOrEqual(200);
    });

    it("an emoji at the cut is kept whole or left out, and the name stays within 200 characters", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, undefined, "org", null, `${"n".repeat(194)}😀tail.docx`);
        await replicate(db, {}, undefined, "org", null, `${"n".repeat(195)}😀tail.docx`);

        const [whole, left] = storedNames(versionRows);
        expect(whole).toBe(`${"n".repeat(194)}😀.docx`);
        expect(left).toBe(`${"n".repeat(195)}.docx`);
        for (const name of [whole, left]) expect(name).not.toMatch(LONE_SURROGATE);
        expect(Math.max(...lengths([whole, left]))).toBeLessThanOrEqual(200);
    });

    it("counts characters, not UTF-16 units: a requested name of 195 emoji and the extension is stored as written", async () => {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        const { db, versionRows } = replicationDb();

        await replicate(db, {}, undefined, "org", null, `${"😀".repeat(195)}.docx`);

        expect(storedNames(versionRows)).toEqual([`${"😀".repeat(195)}.docx`]);
    });
});

describe("replicate_document never stores an empty name", () => {
    const storedNames = (versionRows: Record<string, unknown>[][]) => versionRows.flat().map((row) => String(row.filename));
    const sources = ["Precedent.docx", "Precedent", `Precedent.${"e".repeat(250)}`];
    const nothingBeforeTheExtension = [".docx", "   .docx", " . ", ".", "..", "  .docx  "];

    async function namesFor(count: number, newFilename: string | null, sourceFilename: string) {
        process.env.ASYNC_DOCUMENT_CONVERSION = "true";
        loadActiveVersion.mockResolvedValue({ id: "source-version", storage_path: "documents/source.docx", pdf_storage_path: null });
        const index = { [SOURCE_LABEL]: { document_id: "source-doc", filename: sourceFilename } };
        const { db, versionRows } = replicationDb();
        await replicate(db, index, count, "org", null, newFilename, sourceFilename, "document");
        return storedNames(versionRows);
    }

    for (const sourceFilename of sources) {
        for (const count of [1, 3]) {
            it(`a requested name with nothing before its extension is named as when none is requested (${sourceFilename.slice(0, 14)}, count ${count})`, async () => {
                const unnamed = await namesFor(count, null, sourceFilename);
                expect(unnamed).toHaveLength(count);
                for (const requested of nothingBeforeTheExtension) {
                    const names = await namesFor(count, requested, sourceFilename);
                    expect(names, JSON.stringify(requested)).toEqual(unnamed);
                    for (const name of names) expect(name.trim()).not.toBe("");
                }
            });
        }
    }

    it("a requested contract.docx is stored as requested", async () => {
        expect(await namesFor(1, "contract.docx", "Precedent.docx")).toEqual(["contract.docx"]);
        expect(await namesFor(3, "contract.docx", "Precedent.docx")).toEqual([1, 2, 3].map((n) => `contract (${n}).docx`));
    });

    it("a source named only as an extension keeps that name with the usual suffix when no name is requested", async () => {
        expect(await namesFor(1, null, ".env")).toEqual([" (copy).env"]);
    });
});
