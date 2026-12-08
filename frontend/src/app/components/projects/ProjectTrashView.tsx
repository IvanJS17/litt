"use client";

// The matter's «Papelera»: what was removed from the matter, kept and not
// deleted. A person restores a document with one click, or deletes it for good
// if they have the right (the web's existing delete, only from here). The days
// are the window a connected application may undo in; nothing in the Papelera
// is deleted by itself, after those days or ever.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { PillButtonUI } from "@mike/ui";
import {
    deleteTrashedDocument,
    listProjectTrash,
    restoreProjectDocument,
    type TrashedDocument,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { formatDate } from "./ProjectPageParts";
import { ProjectSectionToolbar, useProjectWorkspace } from "./ProjectWorkspace";

const DAY_MS = 24 * 60 * 60 * 1000;

const strongText = (chunks: ReactNode) => <span className="font-medium text-gray-950">{chunks}</span>;

export function ProjectTrashView({ projectId }: { projectId: string }) {
    const t = useTranslations();
    const format = useFormatter();
    const { search } = useProjectWorkspace();
    const [entries, setEntries] = useState<TrashedDocument[] | null>(null);
    const [undoDays, setUndoDays] = useState(30);
    // One row runs one action at a time: which one decides which button says it is working.
    const [busy, setBusy] = useState<{ id: string; running: "restore" | "delete" } | null>(null);
    const busyId = busy?.id ?? null;
    const [pendingDelete, setPendingDelete] = useState<TrashedDocument | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const loaded = await listProjectTrash(projectId);
            setEntries(loaded.entries);
            setUndoDays(loaded.undo_days);
        } catch (error) {
            setEntries([]);
            notifyError(error, {
                action: t("projects.trashView.loadAction"),
                dedupeKey: `trash-load:${projectId}`,
                onRetry: () => void load(),
            });
        }
    }, [projectId, t]);

    useEffect(() => {
        setEntries(null);
        setNotice(null);
        void load();
    }, [load]);

    const visible = useMemo(() => {
        const term = search.trim().toLowerCase();
        return (entries ?? []).filter((entry) => !term || entry.filename.toLowerCase().includes(term));
    }, [entries, search]);

    async function restore(entry: TrashedDocument) {
        if (busyId) return;
        setBusy({ id: entry.document_id, running: "restore" });
        try {
            const restored = await restoreProjectDocument(projectId, entry.document_id);
            setEntries((current) => (current ?? []).filter((item) => item.document_id !== entry.document_id));
            setNotice(
                restored.folder_missing
                    ? t("projects.trashView.restoredToTop", { name: entry.filename })
                    : t("projects.trashView.restored", { name: entry.filename }),
            );
        } catch (error) {
            notifyError(error, {
                action: t("projects.trashView.restoreAction"),
                fallback: t("projects.trashView.restoreFailed"),
                supportNote: `Document ${entry.filename}`,
            });
        } finally {
            setBusy(null);
        }
    }

    async function deleteForGood(entry: TrashedDocument) {
        if (busyId) return;
        setBusy({ id: entry.document_id, running: "delete" });
        try {
            await deleteTrashedDocument(projectId, entry.document_id);
            setEntries((current) => (current ?? []).filter((item) => item.document_id !== entry.document_id));
            setNotice(null);
            setPendingDelete(null);
        } catch (error) {
            // The dialog stays open, so its own button is the retry.
            notifyError(error, {
                action: t("projects.trashView.deleteAction"),
                fallback: t("projects.trashView.deleteFailed"),
                supportNote: `Document ${entry.filename}`,
            });
        } finally {
            setBusy(null);
        }
    }

    const loading = entries === null;
    const total = entries?.length ?? 0;
    const anyoneCannot = (entries ?? []).some((entry) => !entry.can_delete);

    return (
        <>
            <ProjectSectionToolbar />
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-4 md:px-8">
                <div className="mx-auto w-full max-w-4xl">
                    {/* The tab and the breadcrumb already say «Papelera»: the heading is the count, and nothing when it is empty (the empty state says it). */}
                    <p className="text-sm font-medium text-gray-800" aria-live="polite">
                        {loading ? <SkeletonLine className="w-40" /> : total > 0 ? t("projects.trashView.count", { count: total }) : null}
                    </p>
                    <p className="mt-2 max-w-2xl text-xs leading-relaxed text-gray-500">
                        {t("projects.trashView.note", { days: undoDays })}
                    </p>
                    {notice && (
                        <p role="status" className="mt-3 text-xs text-gray-700">
                            {notice}
                        </p>
                    )}
                    {!loading && anyoneCannot && (
                        <p className="mt-2 text-xs text-gray-500">{t("projects.trashView.noPermission")}</p>
                    )}

                    {loading ? (
                        <ul className="mt-6 space-y-4" aria-hidden="true">
                            {[0, 1, 2].map((key) => (
                                <li key={key} className="space-y-2">
                                    <SkeletonLine className="w-1/2" />
                                    <SkeletonLine className="w-2/3" />
                                </li>
                            ))}
                        </ul>
                    ) : visible.length === 0 ? (
                        <div className="py-16">
                            <EmptyState
                                icon={<Trash2 aria-hidden="true" />}
                                title={t("projects.trashView.emptyTitle")}
                                description={t("projects.trashView.emptyBody")}
                            />
                        </div>
                    ) : (
                        <ul className="mt-6 divide-y divide-gray-100" aria-label={t("projects.trashView.title")}>
                            {visible.map((entry) => {
                                const days = Math.floor((Date.now() - Date.parse(entry.trashed_at)) / DAY_MS);
                                const restoring = busy?.id === entry.document_id && busy.running === "restore";
                                return (
                                    <li
                                        key={entry.document_id}
                                        className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <p className="break-words text-sm font-medium text-gray-950">{entry.filename}</p>
                                            <p className="text-xs text-gray-500">
                                                {t("projects.trashView.removed")}: {formatDate(format, entry.trashed_at)} ·{" "}
                                                {entry.trashed_by_you
                                                    ? t("projects.trashView.byYou")
                                                    : entry.trashed_via === "mcp"
                                                      ? t("projects.trashView.byMcp")
                                                      : t("projects.trashView.byWeb")}
                                            </p>
                                            <p className="text-xs text-gray-500">
                                                {t("projects.trashView.from")}:{" "}
                                                {entry.from_folder_name ?? t("projects.trashView.topLevel")}
                                            </p>
                                            <p className="text-xs text-gray-700">
                                                {entry.within_undo_window
                                                    ? t("projects.trashView.undoOpen", {
                                                          date: formatDate(format, entry.restorable_until),
                                                      })
                                                    : t("projects.trashView.undoPassed", { days })}
                                            </p>
                                        </div>
                                        <div className="flex shrink-0 flex-wrap gap-2">
                                            {entry.can_restore && (
                                                <PillButtonUI
                                                    tone="black"
                                                    size="sm"
                                                    type="button"
                                                    disabled={busyId !== null}
                                                    loading={restoring}
                                                    aria-label={t("projects.trashView.ariaRestore", { name: entry.filename })}
                                                    onClick={() => void restore(entry)}
                                                >
                                                    {restoring ? t("projects.trashView.restoring") : t("projects.trashView.restore")}
                                                </PillButtonUI>
                                            )}
                                            {entry.can_delete && (
                                                <PillButtonUI
                                                    tone="whiteDanger"
                                                    size="sm"
                                                    type="button"
                                                    disabled={busyId !== null}
                                                    aria-label={t("projects.trashView.ariaDelete", { name: entry.filename })}
                                                    onClick={() => setPendingDelete(entry)}
                                                >
                                                    {t("projects.trashView.deleteForever")}
                                                </PillButtonUI>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            </div>
            <ConfirmPopup
                open={!!pendingDelete}
                title={t("projects.trashView.confirmTitle")}
                message={
                    pendingDelete ? (
                        <p>{t.rich("projects.trashView.confirmBody", { b: strongText, name: pendingDelete.filename })}</p>
                    ) : undefined
                }
                confirmLabel={t("projects.trashView.confirmLabel")}
                confirmVariant="danger"
                confirmStatus={busy?.running === "delete" && pendingDelete?.document_id === busy.id ? "loading" : "idle"}
                cancelLabel={t("common.cancel")}
                onCancel={() => {
                    if (!busyId) setPendingDelete(null);
                }}
                onConfirm={() => pendingDelete && void deleteForGood(pendingDelete)}
            />
        </>
    );
}
