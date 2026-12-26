// Export the files of up to 25 chosen documents from the connected application,
// with ONE confirmation inside the chat and a record per file (design: «Claude
// como LiTT», Q4).
//
// Reading a document already sends its text to the client's AI; what is new
// here is the file itself, in its own format. So it is the same two steps as
// accepting tracked changes:
//
// - Step 1 (no `confirm`): sends nothing. It lists every file that would leave
//   (final name, version, size; for a variant, what it would carry) and returns
//   one confirmation token valid 10 minutes, tied to this person, this
//   connection, the workspace, the variant, the audience, the list as asked
//   (order and names included) and the version and content of every document.
//   All or nothing: one document that cannot leave refuses the call.
// - Step 2 (with the token): checks the token and the web's own rules on the
//   whole list again, records one export per file and returns the files as
//   embedded resources. One reply carries at most what one file may weigh; the
//   rest are named in `not_sent` and asked for with `only`.
//
// A Word file can also leave with the reasons of its pending changes in the
// margin (`with_reasons`) or as a clean copy (`clean`), and `audience` leaves
// out the comments and reasons not meant for that reader. Those files are made
// in memory by the documents module; with the defaults the stored file leaves
// as it is. The caller may name each file (`lib/exportFilename.ts`); one with
// no name leaves with the workspace's convention (docs/download-naming.md).
//
// Loose files, never an archive: there is no matter or folder argument, so a
// case file cannot leave as such. Who may take a file out is exactly who may
// download it in the web: they can open the document and its version is not a
// pasante's draft a mentor has not approved (`documents.download.ts`, one rule
// for both). The bytes are only read or made in memory, never stored, so no
// storage is asked for.

import { z } from "zod";
import { contentTypeForDocumentType } from "../../lib/documentTypes";
import { COMMENT_AUDIENCES, type CommentAudience } from "../../lib/docxAudience";
import { checkAskedFilename, finalExportFilenames, MAX_EXPORT_FILENAME_CHARS } from "../../lib/exportFilename";
import { findPersonalWorkspaceDisabled } from "../../lib/managedAccounts";
import { reportError } from "../../lib/observability/report";
import type { ServiceFailure } from "../../lib/serviceResult";
import {
    createDownloadNamer,
    describeDocumentExport,
    DOCUMENT_EXPORT_MAX_BYTES,
    EXPORT_VARIANTS,
    locateDocumentExport,
    readDocumentExport,
    VERSION_CHANGED_CODE,
    type DownloadNamer,
    type ExportVariant,
} from "../documents/documents.service";
import { recordMcpExport } from "./mcp.calls";
import { basesHash, canonical, named, sha256 } from "./mcp.listCall";
import { signTicket, verifyTicket } from "./mcp.tickets";
import { defineMcpTool, McpToolError, type McpCall, type McpToolOutput } from "./mcp.tools";
import { emailOf } from "./mcp.tools.documentOps";
import { documentWorkspace, idSchema, loadDocument, notFound, serviceFailure, UNTRUSTED_NOTICE } from "./mcp.toolkit";

export const MAX_EXPORT_DOCUMENTS = 25;
/** A confirmation token lives this long. */
const CONFIRM_TTL_SECONDS = 10 * 60;
const MAX_MB = DOCUMENT_EXPORT_MAX_BYTES / (1024 * 1024);

const exportedDocumentSchema = z.strictObject({
    document_id: idSchema("document_id"),
    version_id: idSchema("version_id").optional().describe("A version of that document, as listed by list_document_versions. Omit for the current one."),
    filename: z
        .string()
        .max(1000)
        .optional()
        .describe(`The name the person wants for THIS file: 1 to ${MAX_EXPORT_FILENAME_CHARS} characters. LiTT adds the extension of the file that leaves. Omit to name it by the workspace's file name convention.`),
});

type Item = z.infer<typeof exportedDocumentSchema>;

/** The database writes ids in lower case; a caller may not. */
const lowerIds = (item: Item): Item => ({
    ...item,
    document_id: item.document_id.toLowerCase(),
    ...(item.version_id ? { version_id: item.version_id.toLowerCase() } : {}),
});

