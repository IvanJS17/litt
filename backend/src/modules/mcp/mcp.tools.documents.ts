// Documents: list a matter's, search text, read text, list versions (design §4.1).
//
// Reads go through the services behind the web's directory listing, version
// list and document access, and through the same stored-text functions the
// chat assistant reads with. Document text that leaves LiTT is recorded
// (strict audit plus an egress event), kept under the 25 000-token ceiling of
// a tool result, and handed over as marked, untrusted data (§7.6).

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { PARAGRAPH_VIEWS, paragraphLine } from "../../lib/docxEditInput";
import { loadActiveVersion } from "../../lib/documentVersions";
import { isVersionHeld, assertVersionReleasable } from "../../lib/trainingRelease";
import { TRAINING_APPROVAL_REQUIRED_CODE } from "../../lib/httpError";
import { expandProjectFolders, getProjectDirectoryLevel, type ProjectFolderFilter } from "../projects/projects.service";
import {
    createNoteDocument,
    findDocumentText,
    listVersions,
    NOTE_MAX_MARKDOWN_CHARS,
    NOTE_MAX_TITLE_CHARS,
    readDocumentParagraphs,
    readStoredDocumentText,
    updateNoteDocument,
    VERSION_CONFLICT_CODE,
} from "../documents/documents.service";
import { recordMcpEgress } from "./mcp.calls";
import { registeredClientNames } from "./mcp.clients";
import { mcpConfig } from "./mcp.config";
import { defineMcpTool, MCP_MAX_RESULT_CHARS, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import { indexMatter, refuse } from "./mcp.tools.documentOps";
import {
    cursorSchema,
    decodeCursor,
    DEFAULT_PAGE,
    documentWorkspace,
    encodeCursor,
    idSchema,
    limitSchema,
    loadDocument,
    matterWorkspace,
    notFound,
    serviceFailure,
    untrusted,
    UNTRUSTED_NOTICE,
    windowOf,
} from "./mcp.toolkit";

/** The largest window read_document returns; its default is half of it. */
export const READ_MAX_CHARS = 60_000;
export const READ_DEFAULT_CHARS = 30_000;

type DocRow = {
    id: string;
    filename?: string | null;
    file_type?: string | null;
    folder_id?: string | null;
    status?: string | null;
    current_version_id?: string | null;
    active_version_number?: number | null;
    latest_version_number?: number | null;
    size_bytes?: number | null;
    page_count?: number | null;
    textless_page_count?: number | null;
    training_held?: boolean | null;
    updated_at?: string | null;
};

/**
 * The stored text of a document version the person can open and that may leave
 * LiTT: the live version (the current one unless named), not a pasante's draft
 * still waiting for a mentor, with its text ready. Shared by every tool that
 * hands document text to the client's AI.
 */
export async function loadReleasableText(
    call: McpCall,
    documentId: string,
    versionIdArg?: string,
    // Only this window of the text is read (a tool that returns a window does not need the rest).
    window?: { offset: number; maxChars: number },
) {
    const userId = call.principal.userId;
    const userEmail = await call.userEmail();
    const { doc } = await loadDocument(call, documentId);
    const versionId = versionIdArg ?? doc.current_version_id ?? null;
    if (!versionId) throw new McpToolError("no_version", "This document has no version to read yet.");
    // The version must be live and belong to this document.
    const version = await loadActiveVersion(documentId, call.db, versionId);
    if (!version) throw notFound("That version");

    // A pasante's draft stays inside LiTT until a mentor approves it.
    const releasable = await assertVersionReleasable(call.db, {
        id: version.id,
        training_stage: version.training_stage,
        content_sha256: version.content_sha256,
    });
    if (!releasable.ok) {
        if (releasable.kind === "conflict")
            throw new McpToolError(releasable.code ?? TRAINING_APPROVAL_REQUIRED_CODE, releasable.detail);
        throw serviceFailure("check training release", releasable.kind === "error" ? releasable.error : releasable.detail);
    }

    const stored = await readStoredDocumentText(call.db, {
        userId,
        userEmail,
        documentId: documentId,
        versionId: version.id,
        ...(window ? { offset: window.offset, maxChars: window.maxChars } : {}),
    });
    if (!stored) throw notFound("That version");
    if (stored.status === "pending" || stored.status === "processing")
        throw new McpToolError(
            "text_not_ready",
            "The text of this document is still being prepared.",
            "Try again in a minute.",
        );
    if (stored.status !== "ready")
        throw new McpToolError(
            "text_unavailable",
            "The text of this version could not be extracted.",
            "Open the document in LiTT; a scanned file may need to be read there first.",
        );
    return { doc, version, stored };
}

export const listMatterDocuments = defineMcpTool({
    name: "list_matter_documents",
    title: "List a matter's documents",
    description:
        "Lists the documents and sub-folders at one level of a matter (its top level, or one folder), newest first. Shows each document's current version, processing status and whether some of its pages are scans without text.",
    inputSchema: z.object({
        matter_id: idSchema("matter_id"),
        folder_id: idSchema("folder_id").optional().describe("A folder id from get_matter or a previous listing. Omit for the matter's top level."),
        limit: limitSchema,
        cursor: cursorSchema,
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async (args, call) => {
        const offset = decodeCursor(args.cursor);
        const limit = args.limit ?? DEFAULT_PAGE;
        const result = await getProjectDirectoryLevel(call.db, {
            projectId: args.matter_id,
            userId: call.principal.userId,
            userEmail: await call.userEmail(),
            parentFolderId: args.folder_id ?? null,
            pagination: { limit, offset },
        });
        if (!result.ok) {
            if (result.kind === "forbidden") throw notFound("The matter");
            throw serviceFailure("list matter documents", result.error);
        }
        const { documents, folders, documentsHasMore } = result.body;
        return mcpText({
            matter_id: args.matter_id,
            folder_id: args.folder_id ?? null,
            documents: (documents as DocRow[]).map((doc) => ({
                id: doc.id,
                filename: doc.filename ?? null,
                file_type: doc.file_type ?? null,
                folder_id: doc.folder_id ?? null,
                status: doc.status ?? null,
                current_version_id: doc.current_version_id ?? null,
                version_number: doc.active_version_number ?? doc.latest_version_number ?? null,
                size_bytes: doc.size_bytes ?? null,
                page_count: doc.page_count ?? null,
                has_scan_pages: (doc.textless_page_count ?? 0) > 0,
                // A pasante's draft still waiting for approval: its text cannot be read from here.
                training_held: doc.training_held === true,
                updated_at: doc.updated_at ?? null,
            })),
            // Sub-folders of this level (all of them; they are few).
            folders: (folders as { id: string; name: string }[]).map((folder) => ({ id: folder.id, name: folder.name })),
            next_cursor: documentsHasMore ? encodeCursor(offset + limit) : null,
        });
    },
});

const SEARCH_SCOPES = ["matter", "document", "library"] as const;
/** Phrases one search call takes, and folders in each of its two lists. */
const SEARCH_MAX_PHRASES = 5;
const SEARCH_MAX_FOLDERS = 20;

const folderListSchema = z.array(idSchema("folder_id")).min(1).max(SEARCH_MAX_FOLDERS).optional();

/** A phrase given twice, whatever the case of its letters, is searched once. */
const distinctPhrases = (queries: string[]) =>
    queries.filter((query, at) => queries.findIndex((other) => other.toLowerCase() === query.toLowerCase()) === at);

/** What the schema cannot say: which arguments go together. */
function checkSearchArguments(args: { scope: string; queries: string[]; cursor?: string; folder_ids?: string[]; exclude_folder_ids?: string[] }) {
    const refuse = (detail: string) => {
        throw new McpToolError("invalid_arguments", detail);
    };
    if (args.scope !== "matter" && (args.folder_ids || args.exclude_folder_ids))
        refuse("folder_ids and exclude_folder_ids are only for scope matter.");
    const excluded = new Set(args.exclude_folder_ids?.map((id) => id.toLowerCase()));
    if (args.folder_ids?.some((id) => excluded.has(id.toLowerCase())))
        refuse("A folder cannot be in both folder_ids and exclude_folder_ids.");
    if (args.cursor && distinctPhrases(args.queries).length > 1)
        refuse("A cursor continues one phrase: send in queries only the phrase whose next_cursor this is.");
}

export const searchDocuments = defineMcpTool({
    name: "search_documents",
    title: "Search document text",
    description:
        `Finds phrases in the stored text of documents: inside one matter, inside one document, or in the person's own library of one workspace. Send together in queries the phrases you want to find (up to ${SEARCH_MAX_PHRASES}) instead of making several calls; with scope "matter" you can narrow the search by folder with folder_ids or exclude_folder_ids. Returns, for each phrase, where it occurs (document, version, character offsets) with a short excerpt. If phrases_not_returned names phrases, their results did not fit in this reply: search them again in another call. The match is literal and case-insensitive; a phrase needs at least 2 characters.`,
    inputSchema: z.object({
        queries: z
            .array(z.string().trim().min(2).max(500))
            .min(1)
            .max(SEARCH_MAX_PHRASES)
            .describe(`The phrases to find (1-${SEARCH_MAX_PHRASES}), each searched on its own; one given twice counts once.`),
        scope: z.enum(SEARCH_SCOPES).describe("matter: needs matter_id. document: needs document_id. library: the person's own files in one workspace."),
        matter_id: idSchema("matter_id").optional(),
        document_id: idSchema("document_id").optional(),
        workspace: z.string().optional().describe("Only for scope library. Defaults to the connection's default workspace."),
        folder_ids: folderListSchema.describe("Only for scope matter: search only these folders, sub-folders included (ids from get_matter or list_matter_tree). Documents at the matter's top level are then left out."),
        exclude_folder_ids: folderListSchema.describe("Only for scope matter: leave these folders out, sub-folders included."),
        limit: z.number().int().min(1).max(20).optional().describe("How many matches per phrase (1-20, default 10)."),
        cursor: cursorSchema.describe("The next_cursor of one phrase's results, to get its next page; queries must then hold that phrase alone."),
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // Excerpts are document text leaving LiTT.
    audit: "strict",
    auditRefs: (args) => ({ projectId: args.matter_id ?? null, documentId: args.document_id ?? null }),
    resolveWorkspace: async (args, call) => {
        checkSearchArguments(args);
        if (args.scope === "matter") {
            if (!args.matter_id) throw missing("matter_id", "matter");
            return matterWorkspace(call, args.matter_id);
        }
        if (args.scope === "document") {
            if (!args.document_id) throw missing("document_id", "document");
            return documentWorkspace(call, args.document_id);
        }
        const workspace = args.workspace || call.principal.defaultWorkspace;
        if (!call.principal.workspaces.some((w) => w.id === workspace))
            throw new McpToolError(
                "workspace_not_found",
                "That workspace is not part of this connection or you can no longer open it.",
                "Pick one of the workspaces listed by list_workspaces.",
            );
        return workspace;
    },
    handler: async (args, call) => {
        const offset = decodeCursor(args.cursor);
        const userId = call.principal.userId;
        const userEmail = await call.userEmail();
        let folders: ProjectFolderFilter = { folderIds: null, excludeFolderIds: null };
        if (args.folder_ids || args.exclude_folder_ids) {
            const expanded = await expandProjectFolders(call.db, {
                projectId: args.matter_id!,
                userId,
                userEmail,
                folderIds: args.folder_ids,
                excludeFolderIds: args.exclude_folder_ids,
            });
            if (!expanded.ok) {
                if (expanded.kind === "not_found")
                    throw new McpToolError("not_found", expanded.detail, "Use folder ids from get_matter or list_matter_tree.");
                throw serviceFailure("expand search folders", expanded.kind === "error" ? expanded.error : expanded.detail);
            }
            folders = expanded.data;
        }
        // One phrase after another: each takes and frees its own search place, so a call holds one at a time.
        const searched = [];
        for (const query of distinctPhrases(args.queries)) {
            const found = await findDocumentText(call.db, {
                userId,
                userEmail,
                workspace: call.workspace,
                scope: args.scope === "matter" ? "project" : args.scope,
                query,
                projectId: args.scope === "matter" ? args.matter_id : null,
                documentId: args.scope === "document" ? args.document_id : null,
                limit: args.limit ?? 10,
                offset,
                ...folders,
            });
            if (!found.ok) {
                if (found.kind === "validation") throw new McpToolError("invalid_arguments", found.detail);
                if (found.kind === "unavailable") throw new McpToolError("unavailable", found.detail, "Try again in a moment.");
                throw serviceFailure("search documents", found.kind === "error" ? found.error : found.detail);
            }
            searched.push({ query, ...found.data });
        }
        // A pasante's unapproved draft may not leave LiTT, in a search result either.
        const held = new Set<string>();
        for (const id of new Set(searched.flatMap((result) => result.matches.map((match) => match.version_id))))
            if (await isVersionHeld(call.db, id)) held.add(id);
        const results = searched.map((result) => ({ ...result, visible: result.matches.filter((match) => !held.has(match.version_id)) }));
        const token = randomBytes(9).toString("base64url");
        const groups = results.map(({ query, matches, visible, coverage, next_offset }) => ({
            query,
            matches: visible.map((match) => ({
                document_id: match.document_id,
                version_id: match.version_id,
                version_number: match.version_number,
                filename: match.filename,
                file_type: match.file_type,
                // Zero-based Unicode code-point offsets into the document's text.
                start_char: match.start_char,
                end_char: match.end_char,
                excerpt_start_char: match.excerpt_start_char,
                excerpt: untrusted(match.excerpt, token),
            })),
            withheld_until_approved: matches.length - visible.length,
            coverage,
            next_cursor: next_offset == null ? null : encodeCursor(next_offset),
        }));
        // One reply carries a bounded text. The phrases whose results do not fit, from the last one back, are named
        // instead of sent; the first phrase is always answered.
        const reply = (kept: number) =>
            mcpText({ results: groups.slice(0, kept), phrases_not_returned: groups.slice(kept).map((group) => group.query), notice: UNTRUSTED_NOTICE });
        let kept = groups.length;
        while (kept > 1 && reply(kept).content[0]!.text.length > MCP_MAX_RESULT_CHARS) kept -= 1;
        // Excerpts are about to leave: record each document's share of all that leave first, or do not return them.
        const sent = new Map<string, { documentId: string; versionId: string; characters: number }>();
        for (const match of results.slice(0, kept).flatMap((result) => result.visible)) {
            const entry = sent.get(match.version_id) ?? { documentId: match.document_id, versionId: match.version_id, characters: 0 };
            entry.characters += match.excerpt.length;
            sent.set(match.version_id, entry);
        }
        for (const entry of sent.values()) await recordEgressOrFail(call, entry.documentId, entry.versionId, entry.characters);
        return reply(kept);
    },
});

function missing(field: string, scope: string): McpToolError {
    return new McpToolError("invalid_arguments", `${field} is required when scope is ${scope}.`);
}

export async function recordEgressOrFail(
    call: McpCall,
    documentId: string,
    versionId: string,
    characters: number,
): Promise<void> {
    try {
        await recordMcpEgress(call.db, {
            principal: call.principal,
            workspace: call.workspace,
            documentId,
            versionId,
            characters,
        });
    } catch (error) {
        throw serviceFailure("record egress", error);
    }
}

const paragraphNumberSchema = z.number().int().min(1).max(100_000_000);

/** A range outside the document's paragraphs, with the range there is. */
export const paragraphOutOfRange = (count: number) =>
    new McpToolError("invalid_arguments", `Paragraph numbers run from 1 to ${count} in this version.`);

/**
 * What a numbered answer says, outside the untrusted block, when the version has
 * text only the marked view shows. The notice promises nothing about operations.
 */
export const markedOnlyFields = (read: { markedOnly?: { count: number; numbers: number[] } }) =>
    read.markedOnly
        ? {
              marked_only_paragraphs: read.markedOnly.count,
              marked_only_paragraph_numbers: read.markedOnly.numbers,
              marked_only_notice:
                  'Read by paragraph, some text of this version is shown only in view "marked": text moved with tracked changes, and text inside a link or a control. Views final and original leave it out; a reading without paragraph arguments has it, except where it was moved from. A substitution cannot change it.',
          }
        : {};

/** read_document with view, from_paragraph or to_paragraph: a Word version, one line per paragraph. */
async function readByParagraph(
    call: McpCall,
    args: { document_id: string; version_id?: string; view?: (typeof PARAGRAPH_VIEWS)[number]; from_paragraph?: number; to_paragraph?: number; limit_chars?: number },
) {
    const view = args.view ?? "final";
    const result = await readDocumentParagraphs(call.db, {
        documentId: args.document_id,
        versionId: args.version_id,
        userId: call.principal.userId,
        userEmail: await call.userEmail(),
        view,
        from: args.from_paragraph,
        to: args.to_paragraph,
        maxChars: args.limit_chars ?? READ_DEFAULT_CHARS,
    });
    if (!result.ok) refuse(result, "read document by paragraph");
    const { read, version_id, version_number, filename } = result.data;
    if (args.from_paragraph !== undefined && args.from_paragraph > read.paragraphCount) throw paragraphOutOfRange(read.paragraphCount);
    const content = read.paragraphs.map((p) => paragraphLine(p, false)).join("\n");
    // Record what leaves before it leaves.
    await recordEgressOrFail(call, args.document_id, version_id, content.length);
    return mcpText({
        document_id: args.document_id,
        version_id,
        version_number,
        filename,
        file_type: "docx",
        view,
        paragraph_count: read.paragraphCount,
        next_paragraph: read.next,
        ...(read.cut === null ? {} : { cut_paragraph: read.cut, cut_notice: `Paragraph ${read.cut} is longer than limit_chars and is shown only in part.` }),
        ...markedOnlyFields(read),
        content: untrusted(content),
        notice: UNTRUSTED_NOTICE,
    });
}

export const readDocument = defineMcpTool({
    name: "read_document",
    title: "Read a document",
    description:
        "Reads the stored text of one document version (the current one unless version_id is given), a window at a time. Offsets count Unicode characters, so a passage can be cited as version_id plus start and end offset; continue with next_offset until it is null. A Word (.docx) document can also be read BY PARAGRAPH: give view, from_paragraph or to_paragraph, and each line is [n] text, or [n · label] text where Word shows a list number (the label is not part of the text). Paragraph numbers belong to that version_id; edit_document takes them with it as base_version_id. Empty paragraphs are not written and keep their numbers. view: \"final\" (default) is the text with tracked insertions and without deletions, the one find searches; \"original\" the other way round; \"marked\" both, as {--deleted--} and {++inserted++}, a replacement old first (document text is not escaped, so copy find from final). Of the paragraph views, only \"marked\" shows text moved with tracked changes, as {moved from here: …} and {moved to here: …}, and text inside a link or a control, as {inside a link or control: …}, with its own changes marked inside (a reading without view, from_paragraph or to_paragraph has it in its place, except where text was moved from); a substitution cannot change any of it, and marked_only_paragraphs says how many paragraphs of the version have such text. A wholly inserted or deleted paragraph says [n inserted] or [n deleted]. Comments and notes are not included. Continue with next_paragraph until it is null.",
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        version_id: idSchema("version_id").optional().describe("Defaults to the document's current version."),
        offset: z.number().int().min(0).max(100_000_000).optional().describe("First character to return (default 0). Not used when reading by paragraph."),
        limit_chars: z
            .number()
            .int()
            .min(1)
            .max(READ_MAX_CHARS)
            .optional()
            .describe(`How many characters (1-${READ_MAX_CHARS}, default ${READ_DEFAULT_CHARS}).`),
        view: z.enum(PARAGRAPH_VIEWS).optional().describe("Word only: read by paragraph, in this view of the tracked changes."),
        from_paragraph: paragraphNumberSchema.optional().describe("Word only: first paragraph to return (default 1)."),
        to_paragraph: paragraphNumberSchema.optional().describe("Word only: last paragraph to return (default: the last one)."),
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    // The text of a document leaves LiTT for the client's AI.
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id, versionId: args.version_id ?? null }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        if (args.view !== undefined || args.from_paragraph !== undefined || args.to_paragraph !== undefined) {
            if (args.offset !== undefined)
                throw new McpToolError("invalid_arguments", "offset is not used when reading by paragraph: use from_paragraph.");
            if (args.to_paragraph !== undefined && args.to_paragraph < (args.from_paragraph ?? 1))
                throw new McpToolError("invalid_arguments", "to_paragraph must not be before from_paragraph.");
            return readByParagraph(call, args);
        }
        const offset = args.offset ?? 0;
        const limit = args.limit_chars ?? READ_DEFAULT_CHARS;
        const { version, stored } = await loadReleasableText(call, args.document_id, args.version_id, { offset, maxChars: limit });
        const window = windowOf(stored.text ?? "", offset, limit, { start: offset, total: stored.text_length ?? 0 });
        // Record what leaves before it leaves.
        await recordEgressOrFail(call, args.document_id, version.id, window.slice.length);
        const scanned = (stored.textless_page_count ?? 0) > 0;
        return mcpText({
            document_id: args.document_id,
            version_id: version.id,
            version_number: version.version_number,
            filename: version.filename,
            file_type: version.file_type,
            // Zero-based Unicode code points into the version's extracted text.
            offset: window.start,
            end_offset: window.end,
            next_offset: window.end < window.total ? window.end : null,
            total_chars: window.total,
            has_scan_pages: scanned,
            ...(scanned
                ? {
                      scan_notice: `${stored.textless_page_count} page(s) have no text layer and are not included. Ask the person to have LiTT read the scanned pages first.`,
                  }
                : {}),
            content: untrusted(window.slice),
            notice: UNTRUSTED_NOTICE,
        });
    },
});

export const listDocumentVersions = defineMcpTool({
    name: "list_document_versions",
    title: "List a document's versions",
    description:
        "Lists the versions of one document, oldest first: number, where each came from (upload, conversion, edit...), when, size, its label, who made it (created_by), the connected application its uploaded file or note arrived through (via_app) and whether it is waiting for a mentor's approval. created_by and via_app are null on versions where they were not recorded.",
    inputSchema: z.object({ document_id: idSchema("document_id") }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const result = await listVersions(args.document_id, call.principal.userId, await call.userEmail(), call.db);
        if (!result.ok) throw notFound("The document");
        const versions = result.versions as Record<string, unknown>[];
        const viaOf = (version: Record<string, unknown>) => (version.via_client_id as string | null | undefined) ?? null;
        const apps = await registeredClientNames(call.db, [...new Set(versions.flatMap((v) => viaOf(v) ?? []))]);
        return mcpText({
            document_id: args.document_id,
            current_version_id: result.current_version_id,
            versions: versions.map((version) => ({
                id: version.id,
                version_number: version.version_number ?? null,
                // upload, converted, compared, split, user_edit, mcp_client...
                source: version.source ?? null,
                created_at: version.created_at ?? null,
                filename: version.filename ?? null,
                file_type: version.file_type ?? null,
                size_bytes: version.size_bytes ?? null,
                page_count: version.page_count ?? null,
                has_scan_pages: ((version.textless_page_count as number | null) ?? 0) > 0,
                deleted: !!version.deleted_at,
                training_held: version.training_held === true,
                label: version.label ?? null,
                created_by: version.created_by_name ?? null,
                // A removed registration keeps the fact, not the name.
                via_app: viaOf(version) === null ? null : (apps.get(viaOf(version)!) ?? "a connected application"),
            })),
        });
    },
});

export const createNoteDocumentTool = defineMcpTool({
    name: "create_note_document",
    title: "Create a note document",
    description:
        `Creates a NEW Markdown document (a note) in a matter (its top level, or the folder you name) from the text you give, and returns its document id, version id and the address of the matter. It never changes or deletes an existing document: calling it again makes another note; to change a note that already exists, use update_note_document. Needs the same permission as adding a file to the matter in the web app. The markdown is limited to ${NOTE_MAX_MARKDOWN_CHARS} characters. / Crea un documento nuevo de notas en Markdown en un asunto; nunca modifica ni borra documentos existentes.`,
    inputSchema: z.object({
        matter_id: idSchema("matter_id"),
        title: z
            .string()
            .trim()
            .min(1)
            .max(NOTE_MAX_TITLE_CHARS)
            .describe("Name of the note; it becomes the file name (.md is added)."),
        markdown: z
            .string()
            .min(1)
            .max(NOTE_MAX_MARKDOWN_CHARS)
            .describe(`The note's text in Markdown (at most ${NOTE_MAX_MARKDOWN_CHARS} characters).`),
        folder_id: idSchema("folder_id").optional().describe("A folder of the matter (see list_matter_tree) to put the note in. Omit for the matter's top level."),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: false,
    audit: "strict",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: (args, call) => matterWorkspace(call, args.matter_id),
    handler: async (args, call) => {
        const created = await createNoteDocument(call.db, {
            projectId: args.matter_id,
            userId: call.principal.userId,
            userEmail: await call.userEmail(),
            title: args.title,
            markdown: args.markdown,
            folderId: args.folder_id ?? null,
            viaClientId: call.principal.clientId,
        });
        if (!created.ok) {
            switch (created.kind) {
                case "error":
                    throw serviceFailure("create note document", created.error);
                case "not_found":
                    if (created.code === "folder_not_found")
                        throw new McpToolError("folder_not_found", "That folder was not found in this matter.", "Use a folder id from list_matter_tree.");
                    throw notFound("The matter");
                case "forbidden":
                    throw new McpToolError("forbidden", created.detail);
                case "unavailable":
                    throw new McpToolError("storage_unavailable", created.detail, "Try again later.");
                default:
                    throw new McpToolError(created.code ?? "invalid_request", created.detail);
            }
        }
        await indexMatter(call, created.data.project_id);
        return mcpText({
            document_id: created.data.document_id,
            version_id: created.data.version_id,
            filename: created.data.filename,
            matter_id: created.data.project_id,
            folder_id: args.folder_id ?? null,
            url: `${mcpConfig().webUrl}/projects/${created.data.project_id}`,
        });
    },
});

export const updateNoteDocumentTool = defineMcpTool({
    name: "update_note_document",
    title: "Update a note document",
    description:
        `Rewrites an existing note as a NEW version, so that ONE living note (for example the state of the matter) is kept up to date instead of another one being created. Send the whole new text (at most ${NOTE_MAX_MARKDOWN_CHARS} characters); the earlier text stays as a previous version. Only notes created with create_note_document can be rewritten, and base_version_id is the current version id given by read_document or list_document_versions.`,
    inputSchema: z.object({
        document_id: idSchema("document_id"),
        base_version_id: idSchema("base_version_id").describe("The current version you read; refused if the note has changed since."),
        markdown: z
            .string()
            .min(1)
            .max(NOTE_MAX_MARKDOWN_CHARS)
            .describe(`The note's whole new text in Markdown (at most ${NOTE_MAX_MARKDOWN_CHARS} characters).`),
    }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    // It adds a version; the earlier text stays in the history.
    destructive: false,
    audit: "strict",
    auditRefs: (args) => ({ documentId: args.document_id }),
    resolveWorkspace: (args, call) => documentWorkspace(call, args.document_id),
    handler: async (args, call) => {
        const updated = await updateNoteDocument(call.db, {
            documentId: args.document_id,
            userId: call.principal.userId,
            userEmail: await call.userEmail(),
            markdown: args.markdown,
            baseVersionId: args.base_version_id,
            viaClientId: call.principal.clientId,
        });
        if (!updated.ok) {
            switch (updated.kind) {
                case "error":
                    throw serviceFailure("update note document", updated.error);
                case "not_found":
                    throw notFound("The document");
                case "forbidden":
                    throw new McpToolError("forbidden", updated.detail);
                case "conflict":
                    // The same answer edit_document gives for a version that is no longer current.
                    throw new McpToolError(
                        VERSION_CONFLICT_CODE,
                        "This document changed after you read it. Nothing was written.",
                        "Read the document again with read_document and call update_note_document with the new version_id.",
                    );
                case "unavailable":
                    throw new McpToolError("storage_unavailable", updated.detail, "Try again later.");
                default:
                    throw new McpToolError(updated.code ?? "invalid_request", updated.detail);
            }
        }
        await indexMatter(call, updated.data.project_id);
        return mcpText({
            document_id: args.document_id,
            version_id: updated.data.id,
            version_number: updated.data.version_number,
            previous_version_id: args.base_version_id,
            matter_id: updated.data.project_id,
            url: `${mcpConfig().webUrl}/projects/${updated.data.project_id}`,
        });
    },
});
