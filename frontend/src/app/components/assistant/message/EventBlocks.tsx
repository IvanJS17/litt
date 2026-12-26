import { useMarkdownCheckpoint } from "./markdownCheckpoint";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { useReasoningDisclosure, DocEditBlockUI, DocFindBlockUI, DocReadBlockUI, withSafeMarkdownImages } from "@mike/ui";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Download, Loader2 } from "lucide-react";
import {
    EventDisclosureButton,
    EventLabel,
} from "@/app/components/assistant/message/EventDisclosure";
import { SkillSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { VersionChip } from "@/app/components/shared/VersionChip";
import { getTokenDownload } from "@/app/lib/mikeApi";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { notifyError } from "@/app/lib/userFacingError";
import { TrainingHeldNoteUI } from "@mike/ui";
import type { AssistantEvent } from "../../shared/types";
import { FileTypeIcon } from "../../shared/FileTypeIcon";
import { SourceTypeIcon } from "./CitationSources";
import { RESPONSE_GLASS_SURFACE, withoutMarkdownNode } from "./messageStyles";
import { useTranslations } from "next-intl";

const THINKING_PHRASE_KEYS = [
    "assistant.eventBlocks.thinking",
    "assistant.eventBlocks.pondering",
    "assistant.eventBlocks.analyzing",
    "assistant.eventBlocks.reviewing",
    "assistant.eventBlocks.reasoning",
] as const;

// ---------------------------------------------------------------------------
// Event block primitives
// ---------------------------------------------------------------------------

function EventConnector() {
    return (
        <div
            aria-hidden="true"
            data-slot="event-connector"
            className="absolute w-[1px] bg-gray-300 top-[14px] left-[3px] translate-x-[-50%] h-[calc(100%+10px)]"
        />
    );
}

export function EventBlock({
    showConnector,
    isStreaming,
    dotColor = "green",
    children,
}: {
    showConnector?: boolean;
    isStreaming?: boolean;
    dotColor?: "green" | "gray" | "red";
    children: ReactNode;
}) {
    const dotColorClass =
        dotColor === "green"
            ? "bg-green-400 shadow-[0_1px_3px_rgba(21,26,38,0.15)]"
            : dotColor === "red"
              ? "bg-red-400 shadow-[0_1px_3px_rgba(21,26,38,0.15)]"
              : "bg-gray-500 shadow-[0_1px_3px_rgba(21,26,38,0.15)]";
    return (
        <div className="flex items-start text-sm font-serif text-gray-500 relative">
            {showConnector && <EventConnector />}
            {isStreaming ? (
                <div className="mt-2 w-1.5 h-1.5 shrink-0 rounded-full border border-gray-400 border-t-transparent animate-spin" />
            ) : (
                <div
                    className={`mt-2 w-1.5 h-1.5 shrink-0 rounded-full ${dotColorClass}`}
                />
            )}
            <div className="ml-2 min-w-0 flex-1 whitespace-normal break-words">
                {children}
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------

export function ReasoningContent({
    text,
    label,
    streaming = false,
}: {
    text: string;
    label?: string;
    streaming?: boolean;
}) {
    const t = useTranslations();
    const {richText, plainTail} = useMarkdownCheckpoint(text, streaming);
    const viewportRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const [hasMoreBelow, setHasMoreBelow] = useState(false);
    const hasMoreBelowRef = useRef(false);

    useEffect(() => {
        const viewport = viewportRef.current;
        const content = contentRef.current;
        if (!viewport || !content) return;

        let frame: number | null = null;
        let disposed = false;
        const measure = () => {
            frame = null;
            if (disposed) return;
            const visible =
                viewport.scrollHeight > viewport.clientHeight &&
                viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 2;
            // Streaming can trigger many layout notifications. Dispatch only
            // when visibility changes, rather than on every incoming chunk.
            if (visible === hasMoreBelowRef.current) return;
            hasMoreBelowRef.current = visible;
            setHasMoreBelow(visible);
        };
        const scheduleMeasure = () => {
            if (!disposed && frame === null) {
                frame = requestAnimationFrame(measure);
            }
        };
        const observer = new ResizeObserver(scheduleMeasure);
        observer.observe(viewport);
        observer.observe(content);
        viewport.addEventListener("scroll", scheduleMeasure, { passive: true });
        scheduleMeasure();
        return () => {
            disposed = true;
            observer.disconnect();
            viewport.removeEventListener("scroll", scheduleMeasure);
            if (frame !== null) cancelAnimationFrame(frame);
        };
    }, []);

    return (
        <div className="relative mt-2">
            <div
                ref={viewportRef}
                role="region"
                aria-label={label ?? t("assistant.eventBlocks.thoughtProcess")}
                tabIndex={0}
                className="max-h-36 overflow-y-auto overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
                <div
                    ref={contentRef}
                    className="text-sm font-serif text-gray-400 prose prose-sm max-w-none [&>*]:text-gray-400 [&>*]:text-sm"
                >
                    <ReasoningMarkdown text={richText} />
                    {plainTail && <span className="whitespace-pre-wrap">{plainTail}</span>}
                </div>
            </div>
            {hasMoreBelow && (
                <div
                    aria-hidden="true"
                    data-slot="reasoning-scroll-fade"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-10 backdrop-blur-xs [mask-image:linear-gradient(to_bottom,transparent,black)]"
                />
            )}
        </div>
    );
}

const ReasoningMarkdown = memo(function ReasoningMarkdown({text}: {text: string}) {
    return (<ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={withSafeMarkdownImages<Components>({
                            code: (props) => (
                                <code
                                    className="font-serif text-gray-600"
                                    {...withoutMarkdownNode(props)}
                                />
                            ),
                        })}
                    >
                        {text}
                    </ReactMarkdown>);
});

export function ReasoningBlock({
    text,
    isStreaming,
    showConnector,
}: {
    text: string;
    isStreaming: boolean;
    showConnector?: boolean;
}) {
    const t = useTranslations();
    const { isContentOpen, toggleContent } = useReasoningDisclosure(isStreaming);
    const [thinkingIndex, setThinkingIndex] = useState(0);

    useEffect(() => {
        if (!isStreaming) return;
        const interval = setInterval(() => {
            setThinkingIndex((i) => (i + 1) % THINKING_PHRASE_KEYS.length);
        }, 2000);
        return () => clearInterval(interval);
    }, [isStreaming]);

    return (
        <EventBlock
            showConnector={showConnector}
            isStreaming={isStreaming}
            dotColor="gray"
        >
            <EventDisclosureButton
                open={isContentOpen}
                onToggle={toggleContent}
                label={
                    isStreaming
                        ? t(THINKING_PHRASE_KEYS[thinkingIndex])
                        : t("assistant.eventBlocks.thoughtProcess")
                }
            />
            {isContentOpen && <ReasoningContent text={text} streaming={isStreaming} />}
        </EventBlock>
    );
}

export function DocReadBlock({
    filename,
    onClick,
    showConnector,
    isStreaming,
    interrupted,
    showFileIcon = true,
}: {
    filename: string;
    onClick?: () => void;
    showConnector?: boolean;
    isStreaming?: boolean;
    /** The turn ended before the read reported its result. */
    interrupted?: boolean;
    showFileIcon?: boolean;
}) {
    return (
        <DocReadBlockUI
            filename={filename}
            fileIcon={
                showFileIcon ? (
                    <FileTypeIcon fileType={filename} className="h-3.5 w-3.5" />
                ) : undefined
            }
            onClick={onClick}
            showConnector={showConnector}
            isStreaming={isStreaming}
            interrupted={interrupted}
        />
    );
}

export function DocFindBlock({
    filename,
    query,
    totalMatches,
    isStreaming,
    interrupted,
    showConnector,
    onClick,
}: {
    filename: string;
    query: string;
    totalMatches: number;
    isStreaming?: boolean;
    /** The turn ended before the find reported its matches. */
    interrupted?: boolean;
    showConnector?: boolean;
    onClick?: () => void;
}) {
    return (
        <DocFindBlockUI
            filename={filename}
            query={query}
            totalMatches={totalMatches}
            isStreaming={isStreaming}
            interrupted={interrupted}
            showConnector={showConnector}
            onClick={onClick}
        />
    );
}

export function DocCreatedBlock({
    filename,
    showConnector,
    isStreaming,
    interrupted,
    onClick,
}: {
    filename: string;
    showConnector?: boolean;
    isStreaming?: boolean;
    /** The turn ended before the document was reported as created. */
    interrupted?: boolean;
    onClick?: () => void;
}) {
    const t = useTranslations();
    return (
        <EventBlock
            showConnector={showConnector}
            isStreaming={isStreaming}
            dotColor={interrupted ? "gray" : "green"}
        >
            <div className="flex min-w-0 items-center gap-1.5">
                <EventLabel className="shrink-0">
                    {isStreaming
                        ? t("assistant.eventBlocks.creating")
                        : interrupted
                          ? t("assistant.eventBlocks.creationStopped")
                          : t("assistant.eventBlocks.created")}
                </EventLabel>
                {isStreaming || !onClick ? (
                    <span className="flex min-w-0 items-center gap-1.5">
                        <FileTypeIcon
                            fileType={filename}
                            className="h-3.5 w-3.5"
                        />
                        <span className="truncate">
                            {isStreaming ? `${filename}...` : filename}
                        </span>
                    </span>
                ) : (
                    <button
                        type="button"
                        onClick={onClick}
                        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left transition-colors hover:text-gray-700"
                    >
                        <FileTypeIcon
                            fileType={filename}
                            className="h-3.5 w-3.5"
                        />
                        <span className="truncate">{filename}</span>
                    </button>
                )}
            </div>
        </EventBlock>
    );
}

export function DocReplicatedBlock({
    filename,
    count,
    copies,
    showConnector,
    isStreaming,
    hasError,
    interrupted,
    onOpenCopy,
}: {
    filename: string;
    /**
     * How many consecutive replicates of this same source got collapsed
     * into this block. ≥ 1; only rendered when > 1.
     */
    count: number;
    copies?: {
        new_filename: string;
        document_id: string;
        version_id: string;
    }[];
    showConnector?: boolean;
    isStreaming?: boolean;
    hasError?: boolean;
    /** The turn ended before the replication reported its result. */
    interrupted?: boolean;
    onOpenCopy?: (copy: {
        new_filename: string;
        document_id: string;
        version_id: string;
    }) => void;
}) {
    const t = useTranslations();
    const label = isStreaming
        ? t("assistant.eventBlocks.replicating")
        : hasError
          ? t("assistant.eventBlocks.replicationFailed")
          : interrupted
            ? t("assistant.eventBlocks.replicationStopped")
            : t("assistant.eventBlocks.replicated");
    const suffix =
        !isStreaming && !hasError && !interrupted && count > 1
            ? ` ${count} times`
            : isStreaming
              ? "..."
              : "";
    return (
        <EventBlock
            showConnector={showConnector}
            isStreaming={isStreaming}
            dotColor={hasError ? "red" : interrupted ? "gray" : "green"}
        >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <EventLabel className="shrink-0">{label}</EventLabel>
                {!isStreaming && copies?.length ? (
                    copies.map((copy, index) => (
                        <span
                            key={copy.document_id}
                            className="flex min-w-0 items-center gap-1.5"
                        >
                            {index > 0 && <span aria-hidden="true">,</span>}
                            <FileTypeIcon
                                fileType={copy.new_filename}
                                className="h-3.5 w-3.5 shrink-0"
                            />
                            {onOpenCopy ? (
                                <button
                                    type="button"
                                    onClick={() => onOpenCopy(copy)}
                                    className="min-w-0 cursor-pointer truncate text-left transition-colors hover:text-gray-700"
                                >
                                    {copy.new_filename}
                                </button>
                            ) : (
                                <span className="truncate">
                                    {copy.new_filename}
                                </span>
                            )}
                        </span>
                    ))
                ) : (
                    <span className="flex min-w-0 items-center gap-1.5">
                        <FileTypeIcon
                            fileType={filename}
                            className="h-3.5 w-3.5 shrink-0"
                        />
                        <span className="truncate">{filename}</span>
                        {suffix ? <span className="shrink-0">{suffix}</span> : null}
                    </span>
                )}
            </div>
        </EventBlock>
    );
}

export function DocDownloadBlock({
    filename,
    download_url,
    onOpen,
    isReloading = false,
    versionNumber,
    trainingHeld = false,
}: {
    filename: string;
    download_url: string;
    onOpen?: () => void;
    isReloading?: boolean;
    versionNumber?: number | null;
    /** LiTT training: a pasante's unapproved draft is opened, never downloaded. */
    trainingHeld?: boolean;
}) {
    const t = useTranslations();
    const extMatch = filename.match(/\.(\w+)$/);
    const rawBasename = extMatch
        ? filename.slice(0, -extMatch[0].length)
        : filename;
    // Strip any legacy "[Edited V3]" suffix that may still be baked into
    // older saved download filenames — the version is surfaced as a
    // separate tag now.
    const basename = rawBasename.replace(/\s*\[Edited V\d+\]\s*$/, "").trim();
    // Only backend-relative URLs are accepted. Downloads stay on the
    // same-origin gateway so HttpOnly auth cookies are never sent elsewhere.
    const isSafeHref = download_url.startsWith("/");
    const href = isSafeHref && !trainingHeld ? download_url : null;
    const [busy, setBusy] = useState(false);

    const handleDownload = async (e?: {
        stopPropagation?: () => void;
        preventDefault?: () => void;
    }) => {
        e?.stopPropagation?.();
        e?.preventDefault?.();
        if (busy || isReloading || !href) return;
        setBusy(true);
        try {
            const { blob, filename: served } = await getTokenDownload(href);
            // The server names the file as it leaves; the card's name is only
            // for a link that answers with none.
            downloadBlob(blob, served ?? filename);
        } catch (error) {
            // A 409 training_approval_required arrives here as the server's
            // own Spanish sentence (docs/training.md).
            notifyError(error, { action: t("assistant.eventBlocks.downloadThisDocument") });
        } finally {
            setBusy(false);
        }
    };

    const spinning = busy || isReloading;

    // Scale with the chat column rather than the viewport: a docked panel
    // can be narrow on a wide screen. The name truncates beside the download
    // button; the full name stays available as a tooltip.
    const body = (
        <div className="flex items-center gap-2 px-3 py-2.5 min-w-0 flex-1 @md:gap-3 @md:px-4 @md:py-3">
            <FileTypeIcon fileType={filename} className="h-3.5 w-3.5 @md:h-4 @md:w-4" />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                    <p
                        title={basename}
                        className="min-w-0 truncate text-sm font-serif text-gray-900 @md:text-lg"
                    >
                        {basename}
                    </p>
                    <VersionChip n={versionNumber} />
                </div>
                {trainingHeld && <TrainingHeldNoteUI />}
            </div>
        </div>
    );

    const downloadIcon = trainingHeld ? null : spinning ? (
        <div
            aria-disabled
            className="shrink-0 flex items-center bg-interactive-soft px-4 text-gray-400 cursor-not-allowed @md:px-6"
        >
            <Loader2 className="size-3 animate-spin @md:size-[13px]" />
        </div>
    ) : (
        <button
            type="button"
            onClick={handleDownload}
            aria-label={t("assistant.eventBlocks.downloadFilename", { filename })}
            className="shrink-0 flex items-center bg-interactive-soft px-4 text-gray-500 transition-colors hover:bg-interactive-soft-strong hover:text-gray-700 cursor-pointer @md:px-6"
        >
            <Download className="size-3 @md:size-[13px]" />
        </button>
    );

    if (onOpen) {
        return (
            <div
                className={`@container flex items-stretch overflow-hidden w-full font-serif ${RESPONSE_GLASS_SURFACE}`}
            >
                <button
                    type="button"
                    onClick={onOpen}
                    className="flex items-stretch flex-1 min-w-0 text-left transition-colors hover:bg-interactive-soft cursor-pointer"
                >
                    {body}
                </button>
                {downloadIcon}
            </div>
        );
    }

    if (spinning || trainingHeld) {
        return (
            <div
                className={`@container flex items-stretch overflow-hidden w-full font-serif ${RESPONSE_GLASS_SURFACE}`}
            >
                {body}
                {downloadIcon}
            </div>
        );
    }

    return (
        <div
            className={`@container flex items-stretch overflow-hidden w-full font-serif ${RESPONSE_GLASS_SURFACE}`}
        >
            <button
                type="button"
                onClick={handleDownload}
                className="flex items-stretch flex-1 min-w-0 text-left transition-colors hover:bg-interactive-soft cursor-pointer"
            >
                {body}
            </button>
            {downloadIcon}
        </div>
    );
}

export function SkillAppliedBlock({
    title,
    showConnector,
    onClick,
}: {
    title: string;
    showConnector?: boolean;
    onClick?: () => void;
}) {
    const t = useTranslations();
    return (
        <EventBlock showConnector={showConnector} dotColor="green">
            <div className="flex min-w-0 items-center gap-1.5">
                <EventLabel className="shrink-0">{t("assistant.eventBlocks.read")}</EventLabel>
                {onClick ? (
                    <button
                        type="button"
                        onClick={onClick}
                        aria-label={t("assistant.eventBlocks.openSkillTitle", { title })}
                        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left transition-colors hover:text-gray-700"
                    >
                        <SkillSkeuoIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{title}</span>
                    </button>
                ) : (
                    <span className="flex min-w-0 items-center gap-1.5">
                        <SkillSkeuoIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{title}</span>
                    </span>
                )}
            </div>
        </EventBlock>
    );
}

type CitedSource = Extract<
    AssistantEvent,
    { type: "citations_recorded" }
>["sources"][number];

/** A cite_sources call: what the answer recorded as its citations. */
export function CitationsRecordedBlock({
    refs,
    removedRefs = [],
    sources,
    quotesNotFound,
    rejected,
    isStreaming,
    interrupted,
    showConnector,
    openSource,
}: {
    refs: number[];
    removedRefs?: number[];
    sources: CitedSource[];
    quotesNotFound: number;
    rejected: number;
    isStreaming?: boolean;
    /** The turn ended before the call reported its result. */
    interrupted?: boolean;
    showConnector?: boolean;
    /** Opens a source, when its citation can be opened. */
    openSource?: (source: CitedSource) => (() => void) | undefined;
}) {
    const t = useTranslations();
    const recorded = refs.length > 0;
    const removed = removedRefs.length > 0;
    const changes = removed && recorded
        ? t("assistant.eventBlocks.citationsRemovedRecorded", {
              removed: removedRefs.length,
              recorded: refs.length,
          })
        : removed
          ? t("assistant.eventBlocks.citationsRemoved", { count: removedRefs.length })
          : recorded
            ? t("assistant.eventBlocks.citationsRecorded", { count: refs.length })
            : null;
    const failed = !isStreaming && !interrupted && !changes;
    const label = isStreaming
        ? t("assistant.eventBlocks.citationsRecording")
        : interrupted
          ? t("assistant.eventBlocks.citationsStopped")
          : (changes ?? t("assistant.eventBlocks.citationsFailed"));
    const problems =
        isStreaming || interrupted
            ? []
            : [
                  quotesNotFound > 0 &&
                      t("assistant.eventBlocks.citationsQuotesNotFound", { count: quotesNotFound }),
                  rejected > 0 &&
                      t("assistant.eventBlocks.citationsRefused", { count: rejected }),
              ].filter((problem): problem is string => !!problem);
    return (
        <EventBlock
            showConnector={showConnector}
            isStreaming={isStreaming}
            dotColor={failed ? "red" : interrupted ? "gray" : "green"}
        >
            {/* One flex row like the read step's, so each source's icon and
                name sit on the label's line; several sources wrap. */}
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <EventLabel className="shrink-0">{label}</EventLabel>
                {recorded && !isStreaming && sources.length > 0 ? (
                    <>
                        <span className="shrink-0">{t("assistant.eventBlocks.citationsFrom")}</span>
                        {sources.map((source, index) => {
                            const open = openSource?.(source);
                            const content = (
                                <>
                                    <SourceTypeIcon type={source.type} filename={source.name} />
                                    <span className="truncate">{source.name}</span>
                                </>
                            );
                            return (
                                <span
                                    key={source.ref}
                                    className="flex min-w-0 max-w-full items-center"
                                >
                                    {open ? (
                                        <button
                                            type="button"
                                            onClick={open}
                                            className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left align-middle transition-colors hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                                        >
                                            {content}
                                        </button>
                                    ) : (
                                        <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle">
                                            {content}
                                        </span>
                                    )}
                                    {index < sources.length - 1 ? (
                                        <span aria-hidden="true">,</span>
                                    ) : null}
                                </span>
                            );
                        })}
                    </>
                ) : null}
            </div>
            {problems.length > 0 ? (
                <span className="block">{problems.join("; ")}</span>
            ) : null}
        </EventBlock>
    );
}

export function AskInputsBlock({
    event,
    response,
    showConnector,
}: {
    event: Extract<AssistantEvent, { type: "ask_inputs" }>;
    response?: Extract<AssistantEvent, { type: "ask_inputs_response" }>;
    showConnector?: boolean;
}) {
    const t = useTranslations();
    const [isOpen, setIsOpen] = useState(!response);
    const responseById = new Map(
        response?.responses.map((item) => [item.id, item]) ?? [],
    );
    const onlyApprovals = event.items.every((item) => item.kind === "approval");
    const label = onlyApprovals
        ? response
            ? t("assistant.eventBlocks.askedForApproval")
            : t("assistant.eventBlocks.askingForApproval")
        : response
          ? t("assistant.eventBlocks.askedForInput")
          : t("assistant.eventBlocks.askingForInput");
    return (
        <EventBlock
            showConnector={showConnector}
            dotColor={response ? "green" : "gray"}
        >
            <EventDisclosureButton
                open={isOpen}
                onToggle={() => setIsOpen((open) => !open)}
                label={label}
            />
            {isOpen && (
                <div className="mt-2 space-y-2 text-gray-800">
                    {event.items.map((item, index) => {
                        const itemResponse = responseById.get(item.id);
                        const responseText = (() => {
                            if (!itemResponse) return null;
                            if (itemResponse.kind === "approval")
                                return itemResponse.decision === "approve"
                                    ? t("assistant.eventBlocks.approved")
                                    : t("assistant.eventBlocks.rejected");
                            if (itemResponse.skipped) return t("assistant.eventBlocks.skipped");
                            if (itemResponse.kind === "multi_choice") {
                                return itemResponse.answers?.join(", ") ?? "";
                            }
                            if (itemResponse.kind !== "documents") {
                                return itemResponse.answer ?? "";
                            }
                            const filenames = itemResponse.filenames;
                            return filenames.length
                                ? filenames.join(", ")
                                : t("assistant.eventBlocks.noDocumentsAttached");
                        })();
                        return (
                            <div key={item.id}>
                                <p className="text-xs text-gray-500">
                                    {index + 1}.{" "}
                                    {item.kind === "documents"
                                        ? t("assistant.eventBlocks.documents")
                                        : item.kind === "approval"
                                          ? t("assistant.eventBlocks.approval")
                                          : t("assistant.eventBlocks.question")}
                                </p>
                                <p className="mt-0.5 [overflow-wrap:anywhere]">
                                    {item.kind === "documents"
                                        ? item.document_types.join(", ") ||
                                          t("assistant.eventBlocks.documentsRequested")
                                        : item.kind === "approval"
                                          ? `${item.connector_name}: ${item.title}`
                                          : item.question}
                                </p>
                                {responseText !== null && (
                                    <p className="mt-0.5 text-gray-600">
                                        {responseText}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </EventBlock>
    );
}

export function DocEditBlock({
    filename,
    showConnector,
    isStreaming,
    hasError,
    interrupted,
    onClick,
}: {
    filename: string;
    showConnector?: boolean;
    isStreaming?: boolean;
    hasError?: boolean;
    /** The turn ended before the edit reported its result. */
    interrupted?: boolean;
    onClick?: () => void;
}) {
    const t = useTranslations();
    const label = isStreaming
        ? t("assistant.eventBlocks.editing")
        : hasError
          ? t("assistant.eventBlocks.editFailed")
          : interrupted
            ? t("assistant.eventBlocks.editStopped")
            : t("assistant.eventBlocks.edited");

    return (
        <DocEditBlockUI
            label={label}
            filename={filename}
            fileIcon={
                <FileTypeIcon fileType={filename} className="h-3.5 w-3.5" />
            }
            onClick={onClick}
            showConnector={showConnector}
            isStreaming={isStreaming}
            dotColor={hasError ? "red" : interrupted ? "gray" : "green"}
        />
    );
}
