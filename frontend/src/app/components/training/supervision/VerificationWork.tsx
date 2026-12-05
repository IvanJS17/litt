"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, ChevronUp, Lock, PenLine, TriangleAlert, X } from "lucide-react";
import type { TrainingVerificationDecision } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import {
    getPupilWorkFindings,
    setFindingVerdict,
    type TrainingMentorFinding,
    type TrainingPupilWork,
    type TrainingWorkFindings,
    type TrainingWorkVerification,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

// Panel del mentor → Trabajos, verification work (docs/training.md,
// "Verification tasks"): why a task is in «Por revisar», LiTT's findings with
// what the pupil decided, and the mentor's verdict on each dismissal. The
// findings are text of the matter's documents: the server asks again whether
// the mentor can open the matter on every read and write. Nothing here ranks
// or compares pupils.

const NOTE_MAX_CHARS = 1000;
const DECISION_ICON = { correct: Check, not_error: X, other: PenLine } as const;

/** The reasons a verification task is on the mentor's list, as plain words. */
export function VerificationReasons({ verification }: { verification: TrainingWorkVerification }) {
    const t = useTranslations("training.works.verification");
    const reasons: string[] = [t("reasonKind")];
    if (verification.findings > 0)
        reasons.push(t("reasonDone", { done: verification.decided, total: verification.findings }));
    if (verification.dismissed_pending > 0) reasons.push(t("reasonDiscards", { count: verification.dismissed_pending }));
    const unreviewed = verification.findings - verification.decided;
    if (unreviewed > 0) reasons.push(t("reasonUnreviewed", { count: unreviewed }));
    if (verification.mistakes > 0) reasons.push(t("reasonWasError", { count: verification.mistakes }));
    if (verification.quick_confirm) reasons.push(t("reasonQuick"));
    if (verification.self_marked) reasons.push(t("reasonSelf"));
    return (
        <ul aria-label={t("reasonsLabel")} className="flex min-w-0 flex-wrap gap-1.5">
            {reasons.map((reason) => (
                <li
                    key={reason}
                    className="max-w-full break-words rounded-full bg-surface-field px-2.5 py-0.5 text-xs text-gray-700"
                >
                    {reason}
                </li>
            ))}
        </ul>
    );
}

function VerdictNote({ initial, onSave }: { initial: string; onSave: (note: string) => void }) {
    const t = useTranslations("training.works.verification");
    const id = useId();
    const [draft, setDraft] = useState(initial);
    return (
        <div className="min-w-0 space-y-1.5">
            <label htmlFor={id} className="block text-xs font-medium text-gray-700">
                {t("noteLabel")}
            </label>
            <textarea
                id={id}
                rows={2}
                value={draft}
                maxLength={NOTE_MAX_CHARS}
                onChange={(event) => setDraft(event.target.value)}
                className="w-full min-w-0 resize-y rounded-lg border border-gray-200 bg-surface-field px-2.5 py-1.5 text-sm text-gray-900 outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60"
            />
            <p className="text-xs text-gray-500">{t("noteMax", { max: NOTE_MAX_CHARS })}</p>
            <PillButtonUI
                type="button"
                tone="white"
                size="sm"
                disabled={draft.trim() === initial.trim()}
                onClick={() => onSave(draft.trim())}
            >
                {t("noteSave")}
            </PillButtonUI>
        </div>
    );
}

function FindingRow({
    item,
    busy,
    onVerdict,
}: {
    item: TrainingMentorFinding;
    busy: boolean;
    onVerdict: (item: TrainingMentorFinding, verdict: "agree" | "disagree", note?: string) => void;
}) {
    const t = useTranslations("training.works.verification");
    const [local, setLocal] = useState<"agree" | "disagree" | null>(null);
    const verdict = local ?? item.mentor_verdict;
    const Icon = item.decision ? DECISION_ICON[item.decision as TrainingVerificationDecision] : null;
    const choose = (next: "agree" | "disagree") => {
        if (verdict === next) return;
        setLocal(next);
        onVerdict(item, next);
    };
    return (
        <li
            data-finding={item.ordinal}
            className="grid min-w-0 gap-3 border-t border-gray-200 py-3 first:border-t-0 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]"
        >
            <div className="flex min-w-0 gap-3">
                <span aria-hidden="true" className="w-5 shrink-0 pt-0.5 font-mono text-xs text-gray-500">
                    {String(item.ordinal).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                    {item.where ? <p className="break-words text-sm font-semibold text-gray-900">{item.where}</p> : null}
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-gray-900">{item.finding}</p>
                    {item.source ? <p className="mt-1 break-words text-xs text-gray-500">{item.source}</p> : null}
                </div>
            </div>
            <div className="min-w-0 text-sm text-gray-900">
                <p className="mb-1 text-xs text-gray-500 md:hidden">{t("colPupil")}</p>
                {item.decision && Icon ? (
                    <p className="flex items-center gap-1.5 font-medium">
                        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                        {t(`decisions.${item.decision}`)}
                    </p>
                ) : (
                    <p className="text-gray-500">{t("notDecided")}</p>
                )}
                {item.note ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-700">
                        <span className="sr-only">{t("pupilNote")}: </span>«{item.note}»
                    </p>
                ) : null}
            </div>
            <div className="min-w-0 space-y-2">
                <p className="mb-1 text-xs text-gray-500 md:hidden">{t("colYou")}</p>
                {item.decision === "not_error" ? (
                    <>
                        <div role="group" aria-label={t("verdictGroup", { n: item.ordinal })} className="flex min-w-0 flex-wrap gap-2">
                            {(["agree", "disagree"] as const).map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    aria-pressed={verdict === option}
                                    disabled={busy}
                                    onClick={() => choose(option)}
                                    className={`inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60 ${
                                        verdict === option
                                            ? "border-gray-900 bg-gray-900 text-white"
                                            : "border-gray-300 bg-surface-sheet text-gray-900 hover:bg-interactive-soft"
                                    }`}
                                >
                                    {option === "agree" ? t("agree") : t("wasError")}
                                </button>
                            ))}
                        </div>
                        {verdict === "disagree" ? (
                            <>
                                <VerdictNote
                                    initial={item.mentor_note ?? ""}
                                    onSave={(note) => onVerdict(item, "disagree", note)}
                                />
                                <p className="flex items-start gap-1.5 text-xs text-gray-600">
                                    <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
                                    <span className="min-w-0 break-words">{t("wasErrorLine")}</span>
                                </p>
                            </>
                        ) : null}
                    </>
                ) : (
                    <p className="text-sm text-gray-500">{t("noAction")}</p>
                )}
            </div>
        </li>
    );
}

