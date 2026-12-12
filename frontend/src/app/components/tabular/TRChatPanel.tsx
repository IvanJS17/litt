"use client";

import { tableReadLabel } from "@/app/lib/tableReadLabel";
import { BackingSlot } from "@/app/components/training/criterion/BackingPanel";
import type { TrainingTurnMode } from "@mike/contracts";
import { TrainingResultStrip } from "../assistant/TrainingResultStrip";
import { useWebTrainingBacking } from "@/app/hooks/useWebTrainingBacking";
import { nextRevealLength } from "./tabularReveal";

import { useMarkdownCheckpoint } from "../assistant/message/markdownCheckpoint";
import { FindingsSlot } from "@/app/components/training/review/FindingsSlot";
import { splitTrainingFindings } from "@mike/client";
import { createCitationPreprocessor } from "../assistant/message/citationPreprocessor";
import {
    memo,
    useMemo,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Pencil, Trash2 } from "lucide-react";
import { CitationReviewHint, needsCitationReview } from "@/app/components/assistant/message/CitationReviewHint";
import { useDelayedReviewRefs } from "@/app/hooks/useDelayedReviewRefs";
import {
    streamTabularChat,
    streamTabularChatTurn,
    getTrainingTurnNotes,
    stopTabularChatTurn,
    getTabularChats,
    getTabularChatMessages,
    deleteTabularChat,
    renameTabularChat,
    tabularChatSelectionKey,
    mapTRMessages,
    type TRChat,
    type TRCitationAnnotation,
} from "@/app/lib/mikeApi";
import {
    isPanelDocument,
    type AssistantEvent,
    type Message,
} from "../shared/types";
import { ChatInput } from "../assistant/ChatInput";
import { PreResponseWrapper } from "../assistant/PreResponseWrapper";
import { ResponseStatus } from "../assistant/message/ResponseStatus";
import {
    DocReadBlock,
    EventBlock,
    ReasoningBlock,
    CitationsRecordedBlock,
} from "../assistant/message/EventBlocks";
import { readSseFrames } from "@/app/lib/sse";
import {
    citationsRecordedEvent,
    currentCitationSteps,
    isRecordingCitations,
    recordingCitationsEvent,
} from "@/app/lib/citationsRecorded";
import { chatRequestError } from "@/app/lib/assistantTurnStream";
import { restoreOptimisticallyDeletedRows } from "@/app/lib/optimisticRows";
import { notifyError, notifyInfo } from "@/app/lib/userFacingError";
import {
    chatChangedMessage,
    chatChangedTitle,
    turnInterruptedMessage,
    turnMayBeRunningMessage,
    checkHistoryLabel,
    errorFrameFailure,
    isUncertainDelivery,
    uncertainDeliveryError,
} from "@/app/lib/chatTurnFailure";
import { LIQUID_GLASS_FLAT_CLASS } from "@/app/components/ui/liquid-surface";
import { ChatPanelHeader } from "../shared/ChatPanelHeader";
import { HeaderActionsMenu } from "../shared/HeaderActionsMenu";
import { cn } from "@/app/lib/utils";
import { buildTabularChatHistory } from "@/app/lib/tabularChatHistory";
import {
    CitationPillUI,
    type TrainingNoteView,
    matchTrainingNotes,
    offersCounterpart,
    useTrainingTurnNotes,
    withSafeMarkdownImages,
} from "@mike/ui";
import { subscribeToTabularChatSettingsUpdates } from "@/app/lib/tabularChatSettingsEvents";
import { sortChatsByActivity, touchChatActivity } from "@/app/lib/chatActivity";
import { WarningPopup } from "../popups/WarningPopup";
import { ApiKeyMissingPopup } from "../popups/ApiKeyMissingPopup";
import {
    getModelProvider,
    providerLabel,
    type ModelProvider,
} from "@/app/lib/modelAvailability";
import { useTranslations } from "next-intl";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TRMessage {
    /**
     * Server id of the message: a saved user message (notes are matched on
     * it) or an assistant message (its accountability panel is found by it).
     */
    id?: string;
    role: "user" | "assistant";
    /** LiTT training: the approach this just-sent message went out with. */
    attempt?: string;
    /** LiTT training: this just-sent message asked for a hint or a counterparty round. */
    training_mode?: TrainingTurnMode;
    content: string;
    /** A message a connected app wrote: the app's name when it did (null when unknown). */
    fromApp?: { name: string | null };
    events?: AssistantEvent[];
    annotations?: TRCitationAnnotation[];
    /** Citation numbers the automatic check put in the low band («Revisar esta cita»). */
    reviewRefs?: readonly number[];
    isStreaming?: boolean;
    /**
     * This turn ended in a failure. Already-streamed text is kept, but the
     * bubble has to say the answer is unfinished — a half-written answer with
     * nothing after it reads as a complete one.
     */
    error?: string;
}

interface Props {
    reviewId: string;
    /** The project holding the review, if any (decides the training stage). */
    projectId?: string;
    reviewTitle?: string | null;
    projectName?: string | null;
    onCitationClick: (colIdx: number, rowIdx: number) => void;
    initialChatId?: string | null;
    onChatIdChange?: (chatId: string | null) => void;
    /**
     * Sending is member-tier server-side; false renders a read-only composer.
     *
     * `null` is the third answer — the review's role has not arrived yet. It
     * closes the composer like `false`, but ChatInput's placeholder stays
     * neutral instead of telling an owner they are "viewing only" for the
     * length of a fetch.
     */
    canSend?: boolean | null;
}

// ---------------------------------------------------------------------------
// Citation preprocessing (matches AssistantMessage.tsx pattern)
// ---------------------------------------------------------------------------

/** Stands in the text for a citation that could not be tied to a cell. */
const UNANCHORED_TOKEN = "§!§";

function preprocessTRCitations(
    text: string,
    annotations: TRCitationAnnotation[],
    citationsList: TRCitationAnnotation[],
): string {
    return text.replace(/\[(\d+(?:,\s*\d+)*)\]/g, (full, refsStr) => {
        const refs = (refsStr as string)
            .split(",")
            .map((s: string) => parseInt(s.trim(), 10));
        const tokens = refs.flatMap((ref: number) => {
            const ann = annotations.find((a) => a.ref === ref);
            // A citation no cell holds is never left as a raw «[n]»: the
            // answer says it could not be anchored (see UNANCHORED_TOKEN).
            if (!ann) return [`\`${UNANCHORED_TOKEN}\`\u200B`];
            const idx = citationsList.length;
            citationsList.push(ann);
            return [`\`§${idx}§\`\u200B`];
        });
        // One note per run of unresolved refs, however many were listed.
        return tokens.filter((token, i) => token !== `\`${UNANCHORED_TOKEN}\`\u200B` || tokens[i - 1] !== token).join("");
    });
}

// ---------------------------------------------------------------------------
// TRAssistantMessage
// ---------------------------------------------------------------------------

type TREventGroup =
    | { kind: "pre"; events: AssistantEvent[]; indices: number[] }
    | {
          kind: "content";
          event: Extract<AssistantEvent, { type: "content" }>;
          index: number;
      };

const EMPTY_TR_ANNOTATIONS: TRCitationAnnotation[] = [];

