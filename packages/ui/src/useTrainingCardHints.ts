"use client";

import { useCallback, useEffect, useState } from "react";
import type { TrainingCardHints, TrainingHint, TrainingHintRequest } from "@mike/contracts";
import { isTrainingAttemptReady } from "./trainingAttempt";

/** Where the server starts the chat a hint is counted on, when the question has none yet (flat in the body). */
export type TrainingHintStart = Required<Pick<TrainingHintRequest, "surface">> &
  Pick<TrainingHintRequest, "project_id" | "org_id" | "review_id" | "document_id" | "model" | "credential_ref">;

export type TrainingCardHintBody = TrainingHintRequest;

/**
 * «Pistas sin turno», the one path both hosts use (the web composer and the
 * Word task pane): a hint asked from inside the card is no chat turn. It is
 * written by `POST /training-notes/hints`, shown in the card, and the question
 * and the position stay where they are. The server counts it in the ladder of
 * three; `stage` is only what the stage read said before any hint was given
 * from this card.
 *
 * The first question of a chat that does not exist yet takes the same path:
 * with `start` the server makes the (empty, pinned) chat the ladder is counted
 * on and answers with its id. The hook keeps it as `startedChat`: the host
 * sends the question into that chat and keeps the route it was pinned to; the
 * following hints name it, so there is one ladder and never a second route.
 */
export function useTrainingCardHints({
  chatId,
  attempt,
  send,
  stage,
  start,
  load,
  onNeedsPosition,
  onGiven,
}: {
  chatId: string | null | undefined;
  attempt: string;
  send: (body: TrainingCardHintBody) => Promise<TrainingHint>;
  /** What the host can start a chat with when `chatId` is none; null when it cannot. */
  start?: TrainingHintStart | null;
  /**
   * Reads the hints the chat already gave: a card opened again (a reload, a
   * second tab) shows them and goes on with the next rung. Must be a stable
   * function; leave it out where the card is never opened again (it is read
   * for the chat the card belongs to, not for none).
   */
  load?: ((chatId: string) => Promise<TrainingCardHints>) | null;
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
  const [startedChat, setStartedChat] = useState<{ chatId: string; model: string } | null>(null);
  const reset = useCallback(() => {
    setGiven([]);
    setAsked(null);
    setFailed(false);
    setStartedChat(null);
  }, []);
  // The rungs are counted per chat: those given in another one are not this one's.
  useEffect(() => reset, [chatId, reset]);
  // A card opened again: what was given before comes back, whatever was asked while it loaded stays.
  useEffect(() => {
    if (!chatId || !load) return;
    let current = true;
    load(chatId)
      .then((list) => {
        if (!current || list.hints.length === 0) return;
        setGiven((now) => {
          const have = new Set(now.map((hint) => hint.step));
          return [...now, ...list.hints.filter((hint) => !have.has(hint.step))].sort((a, b) => a.step - b.step);
        });
        setAsked((now) => now ?? { next: list.next_hint_level });
      })
      // Nothing was invented and nothing failed: the card is as it was, and a hint can still be asked.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [chatId, load]);
  const ask = useCallback(
    async (question: string) => {
      const target = chatId ?? startedChat?.chatId ?? null;
      if (busy || (!target && !start)) return;
      if (!isTrainingAttemptReady(attempt)) {
        onNeedsPosition();
        return;
      }
      setBusy(true);
      setFailed(false);
      try {
        const hint = await send({
          ...(target ? { chat_id: target } : start),
          attempt: attempt.trim(),
          question: question.trim(),
        });
        if (!target && hint.chat_id) setStartedChat({ chatId: hint.chat_id, model: hint.model ?? "" });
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
    [attempt, busy, chatId, onGiven, onNeedsPosition, send, start, startedChat],
  );
  const next = asked ? asked.next : stage.open ? stage.next : null;
  return { given, next, busy, failed, ask, reset, startedChat };
}
