// A new Markdown note, written from text, in a matter.
//
// Creating one always makes a NEW document in the matter's top level (or in the folder named), version 1,
// `source` 'mcp_client' (written by another app, such as Claude, on the person's behalf; 'generated' for the matter's index), stored as a
// UTF-8 `.md` file exactly as given. Who may create one is who may open an
// upload into the matter on the web: a member with edit rights on it (a viewer
// is refused, a stranger sees "not found"), and a pasante's note is sealed as
// the version of its author like any other.
//
// Updating one adds a version to it (the earlier text stays in the history) and
// is only for a note a connected application wrote: the FIRST version of the
// document says so (source 'mcp_client' and the application it came through).

import { checkProjectAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { storageEnabled } from "../../lib/storage";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { namesInContainer, storeDerivedDocument } from "./documents.convert";
import { saveMarkdownEdit, type SavedMarkdownVersion } from "./documents.markdown";
import type { Db } from "./documents.shared";

/** Most characters of Markdown one note may hold. */
export const NOTE_MAX_MARKDOWN_CHARS = 100_000;
export const NOTE_MAX_TITLE_CHARS = 120;
export const NOT_A_CONNECTED_APP_NOTE_CODE = "not_a_connected_app_note";

const tooLarge = () =>
    failure("validation", `The note is longer than ${NOTE_MAX_MARKDOWN_CHARS} characters.`, "note_too_large");

export type NoteDocumentResult = {
    document_id: string;
    version_id: string;
    filename: string;
    project_id: string;
};

/** `Title.md`, then `Title (2).md`… until it differs from every name in the matter's top level. */
export function noteFilename(title: string, taken: ReadonlySet<string>): string {
    const stem =
        title
            .normalize("NFC")
            .replace(/[^\p{L}\p{M}\p{N} -]/gu, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, NOTE_MAX_TITLE_CHARS)
            .trim() || "Nota";
    for (let counter = 1; ; counter++) {
        const candidate = `${stem}${counter > 1 ? ` (${counter})` : ""}.md`;
        if (!taken.has(candidate.toLowerCase())) return candidate;
    }
}

export async function createNoteDocument(
    db: Db,
    args: {
        projectId: string;
        userId: string;
        userEmail: string | undefined;
        title: unknown;
        markdown: unknown;
        /** A folder of the matter (checked by the caller); the top level when left out. */
        folderId?: string | null;
        /** `generated` for a text LiTT wrote itself (the matter's index). */
        source?: "mcp_client" | "generated";
        /** The connected application that wrote the note; what lets it be updated later. */
        viaClientId?: string;
    },
): Promise<ServiceResult<NoteDocumentResult>> {
    const { title, markdown } = args;
    if (typeof title !== "string" || !title.trim()) return failure("validation", "title is required");
    if (typeof markdown !== "string" || !markdown.trim()) return failure("validation", "markdown is required");
    if (markdown.length > NOTE_MAX_MARKDOWN_CHARS) return tooLarge();

    const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
    if (!access.ok) return failure("not_found", "Project not found");
    if (!can(access.projectRole, "content.edit"))
        return failure("forbidden", "You do not have permission to write in this project.");
    if (!storageEnabled) return failure("unavailable", "File storage is not available right now.");
    if (args.folderId) {
        const { data: folder, error: folderError } = await db
            .from("project_subfolders")
            .select("id")
            .eq("id", args.folderId)
            .eq("project_id", args.projectId)
            .maybeSingle();
        if (folderError) return internalFailure(folderError);
        if (!folder) return failure("not_found", "Folder not found", "folder_not_found");
    }

    const doc = {
        // `namesInContainer` only reads project/folder/org; the row does not exist yet, so it has no id.
        id: "",
        user_id: args.userId,
        project_id: args.projectId,
        org_id: access.project.org_id ?? null,
        folder_id: args.folderId ?? null,
    };
    let filename: string;
    try {
        filename = noteFilename(title, await namesInContainer(db, doc, args.userId));
    } catch (error) {
        return internalFailure(error);
    }
    const stored = await storeDerivedDocument(db, {
        doc,
        userId: args.userId,
        filename,
        bytes: Buffer.from(markdown, "utf8"),
        fileType: "md",
        source: args.source ?? "mcp_client",
        viaClientId: args.viaClientId,
    });
    if (!stored.ok) return stored;
    return ok({
        document_id: stored.data.document_id,
        version_id: stored.data.version_id,
        filename: stored.data.filename,
        project_id: args.projectId,
    });
}

/**
 * Replace the text of a note a connected application wrote, as a new version.
 * Any other document is refused: an uploaded file, the matter's index, the draft
 * a firm's client sent (also 'mcp_client', but with no application on it).
 */
export async function updateNoteDocument(
    db: Db,
    args: {
        documentId: string;
        userId: string;
        userEmail: string | undefined;
        markdown: unknown;
        /** The version the new text was written on; refused if the document has moved on. */
        baseVersionId: unknown;
        viaClientId: string;
    },
): Promise<ServiceResult<SavedMarkdownVersion & { project_id: string }>> {
    const { documentId, markdown } = args;
    if (typeof markdown !== "string" || !markdown.trim()) return failure("validation", "markdown is required");
    if (markdown.length > NOTE_MAX_MARKDOWN_CHARS) return tooLarge();

    let projectId = "";
    const saved = await saveMarkdownEdit(db, {
        documentId,
        userId: args.userId,
        userEmail: args.userEmail,
        text: markdown,
        baseVersionId: args.baseVersionId,
        source: "mcp_client",
        viaClientId: args.viaClientId,
        admit: async (doc) => {
            // Deleted versions count: what the document began as does not change.
            const { data: first, error } = await db
                .from("document_versions")
                .select("source, via_client_id")
                .eq("document_id", documentId)
                .order("version_number", { ascending: true })
                .limit(1)
                .maybeSingle();
            if (error) return internalFailure(error);
            if (!doc.project_id || first?.source !== "mcp_client" || !first.via_client_id)
                return failure(
                    "validation",
                    "Only a note that a connected application created in a matter can be rewritten this way. To write something here, create a new note with create_note_document.",
                    NOT_A_CONNECTED_APP_NOTE_CODE,
                );
            if (!storageEnabled) return failure("unavailable", "File storage is not available right now.");
            projectId = doc.project_id;
            return null;
        },
    });
    if (!saved.ok) return saved;
    return ok({ ...saved.data, project_id: projectId });
}
