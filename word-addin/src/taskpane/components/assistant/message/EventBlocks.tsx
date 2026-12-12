import React, { useEffect, useState, type ReactNode } from "react";
import { useReasoningDisclosure, DocFindBlockUI, DocReadBlockUI } from "@mike/ui";
import { ChevronDown } from "lucide-react";
import { Markdown } from "../../../../shared/chat/Markdown";
import { useTranslations } from "use-intl";

const THINKING_PHRASES = [
  "Thinking...",
  "Pondering...",
  "Analyzing...",
  "Reviewing...",
  "Reasoning...",
];
const REASONING_COLLAPSED_MAX_HEIGHT_REM = 9;

function EventConnector(): React.ReactElement {
  return (
    <div className="absolute left-[3px] top-[14px] h-[calc(100%+10px)] w-[1px] translate-x-[-50%] bg-gray-300" />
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
}): React.ReactElement {
  const dotColorClass =
    dotColor === "green"
      ? "bg-green-400 shadow-[0_1px_3px_rgba(21,26,38,0.15)]"
      : dotColor === "red"
        ? "bg-red-400 shadow-[0_1px_3px_rgba(21,26,38,0.15)]"
        : "bg-gray-500 shadow-[0_1px_3px_rgba(21,26,38,0.15)]";
  return (
    <div className="relative flex items-start font-serif text-sm text-gray-500">
      {showConnector && <EventConnector />}
      {isStreaming ? (
        <div className="mt-2 h-1.5 w-1.5 shrink-0 animate-spin rounded-full border border-gray-400 border-t-transparent" />
      ) : (
        <div
          className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${dotColorClass}`}
        />
      )}
      <div className="ml-2 min-w-0 flex-1 whitespace-normal break-words">
        {children}
      </div>
    </div>
  );
}

export function ReasoningBlock({
  text,
  isStreaming,
  showConnector,
}: {
  text: string;
  isStreaming: boolean;
  showConnector?: boolean;
}): React.ReactElement {
  const t = useTranslations();
  const {
    contentRef,
    isContentOpen,
    isExpanded,
    isOverflowing,
    setIsExpanded,
    toggleContent,
  } = useReasoningDisclosure(isStreaming);
  const [thinkingIndex, setThinkingIndex] = useState(0);

  useEffect(() => {
    if (!isStreaming) return;
    const interval = window.setInterval(() => {
      setThinkingIndex((index) => (index + 1) % THINKING_PHRASES.length);
    }, 2000);
    return () => window.clearInterval(interval);
  }, [isStreaming]);

  const isCollapsed = isContentOpen && isOverflowing && !isExpanded;

  return (
    <EventBlock
      showConnector={showConnector}
      isStreaming={isStreaming}
      dotColor="gray"
    >
      <button
        type="button"
        aria-expanded={isContentOpen}
        onClick={toggleContent}
        className="flex items-center font-serif text-sm text-gray-500 transition-colors hover:text-gray-600"
      >
        <span className="font-medium">
          {isStreaming ? THINKING_PHRASES[thinkingIndex] : t("word.thoughtProcess")}
        </span>
        <ChevronDown
          size={10}
          aria-hidden="true"
          className={`relative top-px ml-1 transition-transform duration-200 ${isContentOpen ? "" : "-rotate-90"}`}
        />
      </button>
      {isContentOpen && (
        <div className="mt-2">
          <div
            className={`relative ${isCollapsed ? "overflow-hidden" : ""}`}
            style={
              isCollapsed
                ? { maxHeight: `${REASONING_COLLAPSED_MAX_HEIGHT_REM}rem` }
                : undefined
            }
          >
            <div ref={contentRef}>
              <Markdown className="font-serif text-sm leading-6 text-gray-400 [&_*]:text-gray-400">
                {text}
              </Markdown>
            </div>
            {isCollapsed && (
              <>
                <div className="content-bottom-fade pointer-events-none absolute inset-x-0 bottom-0 h-10" />
                <button
                  type="button"
                  onClick={() => setIsExpanded(true)}
                  className="absolute bottom-2 left-1/2 z-10 -translate-x-1/2 text-gray-400 transition-colors hover:text-gray-600"
                  aria-label={t("word.expandThoughtProcess")}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
          {isOverflowing && isContentOpen && isExpanded && (
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              className="mx-auto mt-2 flex text-gray-400 transition-colors hover:text-gray-600"
              aria-label={t("word.minimiseThoughtProcess")}
            >
              <ChevronDown className="h-3.5 w-3.5 rotate-180" />
            </button>
          )}
        </div>
      )}
    </EventBlock>
  );
}

export function DocReadBlock({
  filename,
  isStreaming,
  showConnector,
}: {
  filename?: string;
  isStreaming?: boolean;
  showConnector?: boolean;
}): React.ReactElement {
  return (
    <DocReadBlockUI
      filename={filename}
      isStreaming={isStreaming}
      showConnector={showConnector}
    />
  );
}

export function DocFindBlock({
  filename,
  query,
  totalMatches,
  isStreaming,
  showConnector,
  onClick,
}: {
  filename: string;
  query: string;
  totalMatches: number;
  isStreaming?: boolean;
  showConnector?: boolean;
  onClick?: () => void;
}): React.ReactElement {
  return (
    <DocFindBlockUI
      filename={filename}
      query={query}
      totalMatches={totalMatches}
      isStreaming={isStreaming}
      showConnector={showConnector}
      onClick={onClick}
    />
  );
}

/**
 * A cite_sources call as a step: «Registrando citas…» while it runs, what it
 * recorded when it finishes, and the stopped note when the turn ended first.
 * The same phases and catalog keys as the web chat's.
 */
export function CitationsRecordedBlock({
  refs,
  removedRefs = [],
  sources,
  quotesNotFound,
  rejected,
  isStreaming,
  interrupted,
  showConnector,
}: {
  refs: number[];
  removedRefs?: number[];
  sources: { name: string; ref: number }[];
  quotesNotFound: number;
  rejected: number;
  isStreaming?: boolean;
  interrupted?: boolean;
  showConnector?: boolean;
}): React.ReactElement {
  const t = useTranslations();
  const recorded = refs.length > 0;
  const removed = removedRefs.length > 0;
  const changes =
    removed && recorded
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
      <span className="font-medium">{label}</span>
      {recorded && !isStreaming && sources.length > 0 && (
        <>
          {" "}
          {t("assistant.eventBlocks.citationsFrom")}{" "}
          <span className="[overflow-wrap:anywhere]">
            {sources.map((source) => source.name).join(", ")}
          </span>
        </>
      )}
      {problems.length > 0 && <span className="block">{problems.join("; ")}</span>}
    </EventBlock>
  );
}
