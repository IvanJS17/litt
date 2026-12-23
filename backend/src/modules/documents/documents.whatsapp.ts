// What a WhatsApp group of a matter leaves in its documents (docs/whatsapp.md): the files its people send,
// in the matter's folder «WhatsApp», and ONE conversation document per group per day, to which every closed
// batch of messages is added as the next version (never one version per message). The caller (the WhatsApp
// worker) acts for the person who assigned the group; each writer here asks that the person can still edit the
// matter, and asks the storage limit before it writes, like every writer of stored bytes (AGENTS rule 15).

import { randomUUID } from "node:crypto";
import { checkProjectAccess } from "../../lib/access";
import { contentSha256, loadActiveVersion } from "../../lib/documentVersions";
import { can } from "../../lib/permissions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { decodeMarkdownBytes } from "../../lib/documentTypes";
import type { LocalFile } from "../../lib/localFile";
import { deleteFileBestEffort, downloadFile, storageEnabled, uploadFile, versionStorageKey } from "../../lib/storage";
import { requireStorageRoom, StorageQuotaExceededError, STORAGE_QUOTA_EXCEEDED_CODE, STORAGE_QUOTA_EXCEEDED_DETAIL } from "../../lib/storageQuota";
import { namesInContainer, storeDerivedDocument } from "./documents.convert";
import { createDocumentVersion } from "./documents.lifecycle";
import { isVersionConflict } from "./documents.markdown";
import type { Db } from "./documents.shared";
import { uniqueFilename } from "./documents.emailIntake";

export const WHATSAPP_FOLDER_NAME = "WhatsApp";
/** Most characters one conversation document may hold; a longer day starts the next document of that day. */
export const CONVERSATION_MAX_CHARS = 400_000;

export type WhatsappDocument = { document_id: string; version_id: string; filename: string };

type Writer = { projectId: string; orgId: string | null; userId: string };

/** The person may still edit the matter; otherwise nothing is written. */
async function mayWrite(db: Db, args: Writer): Promise<ServiceResult<{ orgId: string | null }>> {
    const access = await checkProjectAccess(args.projectId, args.userId, null, db);
    if (!access.ok) return failure("not_found", "Project not found");
    if (!can(access.projectRole, "content.edit")) return failure("forbidden", "You do not have permission to write in this project.");
    return ok({ orgId: access.project.org_id ?? args.orgId });
}

/** The matter's top-level folder «WhatsApp»: found, or made when it is not there. */
export async function whatsappFolder(db: Db, args: { projectId: string; userId: string }): Promise<ServiceResult<string>> {
    const { data, error } = await db
        .from("project_subfolders")
        .select("id")
        .eq("project_id", args.projectId)
        .eq("name", WHATSAPP_FOLDER_NAME)
        .is("parent_folder_id", null)
        .limit(1);
    if (error) return internalFailure(error);
    const found = ((data ?? []) as { id: string }[])[0];
    if (found) return ok(found.id);
    const { data: created, error: insertError } = await db
        .from("project_subfolders")
        .insert({ project_id: args.projectId, user_id: args.userId, name: WHATSAPP_FOLDER_NAME, parent_folder_id: null })
        .select("id")
        .single();
    if (insertError || !created) return internalFailure(insertError ?? new Error("folder insert returned no row"));
    return ok((created as { id: string }).id);
}

/** A file a group sent, stored exactly as received as a NEW document in the folder «WhatsApp». */
export async function storeWhatsappFile(
    db: Db,
    args: Writer & { filename: string; bytes: Buffer | LocalFile; fileType: string; alsoTaken?: ReadonlySet<string> },
): Promise<ServiceResult<WhatsappDocument>> {
    if (!storageEnabled) return failure("unavailable", "File storage is not available right now.");
    const allowed = await mayWrite(db, args);
    if (!allowed.ok) return allowed;
    const folder = await whatsappFolder(db, args);
    if (!folder.ok) return folder;
    const doc = { id: "", user_id: args.userId, project_id: args.projectId, org_id: allowed.data.orgId, folder_id: folder.data };
    let filename: string;
    try {
        const taken = new Set(await namesInContainer(db, doc, args.userId));
        for (const name of args.alsoTaken ?? []) taken.add(name.toLowerCase());
        filename = uniqueFilename(args.filename, taken);
    } catch (error) {
        return internalFailure(error);
    }
    const stored = await storeDerivedDocument(db, { doc, userId: args.userId, filename, bytes: args.bytes, fileType: args.fileType, source: "whatsapp" });
    if (!stored.ok) return stored;
    return ok({ document_id: stored.data.document_id, version_id: stored.data.version_id, filename: stored.data.filename });
}

