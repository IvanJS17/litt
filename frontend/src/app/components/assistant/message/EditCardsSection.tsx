import { useState, type ReactNode } from "react";
import { EditCardsSectionUI, PillButtonUI } from "@mike/ui";
import { RESPONSE_GLASS_SURFACE } from "./messageStyles";
import { resolveEdit } from "../editResolution";
import type { ClosedEditStatus, EditAnnotation } from "../../shared/types";
import { applyOptimisticResolution } from "../EditCard";
import { describeDecisionFailure, type DecisionFailure } from "@/app/lib/decisionFailure";
import { useTranslations } from "next-intl";

/**
 * Card rendered above the per-edit EditCards when a message produced
 * multiple tracked-change proposals. Lets the user resolve every pending
 * edit in one click by firing the per-edit accept/reject endpoint for each
 * pending annotation and forwarding each response to `onResolved` so the
 * parent can bump the viewer version, persist override URLs, etc.
 *
 * This intentionally doesn't apply the optimistic DOM mutation that
 * EditCard does — bulk operations touch many edits at once and the real
 * re-render from the latest version will reconcile within a second or so.
 */
function BulkEditActions({
    pending,
    onResolveStart,
    onResolved,
    onError,
}: {
    pending: {
        annotation: EditAnnotation;
        filename: string;
    }[];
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
    onError?: (args: {
        editId: string;
        documentId: string;
        versionId: string | null;
        message: string;
    }) => void;
}) {
    const t = useTranslations();
    const [busy, setBusy] = useState<"accept" | "reject" | null>(null);
    const [progress, setProgress] = useState<{
        done: number;
        total: number;
    } | null>(null);
    // A decision the server did not take is said under the buttons, calmly (never red, never silent).
    const [failure, setFailure] = useState<{ base: string; detail: DecisionFailure } | null>(null);

    if (pending.length === 0) return null;

    const handleAll = async (verb: "accept" | "reject") => {
        if (busy) return;
        setBusy(verb);
        setFailure(null);
        setProgress({ done: 0, total: pending.length });
        try {
            // Sequential so the per-document version counter advances in a
            // predictable order and the viewer doesn't race between bumps.
            let done = 0;
            // What an answer of this same run already closed is not asked about again.
            const closed = new Set<string>();
            for (const { annotation } of pending) {
                if (closed.has(annotation.edit_id)) {
                    setProgress({ done: ++done, total: pending.length });
                    continue;
                }
                onResolveStart?.({
                    editId: annotation.edit_id,
                    documentId: annotation.document_id,
                    verb,
                });
                // Optimistically mutate the DOM so the viewer reflects the
                // resolution immediately. Revert if the backend call fails.
                let revert: (() => void) | null = null;
                try {
                    revert = applyOptimisticResolution(annotation, verb);
                } catch (e) {
                    console.error(
                        "[BulkEditActions] optimistic update threw",
                        e,
                    );
                }
                try {
                    const status = await resolveEdit(annotation, verb, {
                        onResolved: (args) => {
                            if (args.closedWithAnother) closed.add(args.editId);
                            onResolved?.(args);
                        },
                    });
                    // Nothing was written for a change the server had closed.
                    if (status === "gone") revert?.();
                } catch (e) {
                    console.error("[BulkEditActions] resolve failed", e);
                    try {
                        revert?.();
                    } catch (revertErr) {
                        console.error(
                            "[BulkEditActions] revert threw",
                            revertErr,
                        );
                    }
                    const base =
                        verb === "accept"
                            ? t("assistant.editCardsSection.couldntSaveOneOrMoreAccepts")
                            : t("assistant.editCardsSection.couldntSaveOneOrMoreRejects");
                    setFailure({ base, detail: describeDecisionFailure(e) });
                    onError?.({
                        editId: annotation.edit_id,
                        documentId: annotation.document_id,
                        versionId: annotation.version_id ?? null,
                        message: base,
                    });
                }
                done++;
                setProgress({ done, total: pending.length });
            }
        } finally {
            setBusy(null);
            setProgress(null);
        }
    };

    return (
        <div className="flex w-full flex-wrap items-center gap-2">
            <PillButtonUI
                tone="blue"
                size="xs"
                onClick={() => handleAll("accept")}
                disabled={!!busy}
                loading={busy === "accept"}
            >
                {busy === "accept" ? t("assistant.editCardsSection.acceptingAll") : t("assistant.editCardsSection.acceptAll")}
            </PillButtonUI>
            <PillButtonUI
                tone="white"
                size="xs"
                onClick={() => handleAll("reject")}
                disabled={!!busy}
                loading={busy === "reject"}
            >
                {busy === "reject" ? t("assistant.editCardsSection.rejectingAll") : t("assistant.editCardsSection.rejectAll")}
            </PillButtonUI>
            {progress && (
                <span className="text-xs font-sans text-gray-500">
                    {progress.done}/{progress.total}
                </span>
            )}
            {failure && (
                <p
                    role="status"
                    className={`basis-full text-xs ${failure.detail.tone === "amber" ? "text-warning" : "text-gray-600"}`}
                >
                    {failure.base} {failure.detail.message}
                </p>
            )}
        </div>
    );
}

/**
 * Wraps the bulk accept/reject card and the per-edit EditCards in a single
 * minimisable container. The bulk actions and summary stay visible in the
 * header; the individual cards collapse via the chevron toggle.
 */
export function EditCardsSection({
    canEdit = true,
    pending,
    filenameByDocId,
    cards,
    resolvedCount,
    onResolveStart,
    onResolved,
    onError,
}: {
    /** The person may decide changes (`content.edit`); without it, no decision action and one gray line. */
    canEdit?: boolean;
    pending: {
        annotation: EditAnnotation;
        filename: string;
    }[];
    filenameByDocId: Map<string, string>;
    cards: ReactNode[];
    resolvedCount: number;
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
    onError?: (args: {
        editId: string;
        documentId: string;
        versionId: string | null;
        message: string;
    }) => void;
}) {
    const t = useTranslations();
    if (cards.length === 0) return null;

    const documents = filenameByDocId.size;
    const across = documents > 1;
    const summary =
        pending.length > 0
            ? across
                ? t("assistant.editCardsSection.summaryPendingAcross", { count: pending.length, documents })
                : t("assistant.editCardsSection.summaryPending", { count: pending.length })
            : across
              ? t("assistant.editCardsSection.summaryResolvedAcross", { count: resolvedCount, documents })
              : t("assistant.editCardsSection.summaryResolved", { count: resolvedCount });

    return (
        <EditCardsSectionUI
            summary={summary}
            className={`${RESPONSE_GLASS_SURFACE} overflow-hidden`}
            note={canEdit ? undefined : t("assistant.editCardsSection.readOnlyNote")}
            actions={
                canEdit && pending.length > 0 ? (
                    <BulkEditActions
                        pending={pending}
                        onResolveStart={onResolveStart}
                        onResolved={onResolved}
                        onError={onError}
                    />
                ) : undefined
            }
        >
            {cards}
        </EditCardsSectionUI>
    );
}
