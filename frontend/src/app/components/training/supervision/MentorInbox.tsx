"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI } from "@mike/ui";
import type { TrainingPupilWork } from "@/app/lib/mikeApi";
import { LevelSuggestionCard, useLevelActions } from "./LevelCards";
import { usePracticeLabel } from "./supervisionShared";
import { VerificationReasons } from "./VerificationWork";
import { inboxItems, type InboxItem, type InboxPupil } from "./workQueue";

// «Por revisar» (docs/training.md, the mentor's inbox): the works that wait
// for the mentor, not messages, each with the reason it is there, and LiTT's
// level suggestions, as ONE list ordered by date, the most recent first. It
// never ranks or compares pupils: the only order is when.

export type InboxEntry = InboxPupil & { name: string; hidden: number };
export type InboxTab = "works" | "promotion";

export function MentorInbox({
    orgId,
    pupils,
    onOpen,
    onChanged,
}: {
    orgId: string;
    pupils: readonly InboxEntry[];
    onOpen: (pupilId: string, tab: InboxTab) => void;
    onChanged: () => void;
}) {
    const t = useTranslations("training.inbox");
    const [notice, setNotice] = useState<string | null>(null);
    const tl = useTranslations("training.level");
    const practiceLabel = usePracticeLabel();
    const items = inboxItems(pupils);
    const hidden = pupils.reduce((sum, pupil) => sum + pupil.hidden, 0);
    const nameOf = (pupilId: string) => pupils.find((pupil) => pupil.userId === pupilId)?.name ?? "";
    return (
        <section aria-labelledby={`inbox-${orgId}`} className="min-w-0 space-y-3">
            <div className="space-y-0.5">
                <h2 id={`inbox-${orgId}`} className="text-base font-medium text-gray-900">
                    {t("title")}
                </h2>
                <p className="text-sm text-gray-500">{t("sub")}</p>
            </div>
            <p role="status" aria-live="polite" className={notice ? "text-sm text-gray-700" : "sr-only"}>
                {notice}
            </p>
            {items.length === 0 ? (
                <p className="text-sm text-gray-500">{t("empty")}</p>
            ) : (
                <ul aria-label={t("listLabel")} className="space-y-3">
                    {items.map((item) => (
                        <li key={itemKey(item)} className="min-w-0">
                            {item.kind === "level" ? (
                                <LevelItem
                                    orgId={orgId}
                                    item={item}
                                    name={nameOf(item.pupilId)}
                                    onSeeRoute={() => onOpen(item.pupilId, "promotion")}
                                    onChanged={onChanged}
                                    onLevel={(practice, level) =>
                                        setNotice(tl("changed", { name: nameOf(item.pupilId), n: level, area: practiceLabel(practice) }))
                                    }
                                />
                            ) : (
                                <WorkItem name={nameOf(item.pupilId)} work={item.work} onOpen={() => onOpen(item.pupilId, "works")} />
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {hidden > 0 && <p className="text-sm text-gray-500">{t("hidden", { count: hidden })}</p>}
            <p className="text-sm text-gray-500">{t("private")}</p>
        </section>
    );
}

const itemKey = (item: InboxItem) =>
    item.kind === "level"
        ? `level:${item.pupilId}:${item.entry.practice ?? "*"}`
        : `work:${item.pupilId}:${item.work.surface}:${item.work.chat_id}`;

function LevelItem({
    orgId,
    item,
    name,
    onSeeRoute,
    onChanged,
    onLevel,
}: {
    orgId: string;
    item: Extract<InboxItem, { kind: "level" }>;
    name: string;
    onSeeRoute: () => void;
    onChanged: () => void;
    onLevel: (practice: string | null, level: 1 | 2) => void;
}) {
    const actions = useLevelActions({
        orgId,
        pupilId: item.pupilId,
        onChanged,
        onLevel,
    });
    return <LevelSuggestionCard name={name} entry={item.entry} actions={actions} onSeeRoute={onSeeRoute} />;
}

function WorkItem({ name, work, onOpen }: { name: string; work: TrainingPupilWork; onOpen: () => void }) {
    const t = useTranslations("training.inbox");
    const tw = useTranslations("training.works");
    const ts = useTranslations("training.surface");
    const title = work.title?.trim() || tw("untitled");
    const reasons: string[] = [];
    if (work.notes > 0 && !work.review?.reviewed_at) reasons.push(t("reasonNoSummary"));
    else if (work.notes > 0 && work.has_new_work) reasons.push(t("reasonNew"));
    const held = work.review?.signals?.held_versions ?? 0;
    if (held > 0) reasons.push(t("reasonSeal", { count: held }));
    return (
        <GlassCardUI>
            <article className="min-w-0 space-y-2 p-4">
                <header className="min-w-0 space-y-0.5">
                    <h3 className="break-words text-sm font-medium text-gray-900">{title}</h3>
                    <p className="break-words text-sm text-gray-500">
                        {name} · {tw(work.notes === 0 && work.verification ? "metaVerification" : "meta", {
                            surface: ts(work.surface),
                            notes: work.notes,
                            tasks: work.verification?.tasks ?? 0,
                            date: new Date(work.last_note_at),
                        })}
                    </p>
                </header>
                {work.verification && <VerificationReasons verification={work.verification} />}
                {reasons.length > 0 && (
                    <ul className="flex min-w-0 flex-wrap gap-1.5">
                        {reasons.map((reason) => (
                            <li
                                key={reason}
                                className="max-w-full break-words rounded-full bg-surface-field px-2.5 py-0.5 text-xs text-gray-700"
                            >
                                {reason}
                            </li>
                        ))}
                    </ul>
                )}
                <PillButtonUI
                    type="button"
                    tone="black"
                    size="sm"
                    aria-label={t("reviewAria", { name, title })}
                    onClick={onOpen}
                >
                    {t("review")}
                </PillButtonUI>
            </article>
        </GlassCardUI>
    );
}

