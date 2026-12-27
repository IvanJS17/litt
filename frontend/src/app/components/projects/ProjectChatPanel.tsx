"use client";

import { WORKSPACE_PANEL_FOCUS_CLASS } from "@/app/lib/workspaceFocusOrder";
import { CHAT_MIN } from "@/app/lib/workspacePanelWidths";
import { isChatMenuItemVisible, type ChatMenuItem } from "./chatMenuItems";
import {
    Fragment,
    useCallback,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ComponentProps,
    type CSSProperties,
    type Dispatch,
    type Ref,
    type SetStateAction,
} from "react";
import { useRouter } from "next/navigation";
import { Brain, MessageSquare, Pencil, Trash2, X } from "lucide-react";
import { findPendingAskInput } from "@/app/lib/pendingAskInput";
import { deleteChat, getTrainingTurnNotes } from "@/app/lib/mikeApi";
import { loadAssistantChat } from "@/app/lib/assistantTurns";
import {
    sortChatsByActivity,
    touchChatActivity,
} from "@/app/lib/chatActivity";
import { useAssistantChat } from "@/app/hooks/useAssistantChat";
import { useChatReviewRefs } from "@/app/hooks/useChatReviewRefs";
import { useChatEditCardsReader } from "@/app/hooks/useChatEditCardsReader";
import { matchTrainingNotes, offersCounterpart, useTrainingTurnNotes } from "@mike/ui";
import { BackingSlot } from "@/app/components/training/criterion/BackingPanel";
import { useWebTrainingBacking } from "@/app/hooks/useWebTrainingBacking";
import { useAssistantMessageLayout } from "@/app/hooks/useAssistantMessageLayout";
import {
    composerFadeBackground,
    useComposerInset,
} from "@/app/hooks/useComposerInset";
import {
    isChatAttachmentDrag,
    isExternalFileDrag,
} from "@/app/lib/projectDragTypes";
import { useChatHistoryContext } from "@/app/contexts/ChatHistoryContext";
import { useAuth } from "@/app/contexts/AuthContext";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { UserMessage } from "@/app/components/assistant/UserMessage";
import { AssistantMessage } from "@/app/components/assistant/AssistantMessage";
import { createProjectMutationSignature } from "./projectMutationSignature";
import {
    ChatInput,
    type ChatInputHandle,
    type ComposerDraftStore,
} from "@/app/components/assistant/ChatInput";
import { ChatInputPrompt } from "@/app/components/assistant/ChatInputPrompt";
import { ResponseSelectionMenuUI } from "@mike/ui";
import { ChatPanelHeader } from "@/app/components/shared/ChatPanelHeader";
import { HeaderActionsMenu } from "@/app/components/shared/HeaderActionsMenu";
import { ApiKeyMissingPopup } from "@/app/components/popups/ApiKeyMissingPopup";
import {
    getModelProvider,
    providerLabel,
} from "@/app/lib/modelAvailability";
import { LittMonogramPixel } from "@mike/ui";
import type {
    Chat,
    Citation,
    ClosedEditStatus,
    Document,
    Message,
    Project,
} from "@/app/components/shared/types";
import { can, roleFromLoaded } from "@/app/lib/permissions";
import { TrainingRouteChip } from "@/app/components/training/route/TrainingRouteChip";
import { LIQUID_GLASS_FLAT_CLASS } from "@/app/components/ui/liquid-surface";
import { cn } from "@/app/lib/utils";
import { userFacingApiError } from "@/app/lib/userFacingError";
import type { MessageExcerpt } from "@mike/client";
import { useTranslations } from "next-intl";

// The «L.» pixel monogram at one of its native sizes; it is never scaled.
const ICON_SIZE = 32;
const GAP = 14;
const DEFAULT_ASSISTANT_BOTTOM_PADDING = 116;
const ASSISTANT_HEADER_HEIGHT = 48;

// The monogram stays still (Marca LiTT v1.0, prohibition 10: the square is
// never animated); only the greeting fades in beside it once the profile
// has loaded.
function AssistantGreeting({ username }: { username: string }) {
    const t = useTranslations();
    const { profile } = useUserProfile();
    const loaded = !!profile;

    return (
        <div className="flex-1 flex items-center justify-center">
            <div
                className="flex h-8 items-center justify-center"
                style={{ gap: GAP }}
            >
                <LittMonogramPixel size={ICON_SIZE} decorative />
                <h1
                    className="text-3xl font-serif font-normal text-gray-900 whitespace-nowrap transition-opacity duration-250 ease-out motion-reduce:transition-none"
                    style={{ opacity: loaded ? 1 : 0 }}
                >
                    {t("projects.hiUsername", { username })}
                </h1>
            </div>
        </div>
    );
}

