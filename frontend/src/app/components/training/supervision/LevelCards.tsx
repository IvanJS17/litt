"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI } from "@mike/ui";
import {
    setPupilLevel,
    snoozeLevelSuggestion,
    type TrainingLevelEntry,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { usePracticeLabel } from "./supervisionShared";

// The mentor's side of the level (docs/training.md, «Tu postura»): LiTT's
// suggestion to move a pasante from level 1 to level 2 in a practice area,
// with the evidence in counts of their own attempts, and the manual control.
// LiTT suggests; the mentor decides, with or without it. There is never a
// suggestion to go down, and nothing here compares one pupil with another.

/** The two things a mentor does with a level, shared by the inbox and the pupil's route. */
export function useLevelActions(args: {
    orgId: string;
    pupilId: string;
    onChanged: () => void;
    onLevel?: (practice: string | null, level: 1 | 2) => void;
}) {
    const t = useTranslations("training.level");
    // Which action runs decides which button says it is working (one row has three).
    const [busy, setBusy] = useState<{ key: string; running: "set" | "snooze" } | null>(null);
    const key = (practice: string | null) => practice ?? "__all__";
    const run = async (practice: string | null, running: "set" | "snooze", label: string, change: () => Promise<unknown>) => {
        setBusy({ key: key(practice), running });
        try {
            await change();
            return true;
        } catch (error) {
            notifyError(error, { action: label, operation: "training.manage" });
            return false;
        } finally {
            setBusy(null);
            args.onChanged();
        }
    };
    return {
        busyFor: (practice: string | null, running: "set" | "snooze") => busy?.key === key(practice) && busy.running === running,
        anyBusy: busy !== null,
        async setLevel(practice: string | null, level: 1 | 2) {
            const done = await run(practice, "set", t("actions.set"), () => setPupilLevel(args.orgId, args.pupilId, practice, level));
            if (done) args.onLevel?.(practice, level);
        },
        snooze: (practice: string | null) =>
            run(practice, "snooze", t("actions.snooze"), () => snoozeLevelSuggestion(args.orgId, args.pupilId, practice)),
    };
}

export type LevelActions = ReturnType<typeof useLevelActions>;

/** «<Nombre> podría pasar a nivel 2 en <materia>», its evidence and three buttons. */
export function LevelSuggestionCard({
    name,
    entry,
    actions,
    onSeeRoute,
}: {
    name: string;
    entry: TrainingLevelEntry;
    actions: LevelActions;
    onSeeRoute?: () => void;
}) {
    const t = useTranslations("training.level");
    const practiceLabel = usePracticeLabel();
    const suggestion = entry.suggestion;
    if (!suggestion) return null;
    const area = practiceLabel(entry.practice);
    const disabled = actions.anyBusy;
    return (
        <GlassCardUI>
            <article aria-label={t("suggestAria")} className="min-w-0 space-y-2 p-4">
                <p className="text-xs font-medium text-gray-500">{t("suggestKicker")}</p>
                <h3 className="break-words text-sm font-medium text-gray-900">{t("suggestTitle", { name, area })}</h3>
                <p className="break-words text-sm text-gray-700">
                    {t("suggestEv", { a: suggestion.solid_coincided, b: suggestion.window })}
                </p>
                <div className="flex min-w-0 flex-wrap gap-2">
                    <PillButtonUI
                        type="button"
                        tone="black"
                        size="sm"
                        disabled={disabled}
                        loading={actions.busyFor(entry.practice, "set")}
                        onClick={() => void actions.setLevel(entry.practice, 2)}
                    >
                        {t("toL2")}
                    </PillButtonUI>
                    {onSeeRoute && (
                        <PillButtonUI type="button" tone="white" size="sm" disabled={disabled} onClick={onSeeRoute}>
                            {t("seeRoute")}
                        </PillButtonUI>
                    )}
                    <PillButtonUI
                        type="button"
                        tone="white"
                        size="sm"
                        disabled={disabled}
                        loading={actions.busyFor(entry.practice, "snooze")}
                        onClick={() => void actions.snooze(entry.practice)}
                    >
                        {t("notNow")}
                    </PillButtonUI>
                </div>
            </article>
        </GlassCardUI>
    );
}

/** Each pasante stage's level and the control to change it, from the pupil's route. */
export function LevelControls({
    name,
    levels,
    actions,
}: {
    name: string;
    levels: TrainingLevelEntry[];
    actions: LevelActions;
}) {
    const t = useTranslations("training.level");
    const practiceLabel = usePracticeLabel();
    if (levels.length === 0) return null;
    return (
        <section aria-label={t("controlsLabel")} className="min-w-0 space-y-3">
            <div className="space-y-0.5">
                <h3 className="text-sm font-medium text-gray-900">{t("controlsTitle", { name })}</h3>
                <p className="text-sm text-gray-500">{t("controlsSub")}</p>
            </div>
            <ul className="space-y-2">
                {levels.map((entry) => {
                    const area = practiceLabel(entry.practice);
                    return (
                        <li key={entry.practice ?? "__all__"} className="min-w-0 space-y-2">
                            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                                <span className="min-w-0 break-words text-sm text-gray-900">
                                    {t("levelIn", { area, n: entry.level })}
                                </span>
                                <PillButtonUI
                                    type="button"
                                    tone="white"
                                    size="sm"
                                    disabled={actions.anyBusy}
                                    loading={actions.busyFor(entry.practice, "set")}
                                    aria-label={
                                        entry.level === 1
                                            ? t("toL2Area", { area })
                                            : t("toL1Area", { area })
                                    }
                                    onClick={() => void actions.setLevel(entry.practice, entry.level === 1 ? 2 : 1)}
                                >
                                    {entry.level === 1 ? t("toL2") : t("toL1")}
                                </PillButtonUI>
                            </div>
                            {entry.suggestion ? (
                                <p className="break-words text-sm text-gray-700">
                                    {t("suggestEvShort", { a: entry.suggestion.solid_coincided, b: entry.suggestion.window })}
                                </p>
                            ) : (
                                entry.level === 1 &&
                                !entry.snoozed && <p className="text-sm text-gray-500">{t("levelEvNone")}</p>
                            )}
                        </li>
                    );
                })}
            </ul>
            <p className="text-sm text-gray-500">{t("levelNote")}</p>
        </section>
    );
}