function TRAssistantMessage({
    msg,
    onCitationClick,
    reviewRefs,
}: {
    reviewRefs?: readonly number[];
    msg: TRMessage;
    onCitationClick: (colIdx: number, rowIdx: number) => void;
}) {
    const t = useTranslations();
    const annotations = msg.annotations ?? EMPTY_TR_ANNOTATIONS;
    const citationsList: TRCitationAnnotation[] = [];
    const events = msg.events ?? [];
    const lastContentIndex = events.findLastIndex(event => event.type === "content");
    const lastContent = events[lastContentIndex];
    // A review task's answer ends in a `litt-findings` block: it is taken out of
    // the text before anything reads it, and the card shows it in its place.
    const lastContentIsTail = !!msg.isStreaming && lastContentIndex === events.length - 1;
    const findingsView = splitTrainingFindings(lastContent?.type === "content" ? lastContent.text : "", { streaming: lastContentIsTail });
    const {richText, plainTail} = useMarkdownCheckpoint(findingsView.prose, lastContentIsTail);
    const processCitations = useMemo(() => createCitationPreprocessor(preprocessTRCitations), []);
    const processedTexts = events.map((event, index) => event.type === "content"
        ? processCitations(index, index === lastContentIndex ? richText : splitTrainingFindings(event.text).prose, annotations, citationsList) : "");

    // Group consecutive non-content events together so they share a single
    // PreResponseWrapper. Content events render between wrappers.
    const groups: TREventGroup[] = [];
    {
        let current: Extract<TREventGroup, { kind: "pre" }> | null = null;
        events.forEach((e, i) => {
            if (e.type === "content") {
                if (current) {
                    groups.push(current);
                    current = null;
                }
                groups.push({ kind: "content", event: e, index: i });
            } else {
                if (!current)
                    current = { kind: "pre", events: [], indices: [] };
                current.events.push(e);
                current.indices.push(i);
            }
        });
        if (current) groups.push(current);
    }

    const hasContentAfter = (groupIdx: number): boolean => {
        for (let i = groupIdx + 1; i < groups.length; i++) {
            const g = groups[i];
            if (g.kind === "content") return true;
        }
        return false;
    };

    // A cited document opens at the first cell that cites it.
    const citationSteps = currentCitationSteps(events);
    const openCitedCell = ({ ref }: { ref: number }) => {
        const cell = annotations.find((annotation) => annotation.ref === ref);
        return cell
            ? () => onCitationClick(cell.col_index, cell.row_index)
            : undefined;
    };

    const renderPreEvent = (
        event: AssistantEvent,
        index: number,
        allEvents: AssistantEvent[],
        key: number,
    ) => {
        const nextEvent = allEvents[index + 1];
        const showConnector =
            nextEvent !== undefined && nextEvent.type !== "content";

        if (event.type === "reasoning") {
            return (
                <ReasoningBlock
                    key={key}
                    text={event.text}
                    isStreaming={!!event.isStreaming && !!msg.isStreaming}
                    showConnector={showConnector}
                />
            );
        }
        if (event.type === "doc_read") {
            return (
                <DocReadBlock
                    key={key}
                    filename={tableReadLabel(event.filename, t)}
                    isStreaming={event.isStreaming}
                    showConnector={showConnector}
                    showFileIcon={false}
                />
            );
        }
        if (event.type === "citations_recorded") {
            return (
                <CitationsRecordedBlock
                    key={key}
                    refs={event.refs}
                    removedRefs={event.removed_refs}
                    sources={event.sources}
                    quotesNotFound={event.quotes_not_found}
                    rejected={event.rejected}
                    isStreaming={!!event.isStreaming}
                    interrupted={!!event.interrupted}
                    showConnector={showConnector}
                    openSource={source => citationSteps.get(source.ref) === event ? openCitedCell(source) : undefined}
                />
            );
        }
        if (event.type === "thinking") {
            return (
                <EventBlock key={key} showConnector={showConnector} isStreaming>
                    <span>{t("tabular.thinking")}</span>
                </EventBlock>
            );
        }
        return null;
    };


    return (
        <div className="text-gray-900 font-serif">
            <ResponseStatus
                status={
                    msg.error ? "error" : msg.isStreaming ? "active" : null
                }
            />
            {groups.length > 0 && (
                <div className="flex flex-col gap-2.5">
                    {groups.map((g, gIdx) => {
                        if (g.kind === "content") {
                            return <div key={g.index}>
                                <TRMarkdown text={processedTexts[g.index]} citationsList={citationsList} onCitationClick={onCitationClick} reviewRefs={reviewRefs} />
                                {g.index === lastContentIndex && plainTail && <span className="whitespace-pre-wrap">{plainTail}</span>}
                                {g.index === lastContentIndex && findingsView.state !== "none" && (
                                    <FindingsSlot view={findingsView} messageId={msg.id} persisted isStreaming={lastContentIsTail} className="mt-3" />
                                )}
                            </div>;
                        }
                        const subsequentContent = hasContentAfter(gIdx);
                        // "Working" while at least one event in *this*
                        // wrapper is actively streaming. Gaps between real
                        // events are bridged by `pushThinkingPlaceholder`
                        // so this check stays continuously true through
                        // the whole pre-content phase.
                        const wrapperIsStreaming = g.events.some(
                            (event) =>
                                "isStreaming" in event && !!event.isStreaming,
                        );
                        return (
                            <PreResponseWrapper
                                key={`p-${g.indices[0]}`}
                                stepCount={g.events.length}
                                shouldMinimize={subsequentContent}
                                isStreaming={wrapperIsStreaming}
                            >
                                {g.events.map((event, i) =>
                                    renderPreEvent(
                                        event,
                                        i,
                                        g.events,
                                        g.indices[i],
                                    ),
                                )}
                            </PreResponseWrapper>
                        );
                    })}
                </div>
            )}
            {msg.error ? (
                <p className="mt-2 text-sm leading-6 text-red-700">
                    {msg.error}
                </p>
            ) : null}
        </div>
    );
}

const TRMarkdown = memo(function TRMarkdown({text, citationsList, onCitationClick, reviewRefs}: {
    reviewRefs?: readonly number[];
    text: string;
    citationsList: TRCitationAnnotation[];
    onCitationClick: (column: number, row: number) => void;
}) {
    const t = useTranslations();
    return (
        <div
            className="prose prose-sm max-w-none text-sm leading-relaxed"
        >
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={withSafeMarkdownImages<Components>({
                    p: ({ node, ...props }) => (
                        <p className="mb-2 leading-6" {...props} />
                    ),
                    ul: ({ node, ...props }) => (
                        <ul
                            className="list-disc list-outside mb-2 pl-4"
                            {...props}
                        />
                    ),
                    ol: ({ node, ...props }) => (
                        <ol
                            className="list-decimal list-outside mb-2 pl-4"
                            {...props}
                        />
                    ),
                    li: ({ node, ...props }) => (
                        <li className="mb-0.5 leading-6" {...props} />
                    ),
                    strong: ({ node, ...props }) => (
                        <strong className="font-semibold" {...props} />
                    ),
                    code: ({ children }) => {
                        const codeText = String(children);
                        if (codeText === UNANCHORED_TOKEN) {
                            return (
                                <span className="text-xs text-gray-500">
                                    {t("assistant.citationSources.unanchored")}
                                </span>
                            );
                        }
                        const citMatch = codeText.match(/^§(\d+)§$/);
                        if (citMatch) {
                            const idx = parseInt(citMatch[1]);
                            const cit = citationsList[idx];
                            if (cit) {
                                return (
                                    <>
                                    <CitationPillUI
                                        onClick={() =>
                                            onCitationClick(
                                                cit.col_index,
                                                cit.row_index,
                                            )
                                        }
                                        title={`${cit.col_name} · ${cit.doc_name.replace(/\.[^.]+$/, "")}`}
                                        aria-label={t("assistant.citationVerification.citationRef", {
                                            ref: cit.ref,
                                            unverified: String(cit.verified === false),
                                        })}
                                        className="mx-0.5 align-super"
                                    >
                                        {cit.ref}
                                    </CitationPillUI>
                                    {needsCitationReview(reviewRefs, cit.ref) && (
                                        <CitationReviewHint citationRef={cit.ref} />
                                    )}
                                    </>
                                );
                            }
                        }
                        return (
                            <code className="bg-gray-100 px-1 py-0.5 rounded text-xs font-mono">
                                {children}
                            </code>
                        );
                    },
                })}
            >
                {text}
            </ReactMarkdown>
        </div>
    );
}, (previous, next) => previous.text === next.text && previous.onCitationClick === next.onCitationClick && previous.reviewRefs === next.reviewRefs && previous.citationsList.length === next.citationsList.length && previous.citationsList.every((value, index) => value === next.citationsList[index]));

// ---------------------------------------------------------------------------
// MessageBubble
// ---------------------------------------------------------------------------

export const TRMessageBubble = memo(function MessageBubble({
    msg,
    trainingNote,
    onCitationClick,
    reviewRefs,
}: {
    reviewRefs?: readonly number[];
    msg: TRMessage;
    trainingNote?: TrainingNoteView;
    onCitationClick: (colIdx: number, rowIdx: number) => void;
}) {
    const t = useTranslations();
    if (msg.role === "user") {
        return (
            <div className="flex flex-col items-end gap-2">
                <div className="max-w-[90%] rounded-md bg-gray-100 px-3 py-2 text-xs text-gray-800 whitespace-pre-wrap">
                    {msg.content}
                </div>
                {msg.fromApp && (
                    <p className="max-w-[90%] break-words text-right text-xs text-gray-500">
                        {msg.fromApp.name
                            ? t("shared.sidebarChatItem.fromApp", { app: msg.fromApp.name })
                            : t("assistant.userMessage.fromUnnamedApp")}
                    </p>
                )}
            </div>
        );
    }
    return (
        <>
            <TRAssistantMessage msg={msg} onCitationClick={onCitationClick} reviewRefs={reviewRefs} />
            {/* LiTT training: the result of the question, after the answer. */}
            {trainingNote && (
                <TrainingResultStrip note={trainingNote} className="mt-3 w-full max-w-[90%]" />
            )}
        </>
    );
});

// ---------------------------------------------------------------------------
// Drip helpers
// ---------------------------------------------------------------------------

function findLastContentIndex(events: AssistantEvent[]): number {
    for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].type === "content") return i;
    }
    return -1;
}

