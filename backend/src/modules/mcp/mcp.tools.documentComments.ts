// The Word comments of a document, read from the connected application so that
// it can reply to them or resolve them with edit_document.
//
// Same treatment as list_document_changes: the same access as reading the
// document, a pasante's unapproved version is not listed, everything a person
// wrote (names included) travels inside one marked block of untrusted data, and
// what leaves is recorded before it leaves. The file is opened by the documents
// module, in the isolated parser process.

import { z } from "zod";
import type { ServiceFailure } from "../../lib/serviceResult";
import { listDocumentComments, type CommentsSince, type ListedComment } from "../documents/documents.service";
import { defineMcpTool, mcpText, McpToolError } from "./mcp.tools";
import { emailOf } from "./mcp.tools.documentOps";
import { recordEgressOrFail } from "./mcp.tools.documents";
import {
    cursorSchema,
    documentWorkspace,
    idSchema,
    invalidCursor,
    loadDocument,
    notFound,
    serviceFailure,
    untrusted,
    UNTRUSTED_NOTICE,
} from "./mcp.toolkit";

/** The most comment text (names, commented passages and words) one reply carries. */
export const MAX_SHOWN_COMMENT_CHARS = 40_000;
/** And the most comments, whatever their length. */
const MAX_SHOWN_COMMENTS = 100;

/** The cursor is a position in the comments of ONE version, compared with ONE earlier one or with none; they do not change. */
type CommentsCursor = { offset: number; versionId: string; sinceVersionId?: string };

const encodeCommentsCursor = ({ offset, versionId, sinceVersionId }: CommentsCursor): string =>
    Buffer.from(JSON.stringify({ o: offset, v: versionId, ...(sinceVersionId ? { s: sinceVersionId } : {}) }), "utf8").toString("base64url");

function decodeCommentsCursor(cursor: string | undefined): CommentsCursor | null {
    if (!cursor) return null;
    try {
        const { o, v, s } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o?: unknown; v?: unknown; s?: unknown };
        const isId = (id: unknown): id is string => typeof id === "string" && idSchema("v").safeParse(id).success;
        if (typeof o === "number" && Number.isInteger(o) && o >= 0 && o <= 100_000 && isId(v) && (s === undefined || isId(s)))
            return { offset: o, versionId: v, ...(s === undefined ? {} : { sinceVersionId: s }) };
    } catch {
        // falls through to the refusal below
    }
    throw invalidCursor();
}

type Entry = Omit<ListedComment, "replies"> & { replyTo: string | null };

/** Every comment in reading order: each thread's first one, then its replies. */
const entries = (threads: ListedComment[]): Entry[] =>
    threads.flatMap(({ replies, ...root }) => [{ ...root, replyTo: null }, ...replies.map((reply) => ({ ...reply, replyTo: root.id }))]);

function line(c: Entry): string {
    const head = `${c.replyTo === null ? "" : "  reply "}[${c.id ?? "no id"}] ${c.author}${c.date ? `, ${c.date}` : ""}`;
    return `${head}${c.replyTo === null && c.anchor ? `, on «${c.anchor}»` : ""}: ${c.text}`;
}

/** The comparison as it is answered: `compared` and `incomplete` are said only when they change what the counts mean. */
function sinceReply(since: CommentsSince) {
    if (!since.compared) return since;
    const { compared: _compared, incomplete, ...counts } = since;
    return { ...counts, ...(incomplete ? { incomplete } : {}) };
}

function refuse(failed: ServiceFailure): never {
    switch (failed.kind) {
        case "error":
            throw serviceFailure("list document comments", failed.error);
        case "not_found":
            throw notFound("The document");
        case "unavailable":
            throw new McpToolError(failed.code ?? "unavailable", failed.detail, "Try again in a moment.");
        default:
            throw new McpToolError(failed.code ?? "request_refused", failed.detail);
    }
}

export const listDocumentCommentsTool = defineMcpTool({
    name: "list_document_comments",
    title: "List a Word document's comments",
    description:
        "Lists the comments of a Word (.docx) document version (the current one unless version_id is given) in document order: for each, its id, who wrote it and when, the text it points at, its words, who it is for (audience: internal, client, or null when unmarked), whether its thread is resolved and its replies. All of that text comes as one block of untrusted data, up to 40 000 characters per reply; continue with cursor. With since_version_id (an earlier version, such as the one that was sent out), each comment says new: true or false, and since counts the new threads and replies, the threads resolved since then and the comments of that version that are gone; nothing of that version's text or authors is given. Two comments are the same by author, date and time to the minute, and words. When that version cannot be opened the list comes without new and since says compared: false. To reply or resolve, call edit_document with comment_edits and the id, on the same version. Same access as reading the document.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        version_id: idSchema("version_id").optional().describe("Defaults to the document's current version."),
        since_version_id: idSchema("since_version_id").optional().describe("Another version of the same document to compare with: each comment then says whether it is new."),
        cursor: cursorSchema,
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Text of the document leaves LiTT for the client's AI.
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.version_id ?? null }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const cursor = decodeCommentsCursor(args.cursor);
        const { doc } = await loadDocument(call, args.document_id);
        const versionId = args.version_id ?? cursor?.versionId ?? doc.current_version_id;
        if (!versionId) throw new McpToolError("no_version", "This document has no version yet.");
        const sinceVersionId = args.since_version_id ?? cursor?.sinceVersionId;
        if (cursor && (cursor.versionId !== versionId || cursor.sinceVersionId !== sinceVersionId)) throw invalidCursor();
        const listed = await listDocumentComments(call.db, {
            documentId: args.document_id,
            versionId,
            userId: call.principal.userId,
            userEmail: await emailOf(call),
            sinceVersionId,
        });
        if (!listed.ok) refuse(listed);
        const data = listed.data;
        const all = entries(data.comments);
        const offset = cursor?.offset ?? 0;
        const shown: Entry[] = [];
        const lines: string[] = [];
        let characters = 0;
        for (const entry of all.slice(offset, offset + MAX_SHOWN_COMMENTS)) {
            const text = line(entry);
            const size = Array.from(text).length + 1;
            if (shown.length && characters + size > MAX_SHOWN_COMMENT_CHARS) break;
            shown.push(entry);
            lines.push(text);
            characters += size;
        }
        // Record what leaves before it leaves.
        if (shown.length) await recordEgressOrFail(call, args.document_id, data.version_id, characters);
        const next = offset + shown.length;
        return mcpText({
            document_id: args.document_id,
            version_id: data.version_id,
            version_number: data.version_number,
            filename: data.filename,
            comment_count: all.length,
            shown: shown.length,
            comments: shown.map((c) => ({ id: c.id, reply_to: c.replyTo, audience: c.audience, resolved: c.resolved, ...(c.new === undefined ? {} : { new: c.new }) })),
            ...(data.since ? { since: sinceReply(data.since) } : {}),
            content: shown.length ? untrusted(lines.join("\n")) : null,
            next_cursor: next < all.length ? encodeCommentsCursor({ offset: next, versionId: data.version_id, sinceVersionId }) : null,
            ...(data.truncated ? { truncated: true, truncated_notice: "LiTT could not read the whole file: some comments, or the text they point at and their order, are missing." } : {}),
            notice: UNTRUSTED_NOTICE,
            next_step: all.length
                ? "To reply to a comment or resolve its thread, call edit_document with comment_edits, its id and this version_id as base_version_id."
                : "This version has no comments.",
        });
    },
});
