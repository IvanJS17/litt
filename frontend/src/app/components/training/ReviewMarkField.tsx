"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { clsx } from "clsx";
import { ToggleSwitchUI } from "@mike/ui";
import { ROW_CHECKBOX_ALIGN_CLASS, TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { getTrainingReviewMarks, setTrainingReviewMark } from "@/app/lib/mikeApi";

/**
 * «Trabajo de revisión»: a mentor, owner or admin marks a matter, or a type of
 * request, as routine review work (docs/training.md, "Review marks"). It says
 * what it does, why you would, and that it is optional; it saves on its own
 * (no «Guardar») and shows nothing to anybody the server would refuse, so a
 * pupil never sees it. When saving fails the switch stays where it was and a
 * quiet line says so; it never turns into an alarm.
 */
export function ReviewMarkField({
    orgId,
    scope,
    targetId,
    name,
    reserve = false,
    describedBy,
    onPresent,
    className,
}: {
    /** Set for a row of a list (the catalog of request types): one line, the explanation said once by the list. */
    name?: string;
    /** With `name`: keep the control's place (disabled) while the marks load, so the row does not jump. Only for someone who will be able to mark. */
    reserve?: boolean;
    /** With `name`: the id of the list's one explanation, which the row's checkbox is described by (the row draws no help of its own). */
    describedBy?: string;
    /** With `name`: told when this control is, or is not, shown to this person, so the list says what it is once, and only to those who see it. */
    onPresent?: (present: boolean) => void;
    orgId: string;
    scope: "project" | "request_type";
    targetId: string;
    className?: string;
}) {
    const t = useTranslations();
    const helpId = useId();
    // What the server said for this matter or type; "hidden": it does not let this person mark.
    const key = `${orgId}:${scope}:${targetId}`;
    const [read, setRead] = useState<{ key: string; value: boolean | "hidden" } | null>(null);
    const [busy, setBusy] = useState(false);
    const [notSaved, setNotSaved] = useState(false);
    // Another matter or type is not read yet: nothing is shown until it is.
    const marked = read?.key === key ? read.value : null;
    const setMarked = (value: boolean | "hidden") => setRead({ key, value });

    useEffect(() => {
        let current = true;
        Promise.resolve()
            .then(() => getTrainingReviewMarks(orgId))
            .then(
                (list) => {
                    if (!current) return;
                    const ids = scope === "project" ? list.project_ids : list.request_type_ids;
                    setRead({ key, value: ids.includes(targetId) });
                },
                () => current && setRead({ key, value: "hidden" }),
            );
        return () => {
            current = false;
        };
    }, [orgId, scope, targetId, key]);

    const loading = marked === null;
    const hidden = marked === "hidden" || (loading && !(reserve && name !== undefined));
    useEffect(() => {
        onPresent?.(!hidden);
    }, [hidden, onPresent]);
    if (hidden) return null;

    const change = (next: boolean) => {
        if (busy) return;
        setBusy(true);
        setNotSaved(false);
        setTrainingReviewMark(orgId, scope, targetId, next)
            .then((done) => setMarked(done.marked))
            .catch(() => setNotSaved(true))
            .finally(() => setBusy(false));
    };

    // A row of a list: a checkbox like its neighbour «Buena para formación», with its own help beside it.
    if (name !== undefined)
        return (
            <div data-slot="review-mark" aria-busy={loading || undefined} className={className}>
                <label className="flex min-w-0 items-start gap-2 text-sm text-gray-900 pointer-coarse:min-h-11 pointer-coarse:items-center">
                    <input
                        type="checkbox"
                        className={clsx(TABLE_CHECKBOX_CLASS, ROW_CHECKBOX_ALIGN_CLASS)}
                        aria-label={t("training.reviewMark.labelOf", { name })}
                        aria-describedby={describedBy}
                        checked={marked === true}
                        disabled={busy || loading}
                        onChange={() => change(marked !== true)}
                    />
                    <span className="min-w-0 break-words">{t("training.reviewMark.label")}</span>
                </label>
                {notSaved ? (
                    <p role="status" className="mt-1 text-xs text-gray-500">
                        {t("training.reviewMark.notSaved")}
                    </p>
                ) : null}
            </div>
        );

    return (
        <div data-slot="review-mark" className={className}>
            <p className="mb-1.5 text-sm font-medium text-foreground">{t("training.reviewMark.label")}</p>
            <ToggleSwitchUI
                checked={marked === true}
                onCheckedChange={change}
                disabled={busy}
                aria-label={t("training.reviewMark.label")}
                aria-describedby={helpId}
            >
                {marked === true ? t("projects.on") : t("projects.off")}
            </ToggleSwitchUI>
            <p id={helpId} className="mt-1.5 text-xs text-gray-500">
                {t(scope === "project" ? "training.reviewMark.helpProject" : "training.reviewMark.helpType")}
            </p>
            {notSaved ? (
                <p role="status" className="mt-1 text-xs text-gray-500">
                    {t("training.reviewMark.notSaved")}
                </p>
            ) : null}
        </div>
    );
}
