import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { tableDb } from "./helpers/tableDb";

// What is in a matter's Papelera is hidden from every list, search, conversation,
// review and connected application until it is restored, and NOTHING EMPTIES
// THE PAPELERA BY ITSELF (AGENTS: Retention, TD-008). The behaviour of the
// readers that can be exercised with a double is exercised here; for the rest
// (a reader of documents that must carry the filter, a place that must never
// delete by age) the files are named, so a reader added later is a decision.
vi.mock("../lib/access", async (original) => ({
    ...(await original<typeof import("../lib/access")>()),
    checkProjectAccess: vi.fn(async () => ({ ok: true, projectRole: "owner", orgRole: null })),
    ensureDocAccess: vi.fn(async (doc: { trashed_at?: string | null }) =>
        doc.trashed_at ? { ok: false } : { ok: true, isCreator: true, orgRole: null, projectRole: "owner" },
    ),
}));

import { ensureDocumentAccess } from "../modules/documents/documents.access";
import { getProjectDirectoryLevel, getMatterTree, listProjectDocuments } from "../modules/projects/projects.service";
import { fetchSourceDocuments } from "../modules/tabular/tabular.rows";

const AWAY = "2026-12-01T00:00:00Z";
const world = () =>
    tableDb({
        projects: [{ id: "p1", name: "Asunto sintético", cm_number: null, index_document_id: null }],
        project_subfolders: [],
        documents: [
            { id: "live", project_id: "p1", user_id: "u1", folder_id: null, current_version_id: "v-live", status: "ready", trashed_at: null, created_at: "2026-11-01", updated_at: "2026-11-01" },
            { id: "away", project_id: "p1", user_id: "u1", folder_id: null, current_version_id: "v-away", status: "ready", trashed_at: AWAY, created_at: "2026-11-02", updated_at: "2026-11-02" },
        ],
        document_versions: [
            { id: "v-live", document_id: "live", filename: "Vivo.docx", file_type: "docx", deleted_at: null, storage_path: "a" },
            { id: "v-away", document_id: "away", filename: "Quitado.docx", file_type: "docx", deleted_at: null, storage_path: "b" },
        ],
    });

describe("the readers leave out what is in a matter's Papelera", () => {
    it("a single-document read finds nothing, except for the Papelera's own actions", async () => {
        const fake = world();
        expect(await ensureDocumentAccess("away", "u1", "u1@firm.test", fake.db)).toEqual({ ok: false, kind: "not_found" });
        expect(await ensureDocumentAccess("live", "u1", "u1@firm.test", fake.db)).toMatchObject({ ok: true });
        expect(await ensureDocumentAccess("away", "u1", "u1@firm.test", fake.db, { includeTrashed: true })).toMatchObject({ ok: true });
    });

    it("the matter's document list and its folder level do not show it", async () => {
        const fake = world();
        const all = await listProjectDocuments(fake.db, { projectId: "p1", userId: "u1", userEmail: "u1@firm.test" });
        expect(all.ok && (all.docs as { id: string }[]).map((d) => d.id)).toEqual(["live"]);
        const level = await getProjectDirectoryLevel(fake.db, {
            projectId: "p1",
            userId: "u1",
            userEmail: "u1@firm.test",
            parentFolderId: null,
            pagination: { limit: 50, offset: 0 },
        });
        expect(level.ok && (level.body.documents as { id: string }[]).map((d) => d.id)).toEqual(["live"]);
    });

    it("the matter's tree (what Claude lists, and the index) does not show it", async () => {
        const tree = await getMatterTree(world().db, { projectId: "p1", userId: "u1", userEmail: "u1@firm.test" });
        expect(tree.ok && tree.data.documents.map((d) => d.id)).toEqual(["live"]);
    });

    it("a review does not read it", async () => {
        const docs = await fetchSourceDocuments(world().db, ["live", "away"]);
        expect(docs.map((d) => d.id)).toEqual(["live"]);
    });
});