type AssistantMessageProps = ComponentProps<typeof AssistantMessage>;

/** What the workspace can ask of a chat panel from outside it. */
export interface ProjectChatPanelHandle {
    /** Attaches a project document to this chat's composer. */
    addDoc: (document: Document) => void;
}

interface Props {
    ref?: Ref<ProjectChatPanelHandle>;
    projectId: string;
    project: Project | null;
    projectLoaded: boolean;
    /** The chat to show, or `""` for a new one. */
    chatId: string;
    /** Shows another chat in this panel without remounting it. */
    openChat: (chatId: string) => void;
    /** Opens the chat the first answer created, keeping it on screen. */
    adoptChat: (chatId: string) => void;
    claimCreated: (chatId: string) => boolean;
    /**
     * The chat beside the primary one. It is not the chat the sidebar
     * highlights, takes no skill hand-off, and falls back to a new chat in
     * place rather than leaving the workspace.
     */
    isSideChat?: boolean;
    /** Unsent composer text by chat, kept while this panel is closed. */
    draftStore?: ComposerDraftStore;
    /** Width beside the other panels; a phone shows the panel full width. */
    width: number;
    /**
     * Takes the room the other panels leave (at least `--chat-min`) instead of
     * `width`: the chat is the one in the center.
     */
    flexible?: boolean;
    /** The center panel: what «Saltar al contenido» and F6 land on. */
    skipTarget?: boolean;
    /** Corner rounding, which depends on where the panel sits in the row. */
    roundedClassName: string;
    /** Layout classes from the workspace, such as hiding it on a phone. */
    className?: string;
    /** The project's chats, most recently active first. */
    chats: Chat[];
    chatsLoading: boolean;
    setProjectChats: Dispatch<SetStateAction<Chat[] | null>>;
    responseStatuses: Record<string, "loading" | "complete">;
    onClearResponseStatus: (chatId: string) => void;
    /** The chat in the other panel, which this one cannot also open. */
    hiddenChatId?: string | null;
    /** The document on screen, sent along as context for a message. */
    displayedDoc: { filename: string; documentId: string } | null;
    activeCitation: Citation | null;
    /** Edit ids being accepted or rejected, by the document they change. */
    resolvingEdits: Record<string, string>;
    resolvedEditStatuses: Record<string, ClosedEditStatus>;
    onDocClick: (document: Document) => void;
    onCitationClick: (
        citation: Citation,
        showQuotes?: boolean,
    ) => void | Promise<void>;
    onOpenDocument: NonNullable<AssistantMessageProps["onOpenDocument"]>;
    onEditViewClick: NonNullable<AssistantMessageProps["onEditViewClick"]>;
    onEditResolveStart: NonNullable<
        AssistantMessageProps["onEditResolveStart"]
    >;
    onEditResolved: NonNullable<AssistantMessageProps["onEditResolved"]>;
    onEditError: NonNullable<AssistantMessageProps["onEditError"]>;
    onBeforeDocumentRestore?: AssistantMessageProps["onBeforeDocumentRestore"];
    onDocumentVersionRestored?: AssistantMessageProps["onDocumentVersionRestored"];
    onActivateDocument?: AssistantMessageProps["onActivateDocument"];
    /** The assistant created, copied or edited a project document. */
    onProjectMutated: () => void;
    onOpenMemory: () => void;
    /** The caller lacks the role for `action`; the workspace says so. */
    onEditorGate: (action: string) => void;
    onOwnerGate: (action: string) => void;
    onActionError: (error: { title: string; message: string }) => void;
    /** The reader used this panel: it is the one t("projects.addToChat") targets. */
    onActivate: () => void;
    /** Offers opening a second chat beside this one. */
    onOpenSideChat?: () => void;
    /** Offers closing the second chat from the primary chat. */
    onCloseSideChat?: () => void;
    /** Offers closing this panel. */
    onClose?: () => void;
    /** Quotes a passage of this chat in the chat beside it. */
    onAskInSideChat?: (excerpt: MessageExcerpt) => void;
    /** A passage quoted from the chat beside this one, for the composer. */
    incomingExcerpt?: { id: number; excerpt: MessageExcerpt } | null;
    onIncomingExcerptAdded?: () => void;
}

