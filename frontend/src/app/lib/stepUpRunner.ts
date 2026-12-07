// The one place the web asks for the second factor when the server answers
// that an action needs it. `MfaStepUpHost` (mounted once, in Providers)
// registers the runner; an API function that destroys document bytes goes
// through `withStepUp`, so every screen that calls it shows the same code
// prompt and the action completes after the code, with no red error. With no
// host mounted (tests, server rendering) the action runs as it is.

import { useSyncExternalStore } from "react";

type Runner = <T>(action: () => Promise<T>) => Promise<T>;

let runner: Runner | null = null;

export function setStepUpRunner(next: Runner | null) {
    runner = next;
}

export function withStepUp<T>(action: () => Promise<T>): Promise<T> {
    return runner ? runner(action) : action();
}

// Whether the code prompt is up. A confirmation that sits over it (the
// floating `ConfirmPopup`) steps aside meanwhile, so the code field is never
// covered; it comes back if the person cancels the prompt.
let waiting = false;
const listeners = new Set<() => void>();

export function setStepUpWaiting(next: boolean) {
    if (waiting === next) return;
    waiting = next;
    listeners.forEach((listener) => listener());
}

export function useStepUpWaiting(): boolean {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
        () => waiting,
        () => false,
    );
}
