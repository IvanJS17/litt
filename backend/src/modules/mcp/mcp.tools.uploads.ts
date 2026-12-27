// Uploading a file: a new document into a matter, or a new version of a
// document (design §4.1).
//
// An MCP call cannot carry file bytes. The tool opens an ordinary upload
// session (the one the web uses: same manifest rules, same limits, same
// destination authorization) and hands back a one-time signed URL; the file
// goes to storage by PUT, from wherever the client can run one, and the
// upload worker turns it into a document through the documents module. No
// bytes pass through this server and nothing here writes a version.

import { z } from "zod";
import { storageEnabled } from "../../lib/storage";
import { uploadSessionRateLimitConfiguration } from "../../lib/runtimeConfig";
import {
    completeUploadSessionFile,
    getUploadSession,
    openUploadSession,
    type UploadFailure,
} from "../uploads/uploads.service";
import { countPendingChanges, VERSION_CONFLICT_CODE } from "../documents/documents.service";
import { MAX_DOCUMENT_UPLOAD_BYTES } from "../../lib/documentTypes";
import { landingFolderForUpload } from "../projects/projects.service";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import { documentWorkspace, idSchema, matterWorkspace, notFound, serviceFailure } from "./mcp.toolkit";
import { editorWorkspace, requireReleasable } from "./mcp.tools.documentChanges";

/** An upload refusal the person can act on, in the words the uploads module authored. */
function uploadRefusal(failure: UploadFailure): never {
    if (failure.kind === "internal") throw serviceFailure("upload", failure.error);
    const body = failure.body as { code?: unknown; detail?: unknown };
    const detail = typeof body.detail === "string" ? body.detail : "The upload was refused.";
    switch (failure.status) {
        case 403:
            throw new McpToolError("forbidden", detail);
        case 404:
            throw new McpToolError("not_found", detail);
        case 410:
            throw new McpToolError("upload_expired", detail, "Request a new upload.");
        case 413:
            throw new McpToolError(typeof body.code === "string" ? body.code : "upload_too_large", detail);
        case 429:
            throw new McpToolError("rate_limited", detail, "Try again later.");
        case 409:
            // Only opening a new version answers this: the uploads module's sentence is the web editor's.
            if (body.code === VERSION_CONFLICT_CODE)
                throw new McpToolError(
                    VERSION_CONFLICT_CODE,
                    "This document changed: base_version_id is no longer its current version. No upload was opened.",
                    "See the current version with list_document_versions, redo the work on it and request the upload again with that base_version_id.",
                );
            throw new McpToolError(
                typeof body.code === "string" ? body.code : "upload_conflict",
                detail,
                body.code === "upload_incomplete"
                    ? "Send the file with the PUT request first, then call complete_document_upload again."
                    : undefined,
            );
        default:
            throw new McpToolError(typeof body.code === "string" ? body.code : "invalid_upload", detail);
    }
}

type SessionFile = {
    id: string;
    filename: string;
    status: string;
    error_code?: string | null;
    expected_size_bytes?: number;
    result?: { id?: string; changes_found?: number; changes_gone?: number } | null;
    upload?: { method: string; url: string; headers: Record<string, string>; expires_at: string };
};
type SessionBody = {
    session?: { id: string; status: string; expires_at: string; purpose?: string; destination?: { project_id?: string; document_id?: string; version_label?: string } };
    files?: SessionFile[];
};

/** The document a session adds a version to; null for a session that makes a new document. */
const versionTarget = (body: SessionBody): string | null =>
    body.session?.purpose === "document_version_create" ? (body.session.destination?.document_id ?? null) : null;

/** The session's matter or document, once the person can still open it and the grant covers it. */
async function sessionWorkspace(call: McpCall, sessionId: string): Promise<string> {
    const found = await getUploadSession(call.db, sessionId, call.principal.userId);
    if (!found.ok) {
        if (found.kind === "internal") throw serviceFailure("upload session", found.error);
        throw notFound("The upload");
    }
    const documentId = versionTarget(found.data as SessionBody);
    if (documentId) return documentWorkspace(call, documentId);
    const projectId = (found.data as SessionBody).session?.destination?.project_id;
    if (!projectId) throw notFound("The upload");
    return matterWorkspace(call, projectId);
}

type UploadTarget =
    | { matterId: string; folderId?: string }
    | { documentId: string; baseVersionId: string; versionLabel?: string };

/** A new document (matter_id) or a new version (document_id and base_version_id), never both. Only a new version takes a label. */
function uploadTarget(args: { matter_id?: string; folder_id?: string; document_id?: string; base_version_id?: string; version_label?: string; over_pending_changes?: boolean }): UploadTarget {
    const { matter_id: matterId, folder_id: folderId, document_id: documentId, base_version_id: baseVersionId, version_label: versionLabel } = args;
    // What belongs to a new version is refused with matter_id, never ignored.
    if (matterId && !documentId && !baseVersionId && versionLabel === undefined && args.over_pending_changes === undefined) return { matterId, folderId };
    if (documentId && baseVersionId && !matterId && !folderId) return { documentId, baseVersionId, versionLabel };
    throw new McpToolError(
        "invalid_arguments",
        "Give matter_id (a new document, folder_id optional) or document_id with base_version_id (a new version of that document, version_label and over_pending_changes optional), not both.",
    );
}

