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
    // Found by scanning, not by a list a reader has to be added to: every source file that selects
    // or updates `documents` must carry `trashed_at` (a filter, or the column handed to the access
    // check, which refuses a Papelera document). A file that omits it fails here, so the next
    // omission is caught by CI. (The access check's parameter type also REQUIRES the column, so a
    // caller that hands it a row without `trashed_at` does not compile.) A file that is allowed to
    // omit it says why, below; each entry must still be needed.
    const NOT_A_READER: Record<string, string> = {
        "application/accounts/dataCleanup.ts": "account erasure: removes every document of the person, the Papelera's included",
        "modules/orgs/orgs.dataCleanup.ts": "firm erasure: removes every document of the firm, the Papelera's included",
        "modules/documents/documents.cleanup.ts": "bulk delete of a scope on erasure or project deletion: the Papelera goes with its matter",
        "modules/documents/documents.cleanupJobs.ts": "storage cleanup after a delete: ids of rows being removed",
        "modules/documents/documents.shared.ts": "the delete of one row, reached only from the delete paths that decide who may",
        "modules/documents/documents.maintenance.ts": "marks a stuck processing row as errored; reads no content",
        "modules/documents/documents.conversion.ts": "status updates of a conversion that was started on a live document",
        "modules/documents/documents.lifecycle.ts": "reads org_id/project_id to place a version write; the callers check access first",
        "modules/documents/documents.outsideFile.ts": "reads current_version_id to write another file over it; the callers check access first",
        "modules/documents/documents.ocr.ts": "background OCR of a version already stored: reads org_id for the authorization stamp, serves nothing",
        "modules/uploads/uploads.processing.ts": "creates and finishes the row of an upload in progress; nothing in the Papelera is uploading",
        "modules/chat/engine/tools/documentOps.ts": "inserts a new document",
        "modules/chat/engine/tools/toolDispatcher.ts": "inserts or rolls back documents it just created",
        "modules/skills/skills.addons.ts": "creates a skill add-on's own document",
        "modules/library/library.service.ts": "the personal library: documents with no matter (project_id null) are never in a Papelera",
        "modules/projects/projects.folders.ts": "folder delete/move: a Papelera document has no folder (folder_id is cleared when it moves there)",
        "modules/tabular/tabular.reviews.ts": "rows are read only for ids that passed filterAccessibleDocumentIds, which refuses the Papelera",
        "lib/chatReadAccess.ts": "answers whether a cited file is open, closed or gone from ids and placement; serves no content (a Papelera file is closed)",
        "lib/documentWorkspace.ts": "which workspace a document sits in, for scoping; serves no content",
        "lib/documentVersions.ts": "resolves current_version_id for a document the caller already passed access on",
        "lib/trainingRelease.ts": "training seal lookup by version for documents the caller already passed access on",
        "modules/platform/platform.stats.ts": "platform usage statistics by owner; no content",
    };
    const walkSources = (dir: string): string[] =>
        readdirSync(dir).flatMap((entry) => {
            const path = join(dir, entry);
            if (entry === "node_modules" || entry === "__tests__" || entry === "dist") return [];
            return statSync(path).isDirectory() ? walkSources(path) : /\.ts$/.test(entry) && !/\.test\.ts$/.test(entry) ? [path] : [];
        });
    const touchesDocuments = (source: string) => /\.from\(\s*["'`]documents["'`]\s*\)/.test(source);
    const touching = walkSources(root).map((path) => relative(root, path)).filter((file) => touchesDocuments(strip(read(file))));

    it("every file that reads documents carries trashed_at, or is named below with its reason", () => {
        const omitting = touching.filter((file) => !/trashed_at/.test(strip(read(file))) && !(file in NOT_A_READER));
        expect(omitting, "add the filter (or hand the column to the access check); a file that truly needs no filter goes in NOT_A_READER with a reason").toEqual([]);
    });

    it("keeps the allowance honest: each entry still touches documents without the filter, and says why", () => {
        const stale = Object.keys(NOT_A_READER).filter((file) => !touching.includes(file) || /trashed_at/.test(strip(read(file))));
        expect(stale, "remove entries that now carry the filter or no longer touch documents").toEqual([]);
        expect(Object.values(NOT_A_READER).filter((reason) => reason.trim().length < 20)).toEqual([]);
    });

    // TRUSTED text readers. `loadVersionTextState` (lib/documentTextCache.ts) is documented as a trusted
    // internal read: it does NOT ask whether the document may be read (unlike document_text_access), so
    // each caller has to. A file that calls it must carry trashed_at, or go through one of the checks
    // that refuse a Papelera document (findLiveVersion, ensureDocAccess and its siblings,
    // filterAccessibleDocumentIds), or be named below with its reason.
    const TRUSTED_TEXT_READERS = ["loadVersionTextState", "readTextSlices"];
    const REFUSES_PAPELERA = /trashed_at|trashedAmong\(|findLiveVersion|ensureDocAccess|ensureDocumentAccess|createDocumentAccessChecker|filterAccessibleDocumentIds|document_text_access/;
    const TRUSTED_READ_ALLOWED: Record<string, string> = {
        "modules/email-intake/emailIntake.deliver.ts": "waits for the text of the email body the intake itself has just stored as a new document of the matter: it cannot be in the Papelera yet, and the text read here goes nowhere",
        "modules/client-library/client-library.assistant.pieces.ts": "readMarkedText reads the text only of a piece that chooseCountingPieces got from readLivePieces (client-library.read.ts refuses a Papelera document, a replaced file and an archived matter); the assistant asks readLivePieces again right before an answer is returned, and the client's portal reads it for the same pieces",
        "modules/chat/engine/tools/documentOps.ts": "read_document reads only the files the turn's context named, which contextBuilders built through ensureDocAccess and the trashed_at filter",
    };
    const trustedReaders = walkSources(root)
        .map((path) => relative(root, path))
        .filter((file) => file !== "lib/documentTextCache.ts")
        .filter((file) => TRUSTED_TEXT_READERS.some((name) => new RegExp(`\\b${name}\\(`).test(strip(read(file)))));

    it("every caller of a trusted text read refuses a Papelera document, or is named with its reason", () => {
        const open = trustedReaders.filter((file) => !REFUSES_PAPELERA.test(strip(read(file))) && !(file in TRUSTED_READ_ALLOWED));
        expect(open, "the text of a Papelera document must not reach a model: filter trashed_at (or go through findLiveVersion / ensureDocAccess) in this file").toEqual([]);
        const stale = Object.keys(TRUSTED_READ_ALLOWED).filter((file) => !trustedReaders.includes(file) || REFUSES_PAPELERA.test(strip(read(file))));
        expect(stale, "remove entries that now carry the check or no longer read trusted text").toEqual([]);
        expect(Object.values(TRUSTED_READ_ALLOWED).filter((reason) => reason.trim().length < 20)).toEqual([]);
    });

    it("sees the callers it is meant to judge (the scan itself is not empty)", () => {
        expect(trustedReaders).toEqual(
            expect.arrayContaining(["modules/requests/requests.triage.run.ts", "modules/radar/radar.suggest.ts", "modules/tabular/tabular.rows.ts"]),
        );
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
            "modules/documents/documents.jobStanding.ts",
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
            "lib/trashedDocuments.ts",
            "application/exports/buildExport.ts",
            "application/exports/buildJsonExport.ts",
            "lib/recovery/persistence/supabaseAiReadRepository.ts",
            "modules/documents/documents.rename.ts",
            "modules/documents/documents.whatsapp.ts",
            "modules/whatsapp/whatsapp.batch.ts",
            "modules/whatsapp/whatsapp.media.ts",
            "modules/media/media.read.ts",
            "modules/media/media.state.ts",
            "modules/requests/requests.rounds.ts",
            "modules/source-documents/sourceDocuments.reviewFoundations.ts",
            "modules/skills/skills.assets.ts",
            "modules/chat/engine/contextBuilders.ts",
            "modules/tabular/tabular.rows.ts",
            "modules/radar/radar.suggest.all.ts",
            "modules/training-full-reading/trainingFullReading.pick.ts",
            "modules/client-profile/client-profile.facts.ts",
            "modules/client-profile/client-profile.source.ts",
            "modules/client-library/client-library.read.ts",
            "modules/client-library/client-library.write.ts",
            "modules/summaries/summaries.generate.ts",
            "lib/documentSummaryQueue.ts",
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
