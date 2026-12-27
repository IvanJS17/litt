// What the server last said about each change a card draws. A card is drawn from what its screen loaded; a
// file from outside can close a change or give its marks other numbers afterwards (docs/document-editing.md,
// «A file another program saved»). Every read of cards is noted here, and the cards on screen follow it
// without the screen being loaded again.

import { useEffect, useSyncExternalStore } from "react";
import { withDelegationEvents } from "@/app/components/assistant/message/eventUtils";
import type { AssistantEvent, EditAnnotation } from "@/app/components/shared/types";

/** Reads a screen's cards again from the server: every card it can draw, as they are now. */
export type EditCardsReader = () => Promise<EditAnnotation[]>;

let latest: ReadonlyMap<string, EditAnnotation> = new Map();
const listeners = new Set<() => void>();
const readers = new Set<EditCardsReader>();

/** The cards an answer's events carry, delegated steps included. */
export const editCardsOf = (events: AssistantEvent[] | undefined): EditAnnotation[] =>
    withDelegationEvents(events ?? []).flatMap((event) => (event.type === "doc_edited" ? event.annotations : []));

const sameState = (a: EditAnnotation, b: EditAnnotation): boolean =>
    a.status === b.status && (a.del_w_id ?? null) === (b.del_w_id ?? null) && (a.ins_w_id ?? null) === (b.ins_w_id ?? null);

/** Records what a read of the server answered about these cards. */
export function noteServerCards(cards: readonly EditAnnotation[]): void {
    let next: Map<string, EditAnnotation> | null = null;
    for (const card of cards) {
        const known = (next ?? latest).get(card.edit_id);
        if (known && sameState(known, card)) continue;
        next ??= new Map(latest);
        next.set(card.edit_id, card);
    }
    if (!next) return;
    latest = next;
    for (const listener of [...listeners]) listener();
}

/** The card with the state and the numbers the server last gave for its change. */
export function cardAsServerHas(card: EditAnnotation, cards: ReadonlyMap<string, EditAnnotation> = latest): EditAnnotation {
    const now = cards.get(card.edit_id);
    if (!now) return card;
    // A change that was closed is never pending again: a card that knows it is closed stays so.
    const status = now.status === "pending" ? card.status : now.status;
    if (sameState(card, { ...now, status })) return card;
    return { ...card, status, del_w_id: now.del_w_id, ins_w_id: now.ins_w_id, w_ids: now.w_ids };
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
};
const snapshot = () => latest;

/** What to hand `cardAsServerHas` while rendering: the component draws again when a read changes it. */
export function useServerCards(): ReadonlyMap<string, EditAnnotation> {
    return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** While mounted, the screen's cards can be read again. */
export function useEditCardsReader(read: EditCardsReader | null): void {
    useEffect(() => {
        if (!read) return;
        readers.add(read);
        return () => void readers.delete(read);
    }, [read]);
}

/**
 * Reads again the cards of every screen that shows some, and answers what was read. A read that fails
 * leaves its cards as they are: they are read again when their screen is next loaded.
 */
export async function rereadEditCards(): Promise<EditAnnotation[]> {
    const answers = await Promise.allSettled([...readers].map((read) => read()));
    const cards = answers.flatMap((answer) => {
        if (answer.status === "fulfilled") return answer.value;
        console.error("[rereadEditCards] could not read the cards", answer.reason);
        return [];
    });
    noteServerCards(cards);
    return cards;
}

const missedReads = new Set<string>();

/**
 * True the first time a decision taken in the document finds no card whose numbers it names: the cards may be
 * what a file from outside made old, so they are read once more. Later ones in the same page are not read
 * again, or a document whose changes LiTT did not propose would be read on every click.
 */
export function shouldRereadWithoutMatch(documentId: string): boolean {
    if (missedReads.has(documentId)) return false;
    missedReads.add(documentId);
    return true;
}

/** A file from outside may have moved the numbers again: the next decision that finds nothing reads once more. */
export function forgetMissedReads(): void {
    missedReads.clear();
}

/** For tests: forgets every read. */
export function resetServerCards(): void {
    latest = new Map();
    missedReads.clear();
}