/** One of the IDE's chat panels: its thread, header, and composer. */
export function ProjectChatPanel({
    ref,
    projectId,
    project,
    projectLoaded,
    chatId: activeChatId,
    openChat,
    adoptChat,
    claimCreated,
    isSideChat = false,
    draftStore,
    width,
    flexible = false,
    skipTarget = false,
    roundedClassName,
    className,
    chats,
    chatsLoading,
    setProjectChats,
    responseStatuses,
    onClearResponseStatus,
    hiddenChatId,
    displayedDoc,
    activeCitation,
    resolvingEdits,
    resolvedEditStatuses,
    onDocClick,
    onCitationClick,
    onOpenDocument,
    onBeforeDocumentRestore,
    onDocumentVersionRestored,
    onActivateDocument,
    onEditViewClick,
    onEditResolveStart,
    onEditResolved,
    onEditError,
    onProjectMutated,
    onOpenMemory,
    onEditorGate,
    onOwnerGate,
    onActionError,
    onActivate,
    onOpenSideChat,
    onCloseSideChat,
    onClose,
    onAskInSideChat,
    incomingExcerpt,
    onIncomingExcerptAdded,
}: Props) {
    const t = useTranslations();
    const router = useRouter();
    const { user, authLoading } = useAuth();
    const { profile } = useUserProfile();
    const username =
        profile?.displayName?.trim() || user?.email?.split("@")[0] || "there";

    const activeChatIdRef = useRef(activeChatId);
    useLayoutEffect(() => {
        activeChatIdRef.current = activeChatId;
    }, [activeChatId]);
    const [chatTitle, setChatTitle] = useState<string | null>(null);
    const [chatTitleEdit, setChatTitleEdit] = useState<{
        chatId: string;
        title: string;
    } | null>(null);
    const editingChatTitle =
        chatTitleEdit?.chatId === activeChatId ? chatTitleEdit : null;
    const [chatLoaded, setChatLoaded] = useState(false);
    const [deletingChat, setDeletingChat] = useState(false);
    const [composerResetKey, setComposerResetKey] = useState(0);
    const [chatDragOver, setChatDragOver] = useState(false);
    const panelRef = useRef<HTMLDivElement>(null);
    const chatInputRef = useRef<ChatInputHandle | null>(null);
    const messagesContainerRef = useRef<HTMLDivElement>(null);
    const latestUserMessageRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(
        ref,
        () => ({ addDoc: (document) => chatInputRef.current?.addDoc(document) }),
        [],
    );

    const {
        setCurrentChatId,
        newChatMessages,
        setNewChatMessages,
        renameChat: renameChatInHistory,
    } = useChatHistoryContext();
    // A skill hands its first message to the primary chat only.
    const [initialMessages] = useState<Message[]>(
        isSideChat ? [] : (newChatMessages ?? []),
    );
    const [chatModel, setChatModel] = useState<string | null | undefined>(
        initialMessages.length > 0
            ? (initialMessages[0]?.model ?? null)
            : undefined,
    );
    const [chatReasoningLevel, setChatReasoningLevel] = useState<
        NonNullable<Message["reasoning"]> | null | undefined
    >(
        initialMessages.length > 0
            ? (initialMessages[0]?.reasoning ?? null)
            : undefined,
    );
    const {
        messages,
        rejectedApiKey,
        dismissInvalidApiKey,
        isResponseLoading,
        handleChat,
        setMessages,
        cancel,
        detach,
        resetChat,
    } = useAssistantChat({
        initialMessages,
        onChatCreated: adoptChat,
        chatId: activeChatId || undefined,
        projectId,
        tracksCurrentChat: !isSideChat,
    });
    const reviewRefsOf = useChatReviewRefs(
        activeChatId || undefined,
        messages,
        isResponseLoading,
    );
    useChatEditCardsReader(activeChatId || undefined);
    // LiTT training: private notes beside the pasante's own messages.
    const trainingNotes = matchTrainingNotes(
        messages,
        useTrainingTurnNotes(
            activeChatId || undefined,
            isResponseLoading,
            getTrainingTurnNotes,
        ),
    );
    // LiTT training: a junior's conclusions and their sources, under each answer.
    const trainingBacking = useWebTrainingBacking({
        chatId: activeChatId || undefined,
        projectId,
        isResponseLoading,
    });
    // The model is what we asked for, so it identifies whose key was rejected.
    const rejectedKeyProvider = rejectedApiKey?.model
        ? getModelProvider(rejectedApiKey.model)
        : null;

    // Server ladder: writing to a project chat needs content.edit on the
    // project.
    //
    // While the project, chat owner, or session is loading, access is unknown,
    // and unknown is neither a licence nor a refusal. Treating it as a licence
    // left a viewer typing into a live composer for the whole load window;
    // treating it as a refusal flashed the read-only placeholder at people who
    // do have edit access. So the composer is not rendered at all until all
    // three inputs resolve — the message shimmer stands in for the whole
    // surface, and what appears afterwards is already correct.
    const projectRole = roleFromLoaded(project);
    const canEditContent = can(projectRole, "content.edit");
    // There is no creator exception on a PROJECT chat. The server derives the
    // caller's whole standing here from the project role
    // (ensureSharedRowAccess): content.edit to write, access.manage to rename, and
    // container.delete to delete. Adding "…or I started this thread" to the
    // client made all three gates disagree with the server in both
    // directions — an editor who created the chat was offered a Delete that
    // came back 403, and a viewer demoted after starting a thread kept a live
    // composer on it. The ladder is the only answer this panel asks for.
    //
    // Three answers, not two — the same tri-state the standalone chat page
    // adopted. `can(null, …)` is false, and false here is a SENTENCE: the
    // composer reads "Viewing only — sending needs edit access". A project
    // owner opening their own chat cold saw that accusation for the length of
    // GET /projects/:id. `null` keeps the composer closed while we wait
    // without asserting anything about who the reader is.
    const canSendChat = projectRole === null ? null : canEditContent;
    const canDeleteChat = can(projectRole, "container.delete");
    const canRenameChat = can(projectRole, "access.manage");
    const composerReady = chatLoaded && projectLoaded && !authLoading;
    const pendingInitialUserMessageRef = useRef<Message | null>(
        initialMessages.length === 1 && initialMessages[0].role === "user"
            ? initialMessages[0]
            : null,
    );

    const hasAutoSent = useRef(false);
    const hasInitialScrolled = useRef(false);
    // The thread reserves the composer's real height and fades under it.
    const { composerRef, bottomPadding, fadeHeight } = useComposerInset(
        DEFAULT_ASSISTANT_BOTTOM_PADDING,
    );
    const { minHeight, scrollLatestUserToTop } = useAssistantMessageLayout({
        containerRef: messagesContainerRef,
        userMessageRef: latestUserMessageRef,
        ready: chatLoaded,
        messageCount: messages.length,
        chatKey: activeChatId,
        bottomPadding,
        headerHeight: ASSISTANT_HEADER_HEIGHT,
    });

    useEffect(() => {
        setChatTitleEdit(null);
    }, [activeChatId]);

    // Whenever the assistant mutates project documents — creating a new
    // doc, creating a new version via edit_document, or replicating a doc —
    // tell the workspace so the explorer picks up the new/changed files
    // without a manual reload. Keyed by completed mutation events only, so
    // it refetches once the backend has finished persisting the change.
    const mutationSignature = useMemo(() => createProjectMutationSignature(), []);
    const projectMutationSignature = mutationSignature(messages);

    const reportedMutationSignature = useRef(projectMutationSignature);
    useEffect(() => {
        if (reportedMutationSignature.current === projectMutationSignature) {
            return;
        }
        reportedMutationSignature.current = projectMutationSignature;
        onProjectMutated();
    }, [projectMutationSignature, onProjectMutated]);

    useEffect(() => {
        if (!isSideChat) setCurrentChatId(activeChatId || null);
    }, [activeChatId, isSideChat, setCurrentChatId]);

    useEffect(() => {
        if (claimCreated(activeChatId)) {
            const firstUserMessage = messages.find(
                (message) => message.role === "user",
            );
            setChatModel(firstUserMessage?.model ?? null);
            setChatReasoningLevel(firstUserMessage?.reasoning ?? null);
            return;
        }
        let cancelled = false;
        setChatLoaded(false);
        setChatTitle(null);
        setChatModel(undefined);
        setChatReasoningLevel(undefined);
        setMessages([]);
        hasInitialScrolled.current = false;

        if (!activeChatId) {
            setChatLoaded(true);
            return () => {
                cancelled = true;
            };
        }

        loadAssistantChat(activeChatId)
            .then(({ chat, messages: loaded }) => {
                if (cancelled) return;
                setChatTitle(chat.title);
                setChatModel(chat.model ?? null);
                setChatReasoningLevel(chat.reasoning_level ?? null);
                setMessages(loaded);
                setProjectChats((current) => {
                    if (!current) return current;
                    const nextChat = { ...chat, project_id: projectId };
                    return current.some((entry) => entry.id === chat.id)
                        ? current.map((entry) =>
                              entry.id === chat.id ? nextChat : entry,
                          )
                        : [nextChat, ...current];
                });
            })
            .catch(() => {
                if (cancelled) return;
                // A chat that cannot be shown gives way: the side chat to a
                // new one in place, the primary to the project's chat list.
                if (isSideChat) openChat("");
                else router.replace(`/projects/${projectId}/assistant`);
            })
            .finally(() => {
                if (!cancelled) setChatLoaded(true);
            });

        return () => {
            cancelled = true;
        };
    }, [activeChatId]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const match = chats.find((chat) => chat.id === activeChatId);
        if (match?.title) setChatTitle(match.title);
    }, [activeChatId, chats]);

    useEffect(() => {
        const pendingMessage = pendingInitialUserMessageRef.current;
        if (
            pendingMessage &&
            !hasAutoSent.current &&
            !isResponseLoading &&
            messages.length === 1
        ) {
            hasAutoSent.current = true;
            pendingInitialUserMessageRef.current = null;
            setNewChatMessages(null);
            void handleChat(pendingMessage);
        }
    }, [messages.length, isResponseLoading, handleChat, setNewChatMessages]);

    useEffect(() => {
        const last = messages[messages.length - 1];
        if (last?.role === "user") return scrollLatestUserToTop();
    }, [messages, scrollLatestUserToTop]);

    useEffect(() => {
        if (!chatLoaded || hasInitialScrolled.current || messages.length === 0)
            return;
        const container = messagesContainerRef.current;
        const el = latestUserMessageRef.current;
        if (!container || !el) return;
        return scrollLatestUserToTop("auto", () => {
            hasInitialScrolled.current = true;
        });
    }, [activeChatId, chatLoaded, messages.length, scrollLatestUserToTop]);

    useEffect(() => {
        if (chatLoaded && isResponseLoading) return scrollLatestUserToTop();
    }, [chatLoaded, isResponseLoading, scrollLatestUserToTop]);

    // The composer mounts once the role is known; the passage waits for it.
    const addedExcerptIdRef = useRef<number | null>(null);
    useEffect(() => {
        const input = chatInputRef.current;
        if (!incomingExcerpt || !input || canSendChat !== true) return;
        if (addedExcerptIdRef.current === incomingExcerpt.id) return;
        addedExcerptIdRef.current = incomingExcerpt.id;
        input.addExcerpt(incomingExcerpt.excerpt);
        onIncomingExcerptAdded?.();
    }, [incomingExcerpt, canSendChat, composerReady, onIncomingExcerptAdded]);

    const handleSubmit = useCallback(
        (message: Message, options?: Parameters<typeof handleChat>[1]) => {
            if (!displayedDoc) return handleChat(message, options);
            return handleChat(message, { ...options, displayedDoc });
        },
        [displayedDoc, handleChat],
    );

    const handleChatDrop = (event: React.DragEvent) => {
        if (!isChatAttachmentDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        setChatDragOver(false);
        const docId = event.dataTransfer.getData("application/mike-doc");
        if (!docId) {
            const files = Array.from(event.dataTransfer.files);
            if (files.length > 0) chatInputRef.current?.addFiles(files);
            return;
        }
        const doc = project?.documents?.find((d) => d.id === docId);
        if (doc) chatInputRef.current?.addDoc(doc);
    };

    // ── Chat actions ──────────────────────────────────────────────────────────
    function navigateToChat(nextChatId: string) {
        onClearResponseStatus(nextChatId);
        if (nextChatId === activeChatId) return;
        // Leaving a thread is not Stop: detach so the answer still finishes
        // and is persisted server-side, instead of being cut to
        // "Cancelled by user." in the chat the user just left.
        detach();
        openChat(nextChatId);
    }

    function handleNewChat() {
        if (!canEditContent) {
            if (project) onEditorGate(t("projects.createAChat"));
            return;
        }
        resetChat();
        openChat("");
        setComposerResetKey((current) => current + 1);
    }

    async function handleDeleteChat() {
        if (!activeChatId) return;
        if (!canDeleteChat) {
            // Only accuse somebody of lacking a role once we know they do:
            // `projectRole` is null for the whole load window, and a refusal
            // popup raised then is a guess.
            if (projectRole) onOwnerGate(t("projects.deleteThisChat"));
            return;
        }
        setDeletingChat(true);
        try {
            await deleteChat(activeChatId);
            if (isSideChat) {
                resetChat();
                openChat("");
                setProjectChats((current) =>
                    current
                        ? current.filter((chat) => chat.id !== activeChatId)
                        : current,
                );
            } else {
                router.push(`/projects/${projectId}/assistant`);
            }
        } catch (error) {
            // Without this the refusal was an unhandled rejection and the
            // panel just sat there, indistinguishable from a slow delete.
            onActionError({
                title: t("projects.chatNotDeleted"),
                message: userFacingApiError(
                    error,
                    t("projects.theChatCouldNotBe"),
                ),
            });
        } finally {
            setDeletingChat(false);
        }
    }

    async function handleRenameChat(nextTitle?: string) {
        if (!activeChatId) return;
        if (!canRenameChat) {
            if (projectRole) onOwnerGate(t("projects.renameThisChat"));
            return;
        }
        if (nextTitle === undefined) {
            setChatTitleEdit({
                chatId: activeChatId,
                title: chatTitle ?? t("projects.newChat"),
            });
            return;
        }
        setChatTitleEdit(null);
        const trimmed = nextTitle.trim();
        if (!trimmed || trimmed === chatTitle) return;
        const previousTitle = chatTitle;
        const previousUpdatedAt = chats.find(
            (chat) => chat.id === activeChatId,
        )?.updated_at;
        setChatTitle(trimmed);
        setProjectChats((current) =>
            touchChatActivity(
                (current ?? []).map((chat) =>
                    chat.id === activeChatId
                        ? { ...chat, title: trimmed }
                        : chat,
                ),
                activeChatId,
            ),
        );
        try {
            await renameChatInHistory(activeChatId, trimmed);
        } catch (error) {
            // ChatHistoryContext rethrows so the calling surface can speak.
            // Unhandled, the header title stayed changed while the switcher
            // row snapped back — the user saw two different titles and no
            // reason for either.
            if (activeChatIdRef.current === activeChatId) {
                setChatTitle((current) =>
                    current === trimmed ? previousTitle : current,
                );
            }
            setProjectChats((current) =>
                sortChatsByActivity(
                    (current ?? []).map((chat) =>
                        chat.id === activeChatId && chat.title === trimmed
                            ? {
                                  ...chat,
                                  title: previousTitle,
                                  updated_at: previousUpdatedAt,
                              }
                            : chat,
                    ),
                ),
            );
            onActionError({
                title: t("projects.chatNotRenamed"),
                message: userFacingApiError(
                    error,
                    t("projects.theChatCouldNotBe2"),
                ),
            });
        }
    }

    const isEditReloading = useCallback((id: string) => !!resolvingEdits[id], [resolvingEdits]);
    const resolvingDocumentIds = useMemo(() => new Set(Object.values(resolvingEdits)), [resolvingEdits]);
    const isDocReloading = useCallback((id: string) => resolvingDocumentIds.has(id), [resolvingDocumentIds]);

    const allChatMenuItems: ChatMenuItem[] = [];
    if (onOpenSideChat) {
        allChatMenuItems.push({
            id: "openSideChat",
            label: t("projects.openSideChat"),
            icon: MessageSquare,
            onSelect: onOpenSideChat,
        });
    }
    if (onCloseSideChat) {
        allChatMenuItems.push({
            id: "closeSideChat",
            label: t("projects.closeSideChat"),
            icon: X,
            onSelect: onCloseSideChat,
        });
    }
    allChatMenuItems.push(
        {
            id: "rename",
            label: t("projects.rename"),
            icon: Pencil,
            onSelect: () => void handleRenameChat(),
            disabled: !chatLoaded || !activeChatId || !canRenameChat,
        },
        {
            id: "memory",
            label: t("projects.memory"),
            icon: Brain,
            onSelect: onOpenMemory,
            disabled: !project,
        },
        {
            id: "delete",
            label: deletingChat ? t("projects.deleting") : t("projects.delete"),
            icon: Trash2,
            onSelect: () => void handleDeleteChat(),
            disabled: deletingChat || !chatLoaded || !activeChatId || !canDeleteChat,
            variant: "danger",
        },
    );
    const chatMenuItems = allChatMenuItems.filter((item) =>
        // Decide by id: labels are translated.
        isChatMenuItemVisible(item.id, { activeChatId, canRenameChat, canDeleteChat }),
    );

    return (
        <>
            <div
                ref={panelRef}
                data-chat-pane={isSideChat ? "side" : "primary"}
                data-skip-target={skipTarget || undefined}
                tabIndex={-1}
                style={
                    {
                        "--panel-width": `${width}px`,
                        "--chat-min": `${CHAT_MIN}px`,
                    } as CSSProperties
                }
                className={cn(
                    "relative flex w-full flex-col overflow-hidden",
                    WORKSPACE_PANEL_FOCUS_CLASS,
                    flexible
                        ? "min-w-0 flex-1 md:min-w-(--chat-min)"
                        : "shrink-0 md:w-(--panel-width)",
                    roundedClassName,
                    LIQUID_GLASS_FLAT_CLASS,
                    className,
                )}
                onPointerDownCapture={onActivate}
                onFocusCapture={onActivate}
                onDragEnter={(event) => {
                    if (!isChatAttachmentDrag(event.dataTransfer)) return;
                    event.preventDefault();
                    if (isExternalFileDrag(event.dataTransfer)) {
                        setChatDragOver(true);
                    }
                }}
                onDragOver={(event) => {
                    if (!isChatAttachmentDrag(event.dataTransfer)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                    if (isExternalFileDrag(event.dataTransfer)) {
                        setChatDragOver(true);
                    }
                }}
                onDragLeave={(event) => {
                    if (
                        !event.currentTarget.contains(
                            event.relatedTarget as Node,
                        )
                    ) {
                        setChatDragOver(false);
                    }
                }}
                onDrop={handleChatDrop}
            >
                {chatDragOver && (
                    <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-surface-desk/50 backdrop-blur-md">
                        <p className="font-serif text-xl text-gray-900">
                            {t("projects.dropFilesHereToAddTo")}
                        </p>
                    </div>
                )}
                <div className="absolute inset-x-0 top-0 z-40">
                    <ChatPanelHeader
                        chats={chats}
                        currentChatId={activeChatId}
                        currentTitle={chatTitle}
                        loading={chatsLoading}
                        responseStatuses={responseStatuses}
                        hiddenChatId={hiddenChatId}
                        onClose={onClose}
                        newChatDisabled={!canEditContent}
                        onLoad={navigateToChat}
                        onNewChat={handleNewChat}
                        titleEdit={
                            editingChatTitle
                                ? {
                                      value: editingChatTitle.title,
                                      onChange: (title) =>
                                          setChatTitleEdit({
                                              ...editingChatTitle,
                                              title,
                                          }),
                                      onSave: () =>
                                          void handleRenameChat(
                                              editingChatTitle.title,
                                          ),
                                      onCancel: () => setChatTitleEdit(null),
                                  }
                                : undefined
                        }
                        actions={
                            <>
                                {/* «Pasante · Nivel N», as in the assistant's header: nothing for anybody else. */}
                                <TrainingRouteChip projectId={projectId} chatId={activeChatId} />
                                <HeaderActionsMenu
                                    triggerClassName="h-6 w-6"
                                    // One header menu at a time: opening the
                                    // chat history closes this, and the reverse.
                                    modal={false}
                                    onCloseAutoFocus={(event) => {
                                        if (editingChatTitle)
                                            event.preventDefault();
                                    }}
                                    items={chatMenuItems}
                                />
                            </>
                        }
                    />
                </div>
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 right-3 top-0 z-30 h-16 bg-gradient-to-b from-app-surface/85 via-app-surface/60 via-50% to-transparent"
                />
                {fadeHeight !== null && (
                    <div
                        aria-hidden="true"
                        data-slot="chat-composer-fade"
                        className="pointer-events-none absolute bottom-0 left-0 right-3 z-20"
                        style={{
                            height: fadeHeight,
                            background: composerFadeBackground("var(--app-surface)"),
                        }}
                    />
                )}

                {/* Messages / greeting / shimmer */}
                {!chatLoaded ? (
                    <div className="flex-1 space-y-4 px-4 pb-4 pt-16">
                        <div className="flex justify-end">
                            <div className="bg-gray-100 rounded-2xl p-4 w-3/4">
                                <div className="theme-shimmer h-3 bg-[length:200%_100%] animate-[shimmer_2s_ease-in-out_infinite] rounded w-full" />
                            </div>
                        </div>
                        <div className="space-y-2">
                            {[1, 2, 3].map((i) => (
                                <div
                                    key={i}
                                    className={`theme-shimmer h-3 bg-[length:200%_100%] animate-[shimmer_2s_ease-in-out_infinite] rounded ${i === 3 ? "w-4/6" : "w-full"}`}
                                />
                            ))}
                        </div>
                    </div>
                ) : messages.length === 0 ? (
                    <div className="flex-1 flex flex-col min-h-0">
                        <AssistantGreeting username={username} />
                    </div>
                ) : (
                    <div
                        ref={messagesContainerRef}
                        className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pt-[72px] md:space-y-8 md:pt-20"
                        style={{
                            paddingBottom: bottomPadding,
                            scrollbarGutter: "stable",
                        }}
                    >
                        {(() => {
                            const lastUserIdx = messages
                                .map((m) => m.role)
                                .lastIndexOf("user");
                            const lastAssistantIdx = messages
                                .map((m) => m.role)
                                .lastIndexOf("assistant");
                            // The message still waiting on the user's input
                            // or approval, if any.
                            const pendingAskInputIndex =
                                findPendingAskInput(messages)?.messageIndex ??
                                -1;
                            return messages.map((msg, i) =>
                                msg.role === "user" ? (
                                    <div
                                        key={i}
                                        ref={
                                            i === lastUserIdx
                                                ? latestUserMessageRef
                                                : null
                                        }
                                    >
                                        <UserMessage
                                            content={msg.content ?? ""}
                                            answerLost={msg.trainingAnswerLost === true}
                                            files={msg.files}
                                            skill={msg.skill}
                                            fromApp={msg.fromApp}
                                            onFileClick={(file) => {
                                                if (!file.document_id) return;
                                                onOpenDocument({
                                                    documentId:
                                                        file.document_id,
                                                    filename: file.filename,
                                                    versionId: null,
                                                    versionNumber: null,
                                                });
                                            }}
                                        />
                                    </div>
                                ) : (
                                    <Fragment key={i}>
                                    <AssistantMessage
                                        events={msg.events}
                                        isStreaming={
                                            i === messages.length - 1 &&
                                            isResponseLoading
                                        }
                                        awaitingInput={
                                            i === pendingAskInputIndex
                                        }
                                        isError={!!msg.error}
                                        trainingNote={trainingNotes.get(i - 1)}
                                        citations={msg.citations}
                                        reviewRefs={reviewRefsOf(msg)}
                                        findings={{ messageId: msg.id, persisted: true }}
                                        activeCitation={activeCitation}
                                        onCitationClick={onCitationClick}
                                        onOpenCitationSource={(citation) => {
                                            void onCitationClick(
                                                citation,
                                                false,
                                            );
                                        }}
                                        minHeight={
                                            i === lastAssistantIdx
                                                ? minHeight
                                                : "0px"
                                        }
                                        onEditViewClick={onEditViewClick}
                                        onEditResolveStart={onEditResolveStart}
                                        isEditReloading={isEditReloading}
                                        isDocReloading={isDocReloading}
                                        resolvedEditStatuses={
                                            resolvedEditStatuses
                                        }
                                        onOpenDocument={onOpenDocument}
                                        canEdit={canSendChat === true}
                                        onActivateDocument={onActivateDocument}
                                        onBeforeDocumentRestore={onBeforeDocumentRestore}
                                        onDocumentVersionRestored={onDocumentVersionRestored}
                                        onEditError={onEditError}
                                        onEditResolved={onEditResolved}
                                    />
                                        <BackingSlot
                                            backing={trainingBacking}
                                            messageId={msg.id}
                                        />
                                    </Fragment>
                                ),
                            );
                        })()}
                    </div>
                )}

                {/* ChatInput */}
                <ResponseSelectionMenuUI
                    canAsk={canSendChat === true}
                    scopeRef={panelRef}
                    onAskInSideChat={onAskInSideChat}
                    onAddExcerpt={(excerpt) =>
                        chatInputRef.current?.addExcerpt(excerpt)
                    }
                />
                {composerReady && (
                    <div className="absolute bottom-3 left-3 right-3 z-30">
                        <div className="pointer-events-none absolute -bottom-3 inset-x-0 z-0 h-7 bg-app-surface" />
                        <div
                            ref={composerRef}
                            data-slot="chat-composer"
                            className="relative z-20 w-full"
                        >
                            <ChatInputPrompt
                                messages={messages}
                                chatKey={activeChatId}
                                canSend={canSendChat}
                                chatLoading={!chatLoaded}
                                onSubmit={(response, content, files, onAccepted) =>
                                    handleSubmit(
                                        { role: "user", content, files },
                                        { askInputsResponse: response, onAccepted },
                                    )
                                }
                                onCancel={cancel}
                            >
                                <ChatInput
                                    trainingTurns
                                    stanceLater
                                    counterpartOffer={offersCounterpart(messages, trainingNotes, isResponseLoading)}
                                    stanceSkillRun={[...messages].reverse().find((entry) => entry.role === "user")?.skill !== undefined}
                                    key={`${activeChatId || "new"}:${composerResetKey}`}
                                    ref={chatInputRef}
                                    onSubmit={handleSubmit}
                                    onCancel={cancel}
                                    isLoading={isResponseLoading}
                                    chatKey={activeChatId}
                                    chatId={activeChatId}
                                    draftStore={draftStore}
                                    chatModel={chatModel}
                                    chatReasoningLevel={chatReasoningLevel}
                                    canSend={canSendChat}
                                    chatLoading={!chatLoaded}
                                    enableGlobalFileDrop={false}
                                    dropUploadsToProject={false}
                                    projectId={projectId}
                                    onDocumentClick={onDocClick}
                                    projectName={project?.name}
                                    projectCmNumber={project?.cm_number}
                                />
                            </ChatInputPrompt>
                        </div>
                    </div>
                )}
            </div>
            <ApiKeyMissingPopup
                open={rejectedApiKey !== null}
                title={t("projects.apiKeyRejected")}
                message={
                    rejectedKeyProvider
                        ? t("projects.namedApiKeyWasRejected", { provider: providerLabel(rejectedKeyProvider) })
                        : t("projects.thatApiKeyWasRejected")
                }
                onClose={dismissInvalidApiKey}
            />
        </>
    );
}
