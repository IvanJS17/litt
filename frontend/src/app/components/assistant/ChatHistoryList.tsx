"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { useChatHistoryContext } from "@/app/contexts/ChatHistoryContext";
import { SidebarChatItem } from "@/app/components/shared/SidebarChatItem";
import { EmptyState } from "@/app/components/ui/empty-state";

/**
 * «Historial de chats», the Asistente tab's second page on a phone: the
 * conversations the sidebar lists from 768 px, as one grouped list. Each row
 * keeps the sidebar's own actions (rename, share, delete). From 768 px the
 * sidebar has the list, so the page leads to the assistant.
 */
export function ChatHistoryList() {
    const t = useTranslations();
    const router = useRouter();
    const { chats, hasMoreChats, loadingMoreChats, loadMoreChats, setCurrentChatId } = useChatHistoryContext();

    useEffect(() => {
        const wide = window.matchMedia("(min-width: 768px)");
        const leave = () => {
            if (wide.matches) router.replace("/assistant");
        };
        leave();
        wide.addEventListener("change", leave);
        return () => wide.removeEventListener("change", leave);
    }, [router]);

    return (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pb-8 pt-2">
            <h1 className="px-1 font-serif text-[1.75rem] font-medium leading-[1.15]">
                {t("shared.mobileTabBar.chatHistory")}
            </h1>
            {chats === null ? (
                <div className="flex justify-center py-10">
                    <Loader2
                        role="status"
                        aria-label={t("common.loading")}
                        className="size-5 animate-spin text-gray-400 motion-reduce:animate-none"
                    />
                </div>
            ) : chats.length === 0 ? (
                <EmptyState className="px-1 pt-6" title={t("shared.appSidebar.noHistoryYet")} />
            ) : (
                <>
                    <div
                        data-slot="chat-history-list"
                        className="overflow-hidden rounded-2xl bg-surface-sheet shadow-elev-sheet"
                    >
                        {chats.map((chat) => (
                            <SidebarChatItem
                                key={chat.id}
                                chat={chat}
                                isActive={false}
                                projectName={chat.project_name ?? undefined}
                                onSelect={() => {
                                    setCurrentChatId(chat.id);
                                    router.push(
                                        chat.project_id
                                            ? `/projects/${chat.project_id}/assistant/chat/${chat.id}`
                                            : `/assistant/chat/${chat.id}`,
                                    );
                                }}
                            />
                        ))}
                    </div>
                    {hasMoreChats ? (
                        <button
                            type="button"
                            onClick={() => void loadMoreChats()}
                            disabled={loadingMoreChats}
                            className="mx-auto flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-medium text-gray-700 active:bg-interactive-soft-strong disabled:opacity-60"
                        >
                            {loadingMoreChats ? (
                                <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                            ) : null}
                            {t("common.seeMore")}
                        </button>
                    ) : null}
                </>
            )}
        </div>
    );
}