/** Each document once and every asked-for name usable: the names, in the list's order. */
function checkList(documents: readonly Item[]): (string | undefined)[] {
    const seen = new Set<string>();
    return documents.map((item, index) => {
        const where = `documents[${index}] (${item.document_id})`;
        if (seen.has(item.document_id))
            throw new McpToolError("duplicate_document", `${where} is already in the list.`, "Give each document once.");
        seen.add(item.document_id);
        if (item.filename === undefined) return undefined;
        const checked = checkAskedFilename(item.filename);
        if (!checked.ok)
            throw new McpToolError("invalid_filename", `${where}: ${checked.rule}.`, "Ask the person for another name for that file.");
        return checked.name;
    });
}

/**
 * One document's part of the call: whatever stops it is answered with its place and id. A failure the person cannot
 * act on (storage, a lookup) is reported with its cause here and answered as the runner would, naming the document.
 */
function forDocument<T>(index: number, documentId: string, work: () => Promise<T>): Promise<T> {
    return named(index, documentId, async () => {
        try {
            return await work();
        } catch (error) {
            if (error instanceof McpToolError || findPersonalWorkspaceDisabled(error)) throw error;
            reportError(error, { tags: { component: "mcp", operation: "mcp.tool" }, extra: { tool: "export_documents" } });
            throw new McpToolError("internal_error", "LiTT could not complete this request.");
        }
    });
}

type Wanted = { userId: string; userEmail: string | undefined; variant: ExportVariant; audience: CommentAudience; namer: DownloadNamer };

/** What the documents module is asked about one item: a document of the call's workspace, and which version. */
async function askFor(call: McpCall, item: Item, wanted: Wanted) {
    const { doc, workspace } = await loadDocument(call, item.document_id);
    // One call works in one workspace, the first document's: the records below carry it. The person can open this
    // document (it was just loaded), so the answer says what to do instead of calling it missing.
    if (workspace !== call.workspace)
        throw new McpToolError(
            "mixed_workspace",
            "This document is in another workspace than the first of the list. Nothing was sent.",
            "Export the documents of each workspace in a call of their own.",
        );
    const versionId = item.version_id ?? (typeof doc.current_version_id === "string" ? doc.current_version_id : null);
    if (!versionId) throw new McpToolError("no_version", "This document has no file yet.");
    return { ...wanted, documentId: item.document_id, versionId };
}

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

