"use client";

import { useEffect, useState } from "react";
import { EditCardUI } from "@mike/ui";
import { resolveEdit, useClosureNote } from "./editResolution";
import type { ClosedEditStatus, EditAnnotation } from "../shared/types";
import { cardAsServerHas, useServerCards } from "@/app/lib/serverEditCards";
import { RESPONSE_GLASS_SURFACE } from "./message/messageStyles";
import { docxEditElements } from "../shared/views/docxRevisionElements";
import { shownChange } from "@/app/lib/editWidening";
import { describeDecisionFailure, type DecisionFailure } from "@/app/lib/decisionFailure";
import { useTranslations } from "next-intl";

/**
 * Ephemeral DOM mutation so the tracked change visually resolves the
 * instant the user clicks Accept/Reject, instead of waiting for the
 * backend round-trip + re-render. The real re-render from the new
 * version supersedes this shortly after.
 */
/**
 * Apply the optimistic DOM mutation for an accept/reject click. Returns
 * a revert function that undoes every style + class the mutation added,
 * so if the backend call later fails we can restore the original look.
 */
export function applyOptimisticResolution(
    annotation: EditAnnotation,
    verb: "accept" | "reject",
): () => void {
    const reverts: (() => void)[] = [];
    if (typeof document === "undefined") return () => {};

    const hide = (el: HTMLElement) => {
        el.classList.add("docx-edit-hidden");
        const prev = el.style.getPropertyValue("display");
        const prevPriority = el.style.getPropertyPriority("display");
        el.style.setProperty("display", "none", "important");
        reverts.push(() => {
            el.classList.remove("docx-edit-hidden");
            if (prev) el.style.setProperty("display", prev, prevPriority);
            else el.style.removeProperty("display");
        });
    };
    const keep = (el: HTMLElement) => {
        el.classList.add("docx-edit-kept");
        const snapshot = {
            color: [
                el.style.getPropertyValue("color"),
                el.style.getPropertyPriority("color"),
            ] as const,
            bg: [
                el.style.getPropertyValue("background-color"),
                el.style.getPropertyPriority("background-color"),
            ] as const,
            td: [
                el.style.getPropertyValue("text-decoration"),
                el.style.getPropertyPriority("text-decoration"),
            ] as const,
        };
        el.style.setProperty("color", "inherit", "important");
        el.style.setProperty("background-color", "transparent", "important");
        el.style.setProperty("text-decoration", "none", "important");
        reverts.push(() => {
            el.classList.remove("docx-edit-kept");
            const restore = (
                prop: "color" | "background-color" | "text-decoration",
                [v, p]: readonly [string, string],
            ) => {
                if (v) el.style.setProperty(prop, v, p);
                else el.style.removeProperty(prop);
            };
            restore("color", snapshot.color);
            restore("background-color", snapshot.bg);
            restore("text-decoration", snapshot.td);
        });
    };

    const scrolls = document.querySelectorAll(
        `[data-document-id="${CSS.escape(annotation.document_id)}"]`,
    );
    scrolls.forEach((scroll) => {
        const container = scroll.querySelector(".docx-view-container");
        if (!container) return;

        // Every id the edit carries: an added paragraph's first id is on its
        // mark, not on its words.
        const marks = docxEditElements(container, annotation);
        const ofKind = (...kinds: string[]) =>
            marks.filter((mark) => kinds.includes(mark.dataset.revisionKind ?? ""));
        const insertions = ofKind("insert", "moveTo");
        const deletions = ofKind("delete", "moveFrom");

        if (verb === "accept") {
            insertions.forEach(keep);
            deletions.forEach(hide);
        } else {
            insertions.forEach(hide);
            deletions.forEach(keep);
        }
    });

    return () => reverts.forEach((fn) => fn());
}

/**
 * The change as a lawyer reads it: the whole word or figure, «~~$12,500.00~~ → $13,000.00»,
 * not the digits the machine found different (those stay the viewer's fine marks).
 */
