import { TrainingResultStripUI, type TrainingNoteView } from "@mike/ui";
import { useFoundationAnswer } from "../../hooks/useFoundationAnswer";
import { useTrainingText } from "../../i18n/useTrainingText";

/**
 * LiTT training: the result of a pasante's turn, one folded line under the
 * assistant's answer. The words and the saving of the basis answer are the
 * add-in's; the strip is packages/ui's.
 */
export function TrainingResultStrip({
  note,
  className,
}: {
  note: TrainingNoteView;
  className?: string;
}) {
  const text = useTrainingText();
  const answerFoundation = useFoundationAnswer(note);
  return (
    <TrainingResultStripUI
      note={note}
      text={text.strip}
      onAnswer={answerFoundation}
      className={className}
    />
  );
}
