// Compare two Word documents and convert a document between Markdown, Word
// and PDF (design §4.6). Neither has a mode: they are deterministic server
// processes with no model in between, and no document text leaves LiTT (the
// result is a NEW document that stays in the matter).
//
// The tools call the web's own services (`compareDocuments`,
// `previewDocumentConversion`, `convertDocument`, behind POST
// /single-documents/:id/compare and …/convert[/preview]), so the rules are the
// web's: who may download the document (a pasante's unapproved draft is
// refused with `training_approval_required`, 409), who may edit where it
// lives, same matter for a comparison, the size caps and the busy parser. This
// module adds only the connection's fence: a document outside the workspaces
// the connection covers does not exist for it.

import { z } from "zod";
import type { DocumentConversionLoss } from "@mike/contracts";
import type { ServiceFailure } from "../../lib/serviceResult";
import {
    compareDocuments,
    convertDocument,
    previewDocumentConversion,
} from "../documents/documents.service";
import { refreshMatterIndex } from "../projects/projects.service";
import { mcpConfig } from "./mcp.config";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import { documentWorkspace, idSchema, notFound, serviceFailure } from "./mcp.toolkit";

const TARGETS = { markdown: "md", docx: "docx", pdf: "pdf" } as const;
const targetSchema = z
    .enum(["markdown", "docx", "pdf"])
    .describe("The format of the new document: markdown, docx (Word) or pdf. Which pairs exist depends on the source: Word to Markdown or PDF, Markdown to Word or PDF, PDF to Markdown.");

/** What each loss code means, in plain words for the person the client's AI talks to. */
const LOSS_TEXT: Record<DocumentConversionLoss, string> = {
    md_raw_html: "Raw HTML in the Markdown is not carried over.",
    md_formulas: "Formulas are not carried over.",
    md_house_style: "The result uses LiTT's own document style, not a custom one.",
    docx_comments: "Word comments are not carried over.",
    docx_tracked_changes: "Tracked changes are flattened, not kept as changes.",
    docx_headers_footers: "Headers and footers are not carried over.",
    docx_formatting: "Fine formatting (fonts, colours, spacing) is simplified.",
    docx_legal_numbering: "Legal numbering may be rewritten as plain text.",
    docx_images: "Images are not carried over.",
    docx_merged_cells: "Merged table cells are simplified.",
    docx_footnotes_as_list: "Footnotes become a list at the end.",
    pdf_fonts_and_breaks: "Fonts and page breaks may differ from the original.",
    pdf_tracked_changes_as_shown: "Tracked changes appear as they are shown, not as changes.",
    pdf_layout_lost: "The page layout is lost; only the text is kept.",
};

/** What to do next, by the refusal's code, for the codes a person can fix. */
const NEXT_STEP: Record<string, string> = {
    training_approval_required: "A mentor has to approve this draft in LiTT before it can be used.",
    convert_pdf_without_text: "The PDF is a scan: read its pages first with read_scanned_document.",
    ocr_key_missing: "Add a LandingAI key in LiTT: Settings, then Scan reading. The firm's key is used first, then the person's own where the firm allows it.",
    ocr_key_invalid: "LandingAI did not accept the key: check it in LiTT's Settings.",
    ocr_no_credits: "The LandingAI account has no credits: add some at LandingAI, then try again.",
    ocr_not_supported: "Nothing LiTT can read here: only a PDF with scanned pages (see get_scan_reading_state), or a PDF for the split.",
    ocr_too_large: "LandingAI cannot take this file (too many pages), or its reading is too large for LiTT to keep.",
    split_not_supported: "Only a PDF filed as a document can be split.",
    split_too_large: "This file is over what the split takes (400 pages, about 4 MB of text).",
    split_needs_scan_reading: "Some pages are scanned and unread: call read_scanned_document, wait until get_scan_reading_state says ready, then propose the split again.",
    split_invalid_groups: "Check the groups: each needs pages of this version (1 to page_count, none repeated), a name and a type from document_types (or null).",
    document_version_conflict: "The document changed after the proposal: call get_case_file_split_state and propose_case_file_split again.",
};

/** A document service's refusal, in the words the module authored (the web's 404/403/409/400/503). */
export function refuse(failure: ServiceFailure, operation: string): never {
    if (failure.kind === "error") throw serviceFailure(operation, failure.error);
    if (failure.kind === "not_found") throw notFound("The document");
    if (failure.kind === "unavailable")
        throw new McpToolError(failure.code ?? "unavailable", failure.detail, "Try again in a moment.");
    const fallback: Record<string, string> = {
        validation: "invalid_request",
        forbidden: "forbidden",
        conflict: "conflict",
        unprocessable: "unprocessable",
    };
    throw new McpToolError(
        failure.code ?? fallback[failure.kind] ?? "request_refused",
        failure.detail,
        failure.code ? NEXT_STEP[failure.code] : undefined,
    );
}

export const documentUrl = (projectId: string | null | undefined) =>
    `${mcpConfig().webUrl}${projectId ? `/projects/${projectId}` : "/library"}`;

export async function emailOf(call: McpCall): Promise<string | undefined> {
    return (await call.userEmail()) || undefined;
}

/** The matter's index follows a document a tool put in it; it never fails the call. */
export async function indexMatter(call: McpCall, projectId: string | null | undefined): Promise<void> {
    if (projectId) await refreshMatterIndex(call.db, { projectId, userId: call.principal.userId, userEmail: await emailOf(call) });
}

