/**
 * The part of "tell the user something failed" that is the same in the web
 * app and the Word add-in.
 *
 * `describeError` decides what to say. This module turns that into one error
 * toast: a cancellation the client names (`isSilent`) is not shown, an honest "Retry" is
 * offered only when re-running can help, and a retry that fails again is
 * reported again. Each client adds only what differs (the web app's support
 * link and "Sign in"; the add-in's support hand-off and session recovery)
 * through `createErrorNotifier`, so the shared rules cannot drift apart.
 *
 * Shared by both clients, so it must stay framework-free and must not import
 * from an application (`frontend/src/app/` or `word-addin/src/`).
 */
import {
    isLimitReachedCode,
    describeError,
    type DescribeErrorOptions,
    type UserFacingError,
} from "./userError";
import { retryToastAction, showToast, type ToastAction } from "./toastStore";

export interface NotifyErrorOptions extends DescribeErrorOptions {
    /** Re-run the failed action. Offered only when a retry is honest. */
    onRetry?: () => void | Promise<void>;
    /** Collapse repeats (polling loops, autosave) into one toast. */
    dedupeKey?: string;
    /** Force the support link on or off regardless of classification. */
    support?: boolean;
    /** Extra actions beyond Retry. */
    actions?: ToastAction[];
    /** Extra text for the support email body, e.g. which document. */
    supportNote?: string;
}

/** What one client adds to the shared error toast. */
export interface ErrorNotifierClient<O extends NotifyErrorOptions> {
    /** Adjust the options `describeError` sees, e.g. client-owned copy. */
    describeOptions?: (error: unknown, options: O) => O;
    /**
     * True for a failure the person caused on purpose (declining a prompt)
     * and needs no notice. Only what a client names here is silent: an abort
     * is NOT silent by its name, so a real abort (a timeout, a dropped
     * request) shows the normal failure. A call site that aborts its own
     * request (unmount, stop) checks its own signal before it notifies.
     */
    isSilent?: (error: unknown) => boolean;
    /**
     * Runs once a failure is described and is not a cancellation, before
     * anything is shown. Return true when the failure was already handled
     * elsewhere and no toast should be raised for it.
     */
    beforeShow?: (
        error: unknown,
        described: UserFacingError,
        options: O,
    ) => boolean;
    /**
     * The client's own actions, placed after Retry, and how it offers
     * "Contact support" when `wantsSupport` is true.
     */
    present: (
        described: UserFacingError,
        options: O,
        wantsSupport: boolean,
    ) => { actions?: ToastAction[]; supportHref?: string };
}

/**
 * Build a client's `notifyError`. The returned function shows a failure and
 * returns its description so the caller can also render it inline, or
 * `null` when the failure is a cancellation the user does not need to hear
 * about.
 */
export function createErrorNotifier<O extends NotifyErrorOptions>(
    client: ErrorNotifierClient<O>,
): (error: unknown, options?: O) => UserFacingError | null {
    const notify = (
        error: unknown,
        options: O = {} as O,
    ): UserFacingError | null => {
        if (client.isSilent?.(error)) return null;
        const described = describeError(
            error,
            client.describeOptions ? client.describeOptions(error, options) : options,
        );
        if (client.beforeShow?.(error, described, options)) return described;

        // warn, not error: a 4xx or a cancellation the user just saw is not
        // an incident worth an error-level log line.
        if (process.env.NODE_ENV !== "production") {
            console.warn("[user-error]", described.title, described.cause);
        }

        const own = client.present(
            described,
            options,
            (options.support ?? described.supportable) && !isLimitReachedCode(described.code),
        );
        const actions: ToastAction[] = [...(options.actions ?? [])];
        if (options.onRetry && described.retryable) {
            actions.push(
                retryToastAction(options.onRetry, (retryError) =>
                    notify(retryError, options),
                ),
            );
        }
        actions.push(...(own.actions ?? []));

        showToast({
            tone: "error",
            title: described.title,
            message: described.message,
            actions,
            supportHref: own.supportHref,
            dedupeKey: options.dedupeKey,
        });

        return described;
    };
    return notify;
}

/** A success toast: a short title, and a sentence under it if needed. */
export function notifySuccess(title: string, message?: string): string {
    return showToast({ tone: "success", title, message });
}

/** An information toast: a short title, and a sentence under it if needed. */
export function notifyInfo(title: string, message?: string): string {
    return showToast({ tone: "info", title, message });
}
