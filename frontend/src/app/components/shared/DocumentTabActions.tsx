"use client";

import type { AppTranslate } from "@/i18n/Translate";
import {
    useEffect,
    useRef,
    useState,
    type KeyboardEvent,
    type MouseEvent,
    type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
    Download,
    FileOutput,
    FileText,
    FileCheck,
    GitCompare,
    MessageSquarePlus,
    Pencil,
    Trash2,
} from "lucide-react";
import {
    Dropdown,
    DropdownContent,
    DropdownItem,
    DropdownTrigger,
} from "@mike/ui";
import { WarningPopup } from "@/app/components/popups/WarningPopup";
import { CONVERT_ACTION_KEYS } from "@/app/lib/documentConversion";
import { userFacingApiError } from "@/app/lib/userFacingError";
import type { DocumentConversionType } from "@mike/contracts";
import type { HeaderActionsMenuItem } from "./HeaderActionsMenu";
import { useTranslations } from "next-intl";

export interface DocumentActions {
    onAddToChat?: () => void | Promise<void>;
    onDownload?: () => void | Promise<void>;
    onRename?: (filename: string) => Promise<void>;
    onDelete?: () => void | Promise<void>;
    /**
     * Convert into a new document. `targets` are only the formats valid for
     * this document's type (conversionTargetsFor); the dialog that follows
     * says what would be lost before anything is created.
     */
    convert?: {
        targets: ReadonlyArray<DocumentConversionType>;
        onConvert: (target: DocumentConversionType) => void;
    };
    /** Compare with another Word file of the project (Word files only). */
    compare?: { onCompare: () => void };
    /** «Copia limpia»: a new Word document with every tracked change accepted (Word files only). */
    cleanCopy?: { onCleanCopy: (comments: "keep" | "remove") => void };
    /**
     * LiTT training: a pasante's draft may not leave LiTT yet. Download (and
     * Convert/Compare where the file has them) are listed disabled, with the
     * reason, instead of vanishing.
     */
    held?: { convert: boolean; compare: boolean };
    addToChatDisabled?: boolean;
    downloading?: boolean;
}

/** Shared file actions; only explorer rows supply an Open action. */
export function documentContextMenuItems(
    t: AppTranslate,
    actions: Omit<DocumentActions, "onRename"> & {
        onOpen?: () => void;
        onRename?: () => void;
    },
): HeaderActionsMenuItem[] {
    const heldReason = t("shared.rowActions.needsMentorApproval");
    const heldItem = { disabled: true, disabledReason: heldReason, onSelect: () => undefined };
    return [
        ...(actions.onOpen
            ? [{ label: t("shared.documentTabActions.open"), icon: FileText, onSelect: actions.onOpen }]
            : []),
        ...(actions.onAddToChat
            ? [
                  {
                      label: t("shared.documentTabActions.addToChat"),
                      icon: MessageSquarePlus,
                      onSelect: actions.onAddToChat,
                      disabled: actions.addToChatDisabled,
                  },
              ]
            : []),
        ...(actions.held
            ? [
                  { ...heldItem, label: t("shared.documentTabActions.download"), icon: Download },
                  ...(actions.held.convert
                      ? [{ ...heldItem, id: "convert-held", label: t("shared.rowActions.convertHeld"), icon: FileOutput }]
                      : []),
                  ...(actions.held.compare
                      ? [{ ...heldItem, id: "compare-held", label: t("documents.compare.action"), icon: GitCompare }]
                      : []),
              ]
            : []),
        ...(actions.onDownload
            ? [
                  {
                      label: t("shared.documentTabActions.download"),
                      icon: Download,
                      onSelect: actions.onDownload,
                      disabled: actions.downloading,
                  },
              ]
            : []),
        ...(actions.convert?.targets.map((target) => ({
            id: `convert-${target}`,
            label: t(CONVERT_ACTION_KEYS[target]),
            icon: FileOutput,
            onSelect: () => actions.convert?.onConvert(target),
        })) ?? []),
        ...(actions.compare
            ? [
                  {
                      id: "compare",
                      label: t("documents.compare.action"),
                      icon: GitCompare,
                      onSelect: () => actions.compare?.onCompare(),
                  },
              ]
            : []),
        ...(actions.cleanCopy
            ? [
                  {
                      id: "clean-copy",
                      label: t("documents.cleanCopy.action"),
                      icon: FileCheck,
                      onSelect: () => actions.cleanCopy?.onCleanCopy("keep"),
                  },
                  {
                      id: "clean-copy-no-comments",
                      label: t("documents.cleanCopy.actionNoComments"),
                      icon: FileCheck,
                      onSelect: () => actions.cleanCopy?.onCleanCopy("remove"),
                  },
              ]
            : []),
        ...(actions.onRename
            ? [{ label: t("shared.documentTabActions.rename"), icon: Pencil, onSelect: actions.onRename }]
            : []),
        ...(actions.onDelete
            ? [
                  {
                      label: t("shared.documentTabActions.deleteFile"),
                      icon: Trash2,
                      onSelect: actions.onDelete,
                      variant: "danger" as const,
                  },
              ]
            : []),
    ];
}

