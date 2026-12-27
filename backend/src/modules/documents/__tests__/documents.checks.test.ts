import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { buildWorld, DOC_PUBLIC, PEOPLE, VERSION_PUBLIC } from "../../../__tests__/helpers/mcpToolsWorld";

const h = vi.hoisted(() => ({ bytes: new Map<string, Buffer>(), turn: null as Error | null }));
// The turn to open a file is refused with `h.turn` when a test sets it.
vi.mock("../../../lib/extraction/largeFile", async (original) => {
    const real = await original<typeof import("../../../lib/extraction/largeFile")>();
    const withLargeFileTurn = ((...args: Parameters<typeof real.withLargeFileTurn>) =>
        h.turn ? Promise.reject(h.turn) : real.withLargeFileTurn(...args)) as typeof real.withLargeFileTurn;
    return { ...real, withLargeFileTurn };
});
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    downloadFile: vi.fn(async (path: string) => h.bytes.get(path) ?? null),
}));

import { ExtractionBusyError, ExtractionLimitError } from "../../../lib/extraction/isolated";
import { checkDocuments } from "../documents.service";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** A Word file with one open comment. */
async function withComment(): Promise<Buffer> {
    const zip = new JSZip();
    zip.file("word/document.xml", `<w:document ${W}><w:body><w:p><w:r><w:t>Parte A</w:t></w:r></w:p></w:body></w:document>`);
    zip.file(
        "word/comments.xml",
        `<w:comments ${W}><w:comment w:id="0" w:author="Revisora Prueba" w:date="2026-03-04T10:00:00Z"><w:p><w:r><w:t>Confirmar [el plazo].</w:t></w:r></w:p></w:comment></w:comments>`,
    );
    return zip.generateAsync({ type: "nodebuffer" });
}

describe("checkDocuments", () => {
    it("gives each class its count, says which text is not ready and reads no comments of a PDF", async () => {
        const world = buildWorld();
        const { documents, document_versions, document_version_texts } = world.tables;
        const model = documents.find((d) => d.id === DOC_PUBLIC)!;
        const add = (id: string, fileType: string, text: string | null, textless = 0) => {
            documents.push({ ...model, id, current_version_id: `v-${id}` });
            document_versions.push({ id: `v-${id}`, document_id: id, filename: `${id}.${fileType}`, file_type: fileType, storage_path: `s/${id}`, version_number: 1, text_revision: "rev", training_stage: null, deleted_at: null });
            if (text !== null) document_version_texts.push({ version_id: `v-${id}`, source_revision: "rev", extractor_version: 1, status: "ready", text_content: text, textless_page_count: textless });
        };
        // What a stored Word text holds: the body, then LiTT's list of its comments, footnotes and endnotes.
        document_version_texts.find((t) => t.version_id === VERSION_PUBLIC)!.text_content = [
            "Comparece Comercializadora Alfa, S.A. de C.V. y [•].",
            "Firma: ______ el 15 de marzo de 2027, según [Anexo A] y [1].",
            "",
            "--- Comentarios del documento ---",
            "[1] Revisora Prueba, 2026-03-04",
            "Comentario: Confirmar [el plazo].",
            "",
            "--- Notas al pie ---",
            "[1] Ver [*].",
        ].join("\n");
        h.bytes.set("p/1", await withComment());
        world.tables.document_edits = [{ id: "e1", document_id: DOC_PUBLIC, status: "pending" }];
        add("escaneo", "pdf", "[Page 1]\nAnexo [•] de COMERCIALIZADORA ALFA SA DE CV", 2);
        add("pendiente", "pdf", null);

        const result = await checkDocuments(world.db, {
            userId: PEOPLE.owner.id,
            userEmail: PEOPLE.owner.email,
            documents: [{ id: DOC_PUBLIC, current_version_id: VERSION_PUBLIC }, { id: "escaneo", current_version_id: "v-escaneo" }, { id: "pendiente", current_version_id: "v-pendiente" }],
        });

        if (!result.ok) throw new Error("the check failed");
        const [word, pdf, unready] = result.data;
        expect(word).toMatchObject({
            pending_changes: 1,
            text: "searched",
            comments: { read: true, open_threads: 1, authors: [{ author: "Revisora Prueba", open: 1, latest: "2026-03-04" }] },
            findings: {
                placeholder_occurrences: 2,
                placeholders: [{ text: "[•]" }, { text: "[*]", at: [{ context_before: "Ver ", context_after: ".", in_note: true }] }],
                // Neither the comment's words nor the numbers LiTT writes before a note are the document's brackets.
                bracketed_texts: [{ text: "[Anexo A]", count: 1 }],
                bracketed_numbers: 1,
                underscore_runs: 1,
                dates_distinct: 1,
            },
        });
        // The page mark LiTT writes is no bracketed text.
        expect(pdf).toMatchObject({ text: "searched", textless_pages: 2, comments: null, findings: { placeholder_occurrences: 1, bracketed_texts_distinct: 0 } });
        expect(unready).toMatchObject({ text: "not_ready", findings: null, comments: null, pending_changes: 0 });
    });

    it("says why the comments of a Word file were not read, and still gives what its text holds", async () => {
        const world = buildWorld();
        world.tables.document_version_texts.find((t) => t.version_id === VERSION_PUBLIC)!.text_content = "Renta: [•] pesos.";
        const check = async (turn: Error) => {
            h.turn = turn;
            try {
                return await checkDocuments(world.db, {
                    userId: PEOPLE.owner.id,
                    userEmail: PEOPLE.owner.email,
                    documents: [{ id: DOC_PUBLIC, current_version_id: VERSION_PUBLIC }],
                });
            } finally {
                h.turn = null;
            }
        };

        const busy = await check(new ExtractionBusyError());
        const tooLarge = await check(new ExtractionLimitError("file"));

        expect(busy).toMatchObject({ ok: true, data: [{ comments: { read: false, reason: "busy" }, findings: { placeholder_occurrences: 1 } }] });
        expect(tooLarge).toMatchObject({ ok: true, data: [{ comments: { read: false, reason: "too_large" }, findings: { placeholder_occurrences: 1 } }] });
    });
});