export const compareDocumentsTool = defineMcpTool({
    name: "compare_documents",
    title: "Compare two Word documents or versions",
    description:
        "Compares an original Word document (its current version unless version_id names another) with another Word document of the same matter (against_document_id: its current version) or with another version of the SAME document (against_version_id), and saves the differences as a NEW Word document with tracked changes, next to the original: what is struck was in the original, what is inserted is in the other. For what changed since a version that was sent, give that one as version_id and the later one as against_version_id. Give exactly one of against_document_id and against_version_id. Neither source changes. The person must be able to download both and edit where the original lives. Read the differences with read_document on the new document with view: \"marked\": {--deleted--} and {++inserted++}; a passage that changed place can read as {moved from here: …} and {moved to here: …}, and text inside a link or a control reads as {inside a link or control: …}, with its changes marked inside. Views final and original leave those two out, and find does not reach them. No AI model is used.",
    inputSchema: z.object({
        document_id: idSchema("document_id").describe("The original document."),
        version_id: idSchema("version_id").optional().describe("The version of the original (default: its current version)."),
        against_document_id: idSchema("against_document_id").optional().describe("Another document, compared against the original."),
        against_version_id: idSchema("against_version_id").optional().describe("Another version of the same document (see list_document_versions)."),
    }),
    scope: "litt.write",
    lane: "write",
    heavy: "sync",
    readOnly: false,
    destructive: false,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.version_id ?? null }),
    resolveWorkspace: async (args, call) => {
        // Every document named must be one this connection covers.
        const other = args.against_document_id ? await documentWorkspace(call, args.against_document_id) : undefined;
        const base = await documentWorkspace(call, args.document_id);
        if (other !== undefined && other !== base) throw new McpToolError("compare_not_supported", "These documents cannot be compared.");
        return base;
    },
    handler: async (args, call) => {
        if ((args.against_document_id === undefined) === (args.against_version_id === undefined))
            throw new McpToolError("invalid_arguments", "Give exactly one of against_document_id and against_version_id.");
        const result = await compareDocuments(call.db, {
            documentId: args.document_id,
            versionId: args.version_id,
            againstDocumentId: args.against_document_id,
            againstVersionId: args.against_version_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
        });
        if (!result.ok) refuse(result, "compare documents");
        await indexMatter(call, result.data.project_id);
        return mcpText({
            document_id: result.data.document_id,
            version_id: result.data.version_id,
            filename: result.data.filename,
            file_type: result.data.file_type,
            size_bytes: result.data.size_bytes,
            matter_id: result.data.project_id,
            folder_id: result.data.folder_id,
            url: documentUrl(result.data.project_id),
            note: "A new Word document with the differences as tracked changes; the sources are unchanged. read_document with view: \"marked\" shows them.",
        });
    },
});

export const previewDocumentConversionTool = defineMcpTool({
    name: "preview_document_conversion",
    title: "Preview a document conversion",
    description:
        "Shows what converting a document to another format would lose, before anything is created: the list of losses (with a plain sentence each), for a Word file the counts found inside it (comments, tracked changes, images, footnotes, headers and footers) and the name the new document would get. Creates nothing. Same access as downloading the document.",
    inputSchema: z.object({ document_id: idSchema("document_id"), target: targetSchema }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Only counts and a file name come back; no document text leaves LiTT.
    audit: "call",
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const preview = await previewDocumentConversion(call.db, {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            target: TARGETS[args.target],
        });
        if (!preview.ok) refuse(preview, "preview document conversion");
        const data = preview.data;
        return mcpText({
            document_id: args.document_id,
            source_type: data.source_type,
            target: args.target,
            losses: data.losses.map((code) => ({ code, text: LOSS_TEXT[code] ?? code })),
            detected: data.detected,
            blocked: data.blocked,
            ...(data.blocked === "pdf_without_text"
                ? { next_step: "This PDF has no text (a scan). Its pages have to be read in LiTT's web app before it can be converted." }
                : { next_step: "Create the new document with convert_document." }),
            textless_page_count: data.textless_page_count,
            new_filename: data.new_filename,
        });
    },
});

export const convertDocumentTool = defineMcpTool({
    name: "convert_document",
    title: "Convert a document",
    description:
        "Converts a document's current version to Markdown, Word or PDF and saves the result as a NEW document next to the original (version 1, marked as converted). The original does not change. Needs the permission to add files where the original lives. A pasante's draft that a mentor has not approved is refused. Use preview_document_conversion first to see what would be lost. No AI model is used.",
    inputSchema: z.object({ document_id: idSchema("document_id"), target: targetSchema }),
    scope: "litt.write",
    lane: "write",
    heavy: "sync",
    readOnly: false,
    destructive: false,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const result = await convertDocument(call.db, {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            target: TARGETS[args.target],
        });
        if (!result.ok) refuse(result, "convert document");
        const { data } = result;
        await indexMatter(call, data.project_id);
        return mcpText({
            document_id: data.document_id,
            version_id: data.version_id,
            filename: data.filename,
            file_type: data.file_type,
            size_bytes: data.size_bytes,
            matter_id: data.project_id,
            folder_id: data.folder_id,
            source_document_id: args.document_id,
            url: documentUrl(data.project_id),
        });
    },
});
