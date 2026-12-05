"use client";

import { useCallback } from "react";
import type { TrainingNoteView } from "@mike/ui";
import { useOptionalAuth } from "@/app/contexts/AuthContext";
import { putFoundationAnswer } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { useTrainingText } from "@/app/hooks/useTrainingText";

/**
 * LiTT training, «Contestar aquí»: saves the answer to the question about the
 * basis in the note. Offered only to the note's author (the server answers
 * anyone else with a 404); a failure is said with a notice and rethrown so the
 * field stays open with what was written.
 */
export function useFoundationAnswer(
    note: Pick<TrainingNoteView, "trainee_user_id"> | undefined,
): ((noteId: string, answer: string) => Promise<void>) | undefined {
    const userId = useOptionalAuth()?.user?.id;
    const { answerAction } = useTrainingText();
    const mayAnswer = !note?.trainee_user_id || !userId || note.trainee_user_id === userId;
    const answer = useCallback(
        async (noteId: string, text: string) => {
            try {
                await putFoundationAnswer(noteId, text);
            } catch (error) {
                notifyError(error, { action: answerAction, operation: "training.manage" });
                throw error;
            }
        },
        [answerAction],
    );
    return mayAnswer ? answer : undefined;
}
