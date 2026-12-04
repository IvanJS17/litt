"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { TextButtonUI } from "@mike/ui";
import type { TrainingRouteOption } from "@mike/contracts";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { addRequestMember } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { useRequestWords } from "./requestFields";

type Props = {
  options: TrainingRouteOption[];
  projectId: string;
  matterId: string;
  requestId: string;
  /** The mentor was added to the matter: read the card and the people again. */
  onMentorAdded: () => void;
};

/**
 * A request the firm marked as good for training, offered for a pupil of the
 * matter with their mentor (docs/request-triage.md, "Who should take it"). It
 * is only a suggestion: it assigns nobody and has no button to. When the
 * mentor cannot open the matter, the server sent the option only to somebody
 * who may add people, and this offers to add the mentor, with the same
 * confirmation and the same route as adding anybody else; the mentor is added
 * as an editor and nothing is assigned to them.
 */
export function TrainingRouteSection({ options, projectId, matterId, requestId, onMentorAdded }: Props) {
  const t = useTranslations();
  const words = useRequestWords();
  const mfa = useMfaStepUp();
  const id = useId();
  const [asking, setAsking] = useState<TrainingRouteOption | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  if (options.length === 0) return null;

  const mentorName = (option: TrainingRouteOption) => words.person({ display_name: option.mentor_label, email: null });

  async function confirm() {
    if (!asking || busy) return;
    const option = asking;
    setBusy(true);
    try {
      await mfa.run(() => addRequestMember(projectId, matterId, requestId, { user_id: option.mentor_user_id, confirm: true }));
      setAdded(mentorName(option));
      setAsking(null);
      onMentorAdded();
    } catch (error) {
      setAsking(null);
      notifyError(error, { action: t("donna.addMember.couldNotAdd") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-2">
      {mfa.popup}
      <h4 id={`${id}-title`} className="text-xs font-medium text-gray-900">
        {t("donna.training.title")}
      </h4>
      <p className="text-xs text-gray-600">{t("donna.training.note")}</p>
      <ul className="space-y-2">
        {options.map((option) => (
          <li key={option.user_id} className="min-w-0 space-y-0.5">
            <p className="break-words text-sm text-gray-900">
              {t("donna.training.option", {
                name: words.person({ display_name: option.user_label, email: null }),
                stage: t(`training.stage.${option.stage}`),
                mentor: mentorName(option),
              })}
            </p>
            {option.mentor_on_matter ? null : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="break-words text-xs text-gray-600">{t("donna.training.mentorAway", { mentor: mentorName(option) })}</p>
                <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => setAsking(option)}>
                  {t("donna.training.addMentor", { mentor: mentorName(option) })}
                </TextButtonUI>
              </div>
            )}
          </li>
        ))}
      </ul>
      {added ? (
        <p role="status" className="text-xs text-gray-600">
          {t("donna.training.mentorAdded", { mentor: added })}
        </p>
      ) : null}
      <ConfirmPopup
        open={asking !== null}
        title={t("donna.addMember.confirmTitle", { name: asking ? mentorName(asking) : "" })}
        message={t("donna.addMember.reminder", { name: asking ? mentorName(asking) : "" })}
        confirmLabel={t("donna.training.confirm")}
        cancelLabel={t("donna.addMember.cancel")}
        confirmStatus={busy ? "loading" : "idle"}
        onConfirm={() => void confirm()}
        onCancel={() => (busy ? undefined : setAsking(null))}
      />
    </section>
  );
}
