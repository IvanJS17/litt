import type { Message } from "@/app/components/shared/types";
/**
 * In-flight assistant turns, keyed by chat id, that survive same-tab
 * navigation.
 *
 * A turn is the request `useAssistantChat` sends plus the assistant message it
 * builds from the stream. The registry, not the hook that sent the request,
 * owns that message while it streams. So a hook that comes back to the thread
 * (a chat switch and return, or a fresh mount of the page) attaches to the
 * turn and shows the same live answer the sender saw, token by token, instead
 * of a loading state that lasts until the server has stored the answer. Only
 * the Stop control ends a turn early.
 */
/**
 * «Mientras LiTT trabaja»: the answer of this turn is held until the pupil's
 * stance is stored. `preparing`: LiTT is working on it; `ready`: it is made
 * and waits for the stance. `messageId` is the user message the stance is for.
 */
export type TrainingHold = {
    readonly state: "preparing" | "ready";
    readonly messageId: string;
};

export type LiveAssistantTurn = {
    /** The chat this turn belongs to, once the stream has named it. */
    readonly chatId: string | undefined;
    /**
     * The user message this turn answers, or null when it continues an
     * existing assistant message instead (an ask-inputs answer).
     */
    readonly userMessage: Message | null;
    /**
     * The text of the question the turn answers when the turn was resumed after
     * a reload (it has no `userMessage` of its own: the history draws it). A
     * held card offers its hints on it. Null for a turn started in this page.
     */
    readonly question?: string | null;
    /** The assistant message as built from the stream so far. */
    readonly assistant: Message;
    readonly loadingCitations: boolean;
    /** Set while the answer is held for the pupil's stance; null otherwise. */
    readonly trainingHold: TrainingHold | null;
    /** Set once the stream has ended, whether it finished, failed or was stopped. */
    readonly finished: boolean;
    /**
     * Fires after every change to `assistant` or `loadingCitations`, and once
     * more when the turn finishes.
     */
    subscribe(listener: () => void): () => void;
};
export interface AssistantTurnHandle {
    turn: LiveAssistantTurn;
    identify(id: string, messageId?: string): void;
    cancel(): void;
    update(updater: (message: Message) => Message): void;
    setLoadingCitations(loading: boolean): void;
    setTrainingHold(hold: TrainingHold | null): void;
    /** The server's id of the user message this turn answers, once it says it (the notes are matched by it). */
    identifyUserMessage(id: string): void;
    finish(): void;
}
