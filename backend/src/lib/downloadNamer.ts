// Names the versions that leave LiTT, each by the convention of its document's
// workspace. One namer serves one request (or one queued job): it reads each
// workspace's convention once, and the matter and authorship data in batches
// and only where a convention in force uses them.

import { chunkArray } from "./arrays";
import { ID_FILTER_BATCH_SIZE, selectInBatches, uniqueIds } from "./batchedQuery";
import { downloadName, type DownloadNaming, type DownloadNamingElement } from "./downloadNaming";
import { resolveDownloadNaming } from "./downloadNamingStore";
import { teamOrgIdsAmong } from "./personalOrgs";
import type { Db } from "./supabase";

export type VersionToName = {
    versionId: string | null | undefined;
    filename: string | null | undefined;
    versionNumber: number | null | undefined;
    projectId: string | null | undefined;
    /** documents.org_id: the workspace of the document. */
    orgId: string | null | undefined;
};

/** A loaded document and one of its versions, as the namer reads them. */
export const versionToName = (
    document: { project_id?: string | null; org_id?: string | null },
    version: { id: string; filename?: string | null; version_number?: number | null },
): VersionToName => ({
    versionId: version.id,
    filename: version.filename,
    versionNumber: version.version_number,
    projectId: document.project_id,
    orgId: document.org_id,
});

/** One name per version, in the list's order. A failed read throws. */
export type DownloadNamer = (versions: readonly VersionToName[]) => Promise<string[]>;

type VersionRow = { id: string; created_at: string | null; label: string | null; created_by: string | null };
type MatterRow = { id: string; name: string | null; cm_number: string | null };
type ProfileRow = { user_id: string; display_name: string | null };

/** The rows of `ids` not read yet, added to `cache` under their id. */
async function readMissing<Row extends { id: string } | { user_id: string }>(
    cache: Map<string, Row>,
    db: Db,
    source: { table: string; columns: string; key: "id" | "user_id" },
    ids: Iterable<string | null | undefined>,
): Promise<void> {
    const missing = uniqueIds(ids).filter((id) => !cache.has(id));
    const rows = await selectInBatches<Row>(
        "download name facts",
        missing,
        // The column list is one of the three below, so the client cannot type the rows itself.
        (batch) => db.from(source.table).select(source.columns).in(source.key, batch) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>,
    );
    for (const row of rows) cache.set((row as unknown as Record<string, string>)[source.key]!, row);
}

/**
 * Which workspace's convention governs the files of a document of an
 * organization: the firm's id, or null for the personal one (a person's own
 * organization and no organization are both it). The namer and the matter's
 * brief ask here. `known` keeps the organizations already read.
 */
export async function namingWorkspaces(
    db: Db,
    orgIds: readonly (string | null | undefined)[],
    known = new Map<string, boolean>(),
): Promise<(orgId: string | null | undefined) => string | null> {
    for (const batch of chunkArray(uniqueIds(orgIds).filter((id) => !known.has(id)), ID_FILTER_BATCH_SIZE)) {
        const found = await teamOrgIdsAmong(db, batch);
        for (const id of batch) known.set(id, found.has(id));
    }
    return (orgId) => (orgId && known.get(orgId) ? orgId : null);
}

export function createDownloadNamer(db: Db, userId: string): DownloadNamer {
    const teams = new Map<string, boolean>();
    const conventions = new Map<string | null, DownloadNaming>();
    const versions = new Map<string, VersionRow>();
    const matters = new Map<string, MatterRow>();
    const profiles = new Map<string, ProfileRow>();

    return async (files) => {
        const governing = await namingWorkspaces(db, files.map((file) => file.orgId), teams);
        const workspaceOf = (file: VersionToName) => governing(file.orgId);
        for (const workspace of new Set(files.map(workspaceOf)))
            if (!conventions.has(workspace)) conventions.set(workspace, await resolveDownloadNaming(db, userId, workspace));
        const conventionOf = (file: VersionToName) => conventions.get(workspaceOf(file))!;
        const using = (...elements: DownloadNamingElement[]) =>
            files.filter((file) => conventionOf(file).elements.some((name) => elements.includes(name)));

        await readMissing(versions, db, { table: "document_versions", columns: "id, created_at, label, created_by", key: "id" },
            using("date", "label", "initials").map((file) => file.versionId));
        await readMissing(matters, db, { table: "projects", columns: "id, name, cm_number", key: "id" },
            using("matter_number", "matter_name").map((file) => file.projectId));
        await readMissing(profiles, db, { table: "user_profiles", columns: "user_id, display_name", key: "user_id" },
            using("initials").map((file) => versions.get(file.versionId ?? "")?.created_by));

        return files.map((file) => {
            const version = versions.get(file.versionId ?? "");
            const matter = matters.get(file.projectId ?? "");
            return downloadName(conventionOf(file), {
                filename: file.filename,
                versionNumber: file.versionNumber,
                createdAt: version?.created_at,
                label: version?.label,
                matterNumber: matter?.cm_number,
                matterName: matter?.name,
                authorName: profiles.get(version?.created_by ?? "")?.display_name,
            });
        });
    };
}