export const exportDocumentsTool = defineMcpTool({
    name: "export_documents",
    title: "Export documents' files",
    description:
        `Takes the files of 1 to ${MAX_EXPORT_DOCUMENTS} chosen documents out of LiTT into this conversation, each in its own format (Word, PDF or other), with ONE confirmation, in TWO STEPS. Step 1: call it with documents (each a document_id, a version_id only if the person asked for a version other than the current one, and a filename only if the person wants that file named a certain way: without one LiTT names it by the workspace's file name convention), WITHOUT confirm. Nothing is sent: it returns the list of files that would leave, with the final name of each, and a confirm token valid for 10 minutes. SHOW the person the whole list with those names and ask ONCE; only if they say yes, Step 2: call it again with the same arguments plus confirm, and the files come back in the result. Never pass confirm without asking. One reply carries at most ${MAX_MB} MB of files: the ones that did not fit are listed in not_sent; call again with the same documents and confirm plus only set to those ids (only also asks again for a file that did not reach the conversation). Loose files, never a zip; you choose documents one by one, all of one workspace: there is no way to export a matter or a folder. If one document of the list cannot leave, nothing does and it is named. A single file over ${MAX_MB} MB is downloaded in LiTT. Same access as downloading in LiTT: the person must be able to open each document, and a pasante's draft a mentor has not approved cannot leave. Every file that leaves is recorded (who, which document and version, the variant and audience, size and hash; never its name or content). Nothing is changed or deleted in LiTT. variant and audience apply to the whole list and, other than their defaults, take Word files only: variant "with_reasons" adds each pending change's reason as a margin comment (current version only); variant "clean" sends it with every change accepted and no comments; audience "client" leaves out the comments and reasons marked [Interno], and "counterparty" those marked [Interno] or [Cliente]. Step 1 says what each such file would carry. Use the narrower audience whenever the files are for someone outside the firm.`,
    inputSchema: z.strictObject({
        documents: z
            .array(exportedDocumentSchema)
            .min(1)
            .max(MAX_EXPORT_DOCUMENTS)
            .describe(`The documents whose files to export, 1 to ${MAX_EXPORT_DOCUMENTS}, each once.`),
        variant: z
            .enum(EXPORT_VARIANTS)
            .optional()
            .describe("For every document of the list. original (default): the file as stored. with_reasons: a Word file with each pending change's reason in the margin. clean: a Word file with every change accepted and no comments."),
        audience: z
            .enum(COMMENT_AUDIENCES)
            .optional()
            .describe("Who will receive the files: internal (default, everything stays), client (no [Interno] comments or reasons) or counterparty (no marked comments or reasons). Word files only."),
        confirm: z
            .string()
            .max(2000)
            .optional()
            .describe("The confirm token of step 1. Pass it only after the person has seen the list of files and said yes."),
        only: z
            .array(idSchema("only"))
            .min(1)
            .max(MAX_EXPORT_DOCUMENTS)
            .optional()
            .describe("With confirm: send just these document_ids of documents (those listed in not_sent, or a file that did not arrive)."),
    }),
    // The files leave the system: it is not a read. It writes the export records and holds a
    // confirmation, so it is on the write lane with the permission to write (like accepting changes).
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It changes nothing in LiTT and deletes nothing.
    destructive: false,
    // The same call a second time sends the same files again, which changes nothing in LiTT.
    idempotent: true,
    // One call may open up to 25 Word files in the isolated process.
    heavy: "sync",
    audit: "strict",
    // The call is about several documents: none is named as its own. Each file has its own record.
    auditRefs: () => ({}),
    resolveWorkspace: (args, call) => {
        const first = args.documents[0]!.document_id.toLowerCase();
        return forDocument(0, first, () => documentWorkspace(call, first));
    },
    handler: async (args, call): Promise<McpToolOutput> => {
        const documents = args.documents.map(lowerIds);
        const askedNames = checkList(documents);
        const only = args.only?.map((id) => id.toLowerCase());
        if (only && args.confirm === undefined)
            throw new McpToolError("invalid_arguments", "only goes with confirm: first show the person the whole list.");
        const unknown = only?.find((id) => !documents.some((item) => item.document_id === id));
        if (unknown) throw new McpToolError("invalid_arguments", `only: ${unknown} is not one of documents.`);
        const variant = args.variant ?? "original";
        const audience = args.audience ?? "internal";
        const wanted: Wanted = {
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            variant,
            audience,
            namer: createDownloadNamer(call.db, call.principal.userId),
        };
        const finalNames = (files: readonly { filename: string; file_type: string | null }[]) =>
            finalExportFilenames(files.map((file, index) => ({ asked: askedNames[index], current: file.filename, fileType: file.file_type })));
        const listHash = sha256(canonical(documents));
        const baseHash = (files: readonly { version_id: string; content_sha256: string | null }[]) =>
            basesHash(files.map((file, index) => [documents[index]!.document_id, file.version_id, file.content_sha256]));

        if (args.confirm === undefined) {
            const files = [];
            for (const [index, item] of documents.entries())
                files.push(
                    await forDocument(index, item.document_id, async () => {
                        const described = await describeDocumentExport(call.db, await askFor(call, item, wanted));
                        if (!described.ok) refuse(described, "describe document export");
                        return described.file;
                    }),
                );
            const names = finalNames(files);
            const { ticket, expiresAt } = signTicket(
                {
                    kind: "document_export_list",
                    u: wanted.userId,
                    g: call.principal.grantId,
                    w: call.workspace ?? "",
                    d: { list: listHash, base: baseHash(files), variant, audience },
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
                            variant,
                            audience,
                            count: files.length,
                            total_bytes: files.reduce((sum, file) => sum + file.size_bytes, 0),
                            documents: files.map((file, index) => ({
                                document_id: documents[index]!.document_id,
                                version_id: file.version_id,
                                version_number: file.version_number,
                                filename: names[index],
                                file_type: file.file_type,
                                size_bytes: file.size_bytes,
                                ...(file.contents ? { contents: file.contents } : {}),
                            })),
                            confirm_token: ticket,
                            confirm_token_expires_at: expiresAt,
                            consequence:
                                "Confirming sends the files of the listed documents into this conversation, where they are no longer under LiTT's control. Nothing is changed or deleted in LiTT, and each file that leaves is recorded.",
                            next_step:
                                "Show the person the whole list in documents, with the final name of each file (and, where there are contents, what each would carry), and ask once whether to export them. If they agree, call export_documents again with the same arguments and confirm set to confirm_token.",
                            notice: UNTRUSTED_NOTICE,
                        }),
                    },
                ],
            };
        }

        const again = "Call export_documents again without confirm, show the person the list and ask again.";
        const checked = verifyTicket(args.confirm, "document_export_list");
        if (!checked.ok)
            throw new McpToolError(
                checked.reason === "expired" ? "confirmation_expired" : "confirmation_invalid",
                checked.reason === "expired" ? "The confirmation expired. Nothing was sent." : "That confirmation is not valid. Nothing was sent.",
                again,
            );
        const claims = checked.claims;
        const bound =
            claims.u === wanted.userId &&
            claims.g === call.principal.grantId &&
            claims.w === (call.workspace ?? "") &&
            claims.d.variant === variant &&
            claims.d.audience === audience &&
            claims.d.list === listHash;
        if (!bound) throw new McpToolError("confirmation_invalid", "That confirmation was not given for this list. Nothing was sent.", again);

        // The whole list again, under the download rule, before any file is read.
        const located = [];
        for (const [index, item] of documents.entries())
            located.push(
                await forDocument(index, item.document_id, async () => {
                    const ask = await askFor(call, item, wanted);
                    const found = await locateDocumentExport(call.db, ask);
                    if (!found.ok) refuse(found, "locate document export");
                    return { ask, file: found.file, storedAsIs: found.storedAsIs };
                }),
            );
        const moved = () =>
            new McpToolError(VERSION_CHANGED_CODE, "A document of the list changed after the person was asked. Nothing was sent.", again);
        // The person saw the versions the documents had then; a list that moved on is shown again.
        if (claims.d.base !== baseHash(located.map((entry) => entry.file))) throw moved();
        // Named over the whole list, so a file keeps the confirmed name whichever call sends it.
        const names = finalNames(located.map((entry) => entry.file));

        const outgoing = [];
        const notSent: string[] = [];
        let total = 0;
        // The first file always goes: each is already capped at what one reply carries.
        const fits = (bytes: number) => outgoing.length === 0 || total + bytes <= DOCUMENT_EXPORT_MAX_BYTES;
        for (const [index, item] of documents.entries()) {
            if (only && !only.includes(item.document_id)) continue;
            const { ask, file, storedAsIs } = located[index]!;
            // A stored file's size is known without reading it; after the first one that does not fit, none goes.
            if (notSent.length || (storedAsIs && !fits(file.size_bytes))) {
                notSent.push(item.document_id);
                continue;
            }
            const read = await forDocument(index, item.document_id, async () => {
                const got = await readDocumentExport(call.db, ask);
                if (!got.ok) refuse(got, "read document export");
                if (got.file.version_id !== file.version_id || got.file.content_sha256 !== file.content_sha256) throw moved();
                return got;
            });
            if (!fits(read.bytes.byteLength)) {
                notSent.push(item.document_id);
                continue;
            }
            total += read.bytes.byteLength;
            outgoing.push({ documentId: item.document_id, filename: names[index]!, bytes: read.bytes, file: read.file });
        }

        // Every file is recorded before the reply is returned: with a record missing, nothing leaves.
        for (const { documentId, bytes, file, filename } of outgoing) {
            try {
                await recordMcpExport(call.db, {
                    principal: call.principal,
                    workspace: call.workspace,
                    documentId,
                    versionId: file.version_id,
                    variant,
                    audience,
                    bytes: bytes.byteLength,
                    sha256: file.sha256,
                    extension: extensionOf(filename, file.file_type),
                });
            } catch (error) {
                reportError(error, { tags: { component: "mcp", operation: "mcp.export_event" } });
                throw new McpToolError("audit_unavailable", "The export could not be recorded, so no file was sent. Try again in a moment.");
            }
        }
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        sent: outgoing.map(({ documentId, filename, bytes, file }) => ({
                            document_id: documentId,
                            version_id: file.version_id,
                            version_number: file.version_number,
                            filename,
                            file_type: file.file_type,
                            size_bytes: bytes.byteLength,
                            sha256: file.sha256,
                            ...(file.contents ? { contents: file.contents } : {}),
                        })),
                        not_sent: notSent,
                        variant,
                        audience,
                        notice: `${outgoing.length} file(s) are attached as resources, in the order of sent. If fewer reached the conversation, ask for the missing ones with only. ${UNTRUSTED_NOTICE}`,
                        ...(notSent.length
                            ? { next_step: "One reply could not carry every file. Call export_documents again with the same documents and confirm, plus only set to the ids in not_sent." }
                            : {}),
                    }),
                },
            ],
            files: outgoing.map(({ documentId, filename, bytes, file }) => ({
                uri: `litt-export://document/${documentId}/version/${file.version_id}/${encodeURIComponent(filename)}`,
                mimeType: contentTypeForDocumentType(file.file_type),
                blob: bytes.toString("base64"),
            })),
        };
    },
});