/** `WhatsApp – Grupo – 2026-12-08.md`: the group's name keeps letters, digits, spaces and hyphens only. */
export function conversationFilename(group: string, day: string, part = 1): string {
    const name = group.normalize("NFC").replace(/[^\p{L}\p{M}\p{N} -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 80).trim() || "Grupo";
    return `WhatsApp \u2013 ${name} \u2013 ${day}${part > 1 ? ` (${part})` : ""}.md`;
}

/**
 * Adds `addition` (Markdown lines) to the day's conversation document, as ITS NEXT VERSION; when the day has
 * no document yet (or the person moved it to the Papelera, or replaced it with a file that is not text, or it
 * is full) a new one is made. `created` says which. The caller keeps the returned document id for the day.
 */
export async function appendConversation(
    db: Db,
    args: Writer & { documentId: string | null; title: string; addition: string },
): Promise<ServiceResult<WhatsappDocument & { created: boolean }>> {
    if (!storageEnabled) return failure("unavailable", "File storage is not available right now.");
    const allowed = await mayWrite(db, args);
    if (!allowed.ok) return allowed;
    for (let attempt = 0; attempt < 3 && args.documentId; attempt += 1) {
        const appended = await appendToExisting(db, { ...args, documentId: args.documentId });
        if (appended === "retry") {
            // Moved on twice under us: the batch waits for the next pass rather than making a second document of the day.
            if (attempt === 2) return failure("conflict", "The conversation document keeps changing.");
            continue;
        }
        if (appended) return appended;
        break;
    }
    return createConversation(db, args, allowed.data.orgId);
}

async function appendToExisting(
    db: Db,
    args: Writer & { documentId: string; addition: string },
): Promise<ServiceResult<WhatsappDocument & { created: boolean }> | "retry" | null> {
    const { data: row, error } = await db.from("documents").select("id, project_id, trashed_at").eq("id", args.documentId).maybeSingle();
    if (error) return internalFailure(error);
    if (!row || (row as { project_id: string | null }).project_id !== args.projectId) return null;
    // A day's document the person moved to the Papelera is not written to again: the next batch starts a new one.
    if ((row as { trashed_at: string | null }).trashed_at) return null;
    const active = await loadActiveVersion(args.documentId, db);
    if (!active || (active.file_type ?? "").toLowerCase() !== "md") return null;
    const bytes = await downloadFile(active.storage_path);
    if (!bytes) return null;
    const before = decodeMarkdownBytes(bytes);
    if (before.length + args.addition.length > CONVERSATION_MAX_CHARS) return null;
    const next = Buffer.from(`${before.endsWith("\n") ? before : `${before}\n`}${args.addition}`, "utf8");
    try {
        await requireStorageRoom(db, { purpose: "document_version_create", destination: { document_id: args.documentId }, userId: args.userId }, next.byteLength);
    } catch (thrown) {
        if (thrown instanceof StorageQuotaExceededError) return failure("unprocessable", STORAGE_QUOTA_EXCEEDED_DETAIL, STORAGE_QUOTA_EXCEEDED_CODE);
        return internalFailure(thrown);
    }
    const filename = active.filename || "WhatsApp.md";
    const key = versionStorageKey(args.userId, args.documentId, randomUUID(), filename);
    await uploadFile(key, next.buffer.slice(next.byteOffset, next.byteOffset + next.byteLength) as ArrayBuffer, "text/markdown");
    const created = await createDocumentVersion(db, {
        authorship: { kind: "author", userId: args.userId },
        document_id: args.documentId,
        storage_path: key,
        source: "whatsapp",
        filename,
        file_type: "md",
        // The database numbers only uploads and edits when it is not told: a version of source `whatsapp` is told.
        version_number: (active.version_number ?? 1) + 1,
        size_bytes: next.byteLength,
        content_sha256: contentSha256(next),
        base_version_id: active.id,
    });
    if (isVersionConflict(created.error)) {
        await deleteFileBestEffort(key, "whatsapp-conversation-conflict");
        return "retry";
    }
    // On a database error the commit outcome may be unknown: the stored object is kept.
    if (created.error || !created.data) return internalFailure(created.error ?? new Error("version insert returned no row"));
    return ok({ document_id: args.documentId, version_id: created.data.id, filename, created: false });
}

async function createConversation(
    db: Db,
    args: Writer & { title: string; addition: string },
    orgId: string | null,
): Promise<ServiceResult<WhatsappDocument & { created: boolean }>> {
    const folder = await whatsappFolder(db, args);
    if (!folder.ok) return folder;
    const doc = { id: "", user_id: args.userId, project_id: args.projectId, org_id: orgId, folder_id: folder.data };
    let filename: string;
    try {
        filename = uniqueFilename(args.title, new Set(await namesInContainer(db, doc, args.userId)));
    } catch (error) {
        return internalFailure(error);
    }
    const stored = await storeDerivedDocument(db, { doc, userId: args.userId, filename, bytes: Buffer.from(args.addition, "utf8"), fileType: "md", source: "whatsapp" });
    if (!stored.ok) return stored;
    return ok({ document_id: stored.data.document_id, version_id: stored.data.version_id, filename: stored.data.filename, created: true });
}
