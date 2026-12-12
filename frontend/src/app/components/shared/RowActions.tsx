"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
    Check,
    Download,
    Eye,
    EyeOff,
    Eraser,
    FileOutput,
    FolderMinus,
    GitCompare,
    Hash,
    History,
    Loader2,
    Pencil,
    Plus,
    Trash2,
    Upload,
    UserCheck,
    UserMinus,
    X,
} from "lucide-react";
import { SubfolderSvgIcon } from "@/app/components/shared/FolderSvgIcon";
import {
    CLOSE_ROW_ACTIONS_EVENT,
    closeRowActionMenus,
} from "@/app/components/shared/TablePrimitive";
import {
    Dropdown,
    DropdownContent,
    DropdownItem,
    DropdownTrigger,
} from "@mike/ui";
import { CONVERT_ACTION_KEYS } from "@/app/lib/documentConversion";
import type { DocumentConversionType } from "@mike/contracts";
import { notifyError } from "@/app/lib/userFacingError";
import { LIQUID_GLASS_HOVER_CLASS } from "@/app/components/ui/liquid-surface";
import { useTranslations } from "next-intl";

export { CLOSE_ROW_ACTIONS_EVENT, closeRowActionMenus };

export type RowAddStatus = "idle" | "pending" | "complete";

interface Props {
    onDeselect?: () => void;
    onView?: () => void;
    /** Copies the row into the caller's own collection; `addLabel` names it. */
    onAdd?: () => void;
    addLabel?: string;
    /** Keep the menu open to display progress and completion of an add action. */
    addStatus?: RowAddStatus;
    addDisabled?: boolean;
    onDelete?: () => void | Promise<void>;
    onHide?: () => void;
    onUnhide?: () => void;
    onDownload?: () => void;
    /**
     * LiTT training: the row is a pasante's draft that may not leave LiTT yet.
     * Download (and Convert/Compare where the file has them) are shown
     * disabled with the reason, never silently dropped.
     */
    heldActions?: { convert: boolean; compare: boolean };
    /**
     * "Convert to…" entries, one per target and only the ones valid for the
     * file's type (conversionTargetsFor). Choosing one opens the notice.
     */
    convertTargets?: ReadonlyArray<DocumentConversionType>;
    onConvert?: (target: DocumentConversionType) => void;
    /** "Compare with…" (Word files only): opens the picker and the notice. */
    onCompare?: () => void;
    onClearResults?: () => void;
    clearResultsDisabled?: boolean;
    onRemoveFromFolder?: () => void;
    onShowAllVersions?: () => void;
    onUploadNewVersion?: () => void;
    /**
     * A retainer matter's «Permitir al cliente» / «Quitar del cliente»: the
     * document's current version is allowed for, or taken off, the client's
     * library. `clientLibraryMarked` says which of the two the row offers.
     */
    onClientLibrary?: () => void;
    clientLibraryMarked?: boolean;
    onNewSubfolder?: () => void;
    /**
     * Offered but refused: the caller's role cannot organize folders here.
     * Shown disabled rather than hidden, so the menu is the same shape for
     * everybody and the reason is legible — the same treatment Delete has.
     */
    newSubfolderDisabled?: boolean;
    /**
     * Why a disabled action is disabled, said where it is (the item's title, its
     * accessible description and a visible line under it): a disabled action
     * that does not say why looks like a bug, and the click does nothing.
     */
    newSubfolderDisabledReason?: string;
    deleting?: boolean;
    deleteDisabled?: boolean;
    deleteDisabledReason?: string;
    onEditDetails?: () => void;
    onRename?: () => void;
    onUpdateCmNumber?: () => void;
    viewLabel?: string;
    editDetailsLabel?: string;
    newSubfolderLabel?: string;
    renameLabel?: string;
    uploadNewVersionLabel?: string;
    deleteLabel?: string;
}
type RowActionMenuItemsProps = Props & {
    /** Called when an action is chosen. The menu closes on its own. */
    onClose?: () => void;
};

