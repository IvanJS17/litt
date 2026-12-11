"use client";

import { useEffect, useRef } from "react";
import { onDocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import type { EditAnnotation } from "../shared/types";
import { resolveEdit, type EditResolutionHandlers } from "./editResolution";

/** Edits whose decision is on its way to the server, wherever it was made. */
const recording = new Set<string>();

const RETRY_MS = 20;

/**
 * Keeps an answer's cards in step with the document. A change the reader
 * accepts or rejects in the document itself (the right-click menu of the
 * viewer) is already out of the stored file when it is announced, so its card
 * records the decision through the route a card click uses: same permission,
 * same `document_edits` row, nothing rewritten.
 *
 * The decision is already on screen and in the file, so nothing here shows an
 * error: a failed record is tried once more and otherwise left for the card's
 * own buttons, which say so if they fail.
 */
export function useEditorDecisions(
    pending: { annotation: EditAnnotation }[],
    handlers: EditResolutionHandlers,
) {
    const latest = useRef({ pending, handlers });
    useEffect(() => {
        latest.current = { pending, handlers };
    });
    useEffect(
        () =>
            onDocRevisionsResolved(({ documentId, ids, verb }) => {
                for (const { annotation } of latest.current.pending) {
                    if (annotation.document_id !== documentId) continue;
                    const own = [annotation.del_w_id, annotation.ins_w_id, ...(annotation.w_ids ?? [])];
                    if (!own.some((id) => id != null && ids.includes(id))) continue;
                    // The same answer can be on screen twice.
                    if (recording.has(annotation.edit_id)) continue;
                    recording.add(annotation.edit_id);
                    void record(annotation, verb, latest.current.handlers).finally(() =>
                        recording.delete(annotation.edit_id),
                    );
                }
            }),
        [],
    );
}

async function record(
    annotation: EditAnnotation,
    verb: "accept" | "reject",
    handlers: EditResolutionHandlers,
) {
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            await resolveEdit(annotation, verb, handlers);
            return;
        } catch (error) {
            if (attempt === 2) console.error("[useEditorDecisions] could not record", error);
            else await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        }
    }
}

/** Mounts `useEditorDecisions` where a hook cannot be called. Renders nothing. */
export function EditorDecisionSync(props: { pending: { annotation: EditAnnotation }[]; handlers: EditResolutionHandlers }) {
    useEditorDecisions(props.pending, props.handlers);
    return null;
}