const MESSAGE_TOP_INSET = 80;
const MESSAGE_GAP = 16;
const COMPOSER_GAP = 16;

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function TRChatPanel({
    reviewId,
    projectId,
    reviewTitle,
    projectName,
    onCitationClick,
    initialChatId,
    onChatIdChange,
    canSend = true,
}: Props) {
    const t = useTranslations();
    const [chats, setChats] = useState<TRChat[]>([]);
    const [currentChatId, setCurrentChatId] = useState<string | null>(
        initialChatId ?? null,
    );
    const currentChatIdRef = useRef(currentChatId);
    const historyRequestGeneration = useRef(0);
    useLayoutEffect(() => {
        currentChatIdRef.current = currentChatId;
    }, [currentChatId]);
    const [chatResponseStatuses, setChatResponseStatuses] = useState<
        Record<string, "loading" | "complete">
    >({});
    const [currentChatTitle, setCurrentChatTitle] = useState<string | null>(
        null,
    );
    const [currentChatModel, setCurrentChatModel] = useState<
        string | null | undefined
    >(initialChatId ? undefined : null);
    const [currentChatReasoningLevel, setCurrentChatReasoningLevel] = useState<
        NonNullable<Message["reasoning"]> | null | undefined
    >(initialChatId ? undefined : null);
    const [messages, setMessages] = useState<TRMessage[]>([]);
    const [titleDraft, setTitleDraft] = useState<string | null>(null);
    const [isLoadingChats, setIsLoadingChats] = useState(true);
    const [isLoading, setIsLoading] = useState(false);
    const [isLoadingMessages, setIsLoadingMessages] = useState(false);
    const [messageLoadWarning, setMessageLoadWarning] = useState(false);
    const [rejectedApiKey, setRejectedApiKey] = useState<{
        provider: ModelProvider | null;
    } | null>(null);
    const [minHeight, setMinHeight] = useState("0px");
    const [messagesVisible, setMessagesVisible] = useState(false);
    const [panelWidth, setPanelWidth] = useState(380);
    const [isResizing, setIsResizing] = useState(false);
    const [inputHeight, setInputHeight] = useState(96);

    const resizeStartRef = useRef({ x: 0, width: 380 });
    const composerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isResizing) return;
        const MIN_WIDTH = 280;
        const MAX_WIDTH = 800;
        function onMove(e: MouseEvent) {
            const delta = resizeStartRef.current.x - e.clientX;
            setPanelWidth(
                Math.min(
                    MAX_WIDTH,
                    Math.max(MIN_WIDTH, resizeStartRef.current.width + delta),
                ),
            );
        }
        function onUp() {
            setIsResizing(false);
        }
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        return () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        };
    }, [isResizing]);

    useEffect(() => {
        const composer = composerRef.current;
        if (!composer) return;
        const updateHeight = () => {
            setInputHeight(composer.getBoundingClientRect().height);
        };
        updateHeight();
        const observer = new ResizeObserver(updateHeight);
        observer.observe(composer);
        window.addEventListener("resize", updateHeight);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", updateHeight);
        };
    }, []);

    const messagesContainerRef = useRef<HTMLDivElement>(null);
    const latestUserMessageRef = useRef<HTMLDivElement>(null);
    const abortRef = useRef<AbortController | null>(null);
    // Bumped whenever the message list stops belonging to the running stream
    // (new chat, loaded chat, new submit, unmount). The stream loop checks it
    // before writing, so an orphaned stream can't repaint someone else's chat.
    const streamGenerationRef = useRef(0);
    const hasScrolledRef = useRef(false);
    const scrollLatestUserToTop = useCallback((behavior: ScrollBehavior) => {
        const container = messagesContainerRef.current;
        const message = latestUserMessageRef.current;
        if (!container || !message) return;
        const messageTop =
            message.getBoundingClientRect().top -
            container.getBoundingClientRect().top +
            container.scrollTop;
        container.scrollTo({
            top: Math.max(0, messageTop - MESSAGE_TOP_INSET),
            behavior,
        });
    }, []);

    // Drip animation refs
    const dripIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const dripTargetRef = useRef<string>("");
    const dripDisplayLenRef = useRef<number>(0);
    const eventsRef = useRef<AssistantEvent[]>([]);
    // Where the panel is in the turn the server owns: which thread and run it
    // is reading, the sequence number of the last frame it applied, and
    // whether the server reported an error. A reconnect resumes from
    // `lastSeq + 1`; Stop needs `turnId`; the history list's status needs
    // `hadError`.
    type TurnCursor = {
        chatId: string | null;
        turnId: string | null;
        lastSeq: number;
        hadError: boolean;
    };
    const turnCursorRef = useRef<TurnCursor>({
        chatId: null,
        turnId: null,
        lastSeq: 0,
        hadError: false,
    });

    // Load existing chats from DB on mount
    useEffect(() => {
        const loadChats = () => {
            setIsLoadingChats(true);
            getTabularChats(reviewId)
                .then((loadedChats) => {
                    setChats(sortChatsByActivity(loadedChats));
                    if (!initialChatId) return;
                    const initialChat = loadedChats.find(
                        (chat) => chat.id === initialChatId,
                    );
                    setCurrentChatModel(initialChat?.model ?? null);
                    setCurrentChatReasoningLevel(
                        initialChat?.reasoning_level ?? null,
                    );
                })
                .catch((error) => {
                    if (initialChatId) {
                        setCurrentChatModel(null);
                        setCurrentChatReasoningLevel(null);
                    }
                    // Without this the chat menu just stays empty and the
                    // model/reasoning pickers silently fall back to defaults.
                    notifyError(error, {
                        action: t("tabular.loadYourChatHistory"),
                        dedupeKey: `tr-chats:${reviewId}`,
                        onRetry: loadChats,
                    });
                })
                .finally(() => setIsLoadingChats(false));
        };
        loadChats();
    }, [reviewId]); // eslint-disable-line react-hooks/exhaustive-deps -- initialChatId is the mount-time thread; live chat id changes must not refetch settings

    // ChatInput persists through UserProfileContext. Mirror successful saves
    // into this panel's chat cache so navigating away and back does not restore
    // the stale model/reasoning values fetched when the panel first mounted.
    useEffect(
        () =>
            subscribeToTabularChatSettingsUpdates((update) => {
                if (update.reviewId !== reviewId) return;
                setChats((current) =>
                    touchChatActivity(
                        current.map((chat) =>
                            chat.id === update.chatId
                                ? {
                                      ...chat,
                                      ...(update.model !== undefined
                                          ? { model: update.model }
                                          : {}),
                                      ...(update.reasoningLevel !== undefined
                                          ? {
                                                reasoning_level:
                                                    update.reasoningLevel,
                                            }
                                          : {}),
                                  }
                                : chat,
                        ),
                        update.chatId,
                    ),
                );
                if (update.chatId !== currentChatId) return;
                if (update.model !== undefined) {
                    setCurrentChatModel(update.model);
                }
                if (update.reasoningLevel !== undefined) {
                    setCurrentChatReasoningLevel(update.reasoningLevel);
                }
            }),
        [currentChatId, reviewId],
    );

    // History requests can finish out of order (including A → B → A). Only
    // the latest selection owns the transcript, loading state and warning.
    // Resolves to the stored rows when this request still owns the
    // transcript, or null when it failed or a newer selection replaced it.
    async function loadHistory(chatId: string) {
        const generation = ++historyRequestGeneration.current;
        setIsLoadingMessages(true);
        setMessageLoadWarning(false);
        try {
            const raw = await getTabularChatMessages(reviewId, chatId);
            if (generation === historyRequestGeneration.current) {
                setMessages(mapTRMessages(raw) as TRMessage[]);
                return raw;
            }
            return null;
        } catch {
            if (generation === historyRequestGeneration.current) {
                setMessageLoadWarning(true);
            }
            return null;
        } finally {
            if (generation === historyRequestGeneration.current) {
                setIsLoadingMessages(false);
            }
        }
    }

    // Load messages for an initial chat id (e.g. from URL). Cleanup also
    // retires a manually selected history request when the panel unmounts.
    useEffect(() => {
        if (initialChatId) void loadHistory(initialChatId);
        return () => {
            // Retire the latest request, including selections made since mount.
            // This ref is a counter, not a DOM node captured for cleanup.
            // eslint-disable-next-line react-hooks/exhaustive-deps
            historyRequestGeneration.current++;
        };
    }, [reviewId]); // eslint-disable-line react-hooks/exhaustive-deps

    // Fill in title once chats list arrives
    useEffect(() => {
        if (currentChatId && !currentChatTitle) {
            const chat = chats.find((c) => c.id === currentChatId);
            if (chat) setCurrentChatTitle(chat.title ?? null);
        }
    }, [chats, currentChatId, currentChatTitle]);

    // Emit currentChatId changes to parent
    const onChatIdChangeRef = useRef(onChatIdChange);
    useEffect(() => {
        onChatIdChangeRef.current = onChatIdChange;
    });
    useEffect(() => {
        onChatIdChangeRef.current?.(currentChatId);
    }, [currentChatId]);

    useEffect(() => {
        hasScrolledRef.current = false;
    }, [currentChatId]);

    // «Revisar esta cita»: the answer is shown before its automatic citation
    // check is stored, so the thread is read once or twice a few seconds after
    // an answer with citations ends, and only the refs are taken from it.
    const [reviewWasLoading, setReviewWasLoading] = useState(isLoading);
    const [reviewFinished, setReviewFinished] = useState<string | null>(null);
    if (reviewWasLoading !== isLoading) {
        setReviewWasLoading(isLoading);
        const last = messages[messages.length - 1];
        if (reviewWasLoading && currentChatId && last?.role === "assistant" && last.id && last.annotations?.length) {
            setReviewFinished(`${currentChatId}:${last.id}`);
        }
    }
    const loadReviewRefs = useCallback(async () => {
        if (!currentChatId) return {};
        const raw = await getTabularChatMessages(reviewId, currentChatId);
        return Object.fromEntries(
            raw.flatMap((message) =>
                message.role === "assistant" && message.review_refs?.length
                    ? [[message.id, message.review_refs] as const]
                    : [],
            ),
        );
    }, [reviewId, currentChatId]);
    const freshReviewRefs = useDelayedReviewRefs(
        currentChatId && reviewFinished?.startsWith(`${currentChatId}:`) ? reviewFinished : null,
        loadReviewRefs,
    );
    // LiTT training: private notes beside the pasante's own messages.
    const trainingNotes = matchTrainingNotes(
        messages,
        useTrainingTurnNotes(currentChatId, isLoading, getTrainingTurnNotes),
    );
    // LiTT training: a junior's conclusions and their sources, under each answer.
    const trainingBacking = useWebTrainingBacking({
        chatId: currentChatId,
        projectId,
        isResponseLoading: isLoading,
    });
    const hasMessages = messages.length > 0;
    const userMessageCount = messages.filter(
        (message) => message.role === "user",
    ).length;
    useEffect(() => {
        if (isLoadingMessages) {
            hasScrolledRef.current = false;
            setMessagesVisible(false);
            return;
        }
        if (!hasMessages) {
            hasScrolledRef.current = false;
            setMessagesVisible(false);
        } else if (!hasScrolledRef.current) {
            if (
                userMessageCount >= 2 &&
                latestUserMessageRef.current &&
                messagesContainerRef.current
            ) {
                const timer = setTimeout(() => {
                    scrollLatestUserToTop("auto");
                    hasScrolledRef.current = true;
                    setMessagesVisible(true);
                }, 100);
                return () => clearTimeout(timer);
            } else {
                hasScrolledRef.current = true;
                setMessagesVisible(true);
            }
        }
        // Text chunks must not restart the positioning delay: a resumed stream
        // can otherwise keep the entire transcript at opacity: 0 until DONE.
    }, [
        hasMessages,
        userMessageCount,
        isLoadingMessages,
        currentChatId,
        scrollLatestUserToTop,
    ]);

    useLayoutEffect(() => {
        if (isLoadingMessages) return;
        const userEl = latestUserMessageRef.current;
        const containerEl = messagesContainerRef.current;
        if (!userEl || !containerEl) return;
        const composerSpace = Math.ceil(inputHeight + COMPOSER_GAP);
        setMinHeight(
            `${Math.max(
                0,
                containerEl.clientHeight -
                    MESSAGE_TOP_INSET -
                    userEl.offsetHeight -
                    MESSAGE_GAP -
                    composerSpace,
            )}px`,
        );
    }, [inputHeight, messages.length, isLoadingMessages, currentChatId]);

    useEffect(() => {
        setTitleDraft(null);
    }, [currentChatId]);

    // Resume on open. The chat list reports, per thread, the turn this
    // backend is still generating into it, so a panel that has just loaded —
    // a refresh, a second tab, or a thread opened from the list while its
    // answer runs elsewhere — attaches to it instead of showing a transcript
    // whose last answer is simply missing. The row is cleared as it is
    // claimed, so a later send into the same thread cannot re-trigger it.
    const resumeTurnRef = useRef(resumeTurn);
    useEffect(() => {
        resumeTurnRef.current = resumeTurn;
    });
    useEffect(() => {
        if (isLoadingChats || isLoadingMessages || isLoading) return;
        if (!currentChatId) return;
        const active = chats.find(
            (chat) => chat.id === currentChatId,
        )?.active_turn;
        if (!active) return;
        setChats((prev) =>
            prev.map((chat) =>
                chat.id === currentChatId
                    ? { ...chat, active_turn: null }
                    : chat,
            ),
        );
        void resumeTurnRef.current(currentChatId, active.id);
    }, [chats, currentChatId, isLoadingChats, isLoadingMessages, isLoading]);

    // ---- drip ----

    function stopDrip() {
        if (dripIntervalRef.current !== null) {
            clearInterval(dripIntervalRef.current);
            dripIntervalRef.current = null;
        }
    }

    // Detach whatever is still streaming from the message list: stop the
    // 16ms drip timer and retire the generation so the in-flight loop stops
    // writing into a list it no longer owns. Deliberately does NOT abort:
    // the answer belongs to the server now, so closing the panel or
    // switching chats simply stops watching it — the turn keeps generating
    // and is still there to reattach to. Only the Stop control ends it, and
    // it does so through the stop endpoint rather than by dropping a socket.
    function detachActiveStream() {
        streamGenerationRef.current += 1;
        stopDrip();
    }

    // This panel is conditionally mounted, so without a cleanup the drip
    // interval survives it.
    useEffect(() => detachActiveStream, []); // eslint-disable-line react-hooks/exhaustive-deps

    function updateLastContentEvent(
        prev: TRMessage[],
        text: string,
        isStreaming?: boolean,
    ): TRMessage[] {
        const updated = [...prev];
        const last = updated[updated.length - 1];
        if (last?.role !== "assistant") return prev;
        const evts = last.events ?? [];
        const idx = findLastContentIndex(evts);
        if (idx < 0) return prev;
        const newEvents = [...evts];
        newEvents[idx] = isStreaming
            ? { type: "content", text, isStreaming: true }
            : { type: "content", text };
        updated[updated.length - 1] = { ...last, events: newEvents };
        return updated;
    }

    // Mirror the dripped content text onto eventsRef.current so that any
    // subsequent setMessages built from a refsnapshot (pushEvent,
    // updateMatchingEvent, reasoning_*, etc.) doesn't wipe out the content
    // by replacing it with the stale empty placeholder.
    function syncDripIntoEventsRef(text: string, isStreaming: boolean) {
        const evts = eventsRef.current;
        const idx = findLastContentIndex(evts);
        if (idx < 0) return;
        const newEvents = [...evts];
        newEvents[idx] = isStreaming
            ? { type: "content", text, isStreaming: true }
            : { type: "content", text };
        eventsRef.current = newEvents;
    }

    function flushDrip() {
        stopDrip();
        const target = dripTargetRef.current;
        dripDisplayLenRef.current = target.length;
        syncDripIntoEventsRef(target, false);
        setMessages((prev) => updateLastContentEvent(prev, target));
    }

    function startDrip() {
        if (dripIntervalRef.current !== null) return;
        dripIntervalRef.current = setInterval(() => {
            const target = dripTargetRef.current;
            const displayLen = dripDisplayLenRef.current;
            if (displayLen >= target.length) {
                stopDrip();
                return;
            }
            const newLen = nextRevealLength(displayLen, target.length);
            dripDisplayLenRef.current = newLen;
            const slice = target.slice(0, newLen);
            syncDripIntoEventsRef(slice, true);
            setMessages((prev) => updateLastContentEvent(prev, slice, true));
        }, 16);
    }

    // ---- event helpers ----

    // Transient placeholder events that bridge the gap between real SSE
    // events so the PreResponseWrapper doesn't briefly flip to "Completed"
    // when one block ends before the next starts. Anytime a real event
    // arrives (or content begins streaming), drop them first.
    function isStreamingPlaceholder(e: AssistantEvent) {
        return e.type === "thinking" && !!e.isStreaming;
    }

    function finishStreamingSteps() {
        const before = eventsRef.current;
        if (!before.some(e => isStreamingPlaceholder(e) || isRecordingCitations(e))) return;
        const after = before.filter(e => !isStreamingPlaceholder(e)).map(e =>
            e.type === "citations_recorded" && e.isStreaming
                ? { ...e, isStreaming: false, interrupted: true } : e,
        );
        eventsRef.current = after;
        const snapshot = [...after];
        setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            if (last?.role === "assistant") {
                updated[updated.length - 1] = { ...last, events: snapshot };
            }
            return updated;
        });
    }

    function pushThinkingPlaceholder() {
        const events = eventsRef.current;
        const last = events[events.length - 1];
        // Don't stack placeholders back-to-back.
        if (last && isStreamingPlaceholder(last)) return;
        eventsRef.current = [
            ...events,
            { type: "thinking" as const, isStreaming: true },
        ];
        const snapshot = [...eventsRef.current];
        setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            if (last?.role === "assistant") {
                updated[updated.length - 1] = { ...last, events: snapshot };
            }
            return updated;
        });
    }

    function pushEvent(event: AssistantEvent) {
        // Drop any in-flight placeholder unless we're pushing one ourselves.
        let next = eventsRef.current;
        if (event.type !== "thinking") {
            next = next.filter((e) => !isStreamingPlaceholder(e));
        }
        eventsRef.current = [...next, event];
        const snapshot = [...eventsRef.current];
        setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            if (last?.role === "assistant") {
                updated[updated.length - 1] = { ...last, events: snapshot };
            }
            return updated;
        });
    }

    function updateMatchingEvent(
        predicate: (e: AssistantEvent) => boolean,
        updater: (e: AssistantEvent) => AssistantEvent,
    ) {
        const events = eventsRef.current;
        const idx = [...events]
            .map((_, i) => i)
            .reverse()
            .find((i) => predicate(events[i]));
        if (idx === undefined) return false;
        const newEvents = [...events];
        newEvents[idx] = updater(events[idx]);
        eventsRef.current = newEvents;
        const snapshot = [...newEvents];
        setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            if (last?.role === "assistant") {
                updated[updated.length - 1] = { ...last, events: snapshot };
            }
            return updated;
        });
        return true;
    }

    // ---- chat actions ----

    function handleNewChat() {
        historyRequestGeneration.current++;
        setIsLoadingMessages(false);
        setMessageLoadWarning(false);
        detachActiveStream();
        setIsLoading(false);
        currentChatIdRef.current = null;
        setCurrentChatId(null);
        setCurrentChatTitle(null);
        setCurrentChatModel(null);
        setCurrentChatReasoningLevel(null);
        setMessages([]);
    }

    async function handleDeleteChat(chatId: string) {
        // Everything the optimistic removal throws away, so a failed delete
        // can put the thread back instead of losing it from the menu.
        const snapshot = {
            chats,
            currentChatId,
            currentChatTitle,
            currentChatModel,
            currentChatReasoningLevel,
            messages,
        };
        setChats((prev) => prev.filter((c) => c.id !== chatId));
        const clearedActiveThread = chatId === currentChatId;
        if (clearedActiveThread) {
            historyRequestGeneration.current++;
            setIsLoadingMessages(false);
            setMessageLoadWarning(false);
            // Same exit as New chat / Load chat: retire the in-flight stream's
            // generation so its late events cannot land in the emptied list.
            detachActiveStream();
            setIsLoading(false);
            currentChatIdRef.current = null;
            setCurrentChatId(null);
            setCurrentChatTitle(null);
            setCurrentChatModel(null);
            setCurrentChatReasoningLevel(null);
            setMessages([]);
        }
        // Every thread switch (and every submit) bumps this, so it doubles
        // as "has the panel moved on since we emptied it?".
        const clearedGeneration = streamGenerationRef.current;
        try {
            await deleteTabularChat(reviewId, chatId);
        } catch (error) {
            // Put back only the thread that failed to delete: the list is
            // reloaded, renamed and appended to while this request is in
            // flight, and restoring the whole snapshot threw that away.
            setChats((current) =>
                restoreOptimisticallyDeletedRows(current, snapshot.chats, [
                    chatId,
                ]),
            );
            if (
                clearedActiveThread &&
                // Reopen the deleted thread only if the user has not since
                // opened another, started a new chat or sent a message —
                // re-seating these messages over that would lose their work.
                streamGenerationRef.current === clearedGeneration
            ) {
                currentChatIdRef.current = snapshot.currentChatId;
                setCurrentChatId(snapshot.currentChatId);
                setCurrentChatTitle(snapshot.currentChatTitle);
                setCurrentChatModel(snapshot.currentChatModel);
                setCurrentChatReasoningLevel(
                    snapshot.currentChatReasoningLevel,
                );
                setMessages(snapshot.messages);
            }
            notifyError(error, {
                action: t("tabular.deleteThisChat"),
                onRetry: () => {
                    void handleDeleteChat(chatId);
                },
            });
        }
    }

    async function handleRenameChat(chatId: string, title: string) {
        const previousTitle =
            chats.find((c) => c.id === chatId)?.title ?? null;
        setChats((prev) =>
            touchChatActivity(
                prev.map((c) => (c.id === chatId ? { ...c, title } : c)),
                chatId,
            ),
        );
        if (chatId === currentChatId) setCurrentChatTitle(title);
        try {
            await renameTabularChat(reviewId, chatId, title);
        } catch (error) {
            setChats((prev) =>
                prev.map((c) =>
                    c.id === chatId ? { ...c, title: previousTitle } : c,
                ),
            );
            if (chatId === currentChatId) setCurrentChatTitle(previousTitle);
            notifyError(error, {
                action: t("tabular.renameThisChat"),
                onRetry: () => {
                    void handleRenameChat(chatId, title);
                },
            });
        }
    }

    async function handleLoadChat(chatId: string) {
        detachActiveStream();
        setIsLoading(false);
        currentChatIdRef.current = chatId;
        setChatResponseStatuses((current) => {
            if (current[chatId] !== "complete") return current;
            const next = { ...current };
            delete next[chatId];
            return next;
        });
        const chat = chats.find((c) => c.id === chatId);
        setCurrentChatId(chatId);
        setCurrentChatTitle(chat?.title ?? null);
        setCurrentChatModel(chat?.model ?? null);
        setCurrentChatReasoningLevel(chat?.reasoning_level ?? null);
        setMessages([]);
        await loadHistory(chatId);
    }

    function handleCancel() {
        const cursor = turnCursorRef.current;
        const chatId = cursor.chatId ?? currentChatId;
        if (!chatId || !cursor.turnId) {
            // The turn has no server-side identity yet (its `chat_id` frame
            // has not arrived), so dropping this request is the only lever
            // there is — and it is still the whole cancellation, because the
            // server has nothing registered to keep generating.
            abortRef.current?.abort();
            return;
        }
        // Closing the socket is no longer how Stop works: it would detach
        // this panel and leave the server answering into the transcript.
        void stopTabularChatTurn(reviewId, chatId, cursor.turnId).catch(() => {
            // The server does not know this turn any more (another tab
            // stopped it, or the process restarted). Dropping our own
            // connection is all that is left to do.
            abortRef.current?.abort();
        });
    }

    /**
     * Attach to an answer the server is already generating into `chatId` — a
     * reload, a second tab, or this thread opened from the list while its
     * answer runs somewhere else.
     *
     * The stored transcript holds the user turn already and gains the
     * assistant row only once the turn finishes, so the placeholder belongs
     * after the loaded messages and the replay starts at frame 1. The stream
     * is opened BEFORE the placeholder is appended: a turn that ended in the
     * meantime answers 404, and the transcript that has just loaded is then
     * already complete.
     */
    /**
     * A notice raised for one turn may only act while the panel still shows
     * that turn's thread with nothing newer streaming in it.
     */
    function turnStillCurrent(gen: number, chatId: string | null) {
        return (
            streamGenerationRef.current === gen &&
            !abortRef.current &&
            currentChatIdRef.current === chatId
        );
    }

    /**
     * Re-read a thread after its stream broke, then re-attach to `turnId`
     * only if the stored transcript does not already hold it. The server
     * stores the answer under the turn's id once the run ends (the assistant
     * chat makes the same check in loadAssistantChat), and a finished run
     * can still replay with 200 for a retention window, so re-attaching
     * without this check would draw the answer twice.
     */
    async function recoverTurn(
        gen: number,
        chatId: string,
        turnId: string | null,
    ) {
        const stored = await loadHistory(chatId);
        if (!stored || !turnStillCurrent(gen, chatId) || !turnId) return;
        if (stored.some((row) => row.id === turnId)) return;
        await resumeTurn(chatId, turnId);
    }

    /** The uncertain-delivery action: refresh the list, then the thread. */
    async function checkChatHistory(gen: number, chatId: string | null) {
        try {
            if (streamGenerationRef.current !== gen || abortRef.current) return;
            const loaded = await getTabularChats(reviewId);
            if (streamGenerationRef.current !== gen || abortRef.current) return;
            setChats(sortChatsByActivity(loaded));
            if (!chatId || currentChatIdRef.current !== chatId) return;
            const active = loaded.find((chat) => chat.id === chatId)?.active_turn;
            await recoverTurn(gen, chatId, active?.id ?? null);
        } catch (error) {
            notifyError(error, { action: t("tabular.loadYourChatHistory") });
        }
    }

    async function resumeTurn(chatId: string, turnId: string) {
        const controller = new AbortController();
        const response = await streamTabularChatTurn({
            reviewId,
            chatId,
            turnId,
            from: 1,
            signal: controller.signal,
        }).catch(() => null);
        if (!response?.ok) {
            await response?.body?.cancel().catch(() => {});
            return;
        }

        detachActiveStream();
        const gen = streamGenerationRef.current;
        dripTargetRef.current = "";
        dripDisplayLenRef.current = 0;
        eventsRef.current = [];
        turnCursorRef.current = {
            chatId,
            turnId,
            lastSeq: 0,
            hadError: false,
        };
        setMessages((prev) => [
            ...prev,
            {
                id: turnId,
                role: "assistant",
                content: "",
                events: [],
                isStreaming: true,
            },
        ]);
        setIsLoading(true);
        abortRef.current = controller;

        await runTurn({
            gen,
            controller,
            settings: {
                model: currentChatModel ?? undefined,
                reasoning: currentChatReasoningLevel ?? undefined,
            },
            open: () => Promise.resolve(response),
        });
    }

    async function handleSubmit(
        message: Message,
        retry?: { transcript: TRMessage[]; chatId: string | null },
    ) {
        const trimmed = message.content.trim();
        if (!trimmed || isLoading) return;
        if (!message.model || !message.reasoning) return;
        setCurrentChatModel(message.model);
        setCurrentChatReasoningLevel(message.reasoning);

        // The transcript as it stood before this turn. Retry rewinds to it so
        // resending cannot duplicate the question or the failed answer.
        const transcriptBeforeSend = retry?.transcript ?? messages;
        // A hint on the first question already started this chat: the question goes into it.
        const targetChatId = retry ? retry.chatId : (currentChatId ?? message.chat_id ?? null);
        // Build messages array for backend (plain text history)
        const history = buildTabularChatHistory(transcriptBeforeSend);
        const allMessages = [...history, { role: "user", content: trimmed }];

        const userMsg: TRMessage = {
            role: "user",
            content: trimmed,
            ...(message.attempt ? { attempt: message.attempt } : {}),
            ...(message.training_mode ? { training_mode: message.training_mode } : {}),
        };
        const assistantMsg: TRMessage = {
            role: "assistant",
            content: "",
            events: [],
            isStreaming: true,
        };

        setMessages([...transcriptBeforeSend, userMsg, assistantMsg]);
        setIsLoading(true);

        setTimeout(() => {
            scrollLatestUserToTop("smooth");
        }, 50);

        detachActiveStream();
        const gen = streamGenerationRef.current;
        dripTargetRef.current = "";
        dripDisplayLenRef.current = 0;
        eventsRef.current = [];

        const controller = new AbortController();
        abortRef.current = controller;
        const cursor: TurnCursor = {
            chatId: targetChatId,
            turnId: null,
            lastSeq: 0,
            hadError: false,
        };
        turnCursorRef.current = cursor;
        // Re-send this exact turn from its toast. The cursor follows the chat
        // id the stream assigns, so a retry lands in the chat the first
        // attempt created; it refuses once the panel has moved on.
        const retryThisTurn = async () => {
            if (!turnStillCurrent(gen, cursor.chatId)) {
                notifyInfo(chatChangedTitle(), chatChangedMessage());
                return;
            }
            await handleSubmit(message, {
                transcript: transcriptBeforeSend,
                chatId: cursor.chatId,
            });
        };
        if (targetChatId) {
            // The history list shows this thread as answering, and moves it
            // to the top, from the moment the request leaves.
            setChatResponseStatuses((current) => ({
                ...current,
                [targetChatId]: "loading",
            }));
            setChats((current) => touchChatActivity(current, targetChatId));
        }
        await runTurn({
            gen,
            controller,
            settings: {
                model: message.model,
                reasoning: message.reasoning,
                retry: retryThisTurn,
            },
            open: () =>
                streamTabularChat(
                    reviewId,
                    allMessages,
                    targetChatId,
                    controller.signal,
                    { reviewTitle, projectName },
                    message.model,
                    message.reasoning,
                    message.attempt,
                    message.confidence,
                    message.training_mode,
                    message.message_kind,
                ),
        });
    }

    // ---- one turn, whichever response is carrying it ----

    /**
     * Apply one response's frames to this panel's state.
     *
     * Both ends of a turn go through here — the POST that starts it and the
     * GET that reattaches to it — which is why nothing below knows which one
     * it is reading. The cursor it keeps (the turn's id, and the last `id:`
     * line applied) is what a reconnect or a Stop needs afterwards.
     */
    type TurnSettings = {
        model: Message["model"];
        reasoning: Message["reasoning"];
        /** Re-send the turn; absent for a resumed turn, which has no request of its own. */
        retry?: () => Promise<void>;
    };

    async function consumeTurnStream(
        response: Response,
        gen: number,
        signal: AbortSignal,
        settings: TurnSettings,
        cursor: TurnCursor,
    ) {
        const { model, reasoning, retry } = settings;
        for await (const frame of readSseFrames(response, {
            signal,
            onEventId: (id) => {
                const seq = Number.parseInt(id, 10);
                if (Number.isFinite(seq)) cursor.lastSeq = seq;
            },
        })) {
                const data = frame as Record<string, unknown>;

                if (data.type === "chat_id") {
                    const newId = data.chatId as string;
                    // What a reconnect needs: which thread this is and which
                    // run inside it to reattach to.
                    cursor.chatId = newId;
                    if (typeof data.turnId === "string")
                        cursor.turnId = data.turnId;
                    // Handled before the ownership check below: even a stream
                    // another thread has since replaced still names a real
                    // chat that belongs in the list, and is still answering.
                    setChatResponseStatuses((current) => ({
                        ...current,
                        [newId]: "loading",
                    }));
                    setChats((prev) => {
                        const now = new Date().toISOString();
                        const next = prev.some((chat) => chat.id === newId)
                            ? prev
                            : [
                                  {
                                      id: newId,
                                      title: null,
                                      model: model ?? null,
                                      reasoning_level: reasoning ?? null,
                                      created_at: now,
                                      updated_at: now,
                                  },
                                  ...prev,
                              ];
                        return touchChatActivity(next, newId, now);
                    });
                    if (streamGenerationRef.current !== gen) continue;
                    currentChatIdRef.current = newId;
                    setCurrentChatId(newId);
                    // The run's id is the assistant message's id (as the
                    // reload above matches on): the answer's accountability
                    // panel looks for it, and shows once the server has
                    // saved the answer and written the check.
                    const answerId = cursor.turnId;
                    if (answerId)
                        setMessages((prev) => {
                            const last = prev[prev.length - 1];
                            if (last?.role !== "assistant" || last.id) return prev;
                            return [...prev.slice(0, -1), { ...last, id: answerId }];
                        });
                    continue;
                }
                if (data.type === "error") cursor.hadError = true;

                // Another chat owns the message list now — stop writing,
                // but keep draining: breaking out cancels the reader, which
                // closes the socket and makes the server persist a
                // truncated answer.
                if (streamGenerationRef.current !== gen) continue;

                try {
                        if (data.type === "cancelled") {
                            // Stop was pressed — in this panel or another
                            // tab. The server has already stored the partial
                            // answer and [DONE] follows immediately, so all
                            // that is left is to stop pretending to think.
                            finishStreamingSteps();
                            continue;
                        }

                        if (data.type === "chat_title") {
                            const { chatId, title } = data as {
                                chatId: string;
                                title: string;
                            };
                            setChats((prev) =>
                                touchChatActivity(
                                    prev.map((c) =>
                                        c.id === chatId ? { ...c, title } : c,
                                    ),
                                    chatId,
                                ),
                            );
                            setCurrentChatTitle(title);
                            continue;
                        }

                        if (data.type === "reasoning_delta") {
                            const text = data.text as string;
                            const events = eventsRef.current;
                            const last = events[events.length - 1];
                            if (
                                last?.type === "reasoning" &&
                                last.isStreaming
                            ) {
                                eventsRef.current = [
                                    ...events.slice(0, -1),
                                    {
                                        type: "reasoning" as const,
                                        text: last.text + text,
                                        isStreaming: true,
                                    },
                                ];
                            } else {
                                // New reasoning block — drop any bridging
                                // placeholder before it so the wrapper
                                // doesn't render both.
                                const cleaned = events.filter(
                                    (e) => !isStreamingPlaceholder(e),
                                );
                                eventsRef.current = [
                                    ...cleaned,
                                    {
                                        type: "reasoning" as const,
                                        text,
                                        isStreaming: true,
                                    },
                                ];
                            }
                            const snapshot = [...eventsRef.current];
                            setMessages((prev) => {
                                const updated = [...prev];
                                const last = updated[updated.length - 1];
                                if (last?.role === "assistant") {
                                    updated[updated.length - 1] = {
                                        ...last,
                                        events: snapshot,
                                    };
                                }
                                return updated;
                            });
                            continue;
                        }

                        if (data.type === "reasoning_block_end") {
                            const events = eventsRef.current;
                            const last = events[events.length - 1];
                            if (
                                last?.type === "reasoning" &&
                                last.isStreaming
                            ) {
                                eventsRef.current = [
                                    ...events.slice(0, -1),
                                    {
                                        type: "reasoning" as const,
                                        text: last.text,
                                    },
                                ];
                            }
                            const snapshot = [...eventsRef.current];
                            setMessages((prev) => {
                                const updated = [...prev];
                                const last = updated[updated.length - 1];
                                if (last?.role === "assistant") {
                                    updated[updated.length - 1] = {
                                        ...last,
                                        events: snapshot,
                                    };
                                }
                                return updated;
                            });
                            pushThinkingPlaceholder();
                            continue;
                        }

                        if (data.type === "content_delta") {
                            const text = data.text as string;
                            dripTargetRef.current += text;
                            const events = eventsRef.current;
                            const lastEvent = events[events.length - 1];
                            if (
                                lastEvent?.type !== "content" ||
                                !lastEvent.isStreaming
                            ) {
                                // Finalize any still-streaming reasoning
                                // event AND drop bridging placeholders so
                                // the wrapper transitions cleanly into
                                // content.
                                const finalized = events
                                    .filter((e) => !isStreamingPlaceholder(e))
                                    .map((e) =>
                                        e.type === "reasoning" && e.isStreaming
                                            ? {
                                                  type: "reasoning" as const,
                                                  text: e.text,
                                              }
                                            : e,
                                    );
                                eventsRef.current = [
                                    ...finalized,
                                    {
                                        type: "content" as const,
                                        text: "",
                                        isStreaming: true,
                                    },
                                ];
                                const snapshot = [...eventsRef.current];
                                setMessages((prev) => {
                                    const updated = [...prev];
                                    const last = updated[updated.length - 1];
                                    if (last?.role === "assistant") {
                                        updated[updated.length - 1] = {
                                            ...last,
                                            events: snapshot,
                                        };
                                    }
                                    return updated;
                                });
                            }
                            startDrip();
                            continue;
                        }

                        if (data.type === "case_opinions") {
                            pushEvent({
                                type: "case_opinions",
                                cluster_id:
                                    typeof data.cluster_id === "number"
                                        ? (data.cluster_id as number)
                                        : 0,
                                document: isPanelDocument(data.document)
                                    ? data.document
                                    : undefined,
                            });
                            continue;
                        }

                        if (data.type === "citations_recorded_start") {
                            pushEvent(recordingCitationsEvent());
                            continue;
                        }

                        if (data.type === "citations_recorded") {
                            const recorded = citationsRecordedEvent(data);
                            // Completes the step its start frame opened, or adds it.
                            if (
                                !updateMatchingEvent(
                                    isRecordingCitations,
                                    () => recorded,
                                )
                            ) {
                                pushEvent(recorded);
                            }
                            // The model writes the answer next.
                            pushThinkingPlaceholder();
                            continue;
                        }

                        if (data.type === "doc_read_start") {
                            pushEvent({
                                type: "doc_read",
                                filename: data.filename as string,
                                isStreaming: true,
                            });
                            continue;
                        }

                        if (data.type === "doc_read") {
                            updateMatchingEvent(
                                (e) =>
                                    e.type === "doc_read" &&
                                    e.filename === data.filename &&
                                    !!e.isStreaming,
                                (e) => ({ ...e, isStreaming: false }),
                            );
                            pushThinkingPlaceholder();
                            continue;
                        }

                        if (data.type === "error") {
                            if (data.code === "invalid_api_key") {
                                setRejectedApiKey({
                                    provider: model
                                        ? getModelProvider(model)
                                        : null,
                                });
                            }
                            // The server ends a failed turn with this frame
                            // and then `[DONE]`, so without the bubble error
                            // and the notice the answer just stops
                            // mid-sentence and looks finished.
                            const safeToDisplay = data.safe_to_display === true;
                            const failure = errorFrameFailure(
                                data.message,
                                safeToDisplay,
                                {
                                    code: data.code,
                                    requestId: data.request_id,
                                    reportingOwner: data.reporting_owner,
                                },
                            );
                            flushDrip();
                            finishStreamingSteps();
                            pushEvent({
                                type: "error",
                                message: failure.message,
                                ...(safeToDisplay
                                    ? { safe_to_display: true }
                                    : {}),
                                ...(data.code === "invalid_api_key"
                                    ? { code: "invalid_api_key" as const }
                                    : {}),
                            });
                            setMessages((prev) => {
                                const updated = [...prev];
                                const last = updated[updated.length - 1];
                                if (last?.role === "assistant") {
                                    // Partial content stays; the turn is
                                    // marked failed rather than erased.
                                    updated[updated.length - 1] = {
                                        ...last,
                                        isStreaming: false,
                                        error: failure.message,
                                    };
                                }
                                return updated;
                            });
                            // A rejected key is told by the key notice
                            // raised above; a second one would repeat it.
                            if (data.code !== "invalid_api_key") {
                                notifyError(failure, {
                                    action: t("tabular.getAResponse"),
                                    operation: "tabular.chat",
                                    dedupeKey: `tr-chat-error:${cursor.chatId ?? reviewId}`,
                                    onRetry: retry,
                                });
                            }
                            setIsLoading(false);
                            continue;
                        }

                        if (data.type === "citations") {
                            // The final frame ends the stream — scrub any
                            // lingering placeholders so they don't persist
                            // into the finalised message. Partial frames
                            // arrive as cite_sources records citations,
                            // before the answer.
                            if (data.status === "final") {
                                finishStreamingSteps();
                            }
                            const incoming = (data.citations ??
                                []) as TRCitationAnnotation[];
                            setMessages((prev) => {
                                const updated = [...prev];
                                const last = updated[updated.length - 1];
                                if (last?.role === "assistant") {
                                    updated[updated.length - 1] = {
                                        ...last,
                                        annotations: incoming,
                                    };
                                }
                                return updated;
                            });
                            continue;
                        }
                } catch (err) {
                    // One notice per stream: an event we could not apply means
                    // part of the answer is missing from the transcript, and
                    // the stream itself keeps going.
                    notifyError(err, {
                        action: t("tabular.showPartOfThisAnswer"),
                        dedupeKey: `tr-chat-frame:${gen}`,
                    });
                }
        }
    }

    /**
     * Read a turn to its end, rejoining the server's copy of it when the
     * connection drops.
     *
     * A dropped connection is no longer a cancellation — the answer is still
     * being generated on the server — so it is a transport failure to
     * recover from, by resuming at the frame after the last one applied. An
     * abort (the local Stop fallback) is never retried, and neither is a
     * turn the server no longer knows.
     */
    async function readTurn(args: {
        open: () => Promise<Response>;
        gen: number;
        signal: AbortSignal;
        settings: TurnSettings;
        cursor: TurnCursor;
        retries?: number;
    }) {
        const { cursor } = args;
        const retries = args.retries ?? 2;
        let response = await args.open();
        // Status, code and request id ride on the error so the toast can
        // classify the refusal (429, 5xx) like the assistant chat does.
        if (!response.ok) throw await chatRequestError(response);
        for (let attempt = 0; ; attempt += 1) {
            try {
                await consumeTurnStream(
                    response,
                    args.gen,
                    args.signal,
                    args.settings,
                    cursor,
                );
                return;
            } catch (error) {
                if (
                    (error instanceof Error && error.name === "AbortError") ||
                    args.signal.aborted ||
                    !cursor.chatId ||
                    !cursor.turnId ||
                    attempt >= retries
                ) {
                    throw error;
                }
                await new Promise((resolve) =>
                    setTimeout(resolve, 400 * (attempt + 1)),
                );
                if (args.signal.aborted) throw error;
                const resumed = await streamTabularChatTurn({
                    reviewId,
                    chatId: cursor.chatId,
                    turnId: cursor.turnId,
                    from: cursor.lastSeq + 1,
                    signal: args.signal,
                });
                if (!resumed.ok) {
                    await resumed.body?.cancel().catch(() => {});
                    throw error;
                }
                response = resumed;
            }
        }
    }

    /** The shared ending: finalise the message, or report the failure. */
    async function runTurn(args: {
        open: () => Promise<Response>;
        gen: number;
        controller: AbortController;
        settings: TurnSettings;
    }) {
        const { gen, controller } = args;
        // This turn's cursor, held here rather than re-read from the ref: a
        // later send replaces the ref while a superseded stream is still
        // being drained.
        const cursor = turnCursorRef.current;
        try {
            await readTurn({
                open: args.open,
                gen,
                signal: controller.signal,
                settings: args.settings,
                cursor,
            });
            const streamChatId = cursor.chatId;
            if (streamChatId) {
                setChats((current) =>
                    touchChatActivity(current, streamChatId),
                );
                setChatResponseStatuses((current) => {
                    if (
                        cursor.hadError ||
                        currentChatIdRef.current === streamChatId
                    ) {
                        if (!(streamChatId in current)) return current;
                        const next = { ...current };
                        delete next[streamChatId];
                        return next;
                    }
                    return { ...current, [streamChatId]: "complete" };
                });
            }
            if (streamGenerationRef.current !== gen) return;

            flushDrip();
            finishStreamingSteps();
            setMessages((prev) => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                if (last?.role === "assistant") {
                    updated[updated.length - 1] = {
                        ...last,
                        isStreaming: false,
                    };
                }
                return updated;
            });
        } catch (err: unknown) {
            const streamChatId = cursor.chatId;
            if (streamChatId) {
                setChatResponseStatuses((current) => {
                    if (!(streamChatId in current)) return current;
                    const next = { ...current };
                    delete next[streamChatId];
                    return next;
                });
            }
            // Superseded stream: the list it would repaint is someone
            // else's now.
            if (streamGenerationRef.current !== gen) return;

            const isAbort =
                controller.signal.aborted ||
                (err instanceof Error && err.name === "AbortError");
            // Once the server has named the turn it owns the run: it is still
            // generating or has stored the answer.
            const serverChatId = cursor.chatId;
            const serverTurnId = cursor.turnId;
            const uncertain =
                !isAbort &&
                isUncertainDelivery(err, Boolean(serverChatId && serverTurnId));
            stopDrip();
            finishStreamingSteps();
            setMessages((prev) => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                if (last?.role === "assistant") {
                    // Whatever arrived before the break is real answer text
                    // and stays on screen; only the streaming state is closed,
                    // and the bubble says it is unfinished once the notice is
                    // gone. A Stop is the user's own doing and is not marked.
                    updated[updated.length - 1] = {
                        ...last,
                        isStreaming: false,
                        ...(isAbort
                            ? {}
                            : {
                                  error: uncertain
                                      ? turnMayBeRunningMessage()
                                      : turnInterruptedMessage(),
                              }),
                    };
                }
                return updated;
            });
            if (isAbort) return;

            if (uncertain) {
                // The request may have stored the question and started a run
                // before the response was lost, so a re-send could ask twice.
                // Offer a history check instead.
                const chatKnown = serverChatId ?? currentChatIdRef.current;
                notifyError(uncertainDeliveryError(err), {
                    action: t("tabular.finishThisAnswer"),
                    dedupeKey: `tr-chat-stream:${reviewId}`,
                    actions: [
                        {
                            label: checkHistoryLabel(Boolean(chatKnown)),
                            onClick: () => checkChatHistory(gen, chatKnown),
                        },
                    ],
                });
                return;
            }

            // A named turn is recovered, never re-sent: re-sending would
            // store the question twice (and, while the run is alive, be
            // refused with 409 turn_in_progress after that insert). This
            // also gives a resumed turn, which has no request of its own to
            // re-send, a way back.
            const retry =
                serverChatId && serverTurnId
                    ? async () => {
                          if (!turnStillCurrent(gen, serverChatId)) {
                              notifyInfo(chatChangedTitle(), chatChangedMessage());
                              return;
                          }
                          await recoverTurn(gen, serverChatId, serverTurnId);
                      }
                    : args.settings.retry;
            notifyError(err, {
                action: t("tabular.finishThisAnswer"),
                fallback: `${turnInterruptedMessage()} Anything already shown is kept.`,
                dedupeKey: `tr-chat-stream:${reviewId}`,
                onRetry: retry,
            });
        } finally {
            if (streamGenerationRef.current === gen) setIsLoading(false);
            if (abortRef.current === controller) abortRef.current = null;
        }
    }

    // ---- render ----

    const lastUserIdx = messages.map((m) => m.role).lastIndexOf("user");
    const lastAssistantIdx = messages
        .map((m) => m.role)
        .lastIndexOf("assistant");

    return (
        <div
            style={
                {
                    "--tr-chat-panel-width": `${panelWidth}px`,
                } as CSSProperties
            }
            className={cn(
                "flex flex-col relative",
                // Mobile: replaces the table, filling the row minus margins.
                // md+: a hoja of its own beside the review's, as tall as it
                // is; the review's sheet leaves the 8px between them.
                "flex-1 min-h-0 min-w-0 mx-3 mb-3 md:flex-none md:w-[var(--tr-chat-panel-width)] md:my-3 md:ml-0 md:mr-3",
                "rounded-2xl",
                LIQUID_GLASS_FLAT_CLASS,
                "overflow-hidden",
            )}
        >
            {/* Resize handle */}
            <div
                onMouseDown={(e) => {
                    e.preventDefault();
                    resizeStartRef.current = {
                        x: e.clientX,
                        width: panelWidth,
                    };
                    setIsResizing(true);
                }}
                className={`absolute top-0 left-0 h-full w-1 cursor-col-resize z-20 transition-colors hidden md:block ${
                    isResizing
                        ? "bg-interactive"
                        : "bg-transparent hover:bg-interactive/60"
                }`}
            />
            {/* Header — fixed, overlaid on top of the messages */}
            <div className="absolute inset-x-0 top-0 z-10">
                <ChatPanelHeader
                    chats={chats}
                    currentChatId={currentChatId ?? ""}
                    currentTitle={currentChatTitle}
                    loading={isLoadingChats}
                    responseStatuses={chatResponseStatuses}
                    newChatDisabled={!canSend || isLoading}
                    onLoad={(chatId) => void handleLoadChat(chatId)}
                    onNewChat={handleNewChat}
                    titleEdit={
                        titleDraft !== null
                            ? {
                                  value: titleDraft,
                                  onChange: setTitleDraft,
                                  onSave: () => {
                                      const title = titleDraft.trim();
                                      setTitleDraft(null);
                                      if (
                                          currentChatId &&
                                          title &&
                                          title !== currentChatTitle
                                      ) {
                                          void handleRenameChat(
                                              currentChatId,
                                              title,
                                          );
                                      }
                                  },
                                  onCancel: () => setTitleDraft(null),
                              }
                            : undefined
                    }
                    actions={
                        currentChatId ? (
                            <HeaderActionsMenu
                                triggerClassName="h-6 w-6"
                                // One header menu at a time: opening the
                                // chat history closes this, and the reverse.
                                modal={false}
                                onCloseAutoFocus={(event) => {
                                    if (titleDraft !== null)
                                        event.preventDefault();
                                }}
                                items={[
                                    {
                                        label: t("tabular.rename"),
                                        icon: Pencil,
                                        onSelect: () =>
                                            setTitleDraft(
                                                currentChatTitle ?? t("tabular.newChat"),
                                            ),
                                        disabled:
                                            !canSend ||
                                            isLoadingChats ||
                                            isLoadingMessages ||
                                            isLoading,
                                    },
                                    {
                                        label: t("tabular.delete"),
                                        icon: Trash2,
                                        onSelect: () => {
                                            if (currentChatId)
                                                void handleDeleteChat(
                                                    currentChatId,
                                                );
                                        },
                                        disabled:
                                            !canSend ||
                                            isLoadingChats ||
                                            isLoadingMessages ||
                                            isLoading,
                                        variant: "danger",
                                    },
                                ]}
                            />
                        ) : null
                    }
                />
            </div>

            {/* Messages and loading skeleton share the spacer's top inset. */}
            <div
                ref={messagesContainerRef}
                className="tr-chat-message-fades flex-1 overflow-y-auto px-4 flex flex-col"
                style={{
                    paddingTop: MESSAGE_TOP_INSET,
                    paddingBottom: Math.ceil(inputHeight + COMPOSER_GAP),
                }}
            >
                {isLoadingMessages && (
                    <div className="flex flex-col gap-4">
                        <div className="flex justify-end">
                            <div className="bg-gray-100 rounded-2xl p-3 w-3/5">
                                <div className="theme-shimmer h-3 bg-[length:200%_100%] animate-[shimmer_2s_ease-in-out_infinite] rounded w-full" />
                            </div>
                        </div>
                        <div className="space-y-2">
                            {[1, 2, 3, 4].map((i) => (
                                <div
                                    key={i}
                                    className={`theme-shimmer h-3 bg-[length:200%_100%] animate-[shimmer_2s_ease-in-out_infinite] rounded ${i === 3 ? "w-5/6" : i === 4 ? "w-4/6" : "w-full"}`}
                                />
                            ))}
                        </div>
                    </div>
                )}
                {messages.length > 0 && (
                    <div
                        className="flex flex-col gap-4 transition-opacity duration-150"
                        style={{ opacity: messagesVisible ? 1 : 0 }}
                    >
                        {messages.map((msg, i) => (
                            <div
                                key={i}
                                ref={
                                    i === lastUserIdx
                                        ? latestUserMessageRef
                                        : null
                                }
                                style={
                                    i === lastAssistantIdx
                                        ? { minHeight }
                                        : undefined
                                }
                            >
                                <TRMessageBubble
                                    msg={msg}
                                    trainingNote={msg.role === "assistant" ? trainingNotes.get(i - 1) : undefined}
                                    onCitationClick={onCitationClick}
                                    reviewRefs={(msg.id ? freshReviewRefs[msg.id] : undefined) ?? msg.reviewRefs}
                                />
                                {msg.role === "assistant" && (
                                    <BackingSlot
                                        backing={trainingBacking}
                                        messageId={msg.id}
                                        className="mt-2 w-full max-w-[90%]"
                                    />
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Input */}
            <div
                ref={composerRef}
                className="absolute bottom-0 left-0 right-0 z-10 px-3 pb-3"
            >
                <ChatInput
                    onSubmit={(message) => void handleSubmit(message)}
                    onCancel={handleCancel}
                    isLoading={isLoading}
                    canSend={canSend}
                    hideAddDocButton
                    hideWorkflowButton
                    offerCredentialChoice={false}
                    trainingTurns
                    trainingKindSurface="tabular"
                    counterpartOffer={offersCounterpart(messages, trainingNotes, isLoading)}
                    projectId={projectId}
                    chatModel={currentChatModel}
                    chatReasoningLevel={currentChatReasoningLevel}
                    chatKey={
                        currentChatId
                            ? tabularChatSelectionKey(reviewId, currentChatId)
                            : null
                    }
                    // «Responder» names the chat's own id, not the draft key.
                    chatId={currentChatId}
                    tabularReviewId={reviewId}
                />
            </div>
            <WarningPopup
                open={messageLoadWarning}
                title={t("tabular.chatUnavailable")}
                message={t("tabular.thisChatsMessagesCouldNotBe")}
                onClose={() => setMessageLoadWarning(false)}
            />
            <ApiKeyMissingPopup
                open={rejectedApiKey !== null}
                title={t("tabular.apiKeyRejected")}
                message={
                    rejectedApiKey?.provider
                        ? t("tabular.namedApiKeyWasRejected", { provider: providerLabel(rejectedApiKey.provider) })
                        : t("tabular.thatApiKeyWasRejected")
                }
                onClose={() => setRejectedApiKey(null)}
            />
        </div>
    );
}