/** The findings of one verification work, opened on request, with the verdict on each dismissal. */
export function VerificationFindings({
    orgId,
    pupilId,
    work,
    onChanged,
}: {
    orgId: string;
    pupilId: string;
    work: TrainingPupilWork;
    onChanged: () => void;
}) {
    const t = useTranslations("training.works.verification");
    const [open, setOpen] = useState(false);
    const [data, setData] = useState<TrainingWorkFindings | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            setData(await getPupilWorkFindings(orgId, pupilId, { surface: work.surface, chatId: work.chat_id }));
            setFailed(false);
        } catch {
            setFailed(true);
        }
    }, [orgId, pupilId, work.surface, work.chat_id]);

    useEffect(() => {
        if (open && data === null && !failed) void load();
    }, [open, data, failed, load]);

    const verdict = async (item: TrainingMentorFinding, next: "agree" | "disagree", note?: string) => {
        setBusy(true);
        try {
            await setFindingVerdict(orgId, pupilId, item.id, note === undefined ? { verdict: next } : { verdict: next, note });
            await load();
            onChanged();
        } catch (error) {
            notifyError(error, { action: t("actions.verdict"), operation: "training.manage" });
            await load();
        } finally {
            setBusy(false);
        }
    };

    const total = work.verification?.findings ?? 0;
    if (total === 0) return null;
    const Chevron = open ? ChevronUp : ChevronDown;
    return (
        <div className="min-w-0 space-y-3">
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded text-sm text-gray-900 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
                <Chevron aria-hidden="true" className="h-4 w-4" />
                {open ? t("findingsHide") : t("findingsShow", { count: total })}
            </button>
            {open && failed ? <p className="text-sm text-gray-700">{t("loadFailed")}</p> : null}
            {open && data ? (
                <div className="min-w-0">
                    <div className="hidden gap-3 border-b border-gray-200 pb-2 text-xs text-gray-500 md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
                        <span className="pl-8">{t("colFinding")}</span>
                        <span>{t("colPupil")}</span>
                        <span>{t("colYou")}</span>
                    </div>
                    {data.tasks.map((task) => (
                        <ol key={task.turn_kind_id} className="flex min-w-0 flex-col">
                            {task.findings.map((item) => (
                                <FindingRow key={item.id} item={item} busy={busy} onVerdict={verdict} />
                            ))}
                        </ol>
                    ))}
                    <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-500">
                        <Lock aria-hidden="true" className="h-3 w-3" />
                        {t("private")}
                    </p>
                </div>
            ) : null}
        </div>
    );
}