const root = join(__dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const strip = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("every reader of a matter's documents names the Papelera", () => {
    // Where a document of a matter is read for people, a conversation, a review or a connected
    // application, the read filters on trashed_at (or goes through ensureDocumentAccess / ensureDocAccess /
    // filterAccessibleDocumentIds, which do). A reader added later is judged here.
    const READERS = [
        "lib/access.ts",
        "modules/documents/documents.access.ts",
        "modules/documents/documents.status.ts",
        "modules/documents/documents.convert.ts",
        "modules/documents/documents.download.ts",
        "modules/documents/documents.edits.ts",
        "modules/documents/documents.editResolution.ts",
        "modules/documents/documents.trackedEdits.ts",
        "modules/documents/documents.reviewPublication.ts",
        "modules/downloads/downloads.service.ts",
        "modules/playbooks/playbooks.operations.ts",
        "modules/uploads/uploads.access.ts",
        "modules/projects/projects.documents.ts",
        "modules/projects/projects.organize.ts",
        "modules/projects/projects.export.ts",
        "modules/chat/engine/contextBuilders.ts",
        "modules/tabular/tabular.rows.ts",
        "modules/radar/radar.suggest.all.ts",
        "modules/training-full-reading/trainingFullReading.pick.ts",
        "modules/client-profile/client-profile.facts.ts",
        "modules/client-profile/client-profile.source.ts",
    ];
    it.each(READERS)("%s", (file) => {
        expect(strip(read(file)), `${file} reads documents of a matter: it must leave out trashed_at`).toMatch(/trashed_at/);
    });

    it("the database functions that search or count a matter's documents leave it out", () => {
        const migration = strip(readFileSync(join(root, "..", "migrations", "20261206_10_litt_matter_papelera.sql"), "utf8"));
        const functions = migration.split(/create or replace function /).slice(1);
        const names = functions.map((f) => f.slice(0, f.indexOf("(")).trim());
        expect(names).toEqual(["public.document_text_access", "public.find_document_text", "public.search_project_directory", "public.get_projects_overview", "public.get_projects_overview"]);
        for (const body of functions) expect(body, body.slice(0, 60)).toMatch(/trashed_at is null/);
    });
});

describe("nothing empties the Papelera by itself", () => {
    const walk = (dir: string): string[] =>
        readdirSync(dir).flatMap((entry) => {
            const path = join(dir, entry);
            if (entry === "node_modules" || entry === "__tests__" || entry === "dist") return [];
            return statSync(path).isDirectory() ? walk(path) : /\.ts$/.test(entry) && !/\.test\.ts$/.test(entry) ? [path] : [];
        });
    const files = walk(root).map((path) => relative(root, path));

    it("only the Papelera's own files and the readers named above mention trashed_at: no job, worker or cleanup reads it", () => {
        const allowed = new Set([
            "modules/documents/documents.trash.ts",
            "modules/documents/documents.service.ts",
            "modules/projects/projects.trash.ts",
            "modules/mcp/mcp.tools.trash.ts",
        ]);
        const readers = new Set([
            "lib/access.ts",
            "modules/documents/documents.access.ts",
            "modules/documents/documents.status.ts",
            "modules/documents/documents.convert.ts",
            "modules/documents/documents.download.ts",
            "modules/documents/documents.edits.ts",
            "modules/documents/documents.editResolution.ts",
            "modules/documents/documents.trackedEdits.ts",
            "modules/documents/documents.reviewPublication.ts",
            "modules/downloads/downloads.service.ts",
            "modules/playbooks/playbooks.operations.ts",
            "modules/uploads/uploads.access.ts",
            "modules/projects/projects.documents.ts",
            "modules/projects/projects.organize.ts",
            "modules/projects/projects.export.ts",
            "modules/projects/projects.crud.ts",
            "modules/chat/engine/contextBuilders.ts",
            "modules/tabular/tabular.rows.ts",
            "modules/radar/radar.suggest.all.ts",
            "modules/training-full-reading/trainingFullReading.pick.ts",
            "modules/client-profile/client-profile.facts.ts",
            "modules/client-profile/client-profile.source.ts",
        ]);
        const mentioning = files.filter((file) => /trashed_at|trashed_from_folder_id/.test(strip(read(file))));
        expect(mentioning.filter((file) => !allowed.has(file) && !readers.has(file))).toEqual([]);
    });

    it("no job, worker, cleanup or retention code deletes by the age of a document in the Papelera", () => {
        const places = files.filter((file) => /^(jobs|workers|lib\/dbq)\//.test(file) || /cleanup|maintenance|retention|purge/i.test(file));
        expect(places.length).toBeGreaterThan(0);
        for (const file of places) expect(strip(read(file)), file).not.toMatch(/trashed|papelera|TRASH_UNDO_DAYS/i);
    });

    it("the Papelera's lifecycle never deletes: its only delete is the web's delete, which asks a person and refuses what is not in it", () => {
        const lifecycle = strip(read("modules/documents/documents.trash.ts"));
        expect(lifecycle).not.toMatch(/\.delete\(|deleteDocument|deleteFile|remove\(/);
        const matter = strip(read("modules/projects/projects.trash.ts"));
        expect(matter.match(/deleteDocument\(/g)).toHaveLength(1);
    });

    it("the migration adds columns, an index and read functions, and schedules and deletes nothing", () => {
        const sql = strip(readFileSync(join(root, "..", "migrations", "20261206_10_litt_matter_papelera.sql"), "utf8")).toLowerCase();
        expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|cron\.|pg_cron|\bschedule\b/);
        expect(sql).not.toMatch(/\bdrop\s+(table|column)\b/);
    });
});
