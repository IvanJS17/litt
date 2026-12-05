"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI, ToggleSwitchUI } from "@mike/ui";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import {
    approveTrainingVersion,
    generateWorkReview,
    getPupilWorks,
    markWorkReviewed,
    setPupilVerificationAllowed,
    type TrainingPupilWork,
    type TrainingWorkReview,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ReviewLines, type ApproveVersion } from "./SupervisionDetails";
import { VerificationFindings, VerificationReasons } from "./VerificationWork";
import {
    CardsSkeleton,
    CredentialSelect,
    LoadFailed,
    useCredentialChoice,
    useSupervisionData,
} from "./supervisionShared";

// Panel del mentor → Trabajos: the two-minute review of each piece of work.

/** Which generation of a review a mark was made on (ids and dates hold no `|`). */
const reviewMark = (review: { id: string; generated_at: string | null }) =>
    `${review.id}|${review.generated_at ?? ""}|`;

export function WorksTab({ orgId, pupilId }: { orgId: string; pupilId: string }) {
    const t = useTranslations("training.works");
    const tv = useTranslations("training.works.verification");
    const tc = useTranslations("common");
    const load = useCallback(() => getPupilWorks(orgId, pupilId), [orgId, pupilId]);
    const { data, failed, reload } = useSupervisionData(load, {
        action: t("actions.load"),
        operation: "training.manage",
    });
    const choice = useCredentialChoice(data?.generation);
    const [busy, setBusy] = useState<string | null>(null);
    const [allowBusy, setAllowBusy] = useState(false);
    // A held draft the mentor is about to approve, and those approved here.
    const [approving, setApproving] = useState<{ documentId: string; versionId: string; mark: string } | null>(null);
    const [approveBusy, setApproveBusy] = useState(false);
    // Marks are `reviewMark(review) + version id`, never the version id
    // alone: a regenerated review reads the server again, and a version whose
    // bytes changed in place under the same id must be approvable again.
    const [approved, setApproved] = useState<ReadonlySet<string>>(new Set());
    const cancelApprove = useCallback(() => setApproving(null), []);

    const codeMessages = {
        training_review_in_progress: t("codes.inProgress"),
        chat_route_credential_unavailable: t("codes.credentialUnavailable"),
        training_review_key_required: t("codes.keyRequired"),
    };

    const run = async (work: TrainingPupilWork, action: string, change: () => Promise<unknown>) => {
        setBusy(work.chat_id);
        try {
            await change();
        } catch (error) {
            notifyError(error, { action, operation: "training.manage", codeMessages });
        } finally {
            setBusy(null);
            reload();
        }
    };

    // The existing approval route decides who may approve (the author's
    // current mentor, never the author); a refusal reaches notifyError.
    const approveVersion = async () => {
        const target = approving;
        if (!target) return;
        setApproveBusy(true);
        try {
            await approveTrainingVersion(target.documentId, target.versionId);
            setApproved((current) => new Set(current).add(target.mark + target.versionId));
            reload();
        } catch (error) {
            notifyError(error, {
                action: t("actions.approve"),
                supportNote: `Document ${target.documentId}, version ${target.versionId}`,
            });
        } finally {
            setApproveBusy(false);
            setApproving(null);
        }
    };
    const approveFor = (review: TrainingWorkReview): ApproveVersion => {
        const mark = reviewMark(review);
        return {
            onApprove: (item) =>
                setApproving({ documentId: item.document_id, versionId: item.ref, mark }),
            approved: new Set(
                [...approved].filter((key) => key.startsWith(mark)).map((key) => key.slice(mark.length)),
            ),
            disabled: busy !== null || approveBusy,
        };
    };

    const changeAllowed = async (allowed: boolean) => {
        setAllowBusy(true);
        try {
            await setPupilVerificationAllowed(orgId, pupilId, allowed);
        } catch (error) {
            notifyError(error, { action: tv("actions.allowed"), operation: "training.manage" });
        } finally {
            setAllowBusy(false);
            reload();
        }
    };

    if (failed && !data) return <LoadFailed onRetry={reload} />;
    if (!data) return <CardsSkeleton />;

    return (
        <div className="space-y-4">
            <p className="text-sm text-gray-500">{t("intro")}</p>
            {!data.generation.available && (
                <p className="text-sm text-gray-700">{t("keyRequired")}</p>
            )}
            <div className="min-w-0 space-y-1">
                <ToggleSwitchUI
                    checked={data.verification_allowed}
                    disabled={allowBusy}
                    aria-describedby={`works-allow-${pupilId}`}
                    onCheckedChange={(allowed) => void changeAllowed(allowed)}
                    className="font-medium text-gray-900"
                >
                    {tv("allow")}
                </ToggleSwitchUI>
                <p id={`works-allow-${pupilId}`} className="text-sm text-gray-500">
                    {data.verification_allowed ? tv("allowOn") : tv("allowOff")}
                </p>
            </div>
            <CredentialSelect id={`works-key-${pupilId}`} choice={choice} disabled={busy !== null} />
            {data.works.length === 0 && <p className="text-sm text-gray-500">{t("empty")}</p>}
            {data.works.map((work) => {
                const ref = { surface: work.surface, chatId: work.chat_id };
                const review = work.review;
                const working = busy === work.chat_id;
                return (
                    <GlassCardUI key={`${work.surface}:${work.chat_id}`}>
                        <article className="min-w-0 space-y-3 p-4">
                            <header className="min-w-0 space-y-0.5">
                                <h3 className="break-words text-sm font-medium text-gray-900">
                                    {work.title?.trim() || t("untitled")}
                                </h3>
                                <WorkMeta work={work} />
                            </header>
                            {work.verification && <VerificationReasons verification={work.verification} />}
                            {review ? <ReviewLines review={review} approve={approveFor(review)} /> : (
                                work.notes > 0 && <p className="text-sm text-gray-500">{t("noReview")}</p>
                            )}
                            {work.verification && (
                                <VerificationFindings orgId={orgId} pupilId={pupilId} work={work} onChanged={reload} />
                            )}
                            {work.has_new_work && review && (
                                <p className="text-sm text-gray-700">{t("newWork")}</p>
                            )}
                            {!!review?.signals?.held_versions && (
                                <p className="text-sm text-gray-700">
                                    {t("heldDrafts", { count: review.signals.held_versions })}
                                </p>
                            )}
                            <div className="flex min-w-0 flex-wrap gap-2">
                                {work.notes > 0 && data.generation.available && review?.status !== "pending" && (
                                    <PillButtonUI
                                        type="button"
                                        tone={review ? "white" : "black"}
                                        size="sm"
                                        disabled={busy !== null || !choice.ready}
                                        loading={working}
                                        onClick={() =>
                                            void run(work, t("actions.generate"), () =>
                                                generateWorkReview(orgId, pupilId, ref, choice.value),
                                            )
                                        }
                                    >
                                        {review ? t("regenerate") : t("generate")}
                                    </PillButtonUI>
                                )}
                                {((review?.status === "ready" && !review.reviewed_at) || work.verification?.needs_mentor) && (
                                    <PillButtonUI
                                        type="button"
                                        tone="black"
                                        size="sm"
                                        disabled={busy !== null || (work.verification?.dismissed_pending ?? 0) > 0}
                                        onClick={() =>
                                            void run(work, t("actions.markReviewed"), () =>
                                                markWorkReviewed(orgId, pupilId, ref),
                                            )
                                        }
                                    >
                                        {t("markReviewed")}
                                    </PillButtonUI>
                                )}
                            </div>
                            {(work.verification?.dismissed_pending ?? 0) > 0 && (
                                <p className="text-sm text-gray-700">
                                    {tv("pendingDiscards", { count: work.verification?.dismissed_pending ?? 0 })}
                                </p>
                            )}
                        </article>
                    </GlassCardUI>
                );
            })}
            <ConfirmPopup
                open={approving !== null}
                title={t("approveTitle")}
                message={t("approveMessage")}
                confirmLabel={t("approve")}
                cancelLabel={tc("cancel")}
                confirmStatus={approveBusy ? "loading" : "idle"}
                onCancel={cancelApprove}
                onConfirm={() => void approveVersion()}
            />
            {data.works_without_access > 0 && (
                <p className="text-sm text-gray-500">
                    {t("withoutAccess", { count: data.works_without_access })}
                </p>
            )}
        </div>
    );
}

function WorkMeta({ work }: { work: TrainingPupilWork }) {
    const t = useTranslations("training");
    return (
        <p className="break-words text-sm text-gray-500">
            {work.notes === 0 && work.verification
                ? t("works.metaVerification", {
                      surface: t(`surface.${work.surface}`),
                      tasks: work.verification.tasks,
                      date: new Date(work.last_note_at),
                  })
                : t("works.meta", {
                      surface: t(`surface.${work.surface}`),
                      notes: work.notes,
                      date: new Date(work.last_note_at),
                  })}
        </p>
    );
}
