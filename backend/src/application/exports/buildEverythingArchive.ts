// «Descargar todo»: one ZIP with the person's data of one workspace, built by the
// export worker from the same builders as the separate exports.
//
// Ported from open-legal-products/mike 307df4272 (AGPL-3.0), adapted to LiTT:
//  - the JSON files are cut from the account export, so they carry only what the
//    person can open today (`keepReadableDerived`, held-back counts);
//  - the files are those of the documents that export lists, so a document the
//    person cannot open now has no bytes in the archive either, and a pasante's
//    draft that nobody approved stays in LiTT (`assertVersionReleasable`);
//  - it is one archive, never split into parts: what does not fit the limits of
//    the small server is listed in the manifest (`not_included`) and the export
//    still finishes.
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mapWithConcurrency } from "../../lib/concurrency";
import { attachActiveVersionPaths } from "../../lib/documentVersions";
import { createDownloadNamer } from "../../lib/downloadNamer";
import { buildMemoryArchive } from "../../lib/memory/archive";
import { headFile, openFileStream } from "../../lib/storage";
import type { Db } from "../../lib/supabase";
import { assertVersionReleasable, type SealStage } from "../../lib/trainingRelease";
import { MAX_ZIP_EXPORT_BYTES, uniqueArchiveFilename } from "../../lib/zipExport";
import {
    buildUserAccountExport,
    buildUserChatsExport,
    buildUserTabularReviewsExport,
    sliceFunctionExport,
} from "./buildJsonExport";
import { FUNCTION_EXPORT_TYPES } from "./exportContracts";
import { ARCHIVE_FILENAME, EXPORT_TEMP_PREFIX } from "./exportTempFiles";

/** Files per archive. More than this are listed in `not_included`, not failed. */
export const EVERYTHING_MAX_FILES = 2000;
/** Storage reads at once while the archive is read. */
const RELEASE_CHECK_CONCURRENCY = 5;

export type NotIncludedReason =
    | "pending_approval"
    | "missing_in_storage"
    | "over_limit"
    | "no_file";

type DocumentRow = {
    id: string;
    project_id: string | null;
    skill_id: string | null;
    org_id?: string | null;
    current_version_id?: string | null;
    storage_path?: string | null;
    filename?: string | null;
    active_version_number?: number | null;
    version_number?: number | null;
    content_sha256?: string | null;
    training_stage?: SealStage;
};

export type EverythingArchive = {
    filePath: string;
    remove: () => Promise<void>;
    manifest: { included: number; not_included: { document_id: string; reason: NotIncludedReason }[] };
};

const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2), "utf8");

/** A folder name made of a label and the start of an id: readable and unique. */
function folderName(label: unknown, id: string, used: Set<string>): string {
    const name = typeof label === "string" && label.trim() ? label.trim().slice(0, 80) : "Sin nombre";
    return uniqueArchiveFilename(`${name} (${id.slice(0, 8)})`, used);
}

