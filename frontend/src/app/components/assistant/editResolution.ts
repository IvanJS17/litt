import { resolveDocumentEdit } from "@/app/lib/mikeApi";
import type { EditAnnotation } from "../shared/types";

export interface EditResolutionHandlers {
    onResolved?: (args: {
        editId: string;
        documentId: string;
        status: "accepted" | "rejected";
        versionId: string | null;
        downloadUrl: string | null;
        /** The new version is a pasante's unapproved draft (docs/training.md). */
        trainingHeld?: boolean;
        /** The server found the change already decided: `status` is what it already was. */
        alreadyResolved?: boolean;
    }) => void;
}

/**
 * Asks the server, through the route every card click uses, to record a
 * decision on one tracked change, and tells the handlers. Throws when the
 * request fails: each caller decides how that is told (a click reverts and
 * warns; a decision already made in the document stays quiet).
 *
 * When the decision was taken in the document the file has already lost the
 * change, so the server only records who decided and how (the same row, the
 * same permission, no new version).
 */
export async function resolveEdit(
    annotation: EditAnnotation,
    verb: "accept" | "reject",
    handlers: EditResolutionHandlers,
): Promise<"accepted" | "rejected"> {
    const data = await resolveDocumentEdit(annotation.document_id, annotation.edit_id, verb);
    const status = data.status ?? (verb === "accept" ? "accepted" : "rejected");
    handlers.onResolved?.({
        editId: annotation.edit_id,
        documentId: annotation.document_id,
        status,
        versionId: data.version_id,
        downloadUrl: data.download_url,
        trainingHeld: data.training_held === true,
        ...(data.already_resolved === true ? { alreadyResolved: true } : {}),
    });
    return status;
}
