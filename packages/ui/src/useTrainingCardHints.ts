"use client";

import { useCallback, useEffect, useState } from "react";
import type { TrainingHint } from "@mike/contracts";
import { isTrainingAttemptReady } from "./trainingAttempt";

export interface TrainingCardHintBody {
  chat_id: string;
  attempt: string;
  question: string;
}

/**
 * «Pistas sin turno», the one path both hosts use (the web composer and the
 * Word task pane): a hint asked from inside the card is no chat turn. It is
 * written by `POST /training-notes/hints`, shown in the card, and the question
 * and the position stay where they are. The server counts it in the ladder of
 * three; `stage` is only what the stage read said before any hint was given
 * from this card. Needs a chat that exists: the host decides what to offer
 * without one.
 */
export function useTrainingCardHints({
  chatId,
  attempt,
  send,
  stage,
  onNeedsPosition,
  onGiven,
}: {
  chatId: string | null | undefined;
  attempt: string;
  send: (body: TrainingCardHintBody) => Promise<TrainingHint>;
  /** Whether the stage offers a hint, and the rung it says comes next. */
  stage: { open: boolean; next: 1 | 2 | 3 | null };
  /** The position is not written yet: the host says what it lacks. */
  onNeedsPosition: () => void;
  /** A hint was given: the host clears whatever said the position lacked. */
  onGiven?: () => void;
}) {
  const [given, setGiven] = useState<{ step: number; text: string }[]>([]);
  const [asked, setAsked] = useState<{ next: 1 | 2 | 3 | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const reset = useCallback(() => {
    setGiven([]);
    setAsked(null);
    setFailed(false);
  }, []);
  // The rungs are counted per chat: those given in another one are not this one's.
  useEffect(() => reset, [chatId, reset]);
  const ask = useCallback(
    async (question: string) => {
      if (!chatId || busy) return;
      if (!isTrainingAttemptReady(attempt)) {
        onNeedsPosition();
        return;
      }
      setBusy(true);
      setFailed(false);
      try {
        const hint = await send({ chat_id: chatId, attempt: attempt.trim(), question: question.trim() });
        setGiven((list) => [...list, { step: hint.step, text: hint.text }]);
        setAsked({ next: hint.next_hint_level });
        onGiven?.();
      } catch (error) {
        // The three were already used (another tab, or a hint in flight): say so, never «try again».
        const code = error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : null;
        if (code === "training_hint_limit_reached") setAsked({ next: null });
        else setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [attempt, busy, chatId, onGiven, onNeedsPosition, send],
  );
  const next = asked ? asked.next : stage.open ? stage.next : null;
  return { given, next, busy, failed, ask, reset };
}
