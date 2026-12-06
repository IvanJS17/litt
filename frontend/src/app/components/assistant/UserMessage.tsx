"use client";

import { useState } from "react";
import Link from "next/link";
import { playbookPath } from "../playbooks/PlaybookTable";
import { FileTypeIcon } from "../shared/FileTypeIcon";
import type { MessageFile } from "../shared/types";
import {
    AttachmentChipUI,
    ComposerChipsUI,
    ExcerptModalUI,
    ExcerptPillUI,
} from "@mike/ui";
import {
    parseExcerpts,
    type MessageExcerpt,
} from "@mike/client";
import { useTranslations } from "next-intl";

interface Props {
    content: string;
    files?: MessageFile[];
    workflow?: { id: string; title: string };
    /** The playbook this message ran; its pill links to the playbook. */
    playbook?: { id: string; title: string };
    /** Written by a connected app: shown as one line of plain text under the message. */
    fromApp?: { name: string | null };
    onFileClick?: (file: MessageFile) => void;
    /** Reveals the workflow this message ran, in the workflow modal. */
    onWorkflowClick?: (workflow: { id: string; title: string }) => void;
    /**
     * LiTT training («Mientras LiTT trabaja»): the answer held for this
     * question was lost before the stance; one line under it says so.
     */
    answerLost?: boolean;
}

/** What the workflow modal sends for the model; the bubble does not repeat it. */
const WORKFLOW_INSTRUCTION = "implement workflow";

/** What the person wrote: a workflow's fixed instruction is the workflow's name in the chip, not text. */
function writtenBody(body: string, workflow: Props["workflow"]): string {
    if (!workflow || !body.startsWith(WORKFLOW_INSTRUCTION)) return body;
    return body.slice(WORKFLOW_INSTRUCTION.length).trim();
}

export function UserMessage({
    content,
    files,
    workflow,
    playbook,
    fromApp,
    onFileClick,
    onWorkflowClick,
    answerLost = false,
}: Props) {
    const t = useTranslations();
    const hasFiles = files && files.length > 0;
    // Passages quoted from an earlier response travel as leading blockquotes;
    // here they are pills that open the passage, as in the composer.
    const { excerpts, body: rawBody } = parseExcerpts(content);
    const body = writtenBody(rawBody, workflow);
    const [openExcerpt, setOpenExcerpt] = useState<MessageExcerpt | null>(
        null,
    );

    return (
        <div className="w-full flex flex-col items-end gap-2">
            <div className="max-w-[80%] bg-gray-100 rounded-xl px-4 py-3">
                {body && (
                    <p className="text-sm text-gray-900 whitespace-pre-wrap">
                        {body}
                    </p>
                )}
                {(workflow || playbook || hasFiles || excerpts.length > 0) && (
                    <ComposerChipsUI
                        justify="end"
                        className={body ? "mt-3" : ""}
                        workflow={
                            workflow
                                ? {
                                      title: workflow.title,
                                      onOpen: onWorkflowClick
                                          ? () => onWorkflowClick(workflow)
                                          : undefined,
                                  }
                                : null
                        }
                        playbook={
                            playbook
                                ? {
                                      title: playbook.title,
                                      renderOpen: ({
                                          children,
                                          className,
                                          ariaLabel,
                                      }) => (
                                          <Link
                                              href={playbookPath(playbook.id)}
                                              aria-label={ariaLabel}
                                              className={className}
                                          >
                                              {children}
                                          </Link>
                                      ),
                                  }
                                : null
                        }
                        attached={[
                            ...excerpts.map((excerpt, i) => ({
                                key: `excerpt-${i}`,
                                node: (
                                    <ExcerptPillUI
                                        excerpt={excerpt}
                                        onOpen={() => setOpenExcerpt(excerpt)}
                                    />
                                ),
                            })),
                            ...(files ?? []).map((f, i) => ({
                                key: `file-${i}`,
                                node: (
                                    <AttachmentChipUI
                                        name={f.filename}
                                        icon={
                                            <FileTypeIcon fileType={f.filename} />
                                        }
                                        onOpen={
                                            f.document_id && onFileClick
                                                ? () => onFileClick(f)
                                                : undefined
                                        }
                                        openLabel={t(
                                            "assistant.userMessage.openFilename",
                                            { filename: f.filename },
                                        )}
                                    />
                                ),
                            })),
                        ]}
                    />
                )}
            </div>
            {answerLost && (
                <p className="max-w-[80%] break-words text-right text-xs text-gray-600">
                    {t("assistant.userMessage.answerLost")}
                </p>
            )}
            {fromApp && (
                <p className="max-w-[80%] break-words text-right text-xs text-gray-500">
                    {fromApp.name
                        ? t("shared.sidebarChatItem.fromApp", { app: fromApp.name })
                        : t("assistant.userMessage.fromUnnamedApp")}
                </p>
            )}
            <ExcerptModalUI
                excerpt={openExcerpt}
                onClose={() => setOpenExcerpt(null)}
            />
        </div>
    );
}
