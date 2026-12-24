// Export ONE document's file from the connected application, with a
// confirmation inside the chat and a record (design: «Claude como LiTT», Q4).
//
// Reading a document already sends its text to the client's AI; what is new
// here is the file itself, in its own format. So it is the same two steps as
// accepting tracked changes:
//
// - Step 1 (no `confirm`): sends nothing. It says which file would leave (name,
//   version, size; for a variant, what it would carry) and returns a
//   confirmation token valid 10 minutes, tied to this person, this connection,
//   the document, its version, the variant and the audience.
// - Step 2 (with the token): checks the token and the web's own rules again,
//   records the export, and returns the file as an embedded resource.
//
// A Word file can also leave with the reasons of its pending changes in the
// margin (`with_reasons`) or as a clean copy (`clean`), and `audience` leaves
// out the comments and reasons not meant for that reader. Those files are made
// in memory by the documents module; with the defaults the stored file leaves
// as it is.
//
// One document at a time: the tool takes one document id. There is no matter,
// folder or list argument and no archive, so the whole case file cannot leave
// this way. Who may take the file out is exactly who may download it in the
// web: they can open the document and its version is not a pasante's draft a
// mentor has not approved (`documents.download.ts`, one rule for both). The
// bytes are only read or made in memory, never stored, so no storage is asked for.

import { z } from "zod";
import { contentTypeForDocumentType } from "../../lib/documentTypes";
import { COMMENT_AUDIENCES } from "../../lib/docxAudience";
import { reportError } from "../../lib/observability/report";
import type { ServiceFailure } from "../../lib/serviceResult";
import {
    describeDocumentExport,
    DOCUMENT_EXPORT_MAX_BYTES,
    EXPORT_VARIANTS,
    readDocumentExport,
    VERSION_CHANGED_CODE,
} from "../documents/documents.service";
import { recordMcpExport } from "./mcp.calls";
import { signTicket, verifyTicket } from "./mcp.tickets";
import { defineMcpTool, McpToolError, type McpToolOutput } from "./mcp.tools";
import { documentUrl, emailOf } from "./mcp.tools.documentOps";
import { documentWorkspace, idSchema, loadDocument, notFound, serviceFailure, UNTRUSTED_NOTICE } from "./mcp.toolkit";

/** A confirmation token lives this long. */
const CONFIRM_TTL_SECONDS = 10 * 60;

/** A refusal of the document service, in the words the module authored. */
function refuse(failed: ServiceFailure | { ok: false; kind: "not_found"; detail: string }, operation: string): never {
    const f = failed as ServiceFailure;
    switch (f.kind) {
        case "error":
            throw serviceFailure(operation, f.error);
        case "not_found":
            throw notFound("The document");
        case "forbidden":
            throw new McpToolError("forbidden", f.detail);
        case "conflict":
            throw new McpToolError(f.code ?? "conflict", f.detail);
        case "unavailable":
            throw new McpToolError(f.code ?? "unavailable", f.detail, "Try again in a moment.");
        case "validation":
            throw new McpToolError(
                f.code ?? "invalid_request",
                f.detail,
                f.code === "file_too_large" ? "Tell the person to download it in LiTT." : undefined,
            );
        default:
            throw new McpToolError(f.code ?? "request_refused", f.detail);
    }
}

