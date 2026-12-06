import { useMemo } from "react";
import { useTranslations } from "use-intl";
import {
  trainingAnswerActionText,
  trainingBetText,
  trainingCloseMessage,
  trainingKindLineText,
  trainingLevelLineText,
  trainingModesText,
  trainingMoreText,
  trainingNoComparisonText,
  trainingNeedsQuestionText,
  trainingNoteText,
  trainingResultStripText,
  trainingQuestionRequiredText,
  type TrainingTranslate,
} from "@mike/ui";

/**
 * LiTT training: the words of the shared training components (the approach
 * field, the thermometer, the private note) in the pane's language. The
 * components live in packages/ui and take their text from the host.
 */
export function useTrainingText() {
  const t = useTranslations();
  return useMemo(() => {
    const translate: TrainingTranslate = t;
    return {
      bet: trainingBetText(translate),
      modes: trainingModesText(translate),
      more: trainingMoreText(translate),
      noComparison: trainingNoComparisonText(translate),
      kindLine: trainingKindLineText(translate),
      levelLine: trainingLevelLineText(translate),
      closeMessage: trainingCloseMessage(translate),
      needsQuestion: trainingNeedsQuestionText(translate),
      note: trainingNoteText(translate),
      strip: trainingResultStripText(translate),
      answerAction: trainingAnswerActionText(translate),
      questionRequired: trainingQuestionRequiredText(translate),
    };
  }, [t]);
}