/** An upload asked over changes LiTT proposed that are still to decide, without `over_pending_changes`. */
export const CHANGES_STILL_TO_DECIDE_CODE = "changes_still_to_decide";

/**
 * LiTT's own sentences about a file from outside and the changes still to decide: each is looked for in that
 * file when it becomes current, and one not found there is closed, so a person decides to upload over them.
 */
const pendingChangesRefusal = (count: number) =>
    new McpToolError(
        CHANGES_STILL_TO_DECIDE_CODE,
        `This document has ${count} change(s) LiTT proposed that are still to decide. When a file saved in another program becomes the current version, LiTT looks for each of them again in that file; the ones it does not find there are closed, counted neither as accepted nor as rejected. No upload was opened.`,
        "Ask the person. Either decide or withdraw those changes first (resolve_document_changes, withdraw_document_changes) and then ask for the upload with the new current version as base_version_id; or ask again with over_pending_changes: true: get_upload_status then says how many of them LiTT found again and how many it closed.",
    );
const pendingChangesNotice = (count: number) =>
    `This upload goes over ${count} change(s) LiTT proposed that are still to decide. LiTT looks for each of them again in the new file and closes the ones it does not find there: get_upload_status says how many of each.`;

export const requestDocumentUpload = defineMcpTool({
    name: "request_document_upload",
    title: "Request a document upload",
    description:
        "Opens an upload of one file and returns a one-time signed URL for it: either a NEW document in a matter (matter_id), or a NEW VERSION of an existing document (document_id with base_version_id, the version the file was worked on, which must be the current one). A new version may be given its version_label here. When the document has changes LiTT proposed that are still to decide, no upload is opened and the answer is changes_still_to_decide with how many they are: when a file saved in another program becomes the current version, LiTT looks for each of them again in it and closes the ones it does not find there, counted neither as accepted nor as rejected. They are decided or withdrawn first, or the upload is asked again with over_pending_changes: true. The file bytes are sent to that URL with an HTTP PUT (not through this tool); then complete_document_upload tells LiTT to process it. Supported types and size limits are the same as in the web app: a PDF up to 200 MB; Word, Excel, PowerPoint and Markdown up to 50 MB; a picture up to 20 MB and a recording up to 25 MB (pictures and recordings only as new documents). A new version needs the permission to edit the document, keeps the earlier versions and records no tracked changes. If the document changes while the file is being processed, nothing is written and the file ends in error with document_changed: see the current version with list_document_versions, redo the work on it and request a new upload.",
    inputSchema: z.object({
        matter_id: idSchema("matter_id").optional().describe("For a new document: its matter. Give this or document_id."),
        folder_id: idSchema("folder_id").optional().describe("Only with matter_id: a folder of the matter. Omit and the file lands in the matter's «Por clasificar» folder, where it waits to be filed (see propose_organization); nothing moves it from there without the person's confirmation."),
        document_id: idSchema("document_id").optional().describe("For a new version: the document. Give this or matter_id."),
        base_version_id: idSchema("base_version_id").optional().describe("Required with document_id: the version_id the file was worked on. Refused if the document has another current version."),
        version_label: z.string().optional().describe("Only with document_id: the label of the new version, one line without spaces at either end."),
        over_pending_changes: z.boolean().optional().describe("Only with document_id: true opens the upload although the document has changes LiTT proposed that are still to decide; those LiTT does not find in the new file are closed. Ask the person first."),
        filename: z.string().trim().min(1).max(255).describe("Name with extension, e.g. contrato.docx. For a new version the document keeps its own name: only the extension of this one is taken."),
        size_bytes: z.number().int().positive().max(MAX_DOCUMENT_UPLOAD_BYTES).describe("Exact size of the file in bytes."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It adds a document or a version; what exists stays.
    destructive: false,
    audit: "strict",
    auditRefs: (args) =>
        args.document_id ? { documentId: args.document_id, versionId: args.base_version_id } : { projectId: args.matter_id },
    resolveWorkspace: (args, call) => {
        const target = uploadTarget(args);
        return "documentId" in target ? editorWorkspace(call, target.documentId) : matterWorkspace(call, target.matterId);
    },
    handler: async (args, call) => {
        const target = uploadTarget(args);
        if (!storageEnabled)
            throw new McpToolError("storage_unavailable", "File storage is not available right now.", "Try again later.");
        const userEmail = await call.userEmail();
        let destination: { purpose: string; destination: Record<string, unknown> };
        let pending = 0;
        if ("documentId" in target) {
            // A held version is not worked on outside LiTT: the same rule as edit_document.
            await requireReleasable(call, target.documentId, target.baseVersionId);
            // Asked before the session opens: a refusal leaves none behind, which would hold the document's next upload.
            pending = (await countPendingChanges(call.db, [target.documentId])).get(target.documentId) ?? 0;
            if (pending && !args.over_pending_changes) throw pendingChangesRefusal(pending);
            destination = {
                purpose: "document_version_create",
                destination: {
                    document_id: target.documentId,
                    base_version_id: target.baseVersionId,
                    ...(target.versionLabel === undefined ? {} : { version_label: target.versionLabel }),
                },
            };
        } else {
            // No folder chosen: the file waits in «Por clasificar» instead of the top level.
            const folderId =
                target.folderId ?? (await landingFolderForUpload(call.db, { projectId: target.matterId, userId: call.principal.userId, userEmail }));
            destination = {
                purpose: "document_create",
                destination: { scope: "project", project_id: target.matterId, ...(folderId ? { folder_id: folderId } : {}) },
            };
        }
        const opened = await openUploadSession(call.db, {
            userId: call.principal.userId,
            userEmail,
            body: {
                ...destination,
                files: [{ client_id: "mcp-upload", filename: args.filename, size_bytes: args.size_bytes }],
            },
            hourlySessionLimit: uploadSessionRateLimitConfiguration().sessionCreationMaxPerHour,
            viaClientId: call.principal.clientId,
        });
        if (!opened.ok) uploadRefusal(opened);
        const body = opened.data as SessionBody;
        const file = body.files?.[0];
        if (!body.session || !file?.upload) throw serviceFailure("open upload session");
        return mcpText({
            upload_session_id: body.session.id,
            expires_at: body.session.expires_at,
            file: { filename: file.filename, size_bytes: file.expected_size_bytes ?? args.size_bytes },
            upload: file.upload,
            ...(pending ? { pending_changes: pending, pending_changes_notice: pendingChangesNotice(pending) } : {}),
            next_step:
                "Send the file's bytes to upload.url with the method and headers given, then call complete_document_upload.",
        });
    },
});

export const completeDocumentUpload = defineMcpTool({
    name: "complete_document_upload",
    title: "Complete a document upload",
    description:
        "Tells LiTT the file was sent to the signed URL of request_document_upload, so it verifies and processes it into a document or a new version. Safe to call again; use get_upload_status to follow the result.",
    inputSchema: z.object({ upload_session_id: idSchema("upload_session_id") }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    audit: "strict",
    resolveWorkspace: (args, call) => sessionWorkspace(call, args.upload_session_id),
    handler: async (args, call) => {
        const userId = call.principal.userId;
        const found = await getUploadSession(call.db, args.upload_session_id, userId);
        if (!found.ok) uploadRefusal(found);
        const files = ((found.data as SessionBody).files ?? []).filter((file) =>
            ["pending_upload", "verifying", "uploaded"].includes(file.status),
        );
        let latest: SessionBody | null = null;
        for (const file of files) {
            const done = await completeUploadSessionFile(call.db, {
                sessionId: args.upload_session_id,
                fileId: file.id,
                userId,
                failed: false,
            });
            if (!done.ok) uploadRefusal(done);
            latest = done.data.body as SessionBody;
        }
        const body = latest ?? (found.data as SessionBody);
        return mcpText(statusOf(args.upload_session_id, body));
    },
});

function statusOf(sessionId: string, body: SessionBody) {
    const target = versionTarget(body);
    // The label the upload gave the version; set_document_version_label may have changed it since.
    const label = body.session?.destination?.version_label;
    return {
        upload_session_id: sessionId,
        status: body.session?.status ?? null,
        files: (body.files ?? []).map((file) => {
            // What the worker made: the document of a new one, the version of a new version.
            const made = file.status === "completed" ? (file.result?.id ?? null) : null;
            return {
                filename: file.filename,
                status: file.status,
                error_code: file.error_code ?? null,
                // Present once the file was processed.
                document_id: target ? (made && target) : made,
                ...(target && made ? { version_id: made, ...(label ? { version_label: label } : {}) } : {}),
                // Present when the document had changes still to decide as this file was processed.
                ...(made && typeof file.result?.changes_gone === "number"
                    ? { changes_found: file.result.changes_found, changes_gone: file.result.changes_gone }
                    : {}),
            };
        }),
    };
}

export const getUploadStatus = defineMcpTool({
    name: "get_upload_status",
    title: "Get an upload's status",
    description:
        "Shows where an upload started with request_document_upload stands: waiting for the file, processing, completed (with the document_id, and the version_id when it added a version) or failed. When the document had changes LiTT proposed that were still to decide, the completed file also says changes_found (still pending, found again in the new file) and changes_gone (closed because they were not found there: neither accepted nor rejected). A new version whose document changed while the file was processed fails with document_changed and writes nothing: see the current version with list_document_versions, redo the work on it and request a new upload.",
    inputSchema: z.object({ upload_session_id: idSchema("upload_session_id") }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    resolveWorkspace: (args, call) => sessionWorkspace(call, args.upload_session_id),
    handler: async (args, call) => {
        const found = await getUploadSession(call.db, args.upload_session_id, call.principal.userId);
        if (!found.ok) uploadRefusal(found);
        return mcpText(statusOf(args.upload_session_id, found.data as SessionBody));
    },
});