export async function buildEverythingArchive(
    db: Db,
    userId: string,
    userEmail: string | null,
    orgId: string | null,
): Promise<EverythingArchive> {
    // The account export is built once; the function files are cut from it.
    const account = await buildUserAccountExport(db, userId, userEmail, orgId);
    const [chats, tabularReviews, memory] = await Promise.all([
        buildUserChatsExport(db, userId, userEmail, orgId),
        buildUserTabularReviewsExport(db, userId, userEmail, orgId),
        buildMemoryArchive(db, userId, userEmail, orgId),
    ]);

    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    zip.file("data/account.json", json(account));
    for (const kind of FUNCTION_EXPORT_TYPES) {
        zip.file(`data/${kind}.json`, json(sliceFunctionExport(account, kind)));
    }
    zip.file("data/chats.json", json(chats));
    zip.file("data/tabular-reviews.json", json(tabularReviews));
    zip.file("memory.zip", memory);

    // The files are those of the documents the account export listed: readable
    // today, in this workspace. Copies, because the version lookup rewrites rows.
    const documents = (account.documents as unknown as DocumentRow[]).map((doc) => ({ ...doc }));
    await attachActiveVersionPaths(db, documents);
    const projectNames = new Map(
        (account.projects as unknown as { id: string; name?: string }[]).map((row) => [row.id, row.name]),
    );
    const skillNames = new Map(
        (account.skills as unknown as { id: string; name?: string }[]).map((row) => [row.id, row.name]),
    );

    const notIncluded: { document_id: string; reason: NotIncludedReason }[] = [];
    const pending = await mapWithConcurrency(documents, RELEASE_CHECK_CONCURRENCY, async (doc) => {
        if (!doc.current_version_id || !doc.storage_path) return "no_file" as const;
        const releasable = await assertVersionReleasable(db, {
            id: doc.current_version_id,
            training_stage: doc.training_stage ?? null,
            content_sha256: doc.content_sha256 ?? null,
        });
        if (releasable.ok) return "ok" as const;
        // A failed check is not a refusal: the job retries instead of leaving a file out.
        if (releasable.kind !== "conflict") throw new Error("[export.build] release check failed");
        return "pending_approval" as const;
    });

    // Each document by the convention of its own workspace.
    const named = documents.filter((_doc, index) => pending[index] === "ok");
    const names = await createDownloadNamer(db, userId)(
        named.map((doc) => ({
            versionId: doc.current_version_id,
            filename: doc.filename ?? "Untitled document",
            versionNumber: doc.active_version_number ?? doc.version_number,
            projectId: doc.project_id,
            orgId: doc.org_id,
        })),
    );
    const nameOf = new Map(named.map((doc, index) => [doc.id, names[index]!]));

    const folderNames = new Set<string>();
    const folders = new Map<string, string>();
    const folderFor = (doc: DocumentRow): string => {
        const key = doc.project_id ? `p:${doc.project_id}` : doc.skill_id ? `s:${doc.skill_id}` : "library";
        let folder = folders.get(key);
        if (!folder) {
            folder = doc.project_id
                ? `files/matters/${folderName(projectNames.get(doc.project_id), doc.project_id, folderNames)}`
                : doc.skill_id
                  ? `files/skills/${folderName(skillNames.get(doc.skill_id), doc.skill_id, folderNames)}`
                  : "files/library";
            folders.set(key, folder);
        }
        return folder;
    };

    const sources: Readable[] = [];
    let archive: Readable | undefined;
    let recordedBytes = 0;
    let streamedBytes = 0;
    let included = 0;
    const usedByFolder = new Map<string, Set<string>>();
    for (const [index, doc] of documents.entries()) {
        const verdict = pending[index];
        if (verdict !== "ok") {
            notIncluded.push({ document_id: doc.id, reason: verdict });
            continue;
        }
        const stored = await headFile(doc.storage_path as string);
        if (!stored) {
            notIncluded.push({ document_id: doc.id, reason: "missing_in_storage" });
            continue;
        }
        if (included >= EVERYTHING_MAX_FILES || recordedBytes + stored.size > MAX_ZIP_EXPORT_BYTES) {
            notIncluded.push({ document_id: doc.id, reason: "over_limit" });
            continue;
        }
        recordedBytes += stored.size;
        const folder = folderFor(doc);
        const used = usedByFolder.get(folder) ?? new Set<string>();
        usedByFolder.set(folder, used);
        const name = uniqueArchiveFilename(nameOf.get(doc.id)!, used);
        // Read from storage as the archive reaches the entry, so neither the files
        // nor the archive are held in memory. A read that fails or runs past the
        // limit ends the whole archive with that error.
        const storagePath = doc.storage_path as string;
        const entry = Readable.from(
            (async function* () {
                try {
                    const object = await openFileStream(storagePath);
                    sources.push(object);
                    for await (const chunk of object) {
                        streamedBytes += chunk.length;
                        if (streamedBytes > MAX_ZIP_EXPORT_BYTES) {
                            throw new Error("[export.build] the files grew past the archive limit");
                        }
                        yield chunk;
                    }
                } catch (error) {
                    archive?.destroy(error as Error);
                    throw error;
                }
            })(),
        );
        sources.push(entry);
        zip.file(`${folder}/${name}`, entry);
        included++;
    }

    zip.file(
        "manifest.json",
        json({
            exported_at: new Date().toISOString(),
            user: { id: userId },
            workspace: orgId ? { organization_id: orgId } : { personal: true },
            note: {
                "es-MX":
                    "Incluye solo lo que puedes abrir hoy. Los archivos que no entraron se listan en not_included; las versiones anteriores de cada documento quedan descritas en data/*.json, sin sus archivos.",
                "en-US":
                    "It holds only what you can open today. Files that did not fit are listed in not_included; earlier versions of each document are described in data/*.json, without their files.",
            },
            files_included: included,
            not_included: notIncluded,
        }),
    );

    const directory = await mkdtemp(join(tmpdir(), EXPORT_TEMP_PREFIX));
    const remove = () => rm(directory, { recursive: true, force: true });
    try {
        const filePath = join(directory, ARCHIVE_FILENAME);
        const stream = zip.generateNodeStream({
            type: "nodebuffer",
            streamFiles: true,
            compression: "DEFLATE",
        }) as Readable;
        archive = stream;
        await pipeline(stream, createWriteStream(filePath));
        return { filePath, remove, manifest: { included, not_included: notIncluded } };
    } catch (error) {
        for (const source of sources) source.destroy();
        await remove();
        throw error;
    }
}
