"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { isMfaRequiredError } from "@/app/lib/mikeApi";
import { stepUpCancelled } from "@/app/lib/stepUpRunner";
import { MfaVerificationPopup } from "./MfaVerificationPopup";

type Waiting = { verified: () => void; declined: () => void };

/**
 * The second-factor prompt for an action the server may ask it for.
 * `run(action)` performs the action; when the server answers that the second
 * factor is needed, it shows the popup and, once the person has verified,
 * performs the action once more and returns that result. Declining the prompt
 * ends the action as a cancellation (`stepUpCancelled`, an AbortError): no
 * error is shown, and the caller's `finally` returns the screen to where the
 * person was. Render `popup`
 * once beside the component that calls `run`.
 */
export function useMfaStepUp(): {
    run: <T>(action: () => Promise<T>) => Promise<T>;
    popup: ReactNode;
    /** The prompt is up. */
    waiting: boolean;
} {
    const [waiting, setWaiting] = useState<Waiting | null>(null);
    // Requests that fail together (an invitation per address) share one prompt.
    const prompt = useRef<Promise<void> | null>(null);

    const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
        try {
            return await action();
        } catch (error) {
            if (!isMfaRequiredError(error)) throw error;
            prompt.current ??= new Promise<void>((resolve, reject) =>
                setWaiting({ verified: resolve, declined: () => reject(stepUpCancelled()) }),
            ).finally(() => {
                prompt.current = null;
            });
            // Declining is the person's choice: each action that shared the prompt ends as a cancellation, not as the refusal.
            await prompt.current;
            return action();
        }
    }, []);

    const popup = (
        <MfaVerificationPopup
            open={waiting !== null}
            onCancel={() => {
                waiting?.declined();
                setWaiting(null);
            }}
            onVerified={() => {
                waiting?.verified();
                setWaiting(null);
            }}
        />
    );

    return { run, popup, waiting: waiting !== null };
}
