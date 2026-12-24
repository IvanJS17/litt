// The index of a Word document: one line per paragraph with the number that
// read_document and edit_document use, and the headers and footers, which no
// other reading shows.
//
// Same treatment as reading the document: a pasante's unapproved version is not
// listed, everything that comes from the file (list numbers included) travels
// inside marked blocks of untrusted data, and what leaves is recorded before it
// leaves. The file is opened by the documents module, in the isolated parser
// process.

import { z } from "zod";
import { paragraphLine } from "../../lib/docxEditInput";
import { readDocumentParagraphs } from "../documents/documents.service";
import { defineMcpTool, mcpText } from "./mcp.tools";
import { emailOf, refuse } from "./mcp.tools.documentOps";
import { markedOnlyFields, paragraphOutOfRange, recordEgressOrFail } from "./mcp.tools.documents";
import { documentWorkspace, idSchema, untrusted, UNTRUSTED_NOTICE } from "./mcp.toolkit";

/** The most document text (lines, headers and footers) one reply carries. */
export const MAX_OUTLINE_CHARS = 40_000;

export const getDocumentOutlineTool = defineMcpTool({
    name: "get_document_outline",
    title: "See a document's outline",
    description:
        "The index of a Word (.docx) document version (the current one unless version_id is given): how many paragraphs, tables, comments and tracked changes the file has, and one line per paragraph that has text: [n · list number] (level of a heading, in table, has changes, has text only in view marked) and the first 80 characters of its final text. Text moved with tracked changes, or inside a link or a control, is only in view marked of read_document: such a paragraph says so even with no other text, and marked_only_paragraphs counts them. Use the numbers with read_document (from_paragraph, to_paragraph) and with edit_document, on the same version_id. The first reply also gives all the text of the headers and footers that is not deleted, which has no number and cannot be edited from here. Up to 40 000 characters per reply; continue with from_paragraph set to next_paragraph until it is null. Same access as reading the document.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        version_id: idSchema("version_id").optional().describe("Defaults to the document's current version."),
        from_paragraph: z.number().int().min(1).max(100_000_000).optional().describe("First paragraph to list (default 1): the next_paragraph of the previous reply."),
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Text of the document leaves LiTT for the client's AI.
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.version_id ?? null }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const result = await readDocumentParagraphs(call.db, {
            documentId: args.document_id,
            versionId: args.version_id,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            view: "final",
            from: args.from_paragraph,
            maxChars: MAX_OUTLINE_CHARS,
            outline: true,
        });
        if (!result.ok) refuse(result, "get document outline");
        const { read, version_id, version_number, filename } = result.data;
        if (args.from_paragraph !== undefined && args.from_paragraph > read.paragraphCount) throw paragraphOutOfRange(read.paragraphCount);
        const content = read.paragraphs.map((p) => paragraphLine(p, true)).join("\n");
        const parts = (read.headersAndFooters ?? []).map((part) => `[${part.kind}] ${part.text}`).join("\n");
        // Record what leaves before it leaves.
        await recordEgressOrFail(call, args.document_id, version_id, content.length + parts.length);
        return mcpText({
            document_id: args.document_id,
            version_id,
            version_number,
            filename,
            paragraph_count: read.paragraphCount,
            tables: read.tables,
            comments: read.comments,
            tracked_insertions: read.insertions,
            tracked_deletions: read.deletions,
            next_paragraph: read.next,
            ...markedOnlyFields(read),
            content: content ? untrusted(content) : null,
            headers_and_footers: parts ? untrusted(parts) : null,
            ...(read.headersAndFootersCut ? { headers_and_footers_cut: true } : {}),
            notice: UNTRUSTED_NOTICE,
        });
    },
});
