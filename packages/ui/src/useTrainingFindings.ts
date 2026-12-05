"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TrainingVerificationFinding, TrainingVerificationFindings } from "@mike/contracts";
import type { TrainingFindingDecision, TrainingFindingDecisions } from "./TrainingFindingsUI";

/**
 * When an answer that just finished is looked at: the server writes the
 * findings a moment after it saves the answer. A message that was already
 * there (a chat opened later) is looked at once.
 */
export const TRAINING_FINDINGS_LOOKS_MS = [0, 2_000, 6_000, 12_000] as const;

type Stored = { turnKindId: string; decisions: Map<number, TrainingFindingDecision> };

function toStored(found: TrainingVerificationFindings): Stored {
  const decisions = new Map<number, TrainingFindingDecision>();
  for (const item of found.findings) {
    if (item.decision) {
      decisions.set(item.ordinal, {
        decision: item.decision,
        note: item.note,
        ...(item.mentor_verdict ? { mentor: { verdict: item.mentor_verdict, note: item.mentor_note } } : {}),
      });
    }
  }
  return { turnKindId: found.turn_kind_id, decisions };
}

/**
 * LiTT training, «Tu postura»: the pupil's decisions on the findings under one
 * answer. A chat the server keeps (`persisted`) reads them from the server once
 * the answer is final and saves each decision; a chat kept on the device has
 * nothing to read or save, so its decisions live only in memory (the card says
 * so). A decision shows at once and goes back if the server refuses it: the
 * promise `decide` returns rejects with the host's own error, which the host
 * reports.
 */
export function useTrainingFindings({
  messageId,
  enabled,
  persisted,
  isStreaming,
  load,
  save,
}: {
  messageId: string | null | undefined;
  enabled: boolean;
  persisted: boolean;
  isStreaming: boolean;
  /** The findings stored for an answer; null when none are (a uniform 404 is none). */
  load: (answerMessageId: string) => Promise<TrainingVerificationFindings | null>;
  save: (turnKindId: string, ordinal: number, change: TrainingFindingDecision) => Promise<TrainingVerificationFinding>;
}): {
  decisions: TrainingFindingDecisions;
  decide: (ordinal: number, change: TrainingFindingDecision) => Promise<void>;
} {
  const [decisions, setDecisions] = useState<ReadonlyMap<number, TrainingFindingDecision>>(EMPTY);
  const stored = useRef<Stored | null>(null);
  // Whether this card saw its answer arrive: only then is it worth looking again.
  const sawStreaming = useRef(false);
  if (isStreaming) sawStreaming.current = true;

  const read = useCallback(async (): Promise<Stored | null> => {
    if (!messageId) return null;
    try {
      const found = await load(messageId);
      if (!found) return null;
      const next = toStored(found);
      stored.current = next;
      setDecisions(next.decisions);
      return next;
    } catch {
      // The card is secondary: a failed read never takes the chat down.
      return null;
    }
  }, [load, messageId]);

  useEffect(() => {
    if (!enabled || !persisted || !messageId || isStreaming) return;
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const looks = sawStreaming.current ? TRAINING_FINDINGS_LOOKS_MS : TRAINING_FINDINGS_LOOKS_MS.slice(0, 1);
    const look = (index: number) => {
      void read().then((found) => {
        if (cancelled || found || index + 1 >= looks.length) return;
        const gap = (looks[index + 1] ?? 0) - (looks[index] ?? 0);
        timers.push(setTimeout(() => look(index + 1), gap));
      });
    };
    timers.push(setTimeout(() => look(0), looks[0]));
    return () => {
      cancelled = true;
      for (const timer of timers) clearTimeout(timer);
    };
  }, [enabled, persisted, messageId, isStreaming, read]);

  const decide = useCallback(
    async (ordinal: number, change: TrainingFindingDecision) => {
      const before = new Map(decisions);
      const show = (map: ReadonlyMap<number, TrainingFindingDecision>) => setDecisions(map);
      show(new Map(before).set(ordinal, change));
      if (!persisted) return;
      try {
        // The findings may not be stored yet (the answer just ended): look once more.
        const current = stored.current ?? (await read());
        if (!current) throw new Error("The findings are not stored yet");
        const saved = await save(current.turnKindId, ordinal, change);
        const kept = saved.decision ? { decision: saved.decision, note: saved.note } : change;
        // `read` may have replaced the map: build on what is shown now.
        setDecisions((now) => new Map(now).set(ordinal, kept));
        stored.current = { ...current, decisions: new Map(current.decisions).set(ordinal, kept) };
      } catch (error) {
        show(before);
        throw error;
      }
    },
    [decisions, persisted, read, save],
  );

  return { decisions, decide };
}

const EMPTY: ReadonlyMap<number, TrainingFindingDecision> = new Map();