/**
 * The actions of a row menu, as dropdown items. Render them inside a
 * `DropdownContent`: `RowActions` does for the row's button, and
 * `DropdownAtPoint` does for a right-click menu.
 */
export function RowActionMenuItems({
    onDeselect,
    onView,
    onAdd,
    addLabel: addLabelProp,
    addStatus,
    addDisabled = false,
    onDelete,
    onHide,
    onUnhide,
    onDownload,
    heldActions,
    convertTargets,
    onConvert,
    onCompare,
    onClearResults,
    clearResultsDisabled,
    onRemoveFromFolder,
    onShowAllVersions,
    onUploadNewVersion,
    onClientLibrary,
    clientLibraryMarked = false,
    onNewSubfolder,
    newSubfolderDisabled = false,
    newSubfolderDisabledReason,
    deleting,
    deleteDisabled = false,
    deleteDisabledReason,
    onEditDetails,
    onRename,
    onUpdateCmNumber,
    viewLabel,
    editDetailsLabel,
    newSubfolderLabel,
    renameLabel,
    uploadNewVersionLabel,
    deleteLabel,
    onClose,
}: RowActionMenuItemsProps) {
    const t = useTranslations();
    const heldReasonId = useId();
    const heldReason = t("shared.rowActions.needsMentorApproval");
    const heldItem = { disabled: true, title: heldReason, "aria-describedby": heldReasonId } as const;
    const reasonIds = { newSubfolder: `${heldReasonId}-new-subfolder`, delete: `${heldReasonId}-delete` };
    /** A disabled item that says why: title, accessible description, and the visible line below it. */
    const withReason = (disabled: boolean, reason: string | undefined, id: string) =>
        disabled && reason
            ? ({ title: reason, "aria-describedby": id } as const)
            : {};
    const reasonLine = (disabled: boolean, reason: string | undefined, id: string) =>
        disabled && reason ? (
            <p id={id} className="px-2 pb-1 text-2xs text-muted-foreground">
                {reason}
            </p>
        ) : null;
  const addLabel = addLabelProp ?? t("shared.rowActions.add");
    const run = (action: () => void) => () => {
        onClose?.();
        action();
    };

    // "Delete" alone would make the title "Couldn't delete"; callers that
    // name the row ("Delete review") already read as an action. Whether the
    // caller named it is known from the prop, never from the label's text.
    const deleteAction = deleteLabel
        ? deleteLabel.trim().toLowerCase()
        : t("shared.rowActions.deleteThisItem");

    async function runDelete() {
        if (!onDelete) return;
        try {
            await onDelete();
        } catch (error) {
            notifyError(error, {
                action: deleteAction,
                onRetry: () => void runDelete(),
            });
        }
    }

    return (
        <>
            {onDeselect && (
                <DropdownItem onSelect={run(onDeselect)}>
                    <X className="h-3.5 w-3.5" />
                    {t("shared.rowActions.deselectRows")}
                </DropdownItem>
            )}
            {onView && (
                <DropdownItem onSelect={run(onView)}>
                    <Eye className="h-3.5 w-3.5" />
                    {viewLabel ?? t("shared.rowActions.view")}
                </DropdownItem>
            )}
            {onAdd && (
                <DropdownItem
                    disabled={addDisabled || addStatus === "pending" || addStatus === "complete"}
                    aria-busy={addStatus === "pending" || undefined}
                    className={addStatus === "complete" ? "data-[disabled]:opacity-100" : undefined}
                    onSelect={(event) => {
                        if (addStatus !== undefined) event.preventDefault();
                        else onClose?.();
                        onAdd();
                    }}
                >
                    {addStatus === "pending" ? (
                        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                    ) : addStatus === "complete" ? (
                        <Check aria-hidden="true" className="h-3.5 w-3.5 text-green-600" />
                    ) : (
                        <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                    <span aria-live={addStatus !== undefined ? "polite" : undefined}>{addLabel}</span>
                </DropdownItem>
            )}
            {onNewSubfolder && (
                // Offered but refused when disabled, so the menu is the same
                // shape for everybody.
                <>
                    <DropdownItem
                        disabled={newSubfolderDisabled}
                        onSelect={run(onNewSubfolder)}
                        {...withReason(newSubfolderDisabled, newSubfolderDisabledReason, reasonIds.newSubfolder)}
                    >
                        <SubfolderSvgIcon className="h-3.5 w-3.5 shrink-0" />
                        {newSubfolderLabel ?? t("shared.rowActions.newSubfolder")}
                    </DropdownItem>
                    {reasonLine(newSubfolderDisabled, newSubfolderDisabledReason, reasonIds.newSubfolder)}
                </>
            )}
            {onRename && (
                <DropdownItem onSelect={run(onRename)}>
                    <Pencil className="h-3.5 w-3.5" />
                    {renameLabel ?? t("shared.rowActions.rename")}
                </DropdownItem>
            )}
            {onEditDetails && (
                <DropdownItem onSelect={run(onEditDetails)}>
                    <Pencil className="h-3.5 w-3.5" />
                    {editDetailsLabel ?? t("shared.rowActions.editDetails")}
                </DropdownItem>
            )}
            {onUpdateCmNumber && (
                <DropdownItem onSelect={run(onUpdateCmNumber)}>
                    <Hash className="h-3.5 w-3.5" />
                    {t("shared.rowActions.editClientMatterKey")}
                </DropdownItem>
            )}
            {heldActions && (
                <>
                    <DropdownItem {...heldItem}>
                        <Download className="h-3.5 w-3.5" />
                        {t("shared.rowActions.download")}
                    </DropdownItem>
                    {heldActions.convert && (
                        <DropdownItem {...heldItem}>
                            <FileOutput className="h-3.5 w-3.5" />
                            {t("shared.rowActions.convertHeld")}
                        </DropdownItem>
                    )}
                    {heldActions.compare && (
                        <DropdownItem {...heldItem}>
                            <GitCompare className="h-3.5 w-3.5" />
                            {t("documents.compare.action")}
                        </DropdownItem>
                    )}
                    <p id={heldReasonId} className="px-2 pb-1 text-2xs text-muted-foreground">
                        {heldReason}
                    </p>
                </>
            )}
            {onDownload && (
                <DropdownItem onSelect={run(onDownload)}>
                    <Download className="h-3.5 w-3.5" />
                    {t("shared.rowActions.download")}
                </DropdownItem>
            )}
            {onConvert &&
                convertTargets?.map((target) => (
                    <DropdownItem
                        key={target}
                        id={`convert-${target}`}
                        onSelect={run(() => onConvert(target))}
                    >
                        <FileOutput className="h-3.5 w-3.5" />
                        {t(CONVERT_ACTION_KEYS[target])}
                    </DropdownItem>
                ))}
            {onCompare && (
                <DropdownItem id="compare" onSelect={run(onCompare)}>
                    <GitCompare className="h-3.5 w-3.5" />
                    {t("documents.compare.action")}
                </DropdownItem>
            )}
            {onShowAllVersions && (
                <DropdownItem onSelect={run(onShowAllVersions)}>
                    <History className="h-3.5 w-3.5" />
                    {t("shared.rowActions.showAllVersions")}
                </DropdownItem>
            )}
            {onUploadNewVersion && (
                <DropdownItem onSelect={run(onUploadNewVersion)}>
                    <Upload className="h-3.5 w-3.5" />
                    {uploadNewVersionLabel ?? t("shared.rowActions.uploadNewVersion")}
                </DropdownItem>
            )}
            {onClientLibrary && (
                <DropdownItem onSelect={run(onClientLibrary)}>
                    {clientLibraryMarked ? <UserMinus className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                    {clientLibraryMarked ? t("clientLibrary.action.unmark") : t("clientLibrary.action.mark")}
                </DropdownItem>
            )}
            {onRemoveFromFolder && (
                <DropdownItem onSelect={run(onRemoveFromFolder)}>
                    <FolderMinus className="h-3.5 w-3.5" />
                    {t("shared.rowActions.removeFromSubfolder")}
                </DropdownItem>
            )}
            {onClearResults && (
                <DropdownItem disabled={clearResultsDisabled} onSelect={run(onClearResults)}>
                    <Eraser className="h-3.5 w-3.5" />
                    {t("shared.rowActions.clearResults")}
                </DropdownItem>
            )}
            {onUnhide && (
                <DropdownItem onSelect={run(onUnhide)}>
                    <Eye className="h-3.5 w-3.5" />
                    {t("shared.rowActions.activate")}
                </DropdownItem>
            )}
            {onHide && (
                <DropdownItem onSelect={run(onHide)}>
                    <EyeOff className="h-3.5 w-3.5" />
                    {t("shared.rowActions.deactivate")}
                </DropdownItem>
            )}
            {onDelete && (
                <>
                    <DropdownItem
                        variant="destructive"
                        disabled={deleting || deleteDisabled}
                        onSelect={run(() => { void runDelete(); })}
                        {...withReason(deleteDisabled, deleteDisabledReason, reasonIds.delete)}
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                        {deleteLabel ?? t("shared.rowActions.delete")}
                    </DropdownItem>
                    {reasonLine(deleteDisabled, deleteDisabledReason, reasonIds.delete)}
                </>
            )}
        </>
    );
}

/** Width shared by the row button menu and the right-click menu. */
export const ROW_ACTION_MENU_CLASS = "w-48";

function CustomRowActionItems({
    renderItems,
    onActionChosen,
}: {
    renderItems: (onActionChosen: () => void) => ReactNode;
    onActionChosen: () => void;
}) {
    return renderItems(onActionChosen);
}

export function RowActions({
    renderItems,
    ariaLabel,
    ...props
}: Props & {
    /** Reuse these items in selection and right-click menus as well. */
    renderItems?: (onActionChosen: () => void) => ReactNode;
    ariaLabel?: string;
}) {
    const t = useTranslations();
    const [open, setOpen] = useState(false);
    // An action often opens something that takes focus itself (an inline
    // rename field, a modal). Returning focus to the button afterwards would
    // blur it, so focus only returns when the menu is dismissed unused.
    const actionChosenRef = useRef(false);

    // Lets a table close an open row menu when its rows change underneath it.
    useEffect(() => {
        if (!open) return;
        function handleCloseRowActions() {
            setOpen(false);
        }
        document.addEventListener(CLOSE_ROW_ACTIONS_EVENT, handleCloseRowActions);
        return () =>
            document.removeEventListener(
                CLOSE_ROW_ACTIONS_EVENT,
                handleCloseRowActions,
            );
    }, [open]);

    return (
        <Dropdown open={open} onOpenChange={setOpen}>
            <DropdownTrigger asChild>
                <button
                    type="button"
                    aria-label={ariaLabel ?? t("shared.rowActions.openRowActions")}
                    // The row itself is clickable; opening its menu must not
                    // also activate the row.
                    onClick={(event) => event.stopPropagation()}
                    className={`flex h-6 w-6 items-center justify-center rounded leading-none text-gray-700 transition-colors hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${LIQUID_GLASS_HOVER_CLASS}`}
                >
                    <span aria-hidden className="text-xs tracking-widest">···</span>
                </button>
            </DropdownTrigger>
            <DropdownContent
                align="end"
                className={ROW_ACTION_MENU_CLASS}
                // React events bubble through the portal to the row.
                onClick={(event) => event.stopPropagation()}
                onCloseAutoFocus={(event) => {
                    if (actionChosenRef.current) event.preventDefault();
                    actionChosenRef.current = false;
                }}
            >
                {renderItems ? (
                    <CustomRowActionItems
                        renderItems={renderItems}
                        onActionChosen={() => {
                            actionChosenRef.current = true;
                        }}
                    />
                ) : (
                    <RowActionMenuItems
                        {...props}
                        onClose={() => {
                            actionChosenRef.current = true;
                        }}
                    />
                )}
            </DropdownContent>
        </Dropdown>
    );
}