const extensionOf = (filename: string, fileType: string | null): string | null => {
    const fromType = (fileType ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (fromType) return fromType.slice(0, 12);
    const dot = filename.lastIndexOf(".");
    return dot > 0 ? filename.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || null : null;
};

export const exportDocumentTool = defineMcpTool({
    name: "export_document",
    title: "Export one document's file",
    description:
        `Takes ONE document's file out of LiTT into this conversation, in its own format (a Word, PDF or other file), in TWO STEPS. Step 1: call it with the document_id (and a version_id only if the person asked for a version other than the current one), WITHOUT confirm. Nothing is sent: it returns which file would leave (name, version, size) and a confirm token valid for 10 minutes. TELL the person which file would leave and ask whether to export it; only if they say yes, Step 2: call it again with the same arguments plus that confirm token, and the file comes back in the result. Never pass confirm without asking. One document at a time: there is no way to export a matter, a folder or several documents, and no zip. Files up to ${DOCUMENT_EXPORT_MAX_BYTES / (1024 * 1024)} MB; a larger one is downloaded in LiTT. Same access as downloading it in LiTT: the person must be able to open it, and a pasante's draft a mentor has not approved cannot leave. Every export is recorded (who, which document and version, the variant and audience, size and hash; never the content). Nothing is changed or deleted in LiTT. For a Word file only: variant \"with_reasons\" adds each pending change's reason as a margin comment (current version only); variant \"clean\" sends it with every change accepted and no comments; audience \"client\" leaves out the comments and reasons marked [Interno], and \"counterparty\" those marked [Interno] or [Cliente]. Step 1 says what that file would carry. Use the narrower audience whenever the file is for someone outside the firm.`,
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        version_id: idSchema("version_id").optional().describe("A version of that document, as listed by list_document_versions. Omit for the current one."),
        variant: z
            .enum(EXPORT_VARIANTS)
            .optional()
            .describe("original (default): the file as stored. with_reasons: a Word file with each pending change's reason in the margin. clean: a Word file with every change accepted and no comments."),
        audience: z
            .enum(COMMENT_AUDIENCES)
            .optional()
            .describe("Who will receive the file: internal (default, everything stays), client (no [Interno] comments or reasons) or counterparty (no marked comments or reasons). Word files only."),
        confirm: z
            .string()
            .max(2000)
            .optional()
            .describe("The confirm token of step 1. Pass it only after the person has been told which file would leave and said yes."),
    }),
    // The file leaves the system: it is not a read. It writes the export record and holds a
    // confirmation, so it is on the write lane with the permission to write (like accepting changes).
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It changes nothing in LiTT and deletes nothing.
    destructive: false,
    // The same call a second time sends the same file again, which changes nothing in LiTT.
    idempotent: true,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.version_id ?? null }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call): Promise<McpToolOutput> => {
        const userId = call.principal.userId;
        const { doc } = await loadDocument(call, args.document_id);
        const currentVersionId = typeof doc.current_version_id === "string" ? doc.current_version_id : null;
        const wanted = args.version_id ?? currentVersionId;
        if (!wanted) throw new McpToolError("no_version", "This document has no file yet.");
        const variant = args.variant ?? "original";
        const audience = args.audience ?? "internal";
        const ask = { documentId: args.document_id, userId, userEmail: await emailOf(call), versionId: wanted, variant, audience };

        if (args.confirm === undefined) {
            const described = await describeDocumentExport(call.db, ask);
            if (!described.ok) refuse(described, "describe document export");
            const file = described.file;
            const { ticket, expiresAt } = signTicket(
                {
                    kind: "document_export",
                    u: userId,
                    g: call.principal.grantId,
                    w: call.workspace ?? "",
                    d: { doc: args.document_id, ver: file.version_id, sha: file.content_sha256 ?? "", variant, audience },
                },
                Date.now(),
                CONFIRM_TTL_SECONDS,
            );
            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify({
                            confirmation_required: true,
                            nothing_sent: true,
                            document_id: args.document_id,
                            version_id: file.version_id,
                            version_number: file.version_number,
                            filename: file.filename,
                            file_type: file.file_type,
                            variant,
                            audience,
                            size_bytes: file.size_bytes,
                            ...(file.contents ? { contents: file.contents } : {}),
                            confirm_token: ticket,
                            confirm_token_expires_at: expiresAt,
                            consequence:
                                "Confirming sends this one document's file into this conversation, where it is no longer under LiTT's control. Nothing is changed or deleted in LiTT, and the export is recorded.",
                            next_step: `Tell the person that the file «${file.filename}» (${file.size_bytes} bytes, version ${file.version_number ?? "?"}) would leave LiTT${file.contents ? ", what it would carry (contents)" : ""}, and ask whether to export it. If they agree, call export_document again with the same arguments and confirm set to confirm_token.`,
                        }),
                    },
                ],
            };
        }

        const checked = verifyTicket(args.confirm, "document_export");
        if (!checked.ok)
            throw new McpToolError(
                checked.reason === "expired" ? "confirmation_expired" : "confirmation_invalid",
                checked.reason === "expired" ? "The confirmation expired. Nothing was sent." : "That confirmation is not valid. Nothing was sent.",
                "Call export_document again without confirm, tell the person which file would leave and ask again.",
            );
        const claims = checked.claims;
        const bound =
            claims.u === userId &&
            claims.g === call.principal.grantId &&
            claims.w === (call.workspace ?? "") &&
            claims.d.doc === args.document_id &&
            claims.d.variant === variant &&
            claims.d.audience === audience;
        if (!bound || (args.version_id !== undefined && claims.d.ver !== args.version_id))
            throw new McpToolError(
                "confirmation_invalid",
                "That confirmation was not given for this file. Nothing was sent.",
                "Call export_document again without confirm.",
            );
        // The person saw the version the document had then; a document that moved on is shown again.
        if (claims.d.ver !== wanted)
            throw new McpToolError(
                VERSION_CHANGED_CODE,
                "This document changed after the person was asked. Nothing was sent.",
                "Call export_document again without confirm and ask the person again.",
            );

        const read = await readDocumentExport(call.db, { ...ask, versionId: claims.d.ver });
        if (!read.ok) refuse(read, "read document export");
        if ((read.file.content_sha256 ?? "") !== claims.d.sha)
            throw new McpToolError(
                VERSION_CHANGED_CODE,
                "The file changed after the person was asked. Nothing was sent.",
                "Call export_document again without confirm and ask the person again.",
            );
        // Recorded before the file is returned: with no record, nothing leaves.
        try {
            await recordMcpExport(call.db, {
                principal: call.principal,
                workspace: call.workspace,
                documentId: args.document_id,
                versionId: read.file.version_id,
                variant,
                audience,
                bytes: read.bytes.byteLength,
                sha256: read.file.sha256,
                extension: extensionOf(read.file.filename, read.file.file_type),
            });
        } catch (error) {
            reportError(error, { tags: { component: "mcp", operation: "mcp.export_event" } });
            throw new McpToolError("audit_unavailable", "The export could not be recorded, so the file was not sent. Try again in a moment.");
        }
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        sent: true,
                        document_id: args.document_id,
                        version_id: read.file.version_id,
                        version_number: read.file.version_number,
                        filename: read.file.filename,
                        file_type: read.file.file_type,
                        variant,
                        audience,
                        size_bytes: read.bytes.byteLength,
                        sha256: read.file.sha256,
                        ...(read.file.contents ? { contents: read.file.contents } : {}),
                        notice: `The file is attached as a resource. ${UNTRUSTED_NOTICE}`,
                        url: documentUrl(typeof doc.project_id === "string" ? doc.project_id : null),
                    }),
                },
            ],
            file: {
                uri: `litt-export://document/${args.document_id}/version/${read.file.version_id}/${encodeURIComponent(read.file.filename)}`,
                mimeType: contentTypeForDocumentType(read.file.file_type),
                blob: read.bytes.toString("base64"),
            },
        };
    },
});