function ChangePreview({ annotation }: { annotation: EditAnnotation }) {
    const t = useTranslations();
    const { before, after } = shownChange(annotation);
    return (
        <>
            {before !== "" && <del className="text-red-600 line-through">{before}</del>}
            {before !== "" && after !== "" && (
                <>
                    <span aria-hidden="true"> → </span>
                    <span className="sr-only">{t("assistant.editCard.replacedWith")}</span>
                </>
            )}
            {after !== "" && <ins className="text-green-700 no-underline">{after}</ins>}
        </>
    );
}

interface Props {
    annotation: EditAnnotation;
    /**
     * The person may decide changes (`content.edit`, the same source as the viewer's
     * right-click). Without it no decision action is drawn: the text and «Ver» stay.
     */
    canEdit?: boolean;
    /** Draws the one gray line saying the person can only view (when no section above says it). */
    readOnlyNote?: boolean;
    changeNumber?: number;
    /**
     * External override for this edit's status. When set, takes
     * precedence over the annotation's DB status and the card's own
     * internal state — used so bulk-resolved edits flip their per-card
     * UI the moment the bulk handler calls onResolved.
     */
    resolvedStatus?: ClosedEditStatus;
    /** The turn that made this change was undone («Volver a la versión anterior»): shown as «Retirado», disabled. */
    withdrawn?: boolean;
    /**
     * True while an accept/reject request for any edit on this document
     * is in flight (from here, DocumentContent, or the bulk bar). When true the
     * Accept/Reject buttons disable so the user can't race resolutions.
     */
    isReloading?: boolean;
    onViewClick?: (ann: EditAnnotation) => void;
    /** Renders the dismiss control. Omit where the card cannot be closed. */
    onClose?: () => void;
    /**
     * Fires immediately when the user clicks Accept or Reject, before the
     * backend round-trip. Parents use this to show an in-progress spinner
     * on download cards / editor panels tied to the same document while
     * the version is being mutated.
     */
    onResolveStart?: (args: {
        editId: string;
        documentId: string;
        verb: "accept" | "reject";
    }) => void;
    onResolved?: (args: {
        editId: string;
        documentId: string;
        status: ClosedEditStatus;
        versionId: string | null;
        downloadUrl: string | null;
        /** The new version is a pasante's unapproved draft (docs/training.md). */
        trainingHeld?: boolean;
    }) => void;
    /**
     * Fires when the backend accept/reject call fails. The optimistic
     * DOM mutation has already been reverted. Parent should surface a
     * warning (e.g. on the DocxView for this document + version) and
     * clear the per-edit in-flight state keyed on `editId`.
     */
    onError?: (args: {
        editId: string;
        documentId: string;
        versionId: string | null;
        message: string;
    }) => void;
}

/**
 * Renders a single tracked-change proposal as a card in the assistant
 * message with Accept / Reject / View controls.
 */
