"use client";

import { useTranslations } from "next-intl";
import { ArrowLeftRight, EyeOff } from "lucide-react";
import { isTrainingHeld, TRAINING_HELD_LABEL_KEY } from "@mike/ui";
import { SvgAssetIcon } from "@/app/components/ui/svg-asset-icon";
import caseLaw from "../../../../public/icons/legal-sources/case-law.svg";
import legislation from "../../../../public/icons/legal-sources/legislation.svg";
import { DocumentTabBar } from "@/app/components/shared/DocumentTabBar";
import type { Document, PanelDocument } from "@/app/components/shared/types";
import type { TabDropPosition } from "@/app/lib/reorderTabs";
import type { DocumentPermissions } from "@/app/hooks/useDocumentPermissions";
import { conversionTargetsFor } from "@/app/lib/documentConversion";
import { canCompareFileType } from "@/app/lib/documentCompare";
import type { DocumentConversionType } from "@mike/contracts";
import type { DocumentPosition } from "@/app/lib/workspacePanelWidths";
import { cn } from "@/app/lib/utils";
import { LIQUID_GLASS_HOVER_CLASS } from "@/app/components/ui/liquid-surface";

const LAYOUT_BUTTON_CLASS = cn(
    "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-gray-500 transition-colors hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
    LIQUID_GLASS_HOVER_CLASS,
);

/** What the viewer's bar offers to rearrange the workspace. */
export type DocumentLayoutControls = {
    documentPosition: DocumentPosition;
    /** One panel at a time: there is nothing to rearrange, so the buttons hide. */
    singleView: boolean;
    onSwap: () => void;
    onHide: () => void;
};

interface Props {
    tabs: ReadonlyArray<{
        documentId: string;
        filename: string;
        sourceDocument?: PanelDocument;
    }>;
    documents: ReadonlyArray<Document>;
    activeTabId: string | null;
    onActivate: (documentId: string) => void;
    onAddToChat?: (document: Document) => void;
    onDownloadDoc?: (document: Document) => Promise<void>;
    onRenameDoc?: (documentId: string, filename: string) => Promise<void>;
    onDeleteDoc?: (documentId: string) => Promise<void>;
    /** Starts the conversion dialog; the tab offers only the formats valid for its type. */
    onConvertDoc?: (document: Document, target: DocumentConversionType) => void;
    /** Starts "Compare with…"; the tab offers it for Word files only. */
    onCompareDoc?: (document: Document) => void;
    /** «Copia limpia»: starts a new Word document with every tracked change accepted; the tab offers it for Word files only. */
    onCleanCopyDoc?: (document: Document, comments: "keep" | "remove") => void;
    documentPermissions?: (documentId: string) => DocumentPermissions;
    addToChatDisabled?: boolean;
    downloading?: boolean;
    onClose: (documentId: string) => void;
    onReorder: (
        draggedId: string,
        targetId: string,
        position: TabDropPosition,
    ) => void;
    layoutControls?: DocumentLayoutControls;
}

