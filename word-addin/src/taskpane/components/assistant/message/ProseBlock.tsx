import React from "react";
import { splitTrainingFindings } from "@mike/client";
import { EXCERPT_SOURCE_PROPS } from "@mike/ui";
import { Markdown } from "../../../../shared/chat/Markdown";
import { projectCitationMarkdown } from "../../../lib/citations";
import { useMarkdownCheckpoint } from "../../../lib/markdownCheckpoint";
import type { WordAssistantMessage } from "../../../lib/wordChatTypes";
import { FindingsSlot } from "../FindingsSlot";

export const ProseBlock = React.memo(function ProseBlock({ text, citations, onClick, isStreaming, reviewRefs, findings }: {
  text: string;
  citations: WordAssistantMessage["citations"];
  onClick: React.MouseEventHandler<HTMLDivElement>;
  isStreaming: boolean;
  /** Citation numbers the automatic check put in the low band. */
  reviewRefs?: readonly number[];
  /**
   * Where the findings card of a review task (a `litt-findings` block at the
   * end of the answer) is saved: the message's id and whether the server keeps
   * the chat. Without it the card lets the person decide and says nothing is
   * saved. The block itself is never drawn.
   */
  findings?: { messageId: string | undefined; persisted: boolean };
}) {
  // The block is taken out of the text before anything reads it; the card shows it in its place.
  const view = React.useMemo(() => splitTrainingFindings(text, { streaming: isStreaming }), [text, isStreaming]);
  const { richText, plainTail } = useMarkdownCheckpoint(view.prose, isStreaming);
  const markdown = React.useMemo(() => projectCitationMarkdown(richText, citations), [richText, citations]);
  return <div {...EXCERPT_SOURCE_PROPS} className="font-serif text-base leading-7 text-gray-900" onClick={onClick}>
    <Markdown className="text-base leading-7" reviewRefs={reviewRefs}>{markdown}</Markdown>
    {plainTail && <span className="whitespace-pre-wrap break-words">{plainTail}</span>}
    {view.state !== "none" && (
      <div className="mt-3 font-sans">
        <FindingsSlot view={view} messageId={findings?.messageId} persisted={findings?.persisted ?? false} isStreaming={isStreaming} />
      </div>
    )}
  </div>;
});
