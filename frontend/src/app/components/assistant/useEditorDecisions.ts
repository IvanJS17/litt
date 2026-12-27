"use client";

import { useEffect, useRef } from "react";
import { onDocRevisionsResolved, type DocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import { rereadEditCards, shouldRereadWithoutMatch } from "@/app/lib/serverEditCards";
import type { EditAnnotation } from "../shared/types";
import { resolveEdit, type EditResolutionHandlers } from "./editResolution";

/** Edits whose decision is on its way to the server, wherever it was made. */
const recording = new Set<string>();

const RETRY_MS = 20;

/** The card's change is one of those the decision took out of the file. */
function isDecided(annotation: EditAnnotation, { documentId, ids }: DocRevisionsResolved): boolean {
    if (annotation.document_id !== documentId) return false;
    const own = [annotation.del_w_id, annotation.ins_w_id, ...(annotation.w_ids ?? [])];
    return own.some((id) => id != null && ids.includes(id));
}

/**
 * Keeps an answer's cards in step with the document. A change the reader
 * accepts or rejects in the document itself (the right-click menu of the
 * viewer) is already out of the stored file when it is announced, so its card
 * records the decision through the route a card click uses: same permission,
 * same `document_edits` row, nothing rewritten.
 *
 * A card is found by the numbers of its marks, which a file from outside can
 * change after the card was drawn, so the numbers go with the decision. When
 * the server answers that the change has other ones, or that it was already
 * closed, the cards are read again and the decision is looked for once more.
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
            onDocRevisionsResolved((decision) => {
                const cards = latest.current.pending.filter(({ annotation }) => isDecided(annotation, decision));
                if (!cards.length) {
                    // The numbers may be the ones a file from outside made old. Looked for once in what the
                    // server has, so a decision the person took in the document is not silently lost.
                    if (shouldRereadWithoutMatch(decision.documentId))
                        void recordOnFresh(decision, latest.current.handlers);
                    return;
                }
                for (const { annotation } of cards) void recordDecision(annotation, decision, latest.current.handlers);
            }),
        [],
    );
}

async function recordDecision(
    annotation: EditAnnotation,
    decision: DocRevisionsResolved,
    handlers: EditResolutionHandlers,
) {
    if (!(await recordOnce(annotation, decision.verb, handlers))) return;
    await recordOnFresh(decision, handlers);
}

/** Records the decision on whichever card the server now has for it, once each. */
async function recordOnFresh(decision: DocRevisionsResolved, handlers: EditResolutionHandlers) {
    const now = new Map(
        (await rereadEditCards())
            .filter((card) => card.status === "pending" && isDecided(card, decision))
            .map((card) => [card.edit_id, card]),
    );
    for (const card of now.values()) await recordOnce(card, decision.verb, handlers);
}

/** True when the card was not what the server has: its numbers, or that it was still to decide. */
async function recordOnce(
    annotation: EditAnnotation,
    verb: "accept" | "reject",
    handlers: EditResolutionHandlers,
): Promise<boolean> {
    // The same answer can be on screen twice.
    if (recording.has(annotation.edit_id)) return false;
    recording.add(annotation.edit_id);
    const cardMarks = { del_w_id: annotation.del_w_id ?? null, ins_w_id: annotation.ins_w_id ?? null };
    try {
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                return (await resolveEdit(annotation, verb, handlers, cardMarks)) === "gone";
            } catch (error) {
                if ((error as { code?: unknown } | null)?.code === "changes_changed") return true;
                if (attempt === 2) console.error("[useEditorDecisions] could not record", error);
                else await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
            }
        }
        return false;
    } finally {
        recording.delete(annotation.edit_id);
    }
}

/** Mounts `useEditorDecisions` where a hook cannot be called. Renders nothing. */
export function EditorDecisionSync(props: { pending: { annotation: EditAnnotation }[]; handlers: EditResolutionHandlers }) {
    useEditorDecisions(props.pending, props.handlers);
    return null;
}