export function ProjectDocumentTabs({
    tabs,
    documents,
    activeTabId,
    onActivate,
    onAddToChat,
    onDownloadDoc,
    onRenameDoc,
    onDeleteDoc,
    onConvertDoc,
    onCompareDoc,
    onCleanCopyDoc,
    documentPermissions,
    addToChatDisabled,
    downloading,
    onClose,
    onReorder,
    layoutControls,
}: Props) {
    const t = useTranslations();
    const swapLabel = layoutControls
        ? t(
              layoutControls.documentPosition === "center"
                  ? "projects.workspace.layout.chatToCenter"
                  : "projects.workspace.layout.documentToCenter",
          )
        : "";
    const hideLabel = t("projects.workspace.layout.hideDocument");
    return (
        <DocumentTabBar
            label={t("projects.projectDocuments")}
            idPrefix="project-document"
            className="project-document-tabs"
            tabs={tabs.map((tab) => {
                const document = documents.find(
                    (document) => document.id === tab.documentId,
                );
                const sourceType = tab.sourceDocument?.type;
                const legalSource =
                    sourceType === "case" || sourceType === "legislation";
                return {
                    icon: legalSource ? (
                        <SvgAssetIcon
                            src={
                                sourceType === "case"
                                    ? caseLaw
                                    : legislation
                            }
                            aria-hidden="true"
                            width={14}
                            height={14}
                            className="h-3.5 w-3.5 shrink-0 object-contain"
                        />
                    ) : undefined,
                    id: tab.documentId,
                    title: tab.filename,
                    versionNumber:
                        tab.sourceDocument?.version_number ??
                        document?.active_version_number ??
                        document?.latest_version_number,
                    hasVersionHistory: (document?.latest_version_number ?? 0) > 1,
                    note: isTrainingHeld(document) ? t(TRAINING_HELD_LABEL_KEY) : undefined,
                    actions: {
                        onAddToChat:
                            document && onAddToChat
                                ? () => onAddToChat(document)
                                : undefined,
                        onDownload:
                            document && onDownloadDoc && !isTrainingHeld(document)
                                ? () => onDownloadDoc(document)
                                : undefined,
                        held:
                            document && !legalSource && isTrainingHeld(document)
                                ? {
                                      convert: !!onConvertDoc && conversionTargetsFor(document.file_type).length > 0,
                                      compare: !!onCompareDoc && canCompareFileType(document.file_type),
                                  }
                                : undefined,
                        convert:
                            document &&
                            onConvertDoc &&
                            !legalSource &&
                            !isTrainingHeld(document) &&
                            conversionTargetsFor(document.file_type).length > 0
                                ? {
                                      targets: conversionTargetsFor(document.file_type),
                                      onConvert: (target) => onConvertDoc(document, target),
                                  }
                                : undefined,
                        compare:
                            document &&
                            onCompareDoc &&
                            !legalSource &&
                            !isTrainingHeld(document) &&
                            canCompareFileType(document.file_type)
                                ? { onCompare: () => onCompareDoc(document) }
                                : undefined,
                        cleanCopy:
                            document &&
                            onCleanCopyDoc &&
                            !legalSource &&
                            !isTrainingHeld(document) &&
                            canCompareFileType(document.file_type)
                                ? { onCleanCopy: (comments) => onCleanCopyDoc(document, comments) }
                                : undefined,
                        onRename:
                            !legalSource && documentPermissions?.(tab.documentId).canEdit && onRenameDoc
                                ? (name: string) =>
                                      onRenameDoc(tab.documentId, name)
                                : undefined,
                        onDelete:
                            !legalSource && documentPermissions?.(tab.documentId).canDelete && onDeleteDoc
                                ? () => onDeleteDoc(tab.documentId)
                                : undefined,
                        addToChatDisabled,
                        downloading,
                    },
                };
            })}
            activeTabId={activeTabId}
            onActivate={onActivate}
            onClose={onClose}
            onReorder={onReorder}
            trailing={
                layoutControls && (
                    <>
                        <button
                            type="button"
                            data-workspace-layout-control="swap"
                            onClick={layoutControls.onSwap}
                            aria-label={swapLabel}
                            title={swapLabel}
                            className={cn(
                                LAYOUT_BUTTON_CLASS,
                                "max-md:hidden",
                                layoutControls.singleView && "hidden",
                            )}
                        >
                            <ArrowLeftRight
                                aria-hidden="true"
                                className="h-3.5 w-3.5"
                            />
                        </button>
                        <button
                            type="button"
                            data-workspace-layout-control="hide"
                            onClick={layoutControls.onHide}
                            aria-label={hideLabel}
                            title={hideLabel}
                            className={cn(
                                LAYOUT_BUTTON_CLASS,
                                "max-md:hidden",
                                layoutControls.singleView && "hidden",
                            )}
                        >
                            <EyeOff
                                aria-hidden="true"
                                className="h-3.5 w-3.5"
                            />
                        </button>
                    </>
                )
            }
        />
    );
}
