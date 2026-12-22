import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExportStorageFake } from "./exportStorageFake";
import { makeExportDb, type Row } from "./exportDb.fixture";

// «Descargar todo»: the archive holds the files only of the documents the
// account export lists (what the person can open today), and names what did
// not go in instead of failing.

const store = vi.hoisted(() => ({ fake: null as null | ReturnType<typeof import("./exportStorageFake").createExportStorageFake> }));
vi.mock("../../../lib/storage", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/storage")>()),
    headFile: (key: string) => store.fake!.headFile(key),
    openFileStream: (key: string) => Promise.resolve(store.fake!.createFileReadStream(key)),
}));
vi.mock("../../../lib/memory/archive", () => ({ buildMemoryArchive: async () => Buffer.from("memory") }));

import { buildEverythingArchive } from "../buildEverythingArchive";

const userId = "u1";
const email = "u1@example.test";

function tables(): Record<string, Row[]> {
    const mine = (id: string, fields: Row = {}): Row => ({
        id,
        user_id: userId,
        project_id: null,
        org_id: null,
        archived_at: null,
        trashed_at: null,
        ...fields,
    });
    const documents = [
        mine("doc-library", { current_version_id: "v-library" }),
        mine("doc-gone", { current_version_id: "v-gone" }),
        // Another member's document: never read for this person.
        mine("doc-colleague", { user_id: "colleague", current_version_id: "v-colleague" }),
    ];
    return {
        documents,
        document_versions: [
            { id: "v-library", document_id: "doc-library", storage_path: "a/library.pdf", version_number: 1, filename: "Contrato.pdf", source: "upload" },
            { id: "v-gone", document_id: "doc-gone", storage_path: "a/gone.pdf", version_number: 1, filename: "Perdido.pdf", source: "upload" },
            { id: "v-colleague", document_id: "doc-colleague", storage_path: "a/colleague.pdf", version_number: 1, filename: "Ajeno.pdf", source: "upload" },
        ],
    };
}

afterEach(() => vi.restoreAllMocks());

describe("everything archive", () => {
    it("holds the files of what the person can open, lists the one missing from storage, and nothing of another member", async () => {
        store.fake = createExportStorageFake((key) =>
            key === "a/library.pdf" || key === "a/colleague.pdf" ? new TextEncoder().encode(`bytes of ${key}`) : null,
        );
        const { db } = makeExportDb(tables());
        const built = await buildEverythingArchive(db, userId, email, null);
        try {
            const zip = await JSZip.loadAsync(await readFile(built.filePath));
            const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort();
            expect(names).toEqual([
                "data/account.json",
                "data/chats.json",
                "data/library.json",
                "data/playbooks.json",
                "data/projects.json",
                "data/skills.json",
                "data/tabular-reviews.json",
                "files/library/Contrato.pdf",
                "manifest.json",
                "memory.zip",
            ]);
            expect(await zip.file("files/library/Contrato.pdf")!.async("string")).toBe("bytes of a/library.pdf");
            const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
            expect(manifest.not_included).toEqual([{ document_id: "doc-gone", reason: "missing_in_storage" }]);
            expect(JSON.stringify(manifest)).not.toContain("colleague");
        } finally {
            await built.remove();
        }
    });
});
