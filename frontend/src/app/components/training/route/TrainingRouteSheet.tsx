"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { TrainingMyProgress, TrainingMyProgressStage } from "@mike/contracts";
import { Modal } from "@/app/components/modals/Modal";
import { usePracticeLabel } from "../supervision/supervisionShared";

// «Tu ruta» (docs/training.md, N4): what is expected of the pupil now, why,
// how far they are from junior, who decides and what comes next. Counts of
// their OWN evidence, never a percentage, a rank or a comparison with anybody.
// It carries no decision, no `blocked_by` and no suggestion to change level:
// those are the mentor's, and the sheet says so («Lo decide tu mentor»).

export type RouteState = "loading" | "ready" | "failed";

export function TrainingRouteSheet({
    open,
    onClose,
    level,
    progress,
    state,
    onRetry,
    gymHref = null,
}: {
    open: boolean;
    onClose: () => void;
    /** The level where this chat runs (1 or 2); null when it is not known. */
    level: 1 | 2 | null;
    progress: TrainingMyProgress | null;
    state: RouteState;
    onRetry: () => void;
    /** Where the gym practice the mentor assigned is; null when there is none. */
    gymHref?: string | null;
}) {
    const t = useTranslations("training.route");
    const tc = useTranslations("common");
    const tt = useTranslations("training");
    const practiceLabel = usePracticeLabel();
    return (
        <Modal
            open={open}
            onClose={onClose}
            size="md"
            className="h-[min(780px,calc(100dvh-2rem))]"
            breadcrumbs={[t("title")]}
            cancelAction={{ label: t("close"), onClick: onClose }}
        >
            <div className="min-w-0 space-y-6 overflow-y-auto px-1 pb-2 text-sm text-gray-700">
                {state === "loading" && !progress && (
                    <p aria-busy="true" className="text-gray-500">
                        {t("loading")}
                    </p>
                )}
                {state === "failed" && !progress && (
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                        <p className="text-gray-500">{tt("loadFailed")}</p>
                        <PillButtonUI type="button" tone="white" size="sm" onClick={onRetry}>
                            {tc("retry")}
                        </PillButtonUI>
                    </div>
                )}
                <section className="space-y-2" aria-labelledby="route-expect">
                    <h3 id="route-expect" className="text-sm font-medium text-gray-900">
                        {t("expect")}
                    </h3>
                    <ul className="list-disc space-y-1 pl-5">
                        {level !== null && <li>{level === 2 ? t("e2a") : t("e1a")}</li>}
                        <li>{t("e3")}</li>
                        <li>{t("e4")}</li>
                    </ul>
                </section>
                {progress && progress.levels.length > 0 && (
                    <section className="space-y-2" aria-labelledby="route-levels">
                        <h3 id="route-levels" className="text-sm font-medium text-gray-900">
                            {t("levels")}
                        </h3>
                        <ul className="space-y-1.5">
                            {progress.levels.map((row) => (
                                <li
                                    key={row.practice ?? "__all__"}
                                    className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-gray-100 px-3 py-1.5"
                                >
                                    <span className="min-w-0 break-words">{practiceLabel(row.practice)}</span>
                                    <span className="shrink-0 font-mono text-xs text-gray-900">{t("levelN", { n: row.level })}</span>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                <section className="space-y-2" aria-labelledby="route-changes">
                    <h3 id="route-changes" className="text-sm font-medium text-gray-900">
                        {t("whatChanges")}
                    </h3>
                    <table aria-label={t("whatChanges")} className="w-full table-fixed border-collapse text-left text-xs sm:text-sm">
                        <thead>
                            <tr className="text-gray-500">
                                <td className="w-1/4" />
                                <th scope="col" className="px-1.5 py-1 font-medium">
                                    {t("levelN", { n: 1 })}
                                </th>
                                <th scope="col" className="px-1.5 py-1 font-medium">
                                    {t("levelN", { n: 2 })}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {(["Position", "Hints", "Feedback"] as const).map((row) => (
                                <tr key={row} className="border-t border-gray-100 align-top">
                                    <th scope="row" className="break-words px-1.5 py-1.5 font-normal text-gray-500">
                                        {t(`row${row}`)}
                                    </th>
                                    <td className="px-1.5 py-1.5">{t(`l1${row}`)}</td>
                                    <td className="px-1.5 py-1.5">{t(`l2${row}`)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <p className="text-gray-500">{t("junior")}</p>
                </section>
                {progress && <Progress progress={progress} />}
                <p className="text-gray-900">{t("decides")}</p>
                {progress && <NextStep progress={progress} />}
                {gymHref && (
                    <p>
                        <Link
                            href={gymHref}
                            onClick={onClose}
                            className="rounded font-medium text-interactive underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                        >
                            {t("assignedPractice")}
                        </Link>
                    </p>
                )}
                <p className="text-gray-500">{t("private")}</p>
            </div>
        </Modal>
    );
}

/** How many of each required count are still missing for a stage. */
const missing = (stage: TrainingMyProgressStage) => ({
    works: Math.max(stage.required.reviewed_works - stage.reviewed_works, 0),
    defenses: Math.max(stage.required.approved_defenses - stage.approved_defenses, 0),
});

function Progress({ progress }: { progress: TrainingMyProgress }) {
    const t = useTranslations("training.route");
    const practiceLabel = usePracticeLabel();
    if (!progress.has_mentor) {
        return (
            <section className="space-y-2" aria-labelledby="route-junior">
                <h3 id="route-junior" className="text-sm font-medium text-gray-900">
                    {t("toJunior")}
                </h3>
                <p className="text-gray-500">{t("noMentor")}</p>
            </section>
        );
    }
    if (progress.stages.length === 0) return null;
    const several = progress.stages.length > 1;
    return (
        <section className="space-y-4" aria-labelledby="route-junior">
            <h3 id="route-junior" className="text-sm font-medium text-gray-900">
                {t("toJunior")}
            </h3>
            {progress.stages.map((stage) => (
                <div key={stage.practice ?? "__all__"} className="min-w-0 space-y-3">
                    {several && <p className="break-words font-medium text-gray-900">{practiceLabel(stage.practice)}</p>}
                    <Bar label={t("works")} count={stage.reviewed_works} of={stage.required.reviewed_works} />
                    <Bar label={t("defenses")} count={stage.approved_defenses} of={stage.required.approved_defenses} />
                    <p className="text-gray-500">{t("alsoSeen")}</p>
                    <dl className="space-y-1.5">
                        <Line label={t("solid")} value={t("lastN", { a: stage.also_seen.solid_last.count, b: stage.also_seen.solid_last.of })} />
                        <Line label={t("sure")} value={t("ofN", { a: stage.also_seen.sure.coincided, b: stage.also_seen.sure.marked })} />
                        <Line label={t("findings")} value={String(stage.also_seen.findings_reviewed)} />
                        <Line label={t("badDismiss")} value={String(stage.also_seen.discards_marked_error)} />
                    </dl>
                </div>
            ))}
        </section>
    );
}

function Bar({ label, count, of }: { label: string; count: number; of: number }) {
    const t = useTranslations("training.route");
    const shown = Math.min(count, of);
    return (
        <div className="space-y-1">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
                <span className="min-w-0 break-words">{label}</span>
                <span className="shrink-0 tabular-nums text-gray-900">{t("ofN", { a: count, b: of })}</span>
            </div>
            <div
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={of}
                aria-valuenow={shown}
                aria-valuetext={t("ofN", { a: count, b: of })}
                className="h-1.5 overflow-hidden rounded-full bg-gray-100"
            >
                <div className="h-full rounded-full bg-gray-800" style={{ width: of > 0 ? `${(shown / of) * 100}%` : "0%" }} />
            </div>
        </div>
    );
}

function Line({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex min-w-0 items-baseline justify-between gap-3 border-t border-gray-100 pt-1.5 first:border-t-0 first:pt-0">
            <dt className="min-w-0 break-words">{label}</dt>
            <dd className="shrink-0 tabular-nums text-gray-900">{value}</dd>
        </div>
    );
}

/** The first thing still missing, in plain words; never a ranking of stages. */
function NextStep({ progress }: { progress: TrainingMyProgress }) {
    const t = useTranslations("training.route");
    if (!progress.has_mentor || progress.stages.length === 0) return null;
    const pending = progress.stages.map((stage) => ({ stage, left: missing(stage) })).find(({ left }) => left.works > 0 || left.defenses > 0);
    return (
        <section className="space-y-1" aria-labelledby="route-next">
            <h3 id="route-next" className="text-sm font-medium text-gray-900">
                {t("next")}
            </h3>
            <p>
                {!pending
                    ? t("nextDone")
                    : pending.left.works > 0
                      ? t("nextWorks", { count: pending.left.works })
                      : t("nextDefenses", { count: pending.left.defenses })}
            </p>
        </section>
    );
}
