"use client";

// «Volver a la versión anterior»: under the card of an edited document, one step that makes the
// version that was current before the assistant's reply current again. Every edit of one reply is
// ONE version (backend: applyTrackedEditsToDocument), so this undoes the whole reply.
//
// One decision with a way out: the button asks once (Volver / Conservar los cambios). Nothing is
// ever shown as a red error: when the document was saved after the reply, or the person cannot edit
// it, the sentence says why, and nothing was discarded.
//
// Only what can work is offered: «Volver» is drawn only for a person who can edit (`canEdit`, the
// chat's `content.edit`), while the document's current version is still this reply's and its open
// viewer holds no unsaved edits (`useDocumentState`: one shared read per document, kept up to date by
// what the page learns). Otherwise the calm sentence is there from the start, with a button to open
// the version history, and no confirmation to go through first. The server's 409 stays the authority.

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { MikeApiError, restorePreviousDocumentVersion } from "@/app/lib/mikeApi";
import { errorCode } from "@/app/lib/userFacingError";
import { registerTurn, useDocumentState } from "@/app/lib/documentState";

type Phase =
    | { kind: "idle" }
    | { kind: "confirm" }
    | { kind: "working" }
    | { kind: "done"; versionNumber: number | null }
    | { kind: "note"; key: "undoTurnEditedSince" | "undoTurnForbidden" | "undoTurnGone" | "undoTurnTryAgain" };

