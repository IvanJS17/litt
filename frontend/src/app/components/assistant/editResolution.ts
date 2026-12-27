import { useSyncExternalStore } from "react";
import type { EditCardMarks } from "@mike/contracts";
import { resolveDocumentEdit } from "@/app/lib/mikeApi";
import { noteServerCards } from "@/app/lib/serverEditCards";
import type { ClosedEditStatus, EditAnnotation } from "../shared/types";

export interface EditResolutionHandlers {
    onResolved?: (args: {
        editId: string;
        documentId: string;
        /** "gone": the server had closed it; nothing was decided. */
        status: ClosedEditStatus;
        versionId: string | null;
        downloadUrl: string | null;
        /** The new version is a pasante's unapproved draft (docs/training.md). */
        trainingHeld?: boolean;
        /** The server found the change already decided: `status` is what it already was. */
        alreadyResolved?: boolean;
        /** This change was not the one decided: it was closed along with the one that was. */
        closedWithAnother?: boolean;
    }) => void;
}

/** What a decision closed besides the change it was about, for both cards to say. */
export type ClosureNote = { closedWithAnother: true } | { alsoClosed: number };

/** By edit id, for as long as the page lives: a card can be drawn in more than one place. */
const notes = new Map<string, ClosureNote>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
};

export function useClosureNote(editId: string): ClosureNote | undefined {
    const read = () => notes.get(editId);
    return useSyncExternalStore(subscribe, read, read);
}

/**
 * Asks the server, through the route every card click uses, to record a
 * decision on one tracked change, and tells the handlers: of that change, and
 * of every other one the decision closed. Throws when the request fails: each
 * caller decides how that is told (a click reverts and warns; a decision
 * already made in the document stays quiet).
 *
 * When the decision was taken in the document the file has already lost the
 * change, so the server only records who decided and how (the same row, the
 * same permission, no new version). That caller names `cardMarks`, the numbers
 * its card had, and the server refuses when the change has other ones.
 */
export async function resolveEdit(
    annotation: EditAnnotation,
    verb: "accept" | "reject",
    handlers: EditResolutionHandlers,
    cardMarks?: EditCardMarks,
): Promise<ClosedEditStatus> {
    const data = await resolveDocumentEdit(
        annotation.document_id,
        annotation.edit_id,
        verb,
        ...(cardMarks ? ([cardMarks] as const) : []),
    );
    const status = data.status ?? (verb === "accept" ? "accepted" : "rejected");
    // A change the server had closed is shown closed wherever its card is drawn.
    if (status === "gone") noteServerCards([{ ...annotation, status }]);
    const closed = data.closed_edit_ids ?? [];
    if (closed.length) {
        notes.set(annotation.edit_id, { alsoClosed: closed.length });
        for (const editId of closed) notes.set(editId, { closedWithAnother: true });
        for (const listener of listeners) listener();
    }
    const made = {
        documentId: annotation.document_id,
        versionId: data.version_id,
        downloadUrl: data.download_url,
        trainingHeld: data.training_held === true,
    };
    handlers.onResolved?.({
        ...made,
        editId: annotation.edit_id,
        status,
        ...(data.already_resolved === true ? { alreadyResolved: true } : {}),
    });
    for (const editId of closed) handlers.onResolved?.({ ...made, editId, status: "rejected", closedWithAnother: true });
    return status;
}
