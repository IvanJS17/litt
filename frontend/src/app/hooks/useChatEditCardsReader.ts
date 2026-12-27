import { useCallback } from "react";
import { editCardsOf, useEditCardsReader } from "@/app/lib/serverEditCards";
import { getChat } from "@/app/lib/mikeApi";

/** Lets the tracked-change cards of a chat on screen be read again from the server. */
export function useChatEditCardsReader(chatId: string | null | undefined): void {
    const read = useCallback(
        async () => (await getChat(chatId as string)).messages.flatMap((message) => editCardsOf(message.events)),
        [chatId],
    );
    useEditCardsReader(chatId ? read : null);
}
