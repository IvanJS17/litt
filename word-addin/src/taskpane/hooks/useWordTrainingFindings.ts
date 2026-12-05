import { useCallback } from "react";
import { useTranslations } from "use-intl";
import { useTrainingFindings, type TrainingFindingDecision } from "@mike/ui";
import { decideVerificationFinding, getVerificationFindings } from "../api/client";
import { notifyError } from "../lib/notify";

/**
 * LiTT training, «Tu postura»: the pupil's decisions on the findings under a
 * review task's answer in Word. A chat kept in the cloud reads and saves them
 * on the server; a chat kept on the device has nothing to read or save
 * (`persisted: false`), so its decisions live only in memory and the card says
 * so.
 */
export function useWordTrainingFindings({
  messageId,
  persisted,
  enabled,
  isStreaming,
}: {
  messageId: string | undefined;
  persisted: boolean;
  enabled: boolean;
  isStreaming: boolean;
}) {
  const t = useTranslations();
  const findings = useTrainingFindings({
    messageId,
    enabled,
    persisted,
    isStreaming,
    load: getVerificationFindings,
    save: decideVerificationFinding,
  });
  const { decide } = findings;
  const onDecide = useCallback(
    async (ordinal: number, change: TrainingFindingDecision) => {
      try {
        await decide(ordinal, change);
      } catch (error) {
        notifyError(error, {
          action: t("training.criterion.review.actionsSave"),
          page: "Assistant",
          operation: "training.read",
        });
      }
    },
    [decide, t],
  );
  return { decisions: findings.decisions, onDecide };
}