function RenameInput({
    filename,
    onRename,
    onDone,
}: {
    filename: string;
    onRename: (filename: string) => Promise<void>;
    onDone: () => void;
}) {
    const t = useTranslations();
    const [value, setValue] = useState(filename);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const finished = useRef(false);
    const input = useRef<HTMLInputElement | null>(null);
    const showingError = useRef(false);
    useEffect(() => {
        input.current?.focus();
        const dot = filename.lastIndexOf(".");
        input.current?.setSelectionRange(0, dot > 0 ? dot : filename.length);
    }, [filename]);
    async function commit() {
        if (finished.current) return;
        const name = value.trim();
        if (!name || name === filename) {
            finished.current = true;
            onDone();
            return;
        }
        finished.current = true;
        setSaving(true);
        try {
            await onRename(name);
            onDone();
        } catch (cause) {
            finished.current = false;
            showingError.current = true;
            setSaving(false);
            setError(
                userFacingApiError(
                    cause,
                    t("shared.documentTabActions.thisFileCouldNotBeRenamed"),
                ),
            );
        }
    }
    return (
        <>
            <input
                ref={input}
                aria-label={t("shared.documentTabActions.fileName")}
                aria-invalid={!!error}
                className="min-w-0 flex-1 rounded-none border-0 border-b border-foreground/20 bg-transparent px-0 text-xs text-foreground outline-none focus-visible:border-foreground/40"
                value={value}
                readOnly={saving}
                onChange={(event) => setValue(event.target.value)}
                onClick={(event) => event.stopPropagation()}
                onBlur={() => {
                    if (!showingError.current) void commit();
                }}
                onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === "Enter") {
                        event.preventDefault();
                        void commit();
                    }
                    if (event.key === "Escape" && !saving) {
                        event.preventDefault();
                        finished.current = true;
                        onDone();
                    }
                }}
            />
            <WarningPopup
                open={!!error}
                title={t("shared.documentTabActions.renameFailed")}
                message={error}
                onClose={() => {
                    showingError.current = false;
                    setError(null);
                    input.current?.focus();
                }}
            />
        </>
    );
}

export function DocumentTabActions({
    filename,
    actions,
    children,
}: {
    filename: string;
    actions: DocumentActions;
    children: (props: {
        onContextMenu: (event: MouseEvent<HTMLElement>) => void;
        onMenuKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean;
        renaming: boolean;
        renameInput: ReactNode;
    }) => ReactNode;
}) {
    const t = useTranslations();
    const [position, setPosition] = useState<{ x: number; y: number } | null>(
        null,
    );
    const [renaming, setRenaming] = useState(false);
    const [tabElement, setTabElement] = useState<HTMLElement | null>(null);
    const [error, setError] = useState<string | null>(null);
    function open(target: HTMLElement, x: number, y: number) {
        if (renaming || !items.length) return;
        setTabElement(target);
        setPosition({ x, y });
    }
    const items = documentContextMenuItems(t, {
        ...actions,
        onRename: actions.onRename
            ? () => {
                  setRenaming(true);
              }
            : undefined,
    });
    return (
        <Dropdown
            open={!!position}
            onOpenChange={(open) => {
                if (!open) setPosition(null);
            }}
            modal={false}
        >
            {children({
                onContextMenu: (event) => {
                    if (renaming || !items.length) return;
                    event.preventDefault();
                    event.stopPropagation();
                    open(event.currentTarget, event.clientX, event.clientY);
                },
                onMenuKeyDown: (event) => {
                    if (!items.length || event.target !== event.currentTarget) return false;
                    if (
                        event.key !== "ContextMenu" &&
                        !(event.shiftKey && event.key === "F10")
                    )
                        return false;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    open(event.currentTarget, rect.left, rect.bottom);
                    return true;
                },
                renaming,
                renameInput:
                    renaming && actions.onRename ? (
                        <RenameInput
                            filename={filename}
                            onRename={actions.onRename}
                            onDone={() => {
                                setRenaming(false);
                                tabElement?.focus();
                            }}
                        />
                    ) : null,
            })}
            {position &&
                createPortal(
                    <DropdownTrigger asChild>
                        <span
                            aria-hidden="true"
                            tabIndex={-1}
                            className="pointer-events-none fixed h-0 w-0"
                            style={{ left: position.x, top: position.y }}
                        />
                    </DropdownTrigger>,
                    document.body,
                )}
            <DropdownContent
                align="start"
                sideOffset={0}
                className="w-44"
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    if (!renaming) tabElement?.focus();
                }}
            >
                {items.map(
                    ({ label, icon: Icon, onSelect, disabled, disabledReason, variant }) => (
                        <DropdownItem
                            key={label}
                            disabled={disabled}
                            title={disabledReason}
                            aria-description={disabledReason}
                            variant={
                                variant === "danger" ? "destructive" : "default"
                            }
                            className="text-xs"
                            onSelect={() => {
                                // Also catch synchronous callbacks and leave server details out of the UI.
                                const report = (cause: unknown) =>
                                    setError(
                                        userFacingApiError(
                                            cause,
                                            t("shared.documentTabActions.thisFileActionCouldNotBe"),
                                        ),
                                    );
                                try {
                                    void Promise.resolve(onSelect()).catch(
                                        report,
                                    );
                                } catch (cause) {
                                    report(cause);
                                }
                            }}
                        >
                            {Icon && <Icon className="h-3.5 w-3.5" />}
                            {label}
                        </DropdownItem>
                    ),
                )}
            </DropdownContent>
            <WarningPopup
                open={!!error}
                title={t("shared.documentTabActions.fileActionFailed")}
                message={error}
                onClose={() => setError(null)}
            />
        </Dropdown>
    );
}
