import React from "react";
import { useTranslations } from "use-intl";
import type { TrainingFindingsView } from "@mike/client";
import {
  TrainingFindingsUI,
  trainingFindingsLabels,
  type TrainingTranslate,
} from "@mike/ui";
import { useWordTrainingFindings } from "../../hooks/useWordTrainingFindings";

/**
 * Under a review task's answer in Word: the card of findings LiTT closed with
 * (the catalog is the web app's, `training.criterion.review`). The host has
 * split the block from the answer; the card never shows it. `persisted` is
 * false for a chat kept on the device: the person can decide, and the card
 * says nothing is saved.
 */
export function FindingsSlot({
  view,
  messageId,
  persisted,
  isStreaming,
}: {
  view: TrainingFindingsView;
  messageId: string | undefined;
  persisted: boolean;
  isStreaming: boolean;
}): React.ReactElement | null {
  const t = useTranslations();
  const labels = React.useMemo(
    () => trainingFindingsLabels(t as unknown as TrainingTranslate),
    [t],
  );
  const { decisions, onDecide } = useWordTrainingFindings({
    messageId,
    persisted,
    enabled: view.state === "ready",
    isStreaming,
  });
  if (view.state === "none") return null;
  return (
    <TrainingFindingsUI
      state={view.state}
      findings={view.findings}
      decisions={decisions}
      persisted={persisted}
      labels={labels}
      onDecide={onDecide}
    />
  );
}