export function UndoTurnEdits({
    documentId,
    versionId,
    previousVersionId,
    canEdit = true,
    onOpenHistory,
    onBeforeRestore,
    onRestored,
}: {
    documentId: string;
    /** The version this reply made (all its edits). */
    versionId: string;
    /** The version that was current before this reply's first edit. */
    previousVersionId: string;
    /** The person may edit the document (`content.edit`): without it nothing is offered. */
    canEdit?: boolean;
    /** Opens the version history of this document's tab («Abrir historial de versiones»). */
    onOpenHistory?: () => void;
    /**
     * Runs BEFORE anything is sent: the open viewer of this document saves its unsaved edits (or
     * the person is asked). Resolves false when the person chose to keep editing: then nothing
     * happens at all, not even a sentence.
     */
    onBeforeRestore?: () => Promise<boolean>;
    /**
     * The version now current, once it is restored. The caller routes it through the app's ONE
     * path for a change of version (lib/documentVersionChanged): explorer, tab, header, cards.
     */
    onRestored?: (restored: { versionId: string; versionNumber: number | null }) => void;
}) {
    const t = useTranslations("assistant.eventBlocks");
    const [phase, setPhase] = useState<Phase>({ kind: "idle" });
    const { head, dirty } = useDocumentState(documentId);
    // The store derives «this turn was undone» from the head (every card of the turn follows).
    useEffect(() => registerTurn(documentId, versionId, previousVersionId), [documentId, versionId, previousVersionId]);
    // After «Conservar los cambios» the focus goes back to the button that opened the question.
    const button = useRef<HTMLButtonElement>(null);
    const refocus = useRef(false);
    // Opening the question puts the focus on the safe answer; the result line takes it when done.
    const keepButton = useRef<HTMLButtonElement>(null);
    const result = useRef<HTMLParagraphElement>(null);
    const questionId = useId();
    useEffect(() => {
        if (phase.kind === "confirm") keepButton.current?.focus();
        if (phase.kind === "done" || phase.kind === "note") result.current?.focus();
        if (phase.kind !== "idle" || !refocus.current) return;
        refocus.current = false;
        button.current?.focus();
    }, [phase]);
    const keep = () => {
        refocus.current = true;
        setPhase({ kind: "idle" });
    };

    const restore = async () => {
        setPhase({ kind: "working" });
        try {
            if (onBeforeRestore && !(await onBeforeRestore())) {
                keep();
                return;
            }
            const out = await restorePreviousDocumentVersion(documentId, versionId, previousVersionId);
            onRestored?.({ versionId: out.restored_version_id, versionNumber: out.restored_version_number });
            setPhase({ kind: "done", versionNumber: out.restored_version_number });
        } catch (error) {
            const code = errorCode(error);
            const status = error instanceof MikeApiError ? error.status : null;
            setPhase({
                kind: "note",
                key:
                    code === "document_edited_since" || code === "document_version_conflict"
                        ? "undoTurnEditedSince"
                        : code === "previous_version_gone"
                          ? "undoTurnGone"
                          : status === 403
                            ? "undoTurnForbidden"
                            : "undoTurnTryAgain",
            });
        }
    };

    if (phase.kind === "done")
        return (
            <p ref={result} tabIndex={-1} role="status" className="mt-1 text-xs text-gray-600 focus:outline-none">
                {phase.versionNumber != null ? t("undoTurnDone", { version: phase.versionNumber }) : t("undoTurnDoneNoNumber")}
            </p>
        );
    if (phase.kind === "note") return <Note text={t(phase.key)} openHistory={phase.key === "undoTurnEditedSince" || phase.key === "undoTurnGone" ? onOpenHistory : undefined} label={t("undoTurnOpenHistory")} resultRef={result} />;
    if (phase.kind === "confirm" || phase.kind === "working")
        return (
            <div role="alertdialog" aria-labelledby={`${questionId}-title`} aria-describedby={`${questionId}-question`} className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-700">
                <span id={`${questionId}-title`} className="sr-only">
                    {t("undoTurnAction")}
                </span>
                <span id={`${questionId}-question`}>{phase.kind === "working" ? t("undoTurnWorking") : t("undoTurnConfirm")}</span>
                <button
                    type="button"
                    disabled={phase.kind === "working"}
                    className="rounded border border-gray-300 px-2 py-0.5 font-medium text-gray-900 hover:bg-gray-100 disabled:opacity-50"
                    onClick={() => void restore()}
                >
                    {t("undoTurnConfirmYes")}
                </button>
                <button
                    ref={keepButton}
                    type="button"
                    disabled={phase.kind === "working"}
                    className="text-gray-600 underline hover:text-gray-900 disabled:opacity-50"
                    onClick={keep}
                >
                    {t("undoTurnCancel")}
                </button>
            </div>
        );
    // Nothing to offer to a person who cannot edit; nothing yet while the current version is being read.
    if (!canEdit || head === undefined) return null;
    // Already gone back (the current version is the one before this reply, e.g. after a reload): say so, offer nothing.
    if (head !== null && head === previousVersionId && head !== versionId) return <Note text={t("undoTurnAlready")} label="" />;
    // The document moved on (or its open viewer holds unsaved edits, which going back would have to
    // save first and so count as «edited after»): say so from the start, no click to learn it.
    if ((head !== null && head !== versionId) || dirty)
        // While the viewer holds unsaved edits its version picker is closed to changes: no button that would do nothing.
        return <Note text={t("undoTurnEditedSince")} openHistory={dirty ? undefined : onOpenHistory} label={t("undoTurnOpenHistory")} />;
    return (
        <button
            ref={button}
            type="button"
            className="mt-1 text-xs text-gray-600 underline hover:text-gray-900"
            onClick={() => setPhase({ kind: "confirm" })}
        >
            {t("undoTurnAction")}
        </button>
    );
}

/** A calm sentence (never red) and, when the sentence says where to go, the way there at one click. */
function Note({ text, openHistory, label, resultRef }: { text: string; openHistory?: () => void; label: string; resultRef?: React.Ref<HTMLParagraphElement> }) {
    return (
        <p ref={resultRef} tabIndex={resultRef ? -1 : undefined} role="status" className="mt-1 text-xs text-gray-600 focus:outline-none">
            {text}
            {openHistory && (
                <>
                    {" "}
                    <button type="button" className="underline hover:text-gray-900" onClick={openHistory}>
                        {label}
                    </button>
                </>
            )}
        </p>
    );
}
