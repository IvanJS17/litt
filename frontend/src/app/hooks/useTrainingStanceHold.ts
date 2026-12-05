"use client";

import { useEffect, useState } from "react";
import {
    getAssistantTurn,
    subscribeAssistantTurns,
} from "@/app/lib/assistantTurns";
import type { TrainingHold } from "@/app/lib/assistantTurnTypes";

/**
 * «Mientras LiTT trabaja»: whether the answer of the turn streaming into this
 * chat is being held for the pupil's stance, and for which message. Read from
 * the turn record, so it is the same after a reload (the turn is resumed and
 * its frames replayed) and in a second tab. Null when nothing is held.
 */
export function useTrainingStanceHold(chatId?: string | null): TrainingHold | null {
    const [hold, setHold] = useState<TrainingHold | null>(
        () => getAssistantTurn(chatId ?? undefined)?.trainingHold ?? null,
    );
    useEffect(() => {
        let unsubscribeTurn: (() => void) | null = null;
        let attached: ReturnType<typeof getAssistantTurn> = null;
        const attach = () => {
            const live = getAssistantTurn(chatId ?? undefined);
            if (live === attached) return;
            unsubscribeTurn?.();
            unsubscribeTurn = null;
            attached = live;
            if (!live) {
                setHold(null);
                return;
            }
            const mirror = () => setHold(live.trainingHold);
            unsubscribeTurn = live.subscribe(mirror);
            mirror();
        };
        const unsubscribeRegistry = subscribeAssistantTurns(() => attach());
        attach();
        return () => {
            unsubscribeRegistry();
            unsubscribeTurn?.();
        };
    }, [chatId]);
    return chatId ? hold : null;
}