export function EditCard({
    annotation: loaded,
    canEdit = true,
    readOnlyNote = false,
    changeNumber,
    resolvedStatus,
    withdrawn = false,
    isReloading,
    onViewClick,
    onClose,
    onResolveStart,
    onResolved,
    onError,
}: Props) {
    const t = useTranslations();
    // The change as the server last gave it, which can be newer than what the screen loaded.
    const annotation = cardAsServerHas(loaded, useServerCards());
    const [busyAction, setBusyAction] = useState<
        "accept" | "reject" | null
    >(null);
    const busy = busyAction !== null;
    // A decision the server did not take is said on the card, calmly (never red, never silent).
    const [failure, setFailure] = useState<(DecisionFailure & { verb: "accept" | "reject" }) | null>(null);
    const [localStatus, setLocalStatus] = useState<EditAnnotation["status"]>(annotation.status);
    // Another card's decision may have closed this change, or this one's may have closed others.
    const closure = useClosureNote(annotation.edit_id);
    const closedWithAnother = closure !== undefined && "closedWithAnother" in closure;
    // External override (from a bulk resolve) takes precedence over the
    // card's own click-driven state.
    // A change the server closed was decided by nobody, whatever else the screen holds about it.
    const gone = annotation.status === "gone" || resolvedStatus === "gone";
    const status = gone ? "gone" : withdrawn ? "withdrawn" : (resolvedStatus ?? (closedWithAnother ? "rejected" : localStatus));
    // A decision that met a change already decided says why it did not apply, never just flips.
    const [already, setAlready] = useState<"accepted" | "rejected" | null>(null);

    useEffect(() => {
        if (busy) return;
        setLocalStatus(annotation.status);
    }, [annotation.edit_id, annotation.status, busy]);

    const resolved = status !== "pending";

    const handle = async (verb: "accept" | "reject") => {
        if (busy || resolved) return;
        setBusyAction(verb);
        setFailure(null);
        setAlready(null);
        onResolveStart?.({
            editId: annotation.edit_id,
            documentId: annotation.document_id,
            verb,
        });
        let revert: (() => void) | null = null;
        try {
            revert = applyOptimisticResolution(annotation, verb);
        } catch (e) {
            console.error("[EditCard] optimistic update threw", e);
        }
        try {
            let alreadyResolved = false;
            const nextStatus = await resolveEdit(annotation, verb, {
                onResolved: (args) => {
                    if (args.editId === annotation.edit_id) alreadyResolved = args.alreadyResolved === true;
                    onResolved?.(args);
                },
            });
            setLocalStatus(nextStatus);
            // Nothing was written for a closed change: what the click painted on the document is undone.
            if (nextStatus === "gone") revert?.();
            else if (alreadyResolved && nextStatus !== (verb === "accept" ? "accepted" : "rejected")) setAlready(nextStatus);
        } catch (e) {
            console.error("EditCard resolve failed", e);
            setFailure({ ...describeDecisionFailure(e), verb });
            try {
                revert?.();
            } catch (revertErr) {
                console.error("[EditCard] revert threw", revertErr);
            }
            onError?.({
                editId: annotation.edit_id,
                documentId: annotation.document_id,
                versionId: annotation.version_id ?? null,
                message:
                    verb === "accept"
                        ? t("assistant.editCard.couldntSaveAcceptReverted")
                        : t("assistant.editCard.couldntSaveRejectReverted"),
            });
        } finally {
            setBusyAction(null);
        }
    };

    const message = failure
        ? `${t(failure.verb === "accept" ? "assistant.editCard.couldntSaveAcceptReverted" : "assistant.editCard.couldntSaveRejectReverted")} ${failure.message}`
        : gone
          ? t("assistant.editCard.notFoundNote")
          : !canEdit && readOnlyNote
          ? t("assistant.editCardsSection.readOnlyNote")
          : withdrawn
            ? t("assistant.editCard.withdrawnNote")
            : already
              ? t(already === "rejected" ? "assistant.editCard.alreadyRejected" : "assistant.editCard.alreadyAccepted")
              : closure === undefined
                ? undefined
                : "closedWithAnother" in closure
                  ? t("assistant.editCard.closedWithAnother")
                  : t("assistant.editCard.alsoClosed", { count: closure.alsoClosed });

    return (
        <EditCardUI
            previewContent={<ChangePreview annotation={annotation} />}
            reason={annotation.reason}
            changeNumber={changeNumber}
            status={status}
            ariaBusy={!!isReloading}
            className={`${RESPONSE_GLASS_SURFACE} p-2`}
            actionsDisabled={!!isReloading}
            busyAction={busyAction ?? undefined}
            onClose={onClose}
            statusMessage={message}
            statusMessageClassName={failure?.tone === "amber" ? "text-warning" : "text-gray-600"}
            onAccept={canEdit ? () => handle("accept") : undefined}
            onReject={canEdit ? () => handle("reject") : undefined}
            onView={
                onViewClick ? () => onViewClick(annotation) : undefined
            }
        />
    );
}
