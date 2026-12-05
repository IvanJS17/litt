import { useCallback } from "react";
import type { TrainingNoteView } from "@mike/ui";
import { getSessionState } from "../auth/session";
import { putFoundationAnswer } from "../api/client";
import { useTrainingText } from "../i18n/useTrainingText";
import { notifyError } from "../lib/notify";

/**
 * LiTT training, «Contestar aquí»: saves the answer to the question about the
 * basis in the note. Offered only to the note's author (the server answers
 * anyone else with a 404); a failure is said with a toast and rethrown so the
 * field stays open with what was written.
 */
export function useFoundationAnswer(
  note: Pick<TrainingNoteView, "trainee_user_id"> | undefined,
): ((noteId: string, answer: string) => Promise<void>) | undefined {
  const { answerAction } = useTrainingText();
  const userId = getSessionState().user?.id;
  const answer = useCallback(
    async (noteId: string, text: string) => {
      try {
        await putFoundationAnswer(noteId, text);
      } catch (error) {
        notifyError(error, { action: answerAction, page: "Assistant", operation: "training.read" });
        throw error;
      }
    },
    [answerAction],
  );
  const mayAnswer = !note?.trainee_user_id || !userId || note.trainee_user_id === userId;
  return mayAnswer ? answer : undefined;
}
